import React, { Component, Suspense, lazy } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { api } from './services/api';
import { useAppStore, RoleName } from './store/useAppStore';
import { useRealtimeEvents } from './hooks/useRealtimeEvents';
import { MouseGradientProvider } from './components/gradient/MouseGradientSystem';
import {
  CURRENT_PORTAL,
  PORTAL_CONFIG,
  type PortalMode,
  isAuthorizedAdminUser,
  isAuthorizedForPortalRole,
} from './utils/portal';

/**
 * Wraps React.lazy with automatic retry + cache-stale recovery so transient
 * Vite HMR / Outdated Optimize Dep / network hiccups do not white-screen routes.
 */
function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    const retryKey = `rh_lazy_retry_${window.location.pathname}`;
    try {
      const mod = await factory();
      try {
        window.sessionStorage.removeItem(retryKey);
      } catch {
        // ignore
      }
      return mod;
    } catch (err) {
      await new Promise((r) => setTimeout(r, 250));
      try {
        const mod = await factory();
        try {
          window.sessionStorage.removeItem(retryKey);
        } catch {
          // ignore
        }
        return mod;
      } catch (retryErr) {
        try {
          if (!window.sessionStorage.getItem(retryKey)) {
            window.sessionStorage.setItem(retryKey, '1');
            window.location.reload();
            return new Promise<{ default: T }>(() => {});
          }
        } catch {
          // ignore
        }
        throw retryErr;
      }
    }
  });
}

class AppErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error || 'Unexpected application error');
    return { hasError: true, message };
  }

  override componentDidCatch(error: unknown) {
    console.error('[RashanHub AppErrorBoundary]', error);
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 text-slate-900">
          <div className="max-w-md w-full bg-white border border-slate-200 shadow-xl rounded-2xl p-6 text-center space-y-4">
            <div className="inline-flex items-center px-3 py-1 rounded-full bg-rose-50 text-rose-700 text-xs font-extrabold border border-rose-200">
              Portal Recovery Mode
            </div>
            <h1 className="text-lg font-black text-slate-900">Unable to display this view</h1>
            <p className="text-xs text-slate-600 break-words">
              {this.state.message || 'A transient module or session error interrupted rendering.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
              >
                Reload Page
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    window.localStorage.removeItem(`rashanhub-store-${CURRENT_PORTAL}`);
                    window.sessionStorage.clear();
                  } catch {
                    // ignore
                  }
                  window.location.reload();
                }}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold"
              >
                Reset Session &amp; Retry
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const HomePage = lazyWithRetry(() => import('./pages/public/HomePage').then((m) => ({ default: m.HomePage })));
const CartDrawer = lazyWithRetry(() => import('./components/CartDrawer').then((m) => ({ default: m.CartDrawer })));
const GlobalSearchDrawer = lazyWithRetry(() =>
  import('./components/GlobalSearchDrawer').then((m) => ({ default: m.GlobalSearchDrawer }))
);
const MarketplacePage = lazyWithRetry(() =>
  import('./pages/public/MarketplacePage').then((m) => ({ default: m.MarketplacePage }))
);
const CategoriesPage = lazyWithRetry(() =>
  import('./pages/public/CategoriesPage').then((m) => ({ default: m.CategoriesPage }))
);
const StoresPage = lazyWithRetry(() => import('./pages/public/StoresPage').then((m) => ({ default: m.StoresPage })));
const ShopDetailPage = lazyWithRetry(() =>
  import('./pages/public/ShopDetailPage').then((m) => ({ default: m.ShopDetailPage }))
);
const ProductDetailPage = lazyWithRetry(() =>
  import('./pages/public/ProductDetailPage').then((m) => ({ default: m.ProductDetailPage }))
);
const B2BMarketplacePage = lazyWithRetry(() =>
  import('./pages/public/B2BMarketplacePage').then((m) => ({ default: m.B2BMarketplacePage }))
);
const B2BRegistrationPage = lazyWithRetry(() =>
  import('./pages/b2b/B2BRegistrationPage').then((m) => ({ default: m.B2BRegistrationPage }))
);
const B2BAuthPage = lazyWithRetry(() => import('./pages/b2b/B2BAuthPage').then((m) => ({ default: m.B2BAuthPage })));
const B2BPendingApprovalPage = lazyWithRetry(() =>
  import('./pages/b2b/B2BPendingApprovalPage').then((m) => ({ default: m.B2BPendingApprovalPage }))
);
const LoginPage = lazyWithRetry(() => import('./pages/public/AuthPages').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazyWithRetry(() => import('./pages/public/AuthPages').then((m) => ({ default: m.RegisterPage })));
const ForgotPasswordPage = lazyWithRetry(() =>
  import('./pages/public/AuthPages').then((m) => ({ default: m.ForgotPasswordPage }))
);
const CmsPageView = lazyWithRetry(() => import('./pages/public/StaticPages').then((m) => ({ default: m.CmsPageView })));
const FaqPage = lazyWithRetry(() => import('./pages/public/StaticPages').then((m) => ({ default: m.FaqPage })));
const CartPage = lazyWithRetry(() => import('./pages/customer/CartPage').then((m) => ({ default: m.CartPage })));
const CheckoutPage = lazyWithRetry(() => import('./pages/customer/CheckoutPage').then((m) => ({ default: m.CheckoutPage })));
const OrderTrackingPage = lazyWithRetry(() =>
  import('./pages/customer/OrderTrackingPage').then((m) => ({ default: m.OrderTrackingPage }))
);
const CustomerDashboard = lazyWithRetry(() =>
  import('./pages/customer/CustomerDashboard').then((m) => ({ default: m.CustomerDashboard }))
);
const ShopkeeperDashboard = lazyWithRetry(() =>
  import('./pages/shopkeeper/ShopkeeperDashboard').then((m) => ({ default: m.ShopkeeperDashboard }))
);
const RetailerStatusPage = lazyWithRetry(() =>
  import('./pages/shopkeeper/RetailerStatusPage').then((m) => ({ default: m.RetailerStatusPage }))
);
const StaffInvitationActivatePage = lazyWithRetry(() =>
  import('./pages/shopkeeper/StaffInvitationActivatePage').then((m) => ({ default: m.StaffInvitationActivatePage }))
);
const BusinessBuyerDashboard = lazyWithRetry(() =>
  import('./pages/business-buyer/BusinessBuyerDashboard').then((m) => ({ default: m.BusinessBuyerDashboard }))
);
const WholesalerDashboard = lazyWithRetry(() =>
  import('./pages/wholesaler/WholesalerDashboard').then((m) => ({ default: m.WholesalerDashboard }))
);
const WholesalerStatusPage = lazyWithRetry(() =>
  import('./pages/wholesaler/WholesalerStatusPage').then((m) => ({ default: m.WholesalerStatusPage }))
);
const DeliveryDashboard = lazyWithRetry(() =>
  import('./pages/delivery/DeliveryDashboard').then((m) => ({ default: m.DeliveryDashboard }))
);
const AdminDashboard = lazyWithRetry(() => import('./pages/admin/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const AdminLoginPage = lazyWithRetry(() => import('./pages/admin/AdminLoginPage').then((m) => ({ default: m.AdminLoginPage })));

function RoutePageSkeleton() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-5" aria-busy="true" aria-label="Loading page">
      <div className="h-36 rounded-3xl bg-slate-200/60 animate-pulse" />
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-52 rounded-2xl bg-slate-200/60 animate-pulse" />
        ))}
      </div>
    </div>
  );
}

