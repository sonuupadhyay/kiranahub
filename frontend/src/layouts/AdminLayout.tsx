import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Award,
  Ban,
  BarChart3,
  Bell,
  BookOpen,
  Boxes,
  Building2,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Coins,
  CreditCard,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Gift,
  Globe,
  Headphones,
  HelpCircle,
  History,
  Image,
  Inbox,
  KeyRound,
  Landmark,
  Layers,
  LayoutDashboard,
  LogOut,
  MapPin,
  MapPinned,
  Megaphone,
  Menu,
  MessageSquareWarning,
  Monitor,
  Navigation,
  Package,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Percent,
  Radar,
  ReceiptIndianRupee,
  RefreshCcw,
  RotateCcw,
  Ruler,
  Scale,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Store,
  Tag,
  TrendingUp,
  Truck,
  UserCheck,
  UserX,
  Users,
  Wallet,
  Warehouse,
  Wifi,
  WifiOff,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { api } from '../services/api';
import { useRealtimeEvents } from '../hooks/useRealtimeEvents';
import { formatDateIST } from '../utils/format';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { useLanguage } from '../hooks/useLanguage';
import { translateRole } from '../i18n/helpers';
import { hasPermission } from '../utils/rbac';

export interface AdminNavItem {
  id: string;
  label: string;
  section: string;
  permission?: string;
  icon: React.ReactNode;
}

