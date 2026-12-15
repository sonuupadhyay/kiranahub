import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Navbar } from './components/Navbar';
import { CartDrawer } from './components/CartDrawer';
import { Footer } from './components/Footer';
import { HomePage } from './pages/public/HomePage';
import { MarketplacePage } from './pages/public/MarketplacePage';
import { ShopDetailPage } from './pages/public/ShopDetailPage';
import { ProductDetailPage } from './pages/public/ProductDetailPage';
import { B2BMarketplacePage } from './pages/public/B2BMarketplacePage';
import { ForgotPasswordPage, LoginPage, RegisterPage } from './pages/public/AuthPages';
import { CmsPageView, FaqPage } from './pages/public/StaticPages';
import { CheckoutPage } from './pages/customer/CheckoutPage';
import { CustomerDashboard } from './pages/customer/CustomerDashboard';
import { ShopkeeperDashboard } from './pages/shopkeeper/ShopkeeperDashboard';
import { BusinessBuyerDashboard } from './pages/business-buyer/BusinessBuyerDashboard';
import { WholesalerDashboard } from './pages/wholesaler/WholesalerDashboard';
import { DeliveryDashboard } from './pages/delivery/DeliveryDashboard';
import { AdminDashboard } from './pages/admin/AdminDashboard';
import { useAppStore } from './store/useAppStore';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      retry: 1,
    },
  },
});

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const user = useAppStore((s) => s.user);
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <div className="min-h-screen flex flex-col bg-white">
          <Navbar />
          <CartDrawer />
          <div className="flex-1">
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/marketplace" element={<MarketplacePage />} />
              <Route path="/shops/:slug" element={<ShopDetailPage />} />
              <Route path="/product/:id" element={<ProductDetailPage />} />
              <Route path="/b2b" element={<B2BMarketplacePage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/page/:slug" element={<CmsPageView />} />
              <Route path="/faq" element={<FaqPage />} />
              <Route path="/checkout" element={<ProtectedRoute><CheckoutPage /></ProtectedRoute>} />
              <Route path="/dashboard/customer" element={<ProtectedRoute><CustomerDashboard /></ProtectedRoute>} />
              <Route path="/dashboard/shopkeeper" element={<ProtectedRoute><ShopkeeperDashboard /></ProtectedRoute>} />
              <Route path="/dashboard/business" element={<ProtectedRoute><BusinessBuyerDashboard /></ProtectedRoute>} />
              <Route path="/dashboard/wholesaler" element={<ProtectedRoute><WholesalerDashboard /></ProtectedRoute>} />
              <Route path="/dashboard/delivery" element={<ProtectedRoute><DeliveryDashboard /></ProtectedRoute>} />
              <Route path="/dashboard/admin" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </div>
          <Footer />
        </div>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