function AdminPortalRootRedirect() {
  const user = useAppStore((s) => s.user);
  return <Navigate to={isAuthorizedAdminUser(user) ? '/admin' : '/admin/login'} replace />;
}

function DedicatedPortalRootRedirect() {
  const user = useAppStore((s) => s.user);
  const meta = PORTAL_CONFIG[CURRENT_PORTAL];
  return <Navigate to={user ? meta.homePath : meta.loginPath} replace />;
}

function WholesalerNotFoundPage() {
  const user = useAppStore((s) => s.user);
  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6 text-slate-900">
      <div className="max-w-md w-full bg-white border border-slate-200 shadow-lg rounded-2xl p-6 text-center space-y-3">
        <div className="inline-flex items-center justify-center px-3 py-1 rounded-full bg-rose-50 text-rose-700 text-xs font-extrabold border border-rose-200">
          404 • Page Not Found
        </div>
        <h1 className="text-xl font-extrabold text-slate-900">Wholesaler Page Not Found</h1>
        <p className="text-xs text-slate-600">
          The page you requested does not exist on RashanHub Wholesaler Portal or the URL may have changed.
        </p>
        <div className="flex justify-center gap-3 pt-2">
          <Link
            to={user ? '/dashboard/wholesaler' : '/login'}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
          >
            {user ? 'Go to Wholesaler Dashboard' : 'Go to Wholesaler Login'}
          </Link>
        </div>
      </div>
    </div>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 45_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: 1,
    },
  },
});