export const ADMIN_37_MODULES: AdminNavItem[] = [
  // 1. Overview
  { id: 'overview', label: 'Dashboard Overview', section: 'Core Command', permission: 'dashboard.view', icon: <LayoutDashboard className="w-4 h-4" /> },

  // Location Management (Placed immediately after Dashboard Overview)
  { id: 'loc-countries', label: 'Country Management', section: 'Location Management', permission: 'pincodes.manage', icon: <Globe className="w-4 h-4" /> },
  { id: 'loc-states', label: 'State Management', section: 'Location Management', permission: 'pincodes.manage', icon: <MapPinned className="w-4 h-4" /> },
  { id: 'loc-cities', label: 'City Management', section: 'Location Management', permission: 'pincodes.manage', icon: <Building2 className="w-4 h-4" /> },
  { id: 'loc-areas', label: 'Area Management', section: 'Location Management', permission: 'pincodes.manage', icon: <Navigation className="w-4 h-4" /> },
  { id: 'loc-pincodes', label: 'PIN Code Management', section: 'Location Management', permission: 'pincodes.manage', icon: <MapPin className="w-4 h-4" /> },
  { id: 'loc-zones', label: 'Delivery Zones', section: 'Location Management', permission: 'pincodes.manage', icon: <Radar className="w-4 h-4" /> },
  { id: 'loc-serviceability', label: 'Serviceable Locations', section: 'Location Management', permission: 'pincodes.manage', icon: <ShieldCheck className="w-4 h-4" /> },
  { id: 'loc-analytics', label: 'Location Performance Analytics', section: 'Location Management', permission: 'pincodes.manage', icon: <TrendingUp className="w-4 h-4" /> },

  // Category and Master Catalogue (Placed immediately after Location Management)
  { id: 'cat-categories', label: 'Category Management', section: 'Category and Master Catalogue', permission: 'categories.manage', icon: <Layers className="w-4 h-4" /> },
  { id: 'cat-subcategories', label: 'Subcategory Management', section: 'Category and Master Catalogue', permission: 'categories.manage', icon: <FolderTree className="w-4 h-4" /> },
  { id: 'cat-brands', label: 'Brand Management', section: 'Category and Master Catalogue', permission: 'categories.manage', icon: <Tag className="w-4 h-4" /> },
  { id: 'cat-attributes', label: 'Product Attributes', section: 'Category and Master Catalogue', permission: 'categories.manage', icon: <SlidersHorizontal className="w-4 h-4" /> },
  { id: 'cat-units', label: 'Unit Management', section: 'Category and Master Catalogue', permission: 'categories.manage', icon: <Ruler className="w-4 h-4" /> },
  { id: 'cat-packaging', label: 'Packaging Type Management', section: 'Category and Master Catalogue', permission: 'categories.manage', icon: <Package className="w-4 h-4" /> },
  { id: 'cat-master-products', label: 'Master Product Catalogue', section: 'Category and Master Catalogue', permission: 'products.moderate', icon: <Boxes className="w-4 h-4" /> },
  { id: 'cat-approvals', label: 'Product Approval', section: 'Category and Master Catalogue', permission: 'products.moderate', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'cat-status', label: 'Product Status Management', section: 'Category and Master Catalogue', permission: 'products.moderate', icon: <PackageCheck className="w-4 h-4" /> },
  { id: 'cat-analytics', label: 'Catalogue Analytics', section: 'Category and Master Catalogue', permission: 'categories.manage', icon: <BarChart3 className="w-4 h-4" /> },
  { id: 'cat-settings', label: 'Catalogue Settings', section: 'Category and Master Catalogue', permission: 'categories.manage', icon: <Settings className="w-4 h-4" /> },

  // Customer Management (Placed immediately after Category and Master Catalogue)
  { id: 'cust-all', label: 'All Customers', section: 'Customer Management', permission: 'customers.view', icon: <Users className="w-4 h-4" /> },
  { id: 'cust-active', label: 'Active Customers', section: 'Customer Management', permission: 'customers.view', icon: <UserCheck className="w-4 h-4" /> },
  { id: 'cust-inactive', label: 'Inactive Customers', section: 'Customer Management', permission: 'customers.view', icon: <UserX className="w-4 h-4" /> },
  { id: 'cust-blocked', label: 'Blocked Customers', section: 'Customer Management', permission: 'customers.view', icon: <Ban className="w-4 h-4" /> },
  { id: 'cust-pending-verification', label: 'Pending Verification', section: 'Customer Management', permission: 'customers.verify', icon: <Clock className="w-4 h-4" /> },
  { id: 'cust-addresses', label: 'Customer Addresses', section: 'Customer Management', permission: 'customers.view', icon: <MapPin className="w-4 h-4" /> },
  { id: 'cust-orders', label: 'Customer Orders', section: 'Customer Management', permission: 'customers.view_orders', icon: <ShoppingBag className="w-4 h-4" /> },
  { id: 'cust-payments', label: 'Customer Payments', section: 'Customer Management', permission: 'customers.view_payments', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'cust-wallet', label: 'Customer Wallet', section: 'Customer Management', permission: 'customers.view_wallet', icon: <Wallet className="w-4 h-4" /> },
  { id: 'cust-credit', label: 'Customer Credit', section: 'Customer Management', permission: 'customers.view_credit', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'cust-complaints', label: 'Customer Complaints', section: 'Customer Management', permission: 'customers.view_complaints', icon: <MessageSquareWarning className="w-4 h-4" /> },

  // Retailer Management (Placed immediately after Customer Management)
  { id: 'ret-onboarding', label: 'Onboarding Requests', section: 'Retailer Management', permission: 'retailers.view', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'ret-all', label: 'All Retailers', section: 'Retailer Management', permission: 'retailers.view', icon: <Store className="w-4 h-4" /> },
  { id: 'ret-pending', label: 'Pending', section: 'Retailer Management', permission: 'retailers.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'ret-approved', label: 'Approved', section: 'Retailer Management', permission: 'retailers.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'ret-rejected', label: 'Rejected', section: 'Retailer Management', permission: 'retailers.view', icon: <XCircle className="w-4 h-4" /> },
  { id: 'ret-active', label: 'Active', section: 'Retailer Management', permission: 'retailers.view', icon: <UserCheck className="w-4 h-4" /> },
  { id: 'ret-inactive', label: 'Inactive', section: 'Retailer Management', permission: 'retailers.view', icon: <UserX className="w-4 h-4" /> },
  { id: 'ret-blocked', label: 'Blocked', section: 'Retailer Management', permission: 'retailers.view', icon: <Ban className="w-4 h-4" /> },
  { id: 'ret-documents', label: 'Documents', section: 'Retailer Management', permission: 'retailers.verify_documents', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 'ret-products', label: 'Retailer Products', section: 'Retailer Management', permission: 'retailers.manage_products', icon: <Package className="w-4 h-4" /> },
  { id: 'ret-inventory', label: 'Inventory', section: 'Retailer Management', permission: 'retailers.view_inventory', icon: <Boxes className="w-4 h-4" /> },
  { id: 'ret-orders', label: 'Customer Orders', section: 'Retailer Management', permission: 'retailers.view_orders', icon: <ShoppingBag className="w-4 h-4" /> },
  { id: 'ret-payouts', label: 'Payouts', section: 'Retailer Management', permission: 'retailers.view_payouts', icon: <Wallet className="w-4 h-4" /> },
  { id: 'ret-commission', label: 'Commission', section: 'Retailer Management', permission: 'retailers.view', icon: <Percent className="w-4 h-4" /> },
  { id: 'ret-credit', label: 'Credit Management', section: 'Retailer Management', permission: 'retailers.view_credit', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'ret-reports', label: 'Reports', section: 'Retailer Management', permission: 'retailers.view', icon: <BarChart3 className="w-4 h-4" /> },

  // Wholesaler Management (Placed immediately after Retailer Management)
  { id: 'ws-onboarding', label: 'Onboarding', section: 'Wholesaler Management', permission: 'wholesalers.view', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'ws-all', label: 'All Wholesalers', section: 'Wholesaler Management', permission: 'wholesalers.view', icon: <Warehouse className="w-4 h-4" /> },
  { id: 'ws-pending', label: 'Pending Approval', section: 'Wholesaler Management', permission: 'wholesalers.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'ws-approved', label: 'Approved', section: 'Wholesaler Management', permission: 'wholesalers.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'ws-rejected', label: 'Rejected', section: 'Wholesaler Management', permission: 'wholesalers.view', icon: <XCircle className="w-4 h-4" /> },
  { id: 'ws-active', label: 'Active', section: 'Wholesaler Management', permission: 'wholesalers.view', icon: <UserCheck className="w-4 h-4" /> },
  { id: 'ws-inactive', label: 'Inactive', section: 'Wholesaler Management', permission: 'wholesalers.view', icon: <UserX className="w-4 h-4" /> },
  { id: 'ws-blocked', label: 'Blocked', section: 'Wholesaler Management', permission: 'wholesalers.view', icon: <Ban className="w-4 h-4" /> },
  { id: 'ws-documents', label: 'Documents', section: 'Wholesaler Management', permission: 'wholesalers.verify_documents', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 'ws-products', label: 'Product Catalogue', section: 'Wholesaler Management', permission: 'wholesalers.manage_products', icon: <Package className="w-4 h-4" /> },
  { id: 'ws-inventory', label: 'Inventory', section: 'Wholesaler Management', permission: 'wholesalers.manage_inventory', icon: <Boxes className="w-4 h-4" /> },
  { id: 'ws-orders', label: 'B2B Orders', section: 'Wholesaler Management', permission: 'wholesalers.view_orders', icon: <ShoppingBag className="w-4 h-4" /> },
  { id: 'ws-commission', label: 'Commission', section: 'Wholesaler Management', permission: 'wholesalers.view', icon: <Percent className="w-4 h-4" /> },
  { id: 'ws-payouts', label: 'Payout', section: 'Wholesaler Management', permission: 'wholesalers.view_payout', icon: <Wallet className="w-4 h-4" /> },
  { id: 'ws-credit', label: 'Credit Management', section: 'Wholesaler Management', permission: 'wholesalers.view_credit', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'ws-reports', label: 'Reports', section: 'Wholesaler Management', permission: 'wholesalers.view', icon: <BarChart3 className="w-4 h-4" /> },

  // B2C Order Management (Placed immediately after Wholesaler Management)
  { id: 'b2c-orders-all', label: 'All Orders', section: 'B2C Order Management', permission: 'orders.view', icon: <ShoppingBag className="w-4 h-4" /> },
  { id: 'b2c-orders-new', label: 'New Orders', section: 'B2C Order Management', permission: 'orders.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'b2c-orders-confirmed', label: 'Confirmed', section: 'B2C Order Management', permission: 'orders.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'b2c-orders-accepted', label: 'Accepted', section: 'B2C Order Management', permission: 'orders.view', icon: <UserCheck className="w-4 h-4" /> },
  { id: 'b2c-orders-processing', label: 'Processing', section: 'B2C Order Management', permission: 'orders.view', icon: <Package className="w-4 h-4" /> },
  { id: 'b2c-orders-packed', label: 'Packed', section: 'B2C Order Management', permission: 'orders.view', icon: <Boxes className="w-4 h-4" /> },
  { id: 'b2c-orders-ready-pickup', label: 'Ready for Pickup', section: 'B2C Order Management', permission: 'orders.view', icon: <PackageCheck className="w-4 h-4" /> },
  { id: 'b2c-orders-out-for-delivery', label: 'Out for Delivery', section: 'B2C Order Management', permission: 'orders.view', icon: <Truck className="w-4 h-4" /> },
  { id: 'b2c-orders-delivered', label: 'Delivered', section: 'B2C Order Management', permission: 'orders.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'b2c-orders-cancelled', label: 'Cancelled', section: 'B2C Order Management', permission: 'orders.view', icon: <XCircle className="w-4 h-4" /> },
  { id: 'b2c-orders-returns', label: 'Returns', section: 'B2C Order Management', permission: 'orders.view', icon: <RotateCcw className="w-4 h-4" /> },
  { id: 'b2c-orders-refunds', label: 'Refunds', section: 'B2C Order Management', permission: 'orders.view', icon: <RefreshCcw className="w-4 h-4" /> },
  { id: 'b2c-orders-disputes', label: 'Disputes', section: 'B2C Order Management', permission: 'orders.view', icon: <AlertTriangle className="w-4 h-4" /> },

  // B2B Order Management (Placed immediately after B2C Order Management)
  { id: 'b2b-orders-all', label: 'All Purchase Orders', section: 'B2B Order Management', permission: 'b2b_orders.view', icon: <FileSpreadsheet className="w-4 h-4" /> },
  { id: 'b2b-orders-new', label: 'New Orders', section: 'B2B Order Management', permission: 'b2b_orders.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'b2b-orders-pending-acceptance', label: 'Pending Acceptance', section: 'B2B Order Management', permission: 'b2b_orders.view', icon: <ShieldAlert className="w-4 h-4" /> },
  { id: 'b2b-orders-accepted', label: 'Accepted', section: 'B2B Order Management', permission: 'b2b_orders.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'b2b-orders-processing', label: 'Processing', section: 'B2B Order Management', permission: 'b2b_orders.view', icon: <Package className="w-4 h-4" /> },
  { id: 'b2b-orders-packed', label: 'Packed', section: 'B2B Order Management', permission: 'b2b_orders.view', icon: <Boxes className="w-4 h-4" /> },
  { id: 'b2b-orders-dispatched', label: 'Dispatched', section: 'B2B Order Management', permission: 'b2b_orders.view', icon: <Truck className="w-4 h-4" /> },
  { id: 'b2b-orders-delivered', label: 'Delivered', section: 'B2B Order Management', permission: 'b2b_orders.view', icon: <PackageCheck className="w-4 h-4" /> },
  { id: 'b2b-orders-partially-delivered', label: 'Partially Delivered', section: 'B2B Order Management', permission: 'b2b_orders.view', icon: <Layers className="w-4 h-4" /> },
  { id: 'b2b-orders-cancelled', label: 'Cancelled', section: 'B2B Order Management', permission: 'b2b_orders.view', icon: <XCircle className="w-4 h-4" /> },
  { id: 'b2b-orders-returns', label: 'Return Requests', section: 'B2B Order Management', permission: 'b2b_orders.view', icon: <RotateCcw className="w-4 h-4" /> },
  { id: 'b2b-orders-disputes', label: 'Disputes', section: 'B2B Order Management', permission: 'b2b_orders.view', icon: <AlertTriangle className="w-4 h-4" /> },

  // Customer Promotions (Placed immediately after B2B Order Management)
  { id: 'cust-promo-dashboard', label: 'Promotion Dashboard', section: 'Customer Promotions', permission: 'promotions.view', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'cust-promo-coupons', label: 'Coupons', section: 'Customer Promotions', permission: 'promotions.view', icon: <Tag className="w-4 h-4" /> },
  { id: 'cust-promo-discount-rules', label: 'Discount Rules', section: 'Customer Promotions', permission: 'promotions.view', icon: <Percent className="w-4 h-4" /> },
  { id: 'cust-promo-flash-sales', label: 'Flash Sales', section: 'Customer Promotions', permission: 'promotions.view', icon: <Zap className="w-4 h-4" /> },
  { id: 'cust-promo-banners', label: 'Banners', section: 'Customer Promotions', permission: 'promotions.view', icon: <Image className="w-4 h-4" /> },
  { id: 'cust-promo-referrals', label: 'Referral Campaigns', section: 'Customer Promotions', permission: 'promotions.view', icon: <Gift className="w-4 h-4" /> },
  { id: 'cust-promo-loyalty', label: 'Loyalty Campaigns', section: 'Customer Promotions', permission: 'promotions.view', icon: <Award className="w-4 h-4" /> },
  { id: 'cust-promo-notifications', label: 'Promotional Notifications', section: 'Customer Promotions', permission: 'promotions.notifications', icon: <Send className="w-4 h-4" /> },
  { id: 'cust-promo-active', label: 'Active Promotions', section: 'Customer Promotions', permission: 'promotions.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'cust-promo-scheduled', label: 'Scheduled Promotions', section: 'Customer Promotions', permission: 'promotions.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'cust-promo-expired', label: 'Expired Promotions', section: 'Customer Promotions', permission: 'promotions.view', icon: <XCircle className="w-4 h-4" /> },
  { id: 'cust-promo-draft', label: 'Draft Promotions', section: 'Customer Promotions', permission: 'promotions.view', icon: <FileText className="w-4 h-4" /> },
  { id: 'cust-promo-analytics', label: 'Promotion Analytics', section: 'Customer Promotions', permission: 'promotions.analytics', icon: <BarChart3 className="w-4 h-4" /> },
  { id: 'cust-promo-settings', label: 'Promotion Settings', section: 'Customer Promotions', permission: 'promotions.settings', icon: <Settings className="w-4 h-4" /> },

  // Module 11: Retailer / Wholesaler Promotions (Placed immediately after Customer Promotions)
  { id: 'b2b-promo-dashboard', label: 'B2B Promotion Dashboard', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.view', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'b2b-promo-coupons', label: 'Wholesale Coupons', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.view', icon: <Tag className="w-4 h-4" /> },
  { id: 'b2b-promo-bulk-discounts', label: 'Bulk Purchase Discounts', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.view', icon: <Layers className="w-4 h-4" /> },
  { id: 'b2b-promo-retailer-offers', label: 'Retailer-Specific Offers', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.view', icon: <Store className="w-4 h-4" /> },
  { id: 'b2b-promo-product-offers', label: 'Product Promotions', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.view', icon: <Package className="w-4 h-4" /> },
  { id: 'b2b-promo-category-offers', label: 'Category Offers', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.view', icon: <Boxes className="w-4 h-4" /> },
  { id: 'b2b-promo-flash-sales', label: 'Flash Sales', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.view', icon: <Zap className="w-4 h-4" /> },
  { id: 'b2b-promo-banners', label: 'Banner Management', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.view', icon: <Image className="w-4 h-4" /> },
  { id: 'b2b-promo-active', label: 'Active Promotions', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'b2b-promo-scheduled', label: 'Scheduled Promotions', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'b2b-promo-expired', label: 'Expired Promotions', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.view', icon: <XCircle className="w-4 h-4" /> },
  { id: 'b2b-promo-draft', label: 'Draft Promotions', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.view', icon: <FileText className="w-4 h-4" /> },
  { id: 'b2b-promo-analytics', label: 'Promotion Analytics', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.analytics', icon: <BarChart3 className="w-4 h-4" /> },
  { id: 'b2b-promo-settings', label: 'Promotion Settings', section: 'Retailer / Wholesaler Promotions', permission: 'b2b_promotions.settings', icon: <Settings className="w-4 h-4" /> },

  // Module 12: Commission Management (Placed immediately after Module 11: Retailer / Wholesaler Promotions)
  { id: 'comm-dashboard', label: 'Commission Dashboard', section: 'Commission Management', permission: 'commissions.view', icon: <Coins className="w-4 h-4" /> },
  { id: 'comm-rules', label: 'Commission Rules', section: 'Commission Management', permission: 'commissions.view', icon: <Percent className="w-4 h-4" /> },
  { id: 'comm-retailer', label: 'Retailer Commission', section: 'Commission Management', permission: 'commissions.view', icon: <Store className="w-4 h-4" /> },
  { id: 'comm-wholesaler', label: 'Wholesaler Commission', section: 'Commission Management', permission: 'commissions.view', icon: <Building2 className="w-4 h-4" /> },
  { id: 'comm-category', label: 'Category-wise Commission', section: 'Commission Management', permission: 'commissions.view', icon: <Layers className="w-4 h-4" /> },
  { id: 'comm-product', label: 'Product-wise Commission', section: 'Commission Management', permission: 'commissions.view', icon: <Package className="w-4 h-4" /> },
  { id: 'comm-city', label: 'City-wise Commission', section: 'Commission Management', permission: 'commissions.view', icon: <MapPin className="w-4 h-4" /> },
  { id: 'comm-contracts', label: 'Custom Contract Commission', section: 'Commission Management', permission: 'commissions.view', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 'comm-transactions', label: 'Commission Transactions', section: 'Commission Management', permission: 'commissions.view', icon: <ReceiptIndianRupee className="w-4 h-4" /> },
  { id: 'comm-pending', label: 'Pending Commission', section: 'Commission Management', permission: 'commissions.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'comm-eligible', label: 'Eligible Commission', section: 'Commission Management', permission: 'commissions.view', icon: <ShieldCheck className="w-4 h-4" /> },
  { id: 'comm-earned', label: 'Earned Commission', section: 'Commission Management', permission: 'commissions.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'comm-settled', label: 'Settled Commission', section: 'Commission Management', permission: 'commissions.view', icon: <Wallet className="w-4 h-4" /> },
  { id: 'comm-reversals', label: 'Commission Reversals', section: 'Commission Management', permission: 'commissions.view', icon: <RotateCcw className="w-4 h-4" /> },
  { id: 'comm-adjustments', label: 'Commission Adjustments', section: 'Commission Management', permission: 'commissions.view', icon: <SlidersHorizontal className="w-4 h-4" /> },
  { id: 'comm-settlement-reports', label: 'Settlement Reports', section: 'Commission Management', permission: 'commissions.view', icon: <FileSpreadsheet className="w-4 h-4" /> },
  { id: 'comm-history', label: 'Commission History', section: 'Commission Management', permission: 'commissions.view', icon: <Activity className="w-4 h-4" /> },
  { id: 'comm-settings', label: 'Commission Settings', section: 'Commission Management', permission: 'commissions.settings', icon: <Settings className="w-4 h-4" /> },

  // Module 13: Finance Management (Placed immediately after Module 12: Commission Management)
  { id: 'fin-dashboard', label: 'Finance Dashboard', section: 'Finance Management', permission: 'finance.view', icon: <Landmark className="w-4 h-4" /> },
  { id: 'fin-pay-all', label: 'All Transactions', section: 'Finance Management', permission: 'finance.view', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'fin-pay-b2c', label: 'B2C Payments', section: 'Finance Management', permission: 'finance.view', icon: <ShoppingBag className="w-4 h-4" /> },
  { id: 'fin-pay-b2b', label: 'B2B Payments', section: 'Finance Management', permission: 'finance.view', icon: <Building2 className="w-4 h-4" /> },
  { id: 'fin-pay-upi', label: 'UPI Payments', section: 'Finance Management', permission: 'finance.view', icon: <Zap className="w-4 h-4" /> },
  { id: 'fin-pay-card', label: 'Cards & Gateway', section: 'Finance Management', permission: 'finance.view', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'fin-pay-cod', label: 'COD Collections', section: 'Finance Management', permission: 'finance.view', icon: <Coins className="w-4 h-4" /> },
  { id: 'fin-pay-wallet', label: 'Wallet Transactions', section: 'Finance Management', permission: 'finance.view', icon: <Wallet className="w-4 h-4" /> },
  { id: 'fin-pay-refunds', label: 'Refunds', section: 'Finance Management', permission: 'finance.view', icon: <RotateCcw className="w-4 h-4" /> },
  { id: 'fin-pay-failed', label: 'Failed Transactions', section: 'Finance Management', permission: 'finance.view', icon: <AlertTriangle className="w-4 h-4" /> },
  { id: 'fin-payout-retailer', label: 'Retailer Payouts', section: 'Finance Management', permission: 'finance.view', icon: <Store className="w-4 h-4" /> },
  { id: 'fin-payout-wholesaler', label: 'Wholesaler Payouts', section: 'Finance Management', permission: 'finance.view', icon: <Warehouse className="w-4 h-4" /> },
  { id: 'fin-payout-pending', label: 'Pending Payouts', section: 'Finance Management', permission: 'finance.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'fin-payout-processing', label: 'Processing Payouts', section: 'Finance Management', permission: 'finance.view', icon: <RefreshCcw className="w-4 h-4" /> },
  { id: 'fin-payout-successful', label: 'Successful Payouts', section: 'Finance Management', permission: 'finance.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'fin-payout-failed', label: 'Failed Payouts', section: 'Finance Management', permission: 'finance.view', icon: <Ban className="w-4 h-4" /> },
  { id: 'fin-payout-reconciliation', label: 'Payout Reconciliation', section: 'Finance Management', permission: 'finance.view', icon: <ShieldCheck className="w-4 h-4" /> },
  { id: 'fin-comm-records', label: 'Commission Records', section: 'Finance Management', permission: 'finance.view', icon: <Percent className="w-4 h-4" /> },
  { id: 'fin-tax-records', label: 'Tax Records', section: 'Finance Management', permission: 'finance.view', icon: <ReceiptIndianRupee className="w-4 h-4" /> },
  { id: 'fin-tax-reconciliation', label: 'Tax Reconciliation', section: 'Finance Management', permission: 'finance.view', icon: <Scale className="w-4 h-4" /> },
  { id: 'fin-receivables', label: 'Receivables', section: 'Finance Management', permission: 'finance.view', icon: <TrendingUp className="w-4 h-4" /> },
  { id: 'fin-payables', label: 'Payables', section: 'Finance Management', permission: 'finance.view', icon: <FileText className="w-4 h-4" /> },
  { id: 'fin-ledger', label: 'Accounting Ledger', section: 'Finance Management', permission: 'finance.view', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'fin-journal', label: 'Journal Entries', section: 'Finance Management', permission: 'finance.view', icon: <Layers className="w-4 h-4" /> },
  { id: 'fin-reconciliation', label: 'Financial Reconciliation', section: 'Finance Management', permission: 'finance.view', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'fin-settlement-reports', label: 'Settlement Reports', section: 'Finance Management', permission: 'finance.view', icon: <FileSpreadsheet className="w-4 h-4" /> },
  { id: 'fin-analytics', label: 'Finance Analytics', section: 'Finance Management', permission: 'finance.view', icon: <BarChart3 className="w-4 h-4" /> },
  { id: 'fin-settings', label: 'Finance Settings', section: 'Finance Management', permission: 'finance.settings', icon: <Settings className="w-4 h-4" /> },

  // Module 14: Credit Management (Placed immediately after Module 13: Finance Management)
  { id: 'cred-dashboard', label: 'Credit Dashboard', section: 'Credit Management', permission: 'credit.view', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'cred-cr-all', label: 'All Customer Credit', section: 'Credit Management', permission: 'credit.view', icon: <Users className="w-4 h-4" /> },
  { id: 'cred-cr-retailer', label: 'Retailer-wise Credit', section: 'Credit Management', permission: 'credit.view', icon: <Store className="w-4 h-4" /> },
  { id: 'cred-cr-customer', label: 'Customer-wise Credit', section: 'Credit Management', permission: 'credit.view', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'cred-cr-limits', label: 'Customer Credit Limits', section: 'Credit Management', permission: 'credit.view', icon: <SlidersHorizontal className="w-4 h-4" /> },
  { id: 'cred-cr-utilization', label: 'Customer Credit Utilization', section: 'Credit Management', permission: 'credit.view', icon: <Activity className="w-4 h-4" /> },
  { id: 'cred-cr-outstanding', label: 'Customer Outstanding Balances', section: 'Credit Management', permission: 'credit.view', icon: <Coins className="w-4 h-4" /> },
  { id: 'cred-cr-due', label: 'Customer Due Payments', section: 'Credit Management', permission: 'credit.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'cred-cr-repayments', label: 'Customer Repayments', section: 'Credit Management', permission: 'credit.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'cred-cr-overdue', label: 'Customer Overdue Accounts', section: 'Credit Management', permission: 'credit.view', icon: <AlertTriangle className="w-4 h-4" /> },
  { id: 'cred-rw-all', label: 'All B2B Credit', section: 'Credit Management', permission: 'credit.view', icon: <Building2 className="w-4 h-4" /> },
  { id: 'cred-rw-wholesaler', label: 'Wholesaler-wise Credit', section: 'Credit Management', permission: 'credit.view', icon: <Warehouse className="w-4 h-4" /> },
  { id: 'cred-rw-retailer', label: 'B2B Retailer-wise Credit', section: 'Credit Management', permission: 'credit.view', icon: <Store className="w-4 h-4" /> },
  { id: 'cred-rw-requests', label: 'B2B Credit Requests', section: 'Credit Management', permission: 'credit.view', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'cred-rw-limits', label: 'B2B Credit Limits', section: 'Credit Management', permission: 'credit.view', icon: <SlidersHorizontal className="w-4 h-4" /> },
  { id: 'cred-rw-utilization', label: 'B2B Credit Utilization', section: 'Credit Management', permission: 'credit.view', icon: <Activity className="w-4 h-4" /> },
  { id: 'cred-rw-outstanding', label: 'B2B Outstanding Balances', section: 'Credit Management', permission: 'credit.view', icon: <Coins className="w-4 h-4" /> },
  { id: 'cred-rw-repayments', label: 'B2B Repayments', section: 'Credit Management', permission: 'credit.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'cred-rw-overdue', label: 'B2B Overdue Accounts', section: 'Credit Management', permission: 'credit.view', icon: <AlertTriangle className="w-4 h-4" /> },
  { id: 'cred-lnd-partners', label: 'Lender Management', section: 'Credit Management', permission: 'credit.view', icon: <Landmark className="w-4 h-4" /> },
  { id: 'cred-lnd-apps', label: 'Lender Applications', section: 'Credit Management', permission: 'credit.view', icon: <FileText className="w-4 h-4" /> },
  { id: 'cred-lnd-products', label: 'Lender Products', section: 'Credit Management', permission: 'credit.view', icon: <Boxes className="w-4 h-4" /> },
  { id: 'cred-lnd-credit-apps', label: 'Credit Applications', section: 'Credit Management', permission: 'credit.view', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 'cred-lnd-limits', label: 'Approved Credit Limits', section: 'Credit Management', permission: 'credit.view', icon: <ShieldCheck className="w-4 h-4" /> },
  { id: 'cred-lnd-utilization', label: 'Lender Credit Utilization', section: 'Credit Management', permission: 'credit.view', icon: <Activity className="w-4 h-4" /> },
  { id: 'cred-lnd-outstanding', label: 'Lender Outstanding Balances', section: 'Credit Management', permission: 'credit.view', icon: <Coins className="w-4 h-4" /> },
  { id: 'cred-lnd-repayments', label: 'Lender Repayment Information', section: 'Credit Management', permission: 'credit.view', icon: <Wallet className="w-4 h-4" /> },
  { id: 'cred-lnd-api-status', label: 'Lender API Status', section: 'Credit Management', permission: 'credit.view', icon: <Radar className="w-4 h-4" /> },
  { id: 'cred-lnd-webhooks', label: 'Lender Webhook Logs', section: 'Credit Management', permission: 'credit.view', icon: <Zap className="w-4 h-4" /> },
  { id: 'cred-lnd-reconciliation', label: 'Lender Reconciliation', section: 'Credit Management', permission: 'credit.view', icon: <Scale className="w-4 h-4" /> },
  { id: 'cred-transactions', label: 'Credit Transactions', section: 'Credit Management', permission: 'credit.view', icon: <ReceiptIndianRupee className="w-4 h-4" /> },
  { id: 'cred-adjustments', label: 'Credit Adjustments', section: 'Credit Management', permission: 'credit.view', icon: <RotateCcw className="w-4 h-4" /> },
  { id: 'cred-reports', label: 'Credit Reports', section: 'Credit Management', permission: 'credit.view', icon: <FileSpreadsheet className="w-4 h-4" /> },
  { id: 'cred-settings', label: 'Credit Settings', section: 'Credit Management', permission: 'credit.settings', icon: <Settings className="w-4 h-4" /> },

  // Module 15: Lender Management (Placed immediately after Module 14: Credit Management)
  { id: 'lnd-dashboard', label: 'Lender Dashboard', section: 'Lender Management', permission: 'lenders.view', icon: <Landmark className="w-4 h-4" /> },
  { id: 'lnd-onboarding', label: 'Lender Onboarding', section: 'Lender Management', permission: 'lenders.view', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'lnd-directory', label: 'Lender Directory', section: 'Lender Management', permission: 'lenders.view', icon: <Building2 className="w-4 h-4" /> },
  { id: 'lnd-profiles', label: 'Lender Profiles', section: 'Lender Management', permission: 'lenders.view', icon: <FileText className="w-4 h-4" /> },
  { id: 'lnd-api-config', label: 'API Configuration', section: 'Lender Management', permission: 'lenders.view', icon: <SlidersHorizontal className="w-4 h-4" /> },
  { id: 'lnd-credentials', label: 'API Credentials', section: 'Lender Management', permission: 'lenders.view', icon: <KeyRound className="w-4 h-4" /> },
  { id: 'lnd-sandbox', label: 'Sandbox Testing', section: 'Lender Management', permission: 'lenders.view', icon: <Activity className="w-4 h-4" /> },
  { id: 'lnd-production', label: 'Production Configuration', section: 'Lender Management', permission: 'lenders.view', icon: <ShieldCheck className="w-4 h-4" /> },
  { id: 'lnd-webhooks', label: 'Webhook Configuration', section: 'Lender Management', permission: 'lenders.view', icon: <Zap className="w-4 h-4" /> },
  { id: 'lnd-api-logs', label: 'API Logs', section: 'Lender Management', permission: 'lenders.view', icon: <ReceiptIndianRupee className="w-4 h-4" /> },
  { id: 'lnd-health', label: 'Integration Health', section: 'Lender Management', permission: 'lenders.view', icon: <Radar className="w-4 h-4" /> },
  { id: 'lnd-products', label: 'Lender Products', section: 'Lender Management', permission: 'lenders.view', icon: <Boxes className="w-4 h-4" /> },
  { id: 'lnd-agreements', label: 'Lender Agreements', section: 'Lender Management', permission: 'lenders.view', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 'lnd-apps', label: 'Application Monitoring', section: 'Lender Management', permission: 'lenders.view', icon: <FileText className="w-4 h-4" /> },
  { id: 'lnd-kyc', label: 'KYC Integration Monitoring', section: 'Lender Management', permission: 'lenders.view', icon: <ShieldAlert className="w-4 h-4" /> },
  { id: 'lnd-facilities', label: 'Approved Facilities', section: 'Lender Management', permission: 'lenders.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'lnd-rejected', label: 'Rejected Applications', section: 'Lender Management', permission: 'lenders.view', icon: <XCircle className="w-4 h-4" /> },
  { id: 'lnd-utilization', label: 'Credit Utilization', section: 'Lender Management', permission: 'lenders.view', icon: <Activity className="w-4 h-4" /> },
  { id: 'lnd-repayments', label: 'Repayment Monitoring', section: 'Lender Management', permission: 'lenders.view', icon: <Wallet className="w-4 h-4" /> },
  { id: 'lnd-refunds', label: 'Refund Monitoring', section: 'Lender Management', permission: 'lenders.view', icon: <RotateCcw className="w-4 h-4" /> },
  { id: 'lnd-events', label: 'Integration Events', section: 'Lender Management', permission: 'lenders.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'lnd-reports', label: 'Lender Reports', section: 'Lender Management', permission: 'lenders.view', icon: <FileSpreadsheet className="w-4 h-4" /> },
  { id: 'lnd-settings', label: 'Lender Settings', section: 'Lender Management', permission: 'lenders.settings', icon: <Settings className="w-4 h-4" /> },

  // Module 16: Reports and Analytics (Placed immediately after Module 15: Lender Management)
  { id: 'rep-dashboard', label: 'Reports Dashboard', section: 'Reports and Analytics', permission: 'reports.dashboard', icon: <BarChart3 className="w-4 h-4" /> },
  { id: 'rep-customers', label: 'Customer Reports', section: 'Reports and Analytics', permission: 'reports.customer', icon: <Users className="w-4 h-4" /> },
  { id: 'rep-retailers', label: 'Retailer Reports', section: 'Reports and Analytics', permission: 'reports.retailer', icon: <Store className="w-4 h-4" /> },
  { id: 'rep-wholesalers', label: 'Wholesaler Reports', section: 'Reports and Analytics', permission: 'reports.wholesaler', icon: <Warehouse className="w-4 h-4" /> },
  { id: 'rep-financial', label: 'Financial Reports', section: 'Reports and Analytics', permission: 'reports.financial', icon: <ReceiptIndianRupee className="w-4 h-4" /> },
  { id: 'rep-sales', label: 'Sales Analytics', section: 'Reports and Analytics', permission: 'reports.analytics', icon: <TrendingUp className="w-4 h-4" /> },
  { id: 'rep-orders', label: 'Order Analytics', section: 'Reports and Analytics', permission: 'reports.analytics', icon: <ShoppingBag className="w-4 h-4" /> },
  { id: 'rep-payments', label: 'Payment Analytics', section: 'Reports and Analytics', permission: 'reports.analytics', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'rep-commissions', label: 'Commission Analytics', section: 'Reports and Analytics', permission: 'reports.analytics', icon: <Percent className="w-4 h-4" /> },
  { id: 'rep-payouts', label: 'Payout Analytics', section: 'Reports and Analytics', permission: 'reports.analytics', icon: <Wallet className="w-4 h-4" /> },
  { id: 'rep-inventory', label: 'Inventory Analytics', section: 'Reports and Analytics', permission: 'reports.analytics', icon: <Package className="w-4 h-4" /> },
  { id: 'rep-credit', label: 'Credit Analytics', section: 'Reports and Analytics', permission: 'reports.analytics', icon: <Landmark className="w-4 h-4" /> },
  { id: 'rep-geographic', label: 'Geographic Analytics', section: 'Reports and Analytics', permission: 'reports.analytics', icon: <MapPin className="w-4 h-4" /> },
  { id: 'rep-custom-builder', label: 'Custom Report Builder', section: 'Reports and Analytics', permission: 'reports.custom_builder', icon: <SlidersHorizontal className="w-4 h-4" /> },
  { id: 'rep-scheduled', label: 'Scheduled Reports', section: 'Reports and Analytics', permission: 'reports.schedule', icon: <Clock className="w-4 h-4" /> },
  { id: 'rep-export-history', label: 'Export History', section: 'Reports and Analytics', permission: 'reports.export', icon: <FileSpreadsheet className="w-4 h-4" /> },
  { id: 'rep-settings', label: 'Report Settings', section: 'Reports and Analytics', permission: 'reports.settings', icon: <Settings className="w-4 h-4" /> },

  // Module 17: Roles and Permissions (Placed immediately after Module 16: Reports and Analytics)
  { id: 'rbac-dashboard', label: 'RBAC Dashboard', section: 'Roles and Permissions', permission: 'rbac.view', icon: <ShieldCheck className="w-4 h-4" /> },
  { id: 'rbac-staff', label: 'Staff Management', section: 'Roles and Permissions', permission: 'rbac.view', icon: <Users className="w-4 h-4" /> },
  { id: 'rbac-add-staff', label: 'Add Staff', section: 'Roles and Permissions', permission: 'rbac.create', icon: <UserCheck className="w-4 h-4" /> },
  { id: 'rbac-roles', label: 'Roles Management', section: 'Roles and Permissions', permission: 'rbac.view', icon: <KeyRound className="w-4 h-4" /> },
  { id: 'rbac-create-role', label: 'Create Role', section: 'Roles and Permissions', permission: 'rbac.create', icon: <Layers className="w-4 h-4" /> },
  { id: 'rbac-matrix', label: 'Permission Matrix', section: 'Roles and Permissions', permission: 'rbac.view', icon: <SlidersHorizontal className="w-4 h-4" /> },
  { id: 'rbac-activity', label: 'Staff Activity', section: 'Roles and Permissions', permission: 'rbac.view', icon: <Activity className="w-4 h-4" /> },
  { id: 'rbac-login-history', label: 'Login History', section: 'Roles and Permissions', permission: 'rbac.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'rbac-access-requests', label: 'Access Requests', section: 'Roles and Permissions', permission: 'dashboard.view', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'rbac-security-settings', label: 'Security Settings', section: 'Roles and Permissions', permission: 'rbac.manage_security', icon: <Settings className="w-4 h-4" /> },
  { id: 'rbac-role-history', label: 'Role Assignment History', section: 'Roles and Permissions', permission: 'rbac.view', icon: <FileSpreadsheet className="w-4 h-4" /> },
  { id: 'rbac-audit-logs', label: 'Permission Audit Logs', section: 'Roles and Permissions', permission: 'rbac.view', icon: <ShieldAlert className="w-4 h-4" /> },

  // Module 18: CMS Management (Placed immediately after Module 17: Roles and Permissions)
  { id: 'cms-dashboard', label: 'CMS Dashboard', section: 'CMS Management', permission: 'cms.view', icon: <FileText className="w-4 h-4" /> },
  { id: 'cms-about-us', label: 'About Us', section: 'CMS Management', permission: 'cms.view', icon: <Globe className="w-4 h-4" /> },
  { id: 'cms-contact-us', label: 'Contact Us', section: 'CMS Management', permission: 'cms.view', icon: <Send className="w-4 h-4" /> },
  { id: 'cms-faqs', label: 'FAQ Management', section: 'CMS Management', permission: 'cms.view', icon: <HelpCircle className="w-4 h-4" /> },
  { id: 'cms-terms', label: 'Terms and Conditions', section: 'CMS Management', permission: 'cms.view', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 'cms-privacy', label: 'Privacy Policy', section: 'CMS Management', permission: 'cms.view', icon: <ShieldCheck className="w-4 h-4" /> },
  { id: 'cms-refund-policy', label: 'Refund Policy', section: 'CMS Management', permission: 'cms.view', icon: <RotateCcw className="w-4 h-4" /> },
  { id: 'cms-cancellation-policy', label: 'Cancellation Policy', section: 'CMS Management', permission: 'cms.view', icon: <XCircle className="w-4 h-4" /> },
  { id: 'cms-customer-credit-info', label: 'Customer Credit Information', section: 'CMS Management', permission: 'cms.view', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'cms-retailer-terms', label: 'Retailer Terms', section: 'CMS Management', permission: 'cms.view', icon: <Store className="w-4 h-4" /> },
  { id: 'cms-wholesaler-terms', label: 'Wholesaler Terms', section: 'CMS Management', permission: 'cms.view', icon: <Warehouse className="w-4 h-4" /> },
  { id: 'cms-lender-disclosures', label: 'Lender Disclosures', section: 'CMS Management', permission: 'cms.view', icon: <Landmark className="w-4 h-4" /> },
  { id: 'cms-drafts', label: 'Drafts', section: 'CMS Management', permission: 'cms.view', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'cms-published', label: 'Published Content', section: 'CMS Management', permission: 'cms.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'cms-scheduled', label: 'Scheduled Publishing', section: 'CMS Management', permission: 'cms.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'cms-versions', label: 'Content Version History', section: 'CMS Management', permission: 'cms.view', icon: <Layers className="w-4 h-4" /> },
  { id: 'cms-media', label: 'Media Library', section: 'CMS Management', permission: 'cms.manage_media', icon: <Image className="w-4 h-4" /> },
  { id: 'cms-settings', label: 'CMS Settings', section: 'CMS Management', permission: 'cms.manage_settings', icon: <Settings className="w-4 h-4" /> },

  // Homepage Management (Customer B2C Dynamic Storefront Control Plane)
  { id: 'hm-dashboard', label: 'Homepage Dashboard', section: 'Homepage Management', permission: 'cms.view', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'hm-banners', label: 'Hero Banners', section: 'Homepage Management', permission: 'cms.view', icon: <Image className="w-4 h-4" /> },
  { id: 'hm-categories', label: 'Featured Categories', section: 'Homepage Management', permission: 'cms.view', icon: <FolderTree className="w-4 h-4" /> },
  { id: 'hm-brands', label: 'Featured Brands', section: 'Homepage Management', permission: 'cms.view', icon: <Award className="w-4 h-4" /> },
  { id: 'hm-featured', label: 'Featured Products', section: 'Homepage Management', permission: 'cms.view', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'hm-nearby-shops', label: 'Nearby Shops', section: 'Homepage Management', permission: 'cms.view', icon: <Store className="w-4 h-4" /> },
  { id: 'hm-best-sellers', label: 'Best Sellers', section: 'Homepage Management', permission: 'cms.view', icon: <TrendingUp className="w-4 h-4" /> },
  { id: 'hm-special-offers', label: 'Special Offers & Deals', section: 'Homepage Management', permission: 'cms.view', icon: <Percent className="w-4 h-4" /> },
  { id: 'hm-flash-sales', label: 'Flash Sales', section: 'Homepage Management', permission: 'cms.view', icon: <Zap className="w-4 h-4" /> },
  { id: 'hm-recommendations', label: 'Recommendations', section: 'Homepage Management', permission: 'cms.view', icon: <Boxes className="w-4 h-4" /> },
  { id: 'hm-visibility', label: 'Section Visibility & Rules', section: 'Homepage Management', permission: 'cms.view', icon: <SlidersHorizontal className="w-4 h-4" /> },
  { id: 'hm-layout', label: 'Layout & Section Order', section: 'Homepage Management', permission: 'cms.view', icon: <Layers className="w-4 h-4" /> },
  { id: 'hm-scheduling', label: 'Scheduling & Campaigns', section: 'Homepage Management', permission: 'cms.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'hm-preview', label: 'Live Preview & Publish', section: 'Homepage Management', permission: 'cms.view', icon: <Monitor className="w-4 h-4" /> },
  { id: 'hm-settings', label: 'Homepage Settings', section: 'Homepage Management', permission: 'cms.view', icon: <Settings className="w-4 h-4" /> },
  { id: 'hm-history', label: 'Publish & Activity History', section: 'Homepage Management', permission: 'cms.view', icon: <History className="w-4 h-4" /> },

  // Module 19: Legal and Agreement Management (Placed immediately after Module 18: CMS Management)
  { id: 'legal-dashboard', label: 'Legal Dashboard', section: 'Legal and Agreement Management', permission: 'agreements.view', icon: <Scale className="w-4 h-4" /> },
  { id: 'legal-retailer', label: 'Retailer Agreements', section: 'Legal and Agreement Management', permission: 'agreements.view', icon: <Store className="w-4 h-4" /> },
  { id: 'legal-wholesaler', label: 'Wholesaler Agreements', section: 'Legal and Agreement Management', permission: 'agreements.view', icon: <Warehouse className="w-4 h-4" /> },
  { id: 'legal-lender', label: 'Lender Agreements', section: 'Legal and Agreement Management', permission: 'agreements.view', icon: <Landmark className="w-4 h-4" /> },
  { id: 'legal-platform', label: 'Platform Agreements', section: 'Legal and Agreement Management', permission: 'agreements.view', icon: <Globe className="w-4 h-4" /> },
  { id: 'legal-commission', label: 'Commission Agreements', section: 'Legal and Agreement Management', permission: 'agreements.view', icon: <Percent className="w-4 h-4" /> },
  { id: 'legal-templates', label: 'Agreement Templates', section: 'Legal and Agreement Management', permission: 'agreements.view', icon: <FileText className="w-4 h-4" /> },
  { id: 'legal-signed', label: 'Signed Agreements', section: 'Legal and Agreement Management', permission: 'agreements.view', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 'legal-pending', label: 'Pending Agreements', section: 'Legal and Agreement Management', permission: 'agreements.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'legal-expiry', label: 'Agreement Expiry', section: 'Legal and Agreement Management', permission: 'agreements.view', icon: <AlertTriangle className="w-4 h-4" /> },
  { id: 'legal-versions', label: 'Agreement Version History', section: 'Legal and Agreement Management', permission: 'agreements.view', icon: <Layers className="w-4 h-4" /> },
  { id: 'legal-acceptances', label: 'Digital Acceptance Records', section: 'Legal and Agreement Management', permission: 'agreements.acceptance.view', icon: <ShieldCheck className="w-4 h-4" /> },
  { id: 'legal-audit-logs', label: 'Agreement Audit Logs', section: 'Legal and Agreement Management', permission: 'agreements.view', icon: <Activity className="w-4 h-4" /> },
  { id: 'legal-settings', label: 'Legal Settings', section: 'Legal and Agreement Management', permission: 'agreements.manage_settings', icon: <Settings className="w-4 h-4" /> },

  // 2-7. Ecosystem Participants & Verifications
  { id: 'business-buyers', label: 'Business Buyer Management', section: 'Participants & KYC', permission: 'businesses.manage', icon: <Building2 className="w-4 h-4" /> },
  { id: 'delivery-partners', label: 'Delivery Partner Management', section: 'Participants & KYC', permission: 'delivery.manage', icon: <Truck className="w-4 h-4" /> },
  { id: 'seller-verification', label: 'Seller Verification', section: 'Participants & KYC', permission: 'sellers.verify', icon: <ShieldCheck className="w-4 h-4" /> },

  // 8-11. Territory & Catalog
  { id: 'pincodes', label: 'Pincode Management', section: 'Territory & Catalog', permission: 'pincodes.manage', icon: <MapPin className="w-4 h-4" /> },
  { id: 'service-areas', label: 'Service Area Management', section: 'Territory & Catalog', permission: 'pincodes.manage', icon: <Navigation className="w-4 h-4" /> },
  { id: 'categories', label: 'Product Categories', section: 'Territory & Catalog', permission: 'categories.manage', icon: <Layers className="w-4 h-4" /> },
  { id: 'master-catalogue', label: 'Master Product Catalogue', section: 'Territory & Catalog', permission: 'categories.manage', icon: <Boxes className="w-4 h-4" /> },
  { id: 'catalogue-approvals', label: 'Product Approval Requests', section: 'Territory & Catalog', permission: 'products.moderate', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'product-moderation', label: 'Product Moderation', section: 'Territory & Catalog', permission: 'products.moderate', icon: <PackageCheck className="w-4 h-4" /> },

  // 12-15. Commerce Operations
  { id: 'purchase-orders', label: 'Purchase Orders', section: 'Orders & Trade', permission: 'orders.view', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 'rfqs', label: 'RFQ Management', section: 'Orders & Trade', permission: 'rfqs.view', icon: <ClipboardCheck className="w-4 h-4" /> },

  // 16-23. Payments, Settlements, Credit & Lenders
  { id: 'payments', label: 'Payment Management', section: 'Finance & Credit', permission: 'payments.view', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'refunds', label: 'Refund Management', section: 'Finance & Credit', permission: 'refunds.manage', icon: <RefreshCcw className="w-4 h-4" /> },
  { id: 'settlements', label: 'Settlement Management', section: 'Finance & Credit', permission: 'settlements.manage', icon: <Wallet className="w-4 h-4" /> },
  { id: 'shopkeeper-credit', label: 'Shopkeeper Credit Monitoring', section: 'Finance & Credit', permission: 'credit.monitor', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'supplier-credit', label: 'Supplier Credit Monitoring', section: 'Finance & Credit', permission: 'credit.monitor', icon: <ReceiptIndianRupee className="w-4 h-4" /> },
  { id: 'lender-management', label: 'Lender Management', section: 'Finance & Credit', permission: 'lenders.manage', icon: <Landmark className="w-4 h-4" /> },
  { id: 'lender-transactions', label: 'Lender Transactions', section: 'Finance & Credit', permission: 'lenders.view_restricted', icon: <Coins className="w-4 h-4" /> },
  { id: 'credit-analytics', label: 'Credit Analytics', section: 'Finance & Credit', permission: 'credit.monitor', icon: <Scale className="w-4 h-4" /> },

  // 24-30. Revenue, Growth & Reports
  { id: 'coupons', label: 'Coupons & Promotions', section: 'Revenue & Growth', permission: 'promotions.manage', icon: <Tag className="w-4 h-4" /> },
  { id: 'memberships', label: 'Membership Plans', section: 'Revenue & Growth', permission: 'memberships.manage', icon: <Award className="w-4 h-4" /> },
  { id: 'commissions', label: 'Commission Management', section: 'Revenue & Growth', permission: 'commissions.manage', icon: <Percent className="w-4 h-4" /> },
  { id: 'subscriptions', label: 'Subscription Management', section: 'Revenue & Growth', permission: 'subscriptions.manage', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'advertising', label: 'Advertising Management', section: 'Revenue & Growth', permission: 'advertising.manage', icon: <Megaphone className="w-4 h-4" /> },
  { id: 'reviews-complaints', label: 'Reviews & Complaints', section: 'Revenue & Growth', permission: 'reviews.manage', icon: <MessageSquareWarning className="w-4 h-4" /> },
  { id: 'reports-analytics', label: 'Reports & Analytics', section: 'Revenue & Growth', permission: 'reports.view', icon: <BarChart3 className="w-4 h-4" /> },

  // 31-37. Governance, Notifications & System
  { id: 'cms', label: 'CMS Management', section: 'Governance & System', permission: 'cms.manage', icon: <FileText className="w-4 h-4" /> },
  { id: 'faqs', label: 'FAQ Management', section: 'Governance & System', permission: 'cms.manage', icon: <HelpCircle className="w-4 h-4" /> },
  { id: 'policies', label: 'Policy Management', section: 'Governance & System', permission: 'cms.manage', icon: <ShieldAlert className="w-4 h-4" /> },
  { id: 'staff-roles', label: 'Staff & Role Management', section: 'Governance & System', permission: 'staff.manage', icon: <KeyRound className="w-4 h-4" /> },
  { id: 'audit-logs', label: 'Audit Logs', section: 'Governance & System', permission: 'audit.view', icon: <Activity className="w-4 h-4" /> },
  { id: 'settings', label: 'System Settings', section: 'Governance & System', permission: 'settings.manage', icon: <Settings className="w-4 h-4" /> },
  { id: 'notifications', label: 'Notification Management', section: 'Governance & System', permission: 'notifications.manage', icon: <Bell className="w-4 h-4" /> },

  // Module 21: Support and Dispute Management (Placed immediately after Notification Management)
  { id: 'sup-dashboard', label: 'Support Dashboard', section: 'Support and Dispute Management', permission: 'support.view', icon: <Headphones className="w-4 h-4" /> },
  { id: 'sup-customer', label: 'Customer Tickets', section: 'Support and Dispute Management', permission: 'support.view', icon: <Users className="w-4 h-4" /> },
  { id: 'sup-retailer', label: 'Retailer Tickets', section: 'Support and Dispute Management', permission: 'support.view', icon: <Store className="w-4 h-4" /> },
  { id: 'sup-wholesaler', label: 'Wholesaler Tickets', section: 'Support and Dispute Management', permission: 'support.view', icon: <Warehouse className="w-4 h-4" /> },
  { id: 'sup-dispute-payment', label: 'Payment Disputes', section: 'Support and Dispute Management', permission: 'disputes.view', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'sup-dispute-credit', label: 'Credit Disputes', section: 'Support and Dispute Management', permission: 'disputes.view', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'sup-dispute-order', label: 'Order Disputes', section: 'Support and Dispute Management', permission: 'disputes.view', icon: <ShoppingBag className="w-4 h-4" /> },
  { id: 'sup-dispute-refund', label: 'Refund Disputes', section: 'Support and Dispute Management', permission: 'disputes.view', icon: <RefreshCcw className="w-4 h-4" /> },
  { id: 'sup-all', label: 'All Tickets', section: 'Support and Dispute Management', permission: 'support.view', icon: <Inbox className="w-4 h-4" /> },
  { id: 'sup-mine', label: 'Assigned to Me', section: 'Support and Dispute Management', permission: 'support.view', icon: <UserCheck className="w-4 h-4" /> },
  { id: 'sup-unassigned', label: 'Unassigned Tickets', section: 'Support and Dispute Management', permission: 'support.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'sup-pending', label: 'Pending Tickets', section: 'Support and Dispute Management', permission: 'support.view', icon: <Clock className="w-4 h-4" /> },
  { id: 'sup-in-progress', label: 'In Progress', section: 'Support and Dispute Management', permission: 'support.view', icon: <Activity className="w-4 h-4" /> },
  { id: 'sup-escalated', label: 'Escalated Tickets', section: 'Support and Dispute Management', permission: 'support.view', icon: <AlertTriangle className="w-4 h-4" /> },
  { id: 'sup-resolved', label: 'Resolved Tickets', section: 'Support and Dispute Management', permission: 'support.view', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'sup-closed', label: 'Closed Tickets', section: 'Support and Dispute Management', permission: 'support.view', icon: <XCircle className="w-4 h-4" /> },
  { id: 'sup-categories', label: 'Ticket Categories', section: 'Support and Dispute Management', permission: 'support.view', icon: <FolderTree className="w-4 h-4" /> },
  { id: 'sup-assignment', label: 'Staff Assignment', section: 'Support and Dispute Management', permission: 'support.assign', icon: <Users className="w-4 h-4" /> },
  { id: 'sup-sla', label: 'SLA and Escalation Management', section: 'Support and Dispute Management', permission: 'support.manage_sla', icon: <ShieldAlert className="w-4 h-4" /> },
  { id: 'sup-reports', label: 'Support Reports', section: 'Support and Dispute Management', permission: 'support.view', icon: <BarChart3 className="w-4 h-4" /> },
  { id: 'sup-audit-logs', label: 'Dispute Audit Logs', section: 'Support and Dispute Management', permission: 'support.view', icon: <FileText className="w-4 h-4" /> },
  { id: 'sup-settings', label: 'Support Settings', section: 'Support and Dispute Management', permission: 'support.manage_sla', icon: <Settings className="w-4 h-4" /> },

  // Module 22: System Settings (Placed immediately after Module 21: Support and Dispute Management)
  { id: 'sys-profile', label: 'Admin Profile', section: 'System Settings', permission: 'dashboard.view', icon: <UserCheck className="w-4 h-4" /> },
  { id: 'sys-general', label: 'General Settings', section: 'System Settings', permission: 'settings.manage', icon: <Settings className="w-4 h-4" /> },
  { id: 'sys-branding', label: 'Branding', section: 'System Settings', permission: 'settings.manage', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'sys-currency', label: 'Currency', section: 'System Settings', permission: 'settings.manage', icon: <Coins className="w-4 h-4" /> },
  { id: 'sys-tax', label: 'Tax', section: 'System Settings', permission: 'settings.manage', icon: <Percent className="w-4 h-4" /> },
  { id: 'sys-payment-gateways', label: 'Payment Gateways', section: 'System Settings', permission: 'settings.manage', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'sys-api-integrations', label: 'API Integrations', section: 'System Settings', permission: 'settings.manage', icon: <Zap className="w-4 h-4" /> },
  { id: 'sys-pincodes', label: 'PIN Codes', section: 'System Settings', permission: 'pincodes.manage', icon: <MapPin className="w-4 h-4" /> },
  { id: 'sys-cities', label: 'Cities', section: 'System Settings', permission: 'pincodes.manage', icon: <Building2 className="w-4 h-4" /> },
  { id: 'sys-security', label: 'Security', section: 'System Settings', permission: 'settings.manage', icon: <ShieldCheck className="w-4 h-4" /> },
  { id: 'sys-audit-logs', label: 'Audit Logs', section: 'System Settings', permission: 'audit.view', icon: <Activity className="w-4 h-4" /> },
  { id: 'sys-backup', label: 'Backup Settings', section: 'System Settings', permission: 'settings.manage', icon: <Layers className="w-4 h-4" /> },
  { id: 'sys-notifications', label: 'Notification Settings', section: 'System Settings', permission: 'settings.manage', icon: <Bell className="w-4 h-4" /> },
];

export function hasAdminPermission(
  user: { activeRole?: string; roles?: string[]; adminPermissions?: string[]; adminDeniedPermissions?: string[] } | null,
  permission?: string
): boolean {
  return hasPermission(user as any, permission);
}

const SECTION_ICON_MAP: Record<string, React.ReactNode> = {
  'Core Command': <LayoutDashboard className="w-4 h-4" />,
  'Location Management': <MapPin className="w-4 h-4" />,
  'Category and Master Catalogue': <Layers className="w-4 h-4" />,
  'Customer Management': <Users className="w-4 h-4" />,
  'Retailer Management': <Store className="w-4 h-4" />,
  'Wholesaler Management': <Warehouse className="w-4 h-4" />,
  'B2C Order Management': <ShoppingBag className="w-4 h-4" />,
  'B2B Order Management': <FileSpreadsheet className="w-4 h-4" />,
  'Customer Promotions': <Sparkles className="w-4 h-4" />,
  'Retailer / Wholesaler Promotions': <Tag className="w-4 h-4" />,
  'Commission Management': <Coins className="w-4 h-4" />,
  'Finance Management': <Landmark className="w-4 h-4" />,
  'Credit Management': <CreditCard className="w-4 h-4" />,
  'Lender Management': <Building2 className="w-4 h-4" />,
  'Reports and Analytics': <BarChart3 className="w-4 h-4" />,
  'Roles and Permissions': <ShieldCheck className="w-4 h-4" />,
  'CMS Management': <FileText className="w-4 h-4" />,
  'Homepage Management': <Monitor className="w-4 h-4" />,
  'Legal and Agreement Management': <Scale className="w-4 h-4" />,
  'Participants & KYC': <ShieldCheck className="w-4 h-4" />,
  'Territory & Catalog': <Boxes className="w-4 h-4" />,
  'Orders & Trade': <FileCheck2 className="w-4 h-4" />,
  'Finance & Credit': <Wallet className="w-4 h-4" />,
  'Revenue & Growth': <TrendingUp className="w-4 h-4" />,
  'Governance & System': <KeyRound className="w-4 h-4" />,
  'Support and Dispute Management': <Headphones className="w-4 h-4" />,
  'System Settings': <Settings className="w-4 h-4" />,
};

function hasCountBadge(id: string): boolean {
  return (
    id.startsWith('b2c-orders-') ||
    id.startsWith('b2b-orders-') ||
    id.startsWith('cust-promo-') ||
    id.startsWith('b2b-promo-') ||
    id.startsWith('comm-') ||
    id.startsWith('fin-') ||
    id.startsWith('cred-') ||
    id.startsWith('lnd-') ||
    id.startsWith('rep-') ||
    id.startsWith('rbac-') ||
    id.startsWith('cms-') ||
    id.startsWith('legal-') ||
    id.startsWith('sup-')
  );
}

function AdminLiveNotifCluster() {
  const user = useAppStore((s) => s.user);
  const { t, isHindi } = useLanguage();
  const queryClient = useQueryClient();
  const { status: wsStatus, recentEvents } = useRealtimeEvents();
  const [notifOpen, setNotifOpen] = useState(false);

  const notifsQ = useQuery({
    queryKey: ['notifications-inbox'],
    queryFn: async () => (await api.get('/notifications')).data.data,
    enabled: Boolean(user),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    refetchInterval: 60_000,
  });

  const unreadCount = (notifsQ.data?.unreadCount as number) ?? 0;
  const notifs = ((notifsQ.data?.items as { _id: string; title: string; body: string; isRead: boolean; createdAt: string }[]) || []).slice(0, 8);

  const markAllRead = async () => {
    await api.post('/notifications/read-all');
    queryClient.invalidateQueries({ queryKey: ['notifications-inbox'] });
  };

  return (
    <div className="flex items-center gap-2.5 relative">
      <LanguageSwitcher />
      <div
        className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${wsStatus === 'connected'
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
          : 'bg-amber-50 text-amber-700 border-amber-200'
          }`}
        title={`Real-time domain event stream: ${wsStatus}. Recent events: ${recentEvents.length}`}
      >
        {wsStatus === 'connected' && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />}
        {wsStatus === 'connected' ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
        <span>{wsStatus === 'connected' ? (isHindi ? 'लाइव इवेंट्स' : 'Live Events') : isHindi ? 'कनेक्ट हो रहा है' : 'Connecting'}</span>
      </div>

      <div className="hidden md:flex items-center gap-2 pl-2 pr-3 py-1 rounded-full bg-slate-50 border border-slate-200">
        <span className="w-6 h-6 rounded-full bg-blue-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
          {(user?.fullName || 'A').slice(0, 1).toUpperCase()}
        </span>
        <span className="text-xs font-bold text-slate-800 whitespace-nowrap">
          {user?.fullName || t('common:roles.admin')}
        </span>
      </div>

      <button
        onClick={() => setNotifOpen((o) => !o)}
        className="relative p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700"
        aria-label={isHindi ? 'सूचना केंद्र' : 'Notification center'}
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 px-1.5 min-w-[18px] h-[18px] rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
            {unreadCount}
          </span>
        )}
      </button>

      {notifOpen && (
        <div className="absolute right-0 top-12 w-80 sm:w-96 bg-white rounded-2xl border border-slate-200 shadow-xl p-3 z-50">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
              {isHindi ? 'सूचना केंद्र' : 'Notification Center'}
            </span>
            <div className="flex items-center gap-2">
              <button onClick={markAllRead} className="text-[11px] font-semibold text-blue-600 hover:underline">
                {t('common:actions.markAllRead')}
              </button>
              <button onClick={() => setNotifOpen(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {recentEvents.slice(0, 3).map((ev, i) => (
              <div key={`${ev.eventId || i}`} className="py-2 bg-blue-50/40 px-2 rounded-lg my-1">
                <p className="text-xs font-bold text-blue-800">{ev.eventType}</p>
                <p className="text-[11px] text-slate-600">
                  {ev.aggregateType} #{ev.aggregateId}
                </p>
              </div>
            ))}
            {notifs.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                {isHindi ? 'अभी कोई सूचना नहीं है।' : 'No notifications yet.'}
              </p>
            ) : (
              notifs.map((n) => (
                <div key={n._id} className={`py-2.5 px-1 ${!n.isRead ? 'bg-slate-50' : ''}`}>
                  <p className="text-xs font-semibold text-slate-900">{n.title}</p>
                  <p className="text-[11px] text-slate-600 mt-0.5">{n.body}</p>
                  <p className="text-[10px] text-slate-400 mt-1">{formatDateIST(n.createdAt)}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminLayout({
  activeTab,
  onTabChange,
  detailBreadcrumb,
  children,
}: {
  activeTab: string;
  onTabChange: (id: string) => void;
  detailBreadcrumb?: string;
  children: React.ReactNode;
}) {
  const user = useAppStore((s) => s.user);
  const logout = useAppStore((s) => s.logout);
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [navSearch, setNavSearch] = useState('');

  const b2cOrderCountsQ = useQuery({
    queryKey: ['admin-b2c-orders-sidebar-counts'],
    enabled: hasAdminPermission(user, 'orders.view'),
    queryFn: async () => ((await api.get('/admin/b2c-orders/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const b2bOrderCountsQ = useQuery({
    queryKey: ['admin-b2b-orders-sidebar-counts'],
    enabled: hasAdminPermission(user, 'b2b_orders.view'),
    queryFn: async () => ((await api.get('/admin/b2b-orders/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const promoCountsQ = useQuery({
    queryKey: ['admin-promo-sidebar-counts'],
    enabled: hasAdminPermission(user, 'promotions.view'),
    queryFn: async () => ((await api.get('/admin/customer-promotions/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const b2bPromoCountsQ = useQuery({
    queryKey: ['admin-b2b-promo-sidebar-counts'],
    enabled: hasAdminPermission(user, 'b2b_promotions.view'),
    queryFn: async () => ((await api.get('/admin/b2b-promotions/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const commCountsQ = useQuery({
    queryKey: ['admin-comm-sidebar-counts'],
    enabled: hasAdminPermission(user, 'commissions.view'),
    queryFn: async () => ((await api.get('/admin/commission-management/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const finCountsQ = useQuery({
    queryKey: ['admin-fin-sidebar-counts'],
    enabled: hasAdminPermission(user, 'finance.view'),
    queryFn: async () => ((await api.get('/admin/finance-management/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const credCountsQ = useQuery({
    queryKey: ['admin-cred-sidebar-counts'],
    enabled: hasAdminPermission(user, 'credit.view'),
    queryFn: async () => ((await api.get('/admin/credit-management/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const lndCountsQ = useQuery({
    queryKey: ['admin-lnd-sidebar-counts'],
    enabled: hasAdminPermission(user, 'lenders.view'),
    queryFn: async () => ((await api.get('/admin/lender-management/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const repCountsQ = useQuery({
    queryKey: ['admin-rep-sidebar-counts'],
    enabled: hasAdminPermission(user, 'reports.view'),
    queryFn: async () => ((await api.get('/admin/reports-management/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const rbacCountsQ = useQuery({
    queryKey: ['admin-rbac-sidebar-counts'],
    enabled: hasAdminPermission(user, 'rbac.view'),
    queryFn: async () => ((await api.get('/admin/rbac-management/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const cmsCountsQ = useQuery({
    queryKey: ['admin-cms-sidebar-counts'],
    enabled: hasAdminPermission(user, 'cms.view'),
    queryFn: async () => ((await api.get('/admin/cms-management/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const legalCountsQ = useQuery({
    queryKey: ['admin-legal-sidebar-counts'],
    enabled: hasAdminPermission(user, 'agreements.view'),
    queryFn: async () => ((await api.get('/admin/legal-management/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const supCountsQ = useQuery({
    queryKey: ['admin-sup-sidebar-counts'],
    enabled: hasAdminPermission(user, 'support.view'),
    queryFn: async () => ((await api.get('/admin/support-management/sidebar-counts')).data.data || {}) as Record<string, number>,
    staleTime: 15000,
  });
  const b2cOrderCounts = { ...(b2cOrderCountsQ.data || {}), ...(b2bOrderCountsQ.data || {}), ...(promoCountsQ.data || {}), ...(b2bPromoCountsQ.data || {}), ...(commCountsQ.data || {}), ...(finCountsQ.data || {}), ...(credCountsQ.data || {}), ...(lndCountsQ.data || {}), ...(repCountsQ.data || {}), ...(rbacCountsQ.data || {}), ...(cmsCountsQ.data || {}), ...(legalCountsQ.data || {}), ...(supCountsQ.data || {}) };

  const allPermittedModules = useMemo(() => {
    return ADMIN_37_MODULES.filter((m) => hasAdminPermission(user, m.permission)).map((m) => ({
      ...m,
      translatedLabel: t(`admin:modules.${m.id}`, { defaultValue: m.label }),
      translatedSection: t(`admin:sections.${m.section}`, { defaultValue: m.section }),
    }));
  }, [user, t]);

  const isSearchingNav = navSearch.trim().length > 0;

  const filteredModules = useMemo(() => {
    if (!isSearchingNav) return allPermittedModules;
    const q = navSearch.trim().toLowerCase();
    return allPermittedModules.filter(
      (m) =>
        m.translatedLabel.toLowerCase().includes(q) ||
        m.label.toLowerCase().includes(q) ||
        m.translatedSection.toLowerCase().includes(q) ||
        m.section.toLowerCase().includes(q)
    );
  }, [allPermittedModules, isSearchingNav, navSearch]);

  const sections = useMemo(() => {
    const map = new Map<
      string,
      { sectionKey: string; translatedSection: string; items: typeof filteredModules }
    >();
    for (const item of filteredModules) {
      let grp = map.get(item.section);
      if (!grp) {
        grp = { sectionKey: item.section, translatedSection: item.translatedSection, items: [] };
        map.set(item.section, grp);
      }
      grp.items.push(item);
    }
    return Array.from(map.values());
  }, [filteredModules]);

  const activeModule = useMemo(
    () => allPermittedModules.find((m) => m.id === activeTab) || allPermittedModules[0],
    [allPermittedModules, activeTab]
  );

  const overviewModule = useMemo(
    () => allPermittedModules.find((m) => m.id === 'overview'),
    [allPermittedModules]
  );

  // Default state: all submenu groups collapsed on initial load (/admin or overview).
  // When directly opening or navigating to a specific submenu route, auto-expand ONLY its parent section.
  const [expandedSection, setExpandedSection] = useState<string | null>(() => {
    if (activeTab && activeTab !== 'overview') {
      const target = ADMIN_37_MODULES.find((m) => m.id === activeTab);
      if (target && target.section !== 'Core Command') return target.section;
    }
    return null;
  });

  const lastSyncedTabRef = useRef<string>(activeTab);
  useEffect(() => {
    if (lastSyncedTabRef.current === activeTab) return;
    lastSyncedTabRef.current = activeTab;
    if (activeTab === 'overview') {
      setExpandedSection(null);
      return;
    }
    const target = allPermittedModules.find((m) => m.id === activeTab);
    if (target) {
      setExpandedSection(target.section);
    }
  }, [activeTab, allPermittedModules]);

  const toggleSection = (sectionKey: string) => {
    setExpandedSection((prev) => (prev === sectionKey ? null : sectionKey));
  };

  const handleLogout = async () => {
    try {
      const refreshToken = useAppStore.getState().refreshToken;
      await api.post('/auth/logout', refreshToken ? { refreshToken } : {});
    } catch {
      // ignore
    }
    logout();
    navigate('/admin/login');
  };

  const handleNavigateModule = (moduleId: string, closeMobileDrawer = false) => {
    onTabChange(moduleId);
    if (closeMobileDrawer) setMobileOpen(false);
  };

  const renderAccordionNavigation = (isMobileDrawer = false) => {
    const isRailCollapsed = !isMobileDrawer && sidebarCollapsed;

    if (isRailCollapsed) {
      return (
        <div className="space-y-1.5">
          {overviewModule && (
            <button
              type="button"
              onClick={() => handleNavigateModule(overviewModule.id)}
              title={overviewModule.translatedLabel}
              aria-label={overviewModule.translatedLabel}
              className={`w-full flex items-center justify-center p-2.5 rounded-xl transition-all ${
                activeTab === overviewModule.id
                  ? 'bg-white text-blue-700 shadow-md'
                  : 'text-blue-100 hover:bg-white/15 hover:text-white'
              }`}
            >
              {overviewModule.icon}
            </button>
          )}
          {sections.map(({ sectionKey, translatedSection, items }) => {
            const hasActiveChild = items.some((it) => it.id === activeTab);
            const secIcon = SECTION_ICON_MAP[sectionKey] || items[0]?.icon;
            return (
              <button
                key={sectionKey}
                type="button"
                title={translatedSection}
                aria-label={translatedSection}
                onClick={() => {
                  setSidebarCollapsed(false);
                  setExpandedSection(sectionKey);
                }}
                className={`w-full flex items-center justify-center p-2.5 rounded-xl transition-all ${
                  hasActiveChild
                    ? 'bg-white/25 text-white ring-1 ring-amber-300/70 shadow-sm'
                    : 'text-blue-100/90 hover:bg-white/15 hover:text-white'
                }`}
              >
                {secIcon}
              </button>
            );
          })}
        </div>
      );
    }

    return (
      <div className="space-y-2">
        {/* Pinned Quick-Access Dashboard Overview entry (keeps Overview 1-click accessible even when all groups are collapsed) */}
        {overviewModule && !isSearchingNav && (
          <button
            type="button"
            onClick={() => {
              setExpandedSection(null);
              handleNavigateModule(overviewModule.id, isMobileDrawer);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs transition-all duration-200 text-left ${
              activeTab === overviewModule.id
                ? 'bg-gradient-to-r from-white via-white to-blue-50 text-blue-700 shadow-md shadow-blue-950/20 font-bold border-l-2 border-[#F8CB46]'
                : 'bg-white/10 text-white hover:bg-white/15 font-semibold border border-white/10'
            }`}
          >
            <span className="shrink-0">{overviewModule.icon}</span>
            <span className="truncate flex-1">{overviewModule.translatedLabel}</span>
          </button>
        )}

        {sections.length === 0 ? (
          <div className="px-3 py-5 text-center text-xs text-blue-200/80 bg-white/5 rounded-xl border border-white/10">
            {isHindi ? 'कोई मिलान मॉड्यूल नहीं मिला।' : 'No matching modules found.'}
          </div>
        ) : (
          <div className="space-y-1">
            {sections.map(({ sectionKey, translatedSection, items }) => {
              const hasActiveChild = items.some((it) => it.id === activeTab);
              const isExpanded = isSearchingNav || expandedSection === sectionKey;
              const panelId = `admin-nav-${isMobileDrawer ? 'mob' : 'desk'}-${sectionKey
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')}`;
              const sectionIcon = SECTION_ICON_MAP[sectionKey] || items[0]?.icon;

              return (
                <div
                  key={sectionKey}
                  data-admin-section={sectionKey}
                  className={`rounded-xl transition-colors ${
                    isExpanded
                      ? 'bg-white/[0.06] border border-white/10 pb-1.5'
                      : 'border border-transparent'
                  }`}
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-controls={panelId}
                    onClick={() => toggleSection(sectionKey)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2.5 rounded-xl text-left transition-all duration-150 ${
                      isExpanded || hasActiveChild
                        ? 'bg-white/15 text-white font-bold'
                        : 'text-blue-100/90 hover:bg-white/10 hover:text-white font-semibold'
                    }`}
                  >
                    <span
                      className={`shrink-0 ${
                        hasActiveChild ? 'text-[#F8CB46]' : isExpanded ? 'text-white' : 'text-blue-200'
                      }`}
                    >
                      {sectionIcon}
                    </span>
                    <span className="flex-1 min-w-0 truncate text-xs tracking-tight">
                      {translatedSection}
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {hasActiveChild && !isExpanded && (
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[#F8CB46]"
                          title={isHindi ? 'सक्रिय अनुभाग' : 'Active section'}
                        />
                      )}
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-white/10 text-blue-100 tabular-nums">
                        {items.length}
                      </span>
                      <ChevronRight
                        className={`w-3.5 h-3.5 text-blue-200 transition-transform duration-200 ${
                          isExpanded ? 'rotate-90 text-white' : ''
                        }`}
                      />
                    </span>
                  </button>

                  <div
                    id={panelId}
                    aria-hidden={!isExpanded}
                    className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                      isExpanded ? 'grid-rows-[1fr] opacity-100 mt-1' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="pl-2.5 ml-3 pr-1.5 border-l border-white/15 space-y-0.5">
                        {items.map((item) => {
                          const active = activeTab === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              tabIndex={isExpanded ? 0 : -1}
                              onClick={() => handleNavigateModule(item.id, isMobileDrawer)}
                              title={item.translatedLabel}
                              className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs transition-all duration-150 text-left ${
                                active
                                  ? 'bg-gradient-to-r from-white via-white to-blue-50 text-blue-700 shadow-md shadow-blue-950/20 font-bold border-l-2 border-[#F8CB46]'
                                  : 'text-blue-50/90 hover:bg-white/15 hover:text-white font-medium'
                              }`}
                            >
                              <span className="shrink-0">{item.icon}</span>
                              <span className="truncate flex-1">{item.translatedLabel}</span>
                              {hasCountBadge(item.id) && typeof b2cOrderCounts[item.id] === 'number' && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 tabular-nums ${
                                    active ? 'bg-blue-100 text-blue-700' : 'bg-white/15 text-blue-100'
                                  }`}
                                >
                                  {b2cOrderCounts[item.id]}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen rh-admin-canvas-bg flex text-slate-900">
      {/* Desktop Collapsible Royal-Blue Enterprise Sidebar */}
      <aside
        data-rh-glow="sidebar"
        className={`hidden lg:flex flex-col lg:sticky lg:top-0 lg:h-screen lg:max-h-screen lg:self-start overflow-hidden rh-sidebar-blue-fade text-white border-r border-blue-900/30 shrink-0 transition-all duration-200 shadow-xl shadow-blue-950/15 ${sidebarCollapsed ? 'w-20' : 'w-72'
          }`}
      >
        <div className="h-16 px-3.5 border-b border-white/15 flex items-center justify-between gap-2 shrink-0">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="bg-white rounded-xl px-2.5 py-1 shadow-sm shrink-0 flex items-center">
                <img src="/images/rashanhub-logo.png" alt="RashanHub" className="h-7 w-auto object-contain" />
              </div>
              <div className="min-w-0 leading-tight">
                <p className="font-extrabold text-xs text-white tracking-tight truncate">{t('admin:brand.title')}</p>
                <p className="text-[10px] uppercase tracking-wider text-blue-200 font-semibold truncate">{t('admin:brand.subtitle')}</p>
              </div>
            </div>
          )}
          <button
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="p-2 rounded-lg text-blue-100 hover:bg-white/15 hover:text-white shrink-0"
            title={
              sidebarCollapsed
                ? isHindi
                  ? 'साइडबार बड़ा करें'
                  : 'Expand sidebar'
                : isHindi
                  ? 'साइडबार संक्षिप्त करें'
                  : 'Collapse sidebar'
            }
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        {!sidebarCollapsed && (
          <div className="p-3 border-b border-white/15 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-blue-200 absolute left-3 top-2.5 pointer-events-none" />
              <input
                type="text"
                value={navSearch}
                onChange={(e) => setNavSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && navSearch) {
                    e.preventDefault();
                    setNavSearch('');
                  } else if (e.key === 'Enter' && isSearchingNav && filteredModules[0]) {
                    e.preventDefault();
                    handleNavigateModule(filteredModules[0].id);
                  }
                }}
                aria-label={t('admin:brand.searchPlaceholder')}
                placeholder={t('admin:brand.searchPlaceholder')}
                className="w-full bg-white/10 border border-white/20 rounded-xl pl-8 pr-8 py-1.5 text-xs text-white placeholder:text-blue-200 focus:outline-none focus:border-white/50 focus:bg-white/20"
              />
              {navSearch && (
                <button
                  type="button"
                  onClick={() => setNavSearch('')}
                  aria-label={isHindi ? 'खोज साफ़ करें' : 'Clear search'}
                  className="absolute right-2.5 top-2 text-blue-200 hover:text-white p-0.5 rounded"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        <nav
          aria-label={isHindi ? 'एडमिन नेविगेशन' : 'Admin navigation'}
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-2.5 py-3 admin-sidebar-scroll"
        >
          {renderAccordionNavigation(false)}
        </nav>

        <div className="p-3 border-t border-white/15 text-xs space-y-2 bg-blue-950/25 shrink-0">
          {!sidebarCollapsed && (
            <div className="px-2.5 py-2 rounded-xl bg-white/10 border border-white/15">
              <p className="font-bold text-white truncate">{user?.fullName}</p>
              <p className="text-[11px] text-amber-300 uppercase font-bold">
                {translateRole(user?.adminStaffRole || user?.activeRole || 'admin', t)}
              </p>
            </div>
          )}
          <div className="flex items-center gap-2">
            {!sidebarCollapsed && (
              <Link
                to="/marketplace"
                className="flex-1 text-center py-1.5 px-2 rounded-xl bg-white/15 border border-white/20 hover:bg-white/25 text-white font-semibold text-[11px]"
              >
                {isHindi ? 'स्टोरफ्रंट ↗' : 'Marketplace ↗'}
              </Link>
            )}
            <button
              onClick={handleLogout}
              className="flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-xl bg-rose-500/25 border border-rose-300/30 hover:bg-rose-500/40 text-white font-semibold text-[11px] w-full"
            >
              <LogOut className="w-3.5 h-3.5" />
              {!sidebarCollapsed && t('common:nav.logout')}
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs" onClick={() => setMobileOpen(false)} />
          <div className="relative w-72 max-w-[85vw] rh-sidebar-blue-fade text-white h-full flex flex-col z-10 shadow-2xl overflow-hidden">
            <div className="h-14 px-4 border-b border-white/15 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="bg-white rounded-lg px-2 py-0.5 shrink-0 flex items-center">
                  <img src="/images/rashanhub-logo.png" alt="RashanHub" className="h-5 w-auto object-contain" />
                </div>
                <span className="font-bold text-sm text-white truncate">{t('admin:brand.title')}</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label={isHindi ? 'मेनू बंद करें' : 'Close menu'}
                className="p-1.5 text-blue-100 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 border-b border-white/15 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-blue-200 absolute left-3 top-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={navSearch}
                  onChange={(e) => setNavSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && navSearch) {
                      e.preventDefault();
                      setNavSearch('');
                    } else if (e.key === 'Enter' && isSearchingNav && filteredModules[0]) {
                      e.preventDefault();
                      handleNavigateModule(filteredModules[0].id, true);
                    }
                  }}
                  aria-label={t('admin:brand.searchPlaceholder')}
                  placeholder={t('admin:brand.searchPlaceholder')}
                  className="w-full bg-white/10 border border-white/20 rounded-xl pl-8 pr-8 py-1.5 text-xs text-white placeholder:text-blue-200 focus:outline-none focus:border-white/50 focus:bg-white/20"
                />
                {navSearch && (
                  <button
                    type="button"
                    onClick={() => setNavSearch('')}
                    aria-label={isHindi ? 'खोज साफ़ करें' : 'Clear search'}
                    className="absolute right-2.5 top-2 text-blue-200 hover:text-white p-0.5 rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <nav
              aria-label={isHindi ? 'मोबाइल एडमिन नेविगेशन' : 'Mobile admin navigation'}
              className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-3 admin-sidebar-scroll"
            >
              {renderAccordionNavigation(true)}
            </nav>
          </div>
        </div>
      )}

      {/* Main Enterprise Canvas */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 rh-topbar-fade border-b border-blue-100/90 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30 shadow-[0_1px_10px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => setMobileOpen(true)} className="lg:hidden p-2 rounded-lg border border-slate-200">
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
                  {activeModule?.translatedLabel || t('admin:brand.title')}
                </h1>
                {activeModule?.translatedSection && (
                  <span className="hidden sm:inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-100">
                    {activeModule.translatedSection}
                  </span>
                )}
              </div>
              <div className="hidden sm:flex items-center gap-1 text-[11px] text-slate-500">
                <button type="button" onClick={() => onTabChange('overview')} className="hover:text-blue-600 font-semibold">
                  {isHindi ? 'सुपर एडमिन' : 'Admin'}
                </button>
                {activeModule?.translatedSection && (
                  <>
                    <ChevronRight className="w-3 h-3 text-slate-400" />
                    <span>{activeModule.translatedSection}</span>
                  </>
                )}
                <ChevronRight className="w-3 h-3 text-slate-400" />
                <span className="font-semibold text-slate-700">{activeModule?.translatedLabel}</span>
                {detailBreadcrumb && (
                  <>
                    <ChevronRight className="w-3 h-3 text-slate-400" />
                    <span className="font-bold text-blue-700">{detailBreadcrumb}</span>
                  </>
                )}
                <span className="ml-1 text-slate-400">• {t('admin:brand.permittedCount', { count: allPermittedModules.length })}</span>
              </div>
            </div>
          </div>

          <AdminLiveNotifCluster />
        </header>

        <main className="flex-1 p-4 sm:p-6 overflow-x-hidden admin-canvas">{children}</main>
      </div>
    </div>
  );
}