function ProtectedRoute({
  children,
  requiredRole,
  loginPath,
}: {
  children: React.ReactNode;
  requiredRole?: RoleName;
  loginPath?: string;
}) {
  const user = useAppStore((s) => s.user);
  const accessToken = useAppStore((s) => s.accessToken);
  const location = useLocation();
  const meta = PORTAL_CONFIG[CURRENT_PORTAL];
  const effectiveRequiredRole = requiredRole || meta.requiredRole || (CURRENT_PORTAL === 'customer' ? 'customer' : undefined);

  if (!user || !accessToken) {
    const baseLogin = loginPath || meta.loginPath;
    if (CURRENT_PORTAL === 'customer' && location.pathname !== '/login') {
      const returnTo = `${location.pathname}${location.search || ''}`;
      return <Navigate to={`${baseLogin}?redirect=${encodeURIComponent(returnTo)}`} replace />;
    }
    return <Navigate to={baseLogin} replace />;
  }
  if (effectiveRequiredRole && !isAuthorizedForPortalRole(user, effectiveRequiredRole)) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center p-6 text-slate-900">
        <div className="max-w-md w-full bg-white border border-slate-200 shadow-lg rounded-2xl p-6 text-center space-y-3">
          <h1 className="text-xl font-extrabold text-rose-600">403 — {meta.label} Access Required</h1>
          <p className="text-xs text-slate-600">
            Signed-in account ({user.fullName}) does not hold an authorized <strong>{effectiveRequiredRole}</strong> role for this portal.
          </p>
          <div className="flex justify-center gap-3 pt-2">
            <Link to={meta.loginPath} className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold">
              Sign in with {meta.label} Account
            </Link>
          </div>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

function CrossPortalBlockedPage({ targetPortal }: { targetPortal: PortalMode }) {
  const meta = PORTAL_CONFIG[targetPortal];
  return (
    <div className="min-h-[65vh] flex items-center justify-center p-6 text-slate-900">
      <div className="max-w-md w-full bg-white border border-slate-200 shadow-xl rounded-2xl p-6 text-center space-y-3">
        <h1 className="text-xl font-extrabold text-rose-600">403 — Dedicated Portal Required</h1>
        <p className="text-xs text-slate-600 leading-relaxed">
          The <strong>{meta.label}</strong> portal is isolated from the Customer Storefront ({PORTAL_CONFIG.customer.port}) for security. Please use the dedicated {meta.label} portal (port <strong>{meta.port}</strong>).
        </p>
        <div className="flex justify-center gap-3 pt-2">
          <Link to="/dashboard/customer" className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold">
            Go to Customer Dashboard
          </Link>
          <Link to="/" className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold">
            Storefront Home
          </Link>
        </div>
      </div>
    </div>
  );
}

function AdminProtectedRoute({ children }: { children: React.ReactNode }) {
  const user = useAppStore((s) => s.user);
  const accessToken = useAppStore((s) => s.accessToken);
  const logout = useAppStore((s) => s.logout);
  const setAuth = useAppStore((s) => s.setAuth);
  const verifiedOnceRef = React.useRef(false);

  React.useEffect(() => {
    if (!user || !accessToken || verifiedOnceRef.current) return;
    verifiedOnceRef.current = true;
    api
      .get('/auth/me', { timeout: 20000 })
      .then((res) => {
        const latestUser = res.data?.data?.user;
        if (latestUser) {
          const state = useAppStore.getState();
          if (state.accessToken) {
            setAuth({ accessToken: state.accessToken, refreshToken: state.refreshToken || undefined, user: latestUser });
          }
        }
      })
      .catch((err) => {
        const st = (err as { response?: { status?: number } })?.response?.status;
        if (st === 401 || st === 403) {
          logout();
        }
      });
  }, [user, accessToken, logout, setAuth]);

  if (!user || !accessToken) return <Navigate to="/admin/login" replace />;
  if (!isAuthorizedAdminUser(user)) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-slate-900">
        <div className="max-w-md w-full bg-white border border-slate-200 shadow-xl rounded-2xl p-6 text-center space-y-3">
          <h1 className="text-xl font-extrabold text-rose-600">403 — Admin Access Denied</h1>
          <p className="text-xs text-slate-600">
            Signed-in account ({user.fullName}) does not have Administrator or Staff privileges.
          </p>
          <div className="flex justify-center gap-3 pt-2">
            <Link to="/dashboard/customer" className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold">
              Go to User Dashboard
            </Link>
            <Link to="/admin/login" className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold">
              Sign in as Admin
            </Link>
          </div>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

function PublicLayout({ children }: { children: React.ReactNode }) {
  useRealtimeEvents();
  const isCartDrawerOpen = useAppStore((s) => s.isCartDrawerOpen);
  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip flex flex-col rh-ambient-page">
      <Navbar />
      {isCartDrawerOpen && (
        <Suspense fallback={null}>
          <CartDrawer />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <GlobalSearchDrawer />
      </Suspense>
      <main className="flex-1 min-w-0 w-full">
        <Suspense fallback={<RoutePageSkeleton />}>{children}</Suspense>
      </main>
      <Footer />
    </div>
  );
}

export function App() {
  return (
    <AppErrorBoundary>
      <MouseGradientProvider>
        <Suspense fallback={<RoutePageSkeleton />}>
          <AppPortalRouter />
        </Suspense>
      </MouseGradientProvider>
    </AppErrorBoundary>
  );
}

function AppPortalRouter() {
  if (CURRENT_PORTAL === 'admin') {
    return (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Routes>
            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route
              path="/admin/*"
              element={
                <AdminProtectedRoute>
                  <AdminDashboard />
                </AdminProtectedRoute>
              }
            />
            <Route
              path="/dashboard/admin"
              element={
                <AdminProtectedRoute>
                  <AdminDashboard />
                </AdminProtectedRoute>
              }
            />
            <Route path="*" element={<AdminPortalRootRedirect />} />
          </Routes>
        </BrowserRouter>
      </QueryClientProvider>
    );
  }

  if (CURRENT_PORTAL !== 'customer') {
    if (CURRENT_PORTAL === 'wholesaler') {
      return (
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <Routes>
              <Route path="/" element={<DedicatedPortalRootRedirect />} />
              <Route
                path="/dashboard"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="overview" /></ProtectedRoute>}
              />
              <Route
                path="/dashboard/wholesaler"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="overview" /></ProtectedRoute>}
              />
              <Route
                path="/onboarding"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="onboarding" /></ProtectedRoute>}
              />
              <Route
                path="/business-profile"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="profile" /></ProtectedRoute>}
              />
              <Route
                path="/products"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="products_all" /></ProtectedRoute>}
              />
              <Route
                path="/products/add"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="products_add" /></ProtectedRoute>}
              />
              <Route
                path="/products/variants"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="products_variants" /></ProtectedRoute>}
              />
              <Route
                path="/products/history"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="products_history" /></ProtectedRoute>}
              />
              <Route
                path="/products/settings"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="products_settings" /></ProtectedRoute>}
              />
              <Route
                path="/pricing"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="pricing_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/pricing/slabs"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="pricing_slabs" /></ProtectedRoute>}
              />
              <Route
                path="/pricing/retailers"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="pricing_retailers" /></ProtectedRoute>}
              />
              <Route
                path="/pricing/contracts"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="pricing_contracts" /></ProtectedRoute>}
              />
              <Route
                path="/pricing/promotions"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="pricing_promotions" /></ProtectedRoute>}
              />
              <Route
                path="/pricing/bulk"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="pricing_bulk" /></ProtectedRoute>}
              />
              <Route
                path="/pricing/scheduled"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="pricing_scheduled" /></ProtectedRoute>}
              />
              <Route
                path="/pricing/history"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="pricing_history" /></ProtectedRoute>}
              />
              <Route
                path="/pricing/rules"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="pricing_rules" /></ProtectedRoute>}
              />
              <Route
                path="/pricing/analytics"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="pricing_analytics" /></ProtectedRoute>}
              />
              <Route
                path="/pricing/settings"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="pricing_settings" /></ProtectedRoute>}
              />
              <Route
                path="/inventory"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/current"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_current" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/add"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_add" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/adjustments"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_adjustments" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/stock-in"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_stock_in" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/stock-out"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_stock_out" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/batches"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_batches" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/expiry"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_expiry" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/low-stock"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_low_stock" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/out-of-stock"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_out_of_stock" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/warehouses"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_warehouse" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/transfers"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_transfer" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/ledger"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_ledger" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/movements"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_movements" /></ProtectedRoute>}
              />
              <Route
                path="/inventory/settings"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="inventory_settings" /></ProtectedRoute>}
              />
              <Route
                path="/retailers"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/all"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_all" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/requests"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_requests" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/pending"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_pending" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/approved"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_approved" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/active"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_active" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/inactive"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_inactive" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/blocked"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_blocked" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/profiles"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_profiles" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/price-lists"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_price_lists" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/credit"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_credit" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/purchases"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_purchases" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/payments"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_payments" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/orders"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_orders" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/activity"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_activity" /></ProtectedRoute>}
              />
              <Route
                path="/retailers/settings"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="retailers_settings" /></ProtectedRoute>}
              />
              <Route
                path="/orders"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_all" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_all" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders/all"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_all" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders/new"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_new" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders/pending-acceptance"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_pending_acceptance" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders/accepted"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_accepted" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders/processing"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_processing" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders/packed"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_packed" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders/ready-for-dispatch"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_ready_for_dispatch" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders/dispatched"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_dispatched" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders/delivered"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_delivered" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders/partially-delivered"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_partially_delivered" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders/cancelled"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_cancelled" /></ProtectedRoute>}
              />
              <Route
                path="/b2b-orders/returns"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="orders_returns" /></ProtectedRoute>}
              />
              <Route
                path="/rfqs"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="rfqs" /></ProtectedRoute>}
              />
              <Route
                path="/credit"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/credit/dashboard"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/credit/settings"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_settings" /></ProtectedRoute>}
              />
              <Route
                path="/credit/requests"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_requests" /></ProtectedRoute>}
              />
              <Route
                path="/credit/approved"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_approved" /></ProtectedRoute>}
              />
              <Route
                path="/credit/pending"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_pending" /></ProtectedRoute>}
              />
              <Route
                path="/credit/rejected"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_rejected" /></ProtectedRoute>}
              />
              <Route
                path="/credit/limits"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_limits" /></ProtectedRoute>}
              />
              <Route
                path="/credit/ledger"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_ledger" /></ProtectedRoute>}
              />
              <Route
                path="/credit/sales"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_sales" /></ProtectedRoute>}
              />
              <Route
                path="/credit/repayments"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_repayments" /></ProtectedRoute>}
              />
              <Route
                path="/credit/partial-repayments"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_partial_repayments" /></ProtectedRoute>}
              />
              <Route
                path="/credit/outstanding"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_outstanding" /></ProtectedRoute>}
              />
              <Route
                path="/credit/overdue"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_overdue" /></ProtectedRoute>}
              />
              <Route
                path="/credit/upcoming"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_upcoming" /></ProtectedRoute>}
              />
              <Route
                path="/credit/adjustments"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_adjustments" /></ProtectedRoute>}
              />
              <Route
                path="/credit/statements"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_statements" /></ProtectedRoute>}
              />
              <Route
                path="/credit/reports"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_reports" /></ProtectedRoute>}
              />
              <Route
                path="/credit/notifications"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="credit_notifications" /></ProtectedRoute>}
              />
              <Route
                path="/invoices"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/all"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_all" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/tax"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_tax" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/proforma"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_proforma" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/challans"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_challans" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/credit-notes"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_credit_notes" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/debit-notes"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_debit_notes" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/gst"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_gst" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/series"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_series" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/pending"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_pending" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/paid"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_paid" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/unpaid"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_unpaid" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/partial"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_partial" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/overdue"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_overdue" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/cancelled"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_cancelled" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/templates"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_templates" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/reports"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_reports" /></ProtectedRoute>}
              />
              <Route
                path="/invoices/settings"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="invoices_settings" /></ProtectedRoute>}
              />
              <Route
                path="/logistics"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="logistics_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/logistics/all"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="logistics_all" /></ProtectedRoute>}
              />
              <Route
                path="/logistics/pending"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="logistics_pending" /></ProtectedRoute>}
              />
              <Route
                path="/logistics/warehouses"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="logistics_warehouse" /></ProtectedRoute>}
              />
              <Route
                path="/logistics/charges"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="logistics_charges" /></ProtectedRoute>}
              />
              <Route
                path="/logistics/tracking"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="logistics_tracking" /></ProtectedRoute>}
              />
              <Route
                path="/logistics/settings"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="logistics_settings" /></ProtectedRoute>}
              />
              <Route
                path="/finance"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/finance/revenue"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_revenue" /></ProtectedRoute>}
              />
              <Route
                path="/finance/commission"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_commission" /></ProtectedRoute>}
              />
              <Route
                path="/finance/taxes"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_taxes" /></ProtectedRoute>}
              />
              <Route
                path="/finance/net-payable"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_net_payable" /></ProtectedRoute>}
              />
              <Route
                path="/finance/pending-settlement"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_pending_settlement" /></ProtectedRoute>}
              />
              <Route
                path="/finance/completed-settlement"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_completed_settlement" /></ProtectedRoute>}
              />
              <Route
                path="/finance/refunds"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_refunds" /></ProtectedRoute>}
              />
              <Route
                path="/finance/transactions"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_transactions" /></ProtectedRoute>}
              />
              <Route
                path="/finance/bank-accounts"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_bank_accounts" /></ProtectedRoute>}
              />
              <Route
                path="/finance/payouts"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_payouts" /></ProtectedRoute>}
              />
              <Route
                path="/finance/payout-history"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_payout_history" /></ProtectedRoute>}
              />
              <Route
                path="/finance/ledger"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_ledger" /></ProtectedRoute>}
              />
              <Route
                path="/finance/reports"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_reports" /></ProtectedRoute>}
              />
              <Route
                path="/finance/settings"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_settings" /></ProtectedRoute>}
              />
              <Route
                path="/payments"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="finance_transactions" /></ProtectedRoute>}
              />
              <Route
                path="/promotions"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/all"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_all" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/create"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_create" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/discounts"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_discounts" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/bulk"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_bulk" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/coupons"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_coupons" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/flash-sales"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_flash_sales" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/categories"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_categories" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/products"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_products" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/conditions"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_conditions" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/schedule"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_schedule" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/active"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_active" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/scheduled"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_scheduled" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/expired"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_expired" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/paused"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_paused" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/history"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_history" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/analytics"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_analytics" /></ProtectedRoute>}
              />
              <Route
                path="/promotions/settings"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="promos_settings" /></ProtectedRoute>}
              />
              <Route
                path="/reports"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/reports/dashboard"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/reports/sales"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_sales" /></ProtectedRoute>}
              />
              <Route
                path="/reports/retailer-sales"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_retailers" /></ProtectedRoute>}
              />
              <Route
                path="/reports/product-sales"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_products" /></ProtectedRoute>}
              />
              <Route
                path="/reports/purchase-orders"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_orders" /></ProtectedRoute>}
              />
              <Route
                path="/reports/inventory"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_inventory" /></ProtectedRoute>}
              />
              <Route
                path="/reports/credit"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_credit" /></ProtectedRoute>}
              />
              <Route
                path="/reports/outstanding"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_outstanding" /></ProtectedRoute>}
              />
              <Route
                path="/reports/collections"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_collections" /></ProtectedRoute>}
              />
              <Route
                path="/reports/commission"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_commission" /></ProtectedRoute>}
              />
              <Route
                path="/reports/settlements"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_settlements" /></ProtectedRoute>}
              />
              <Route
                path="/reports/gst"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_gst" /></ProtectedRoute>}
              />
              <Route
                path="/reports/custom"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_custom" /></ProtectedRoute>}
              />
              <Route
                path="/reports/scheduled"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_scheduled" /></ProtectedRoute>}
              />
              <Route
                path="/reports/exports"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_exports" /></ProtectedRoute>}
              />
              <Route
                path="/reports/settings"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="reports_settings" /></ProtectedRoute>}
              />
              <Route
                path="/staff-warehouse"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="staff_add" /></ProtectedRoute>}
              />
              <Route
                path="/staff-warehouse/add-staff"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="staff_add" /></ProtectedRoute>}
              />
              <Route
                path="/staff-warehouse/roles"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="staff_roles" /></ProtectedRoute>}
              />
              <Route
                path="/staff-warehouse/permissions"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="staff_permissions" /></ProtectedRoute>}
              />
              <Route
                path="/staff-warehouse/warehouses"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="staff_warehouses" /></ProtectedRoute>}
              />
              <Route
                path="/staff-warehouse/warehouse-inventory"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="staff_warehouse_inventory" /></ProtectedRoute>}
              />
              <Route
                path="/staff-warehouse/transfers"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="staff_warehouse_transfers" /></ProtectedRoute>}
              />
              <Route
                path="/staff-warehouse/activity"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="staff_activity" /></ProtectedRoute>}
              />
              <Route
                path="/staff-warehouse/access-control"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="staff_access_control" /></ProtectedRoute>}
              />
              <Route
                path="/staff"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="staff_add" /></ProtectedRoute>}
              />
              <Route
                path="/warehouses"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="staff_warehouses" /></ProtectedRoute>}
              />
              <Route
                path="/notifications"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="notifications" /></ProtectedRoute>}
              />
              <Route
                path="/support"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="support" /></ProtectedRoute>}
              />
              <Route
                path="/settings"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/settings/dashboard"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_dashboard" /></ProtectedRoute>}
              />
              <Route
                path="/settings/company"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_company" /></ProtectedRoute>}
              />
              <Route
                path="/settings/documents"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_documents" /></ProtectedRoute>}
              />
              <Route
                path="/settings/bank"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_bank" /></ProtectedRoute>}
              />
              <Route
                path="/settings/warehouses"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_warehouses" /></ProtectedRoute>}
              />
              <Route
                path="/settings/pincodes"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_pincodes" /></ProtectedRoute>}
              />
              <Route
                path="/settings/delivery"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_delivery" /></ProtectedRoute>}
              />
              <Route
                path="/settings/notifications"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_notifications" /></ProtectedRoute>}
              />
              <Route
                path="/settings/legal"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_legal" /></ProtectedRoute>}
              />
              <Route
                path="/settings/support"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_support" /></ProtectedRoute>}
              />
              <Route
                path="/settings/security"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_security" /></ProtectedRoute>}
              />
              <Route
                path="/settings/preferences"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_preferences" /></ProtectedRoute>}
              />
              <Route
                path="/security"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="security" /></ProtectedRoute>}
              />
              <Route
                path="/security-settings"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="security" /></ProtectedRoute>}
              />
              <Route
                path="/service-areas"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="settings_pincodes" /></ProtectedRoute>}
              />
              <Route
                path="/agreements"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="agreements" /></ProtectedRoute>}
              />
              <Route
                path="/commissions"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="commissions" /></ProtectedRoute>}
              />
              <Route
                path="/returns"
                element={<ProtectedRoute requiredRole="wholesaler"><WholesalerDashboard defaultTab="returns" /></ProtectedRoute>}
              />
              <Route
                path="*"
                element={
                  <PublicLayout>
                    <Routes>
                      <Route path="/login" element={<LoginPage />} />
                      <Route path="/register" element={<RegisterPage />} />
                      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/retailer/staff-activate" element={<StaffInvitationActivatePage />} />
                      <Route path="/registration-status" element={<WholesalerStatusPage />} />
                      <Route path="/page/:slug" element={<CmsPageView />} />
                      <Route path="/faq" element={<FaqPage />} />
                      <Route path="*" element={<WholesalerNotFoundPage />} />
                    </Routes>
                  </PublicLayout>
                }
              />
            </Routes>
          </BrowserRouter>
        </QueryClientProvider>
      );
    }

    if (CURRENT_PORTAL === 'shopkeeper') {
      return (
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <Routes>
              <Route
                path="/dashboard"
                element={<Navigate to="/dashboard/shopkeeper" replace />}
              />
              <Route
                path="/dashboard/shopkeeper"
                element={
                  <ProtectedRoute requiredRole="retail_shopkeeper">
                    <ShopkeeperDashboard />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/dashboard/shopkeeper/*"
                element={
                  <ProtectedRoute requiredRole="retail_shopkeeper">
                    <ShopkeeperDashboard />
                  </ProtectedRoute>
                }
              />
              <Route
                path="*"
                element={
                  <PublicLayout>
                    <Routes>
                      <Route path="/login" element={<LoginPage />} />
                      <Route path="/register" element={<RegisterPage />} />
                      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/retailer/staff-activate" element={<StaffInvitationActivatePage />} />
                      <Route path="/registration-status" element={<RetailerStatusPage />} />
                      <Route path="/retailer/staff-activate" element={<StaffInvitationActivatePage />} />
                      <Route path="/page/:slug" element={<CmsPageView />} />
                      <Route path="/faq" element={<FaqPage />} />
                      <Route path="*" element={<DedicatedPortalRootRedirect />} />
                    </Routes>
                  </PublicLayout>
                }
              />
            </Routes>
          </BrowserRouter>
        </QueryClientProvider>
      );
    }

    return (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <PublicLayout>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/retailer/staff-activate" element={<StaffInvitationActivatePage />} />
              <Route path="/page/:slug" element={<CmsPageView />} />
              <Route path="/faq" element={<FaqPage />} />
              {CURRENT_PORTAL === 'business' && (
                <>
                  <Route path="/b2b" element={<B2BMarketplacePage />} />
                  <Route path="/b2b/login" element={<B2BAuthPage />} />
                  <Route path="/b2b/register" element={<B2BRegistrationPage />} />
                  <Route path="/b2b/pending-approval" element={<B2BPendingApprovalPage />} />
                  <Route path="/b2b/products" element={<B2BMarketplacePage initialFocus="products" />} />
                  <Route
                    path="/b2b/dashboard"
                    element={<ProtectedRoute requiredRole="business_buyer"><BusinessBuyerDashboard /></ProtectedRoute>}
                  />
                  <Route
                    path="/b2b/cart"
                    element={<ProtectedRoute requiredRole="business_buyer"><BusinessBuyerDashboard defaultTab="cart" /></ProtectedRoute>}
                  />
                  <Route
                    path="/b2b/orders"
                    element={<ProtectedRoute requiredRole="business_buyer"><BusinessBuyerDashboard defaultTab="orders" /></ProtectedRoute>}
                  />
                  <Route
                    path="/b2b/purchase-orders"
                    element={<ProtectedRoute requiredRole="business_buyer"><BusinessBuyerDashboard defaultTab="pos" /></ProtectedRoute>}
                  />
                  <Route
                    path="/b2b/rfq"
                    element={<ProtectedRoute requiredRole="business_buyer"><BusinessBuyerDashboard defaultTab="rfqs" /></ProtectedRoute>}
                  />
                  <Route
                    path="/dashboard/business"
                    element={<ProtectedRoute requiredRole="business_buyer"><BusinessBuyerDashboard /></ProtectedRoute>}
                  />
                </>
              )}
              {CURRENT_PORTAL === 'delivery' && (
                <Route
                  path="/dashboard/delivery"
                  element={<ProtectedRoute requiredRole="delivery_partner"><DeliveryDashboard /></ProtectedRoute>}
                />
              )}
              <Route path="*" element={<DedicatedPortalRootRedirect />} />
            </Routes>
          </PublicLayout>
        </BrowserRouter>
      </QueryClientProvider>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          {/* Independent Enterprise Admin Routes (no public shopping chrome) */}
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route
            path="/admin/*"
            element={
              <AdminProtectedRoute>
                <AdminDashboard />
              </AdminProtectedRoute>
            }
          />
          <Route
            path="/dashboard/admin"
            element={
              <AdminProtectedRoute>
                <AdminDashboard />
              </AdminProtectedRoute>
            }
          />

          {/* Customer Storefront Routes (Strictly Isolated from Wholesaler/Retailer/B2B/Delivery Dashboards) */}
          <Route
            path="*"
            element={
              <PublicLayout>
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/categories" element={<CategoriesPage />} />
                  <Route path="/marketplace" element={<MarketplacePage />} />
                  <Route path="/stores" element={<StoresPage />} />
                  <Route path="/store/:slug" element={<ShopDetailPage />} />
                  <Route path="/stores/:slug" element={<ShopDetailPage />} />
                  <Route path="/shops/:slug" element={<ShopDetailPage />} />
                  <Route path="/product/:id" element={<ProductDetailPage />} />
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/register" element={<RegisterPage />} />
                  <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/retailer/staff-activate" element={<StaffInvitationActivatePage />} />
                  <Route path="/page/:slug" element={<CmsPageView />} />
                  <Route path="/about-us" element={<CmsPageView defaultSlug="about-us" />} />
                  <Route path="/contact-us" element={<CmsPageView defaultSlug="contact-us" />} />
                  <Route path="/terms" element={<CmsPageView defaultSlug="terms" />} />
                  <Route path="/privacy" element={<CmsPageView defaultSlug="privacy" />} />
                  <Route path="/refund-policy" element={<CmsPageView defaultSlug="refund-policy" />} />
                  <Route path="/cancellation-policy" element={<CmsPageView defaultSlug="cancellation-policy" />} />
                  <Route path="/customer-credit-info" element={<CmsPageView defaultSlug="customer-credit-info" />} />
                  <Route path="/retailer-terms" element={<CmsPageView defaultSlug="retailer-terms" />} />
                  <Route path="/wholesaler-terms" element={<CmsPageView defaultSlug="wholesaler-terms" />} />
                  <Route path="/lender-disclosures" element={<CmsPageView defaultSlug="lender-disclosures" />} />
                  <Route path="/faq" element={<FaqPage />} />
                  <Route path="/cart" element={<CartPage />} />
                  <Route path="/checkout" element={<ProtectedRoute requiredRole="customer"><CheckoutPage /></ProtectedRoute>} />
                  <Route path="/track-order" element={<ProtectedRoute requiredRole="customer"><OrderTrackingPage /></ProtectedRoute>} />
                  <Route path="/orders/:id" element={<ProtectedRoute requiredRole="customer"><OrderTrackingPage /></ProtectedRoute>} />
                  <Route path="/dashboard/customer" element={<ProtectedRoute requiredRole="customer"><CustomerDashboard /></ProtectedRoute>} />
                  {/* Explicit Cross-Portal Rejection Guards on Customer Port */}
                  <Route path="/dashboard/wholesaler" element={<CrossPortalBlockedPage targetPortal="wholesaler" />} />
                  <Route path="/dashboard/shopkeeper" element={<CrossPortalBlockedPage targetPortal="shopkeeper" />} />
                  <Route path="/dashboard/business" element={<CrossPortalBlockedPage targetPortal="business" />} />
                  <Route path="/dashboard/delivery" element={<CrossPortalBlockedPage targetPortal="delivery" />} />
                  <Route path="/b2b" element={<CrossPortalBlockedPage targetPortal="business" />} />
                  <Route path="/b2b/*" element={<CrossPortalBlockedPage targetPortal="business" />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </PublicLayout>
            }
          />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
