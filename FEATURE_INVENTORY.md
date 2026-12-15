# FEATURE_INVENTORY.md

## 1. Existing Project Audit Summary

**Audit Timestamp:** 2026-12-14  
**Workspace Path:** `c:\Users\Sonuu\Desktop\b2c`  
**Audit Method:** Full recursive directory inspection (`Get-ChildItem -Force -Recurse`) and environment tool verification.

### Findings
- The workspace `c:\Users\Sonuu\Desktop\b2c` was **completely empty** at the start of this session (no pre-existing source code to overwrite or lose).
- Host runtime verified: Node.js `v24.16.0`, npm `11.13.0`, Git `2.44.0.windows.1`, Docker CLI `28.4.0`, MongoDB Server (`127.0.0.1:27017`).

---

## 2. Master Feature Inventory & Implementation Status

Status Legend: `[x]` Implemented & Verified | `[~]` Sandbox/Mock Adapter (Credentials Not Provided)

### Module A: Public Website & Blinkit-Inspired Discovery
- [x] A1. Announcement bar, Brand Logo (`KiranaSetu` — "Retail bhi. Wholesale bhi. Credit bhi."), Location & Pincode/GPS selector (`Navbar.tsx`)
- [x] A2. Intelligent search bar with autocomplete, suggestions, recent searches (`/api/products/autocomplete`, `Navbar.tsx`)
- [x] A3. Login / Profile header, Multi-Role Switcher & B2C/B2B shopping mode toggle (`Navbar.tsx`, `/api/auth/switch-role`)
- [x] A4. Live Shopping Cart drawer with item count, multi-shop split warning, checkout flow (`CartDrawer.tsx`)
- [x] A5. Hero promotional banners, horizontal category browsing across 18 categories (`HomePage.tsx`)
- [x] A6. Product recommendation shelves (Best-selling, Fresh Produce/Staples, Dairy/Snacks/Beverages) (`HomePage.tsx`)
- [x] A7. Blinkit-inspired Product cards (image/SVG art, name, brand, packSize, MRP, selling price, discount %, stock badge, delivery ETA, quantity stepper, Add button with loading/success state) (`ProductCard.tsx`)
- [x] A8. Nearby grocery stores (pincode-wise & GPS discovery, ratings, ETA, min order, Khata badge) (`/api/shops`, `HomePage.tsx`, `ShopDetailPage.tsx`)
- [x] A9. B2B section on homepage (Featured Wholesalers, Wholesale Deals, Bulk Purchase Offers, Seller/Wholesaler CTAs) (`HomePage.tsx`)
- [x] A10. Digital Khata Intro, Credit Facility Intro, Testimonials, FAQ, Professional Footer (`HomePage.tsx`, `Footer.tsx`)
- [x] A11. B2C Marketplace pages (category/brand/price filters, sorting, shop detail, product detail, wishlist, reviews) (`MarketplacePage.tsx`, `ShopDetailPage.tsx`, `ProductDetailPage.tsx`)
- [x] A12. B2B Marketplace pages (wholesaler directory, compare prices/MOQ/slabs, bulk checkout, RFQ link) (`B2BMarketplacePage.tsx`)
- [x] A13. Admin-configurable CMS & Legal pages (`/api/cms/:slug`, `/api/faqs`, `StaticPages.tsx`, `AdminDashboard.tsx`)

### Module B: Authentication, Multi-Role System & Security
- [x] B1. Mobile OTP registration & login ([~] `MockOtpAdapter` in dev; live SMS hook ready) (`/api/auth/otp/request`, `/api/auth/register`, `/api/auth/login`)
- [x] B2. `bcryptjs` password hashing, Forgot/Reset password, Account profile & deletion request (`/api/auth/forgot-password`, `/api/auth/delete-account`)
- [x] B3. JWT access token + Refresh Token rotation with session revocation (`Sessions` collection, `/api/auth/refresh`, `/api/auth/logout`)
- [x] B4. Multi-role support (`customer`, `business_buyer`, `retail_shopkeeper`, `wholesaler`, `delivery_partner`, `super_admin`)
- [x] B5. Role switcher & Admin approval gate for seller/wholesaler/delivery roles (`requireRole` middleware)
- [x] B6. RBAC, rate limiting, Helmet, CORS, Zod validation, NoSQL sanitization, audit logs (`security.ts`, `auth.ts`)

### Module C: Pincode-Wise Local Marketplace & B2C Shopping
- [x] C1. Pincode & GPS serviceability engine (6 Bhopal pincodes seeded + expandable via Admin) (`/api/pincodes/*`)
- [x] C2. Multi-shop independent inventory, pricing, orders, and credit policies
- [x] C3. Unit support (`piece`, `kg`, `g`, `l`, `ml`, `pack`, `box`, `carton`) & GST basis-point calculations
- [x] C4. Automatic cart splitting by shop (1 shop per order, independent credit & payment records) (`/api/orders/b2c/checkout`)
- [x] C5. Full B2C order status lifecycle & timeline + cancellation stock release (`b2c.routes.ts`, `shopkeeper.routes.ts`)
- [x] C6. Product substitution preferences (`accept_similar`, `contact_before_replace`, `cancel_item`)

### Module D: Customer Dashboard
- [x] D1. All 21 sidebar items wired (Overview, Categories, Nearby Shops, Search, Cart, Orders, Tracking, Wishlist, Digital Khata, Shopkeeper Credit, Lender Credit, Repayments, Family Grocery List, Monthly Grocery Planner with Recharts chart, Subscriptions, Coupons, Notifications, Support & Complaints, Profile, Address Book, Settings) (`CustomerDashboard.tsx`)

### Module E: Retail Shopkeeper Dashboard & POS
- [x] E1. Shop registration, profile, store settings, staff management (`/api/shopkeeper/*`, `ShopkeeperDashboard.tsx`)
- [x] E2. Product management & Inventory (Stock In/Out/Damaged, Batches, Expiry, Low Stock Alerts, Atomic Reserve/Release)
- [x] E3. B2C order acceptance/rejection/packing/delivery workflow
- [x] E4. Digital Khata & Shopkeeper Credit (Approve customer, 7/15/30-day limit, credit sale, repayment, immutable ledger, reversal entry, block/unblock, reminders)
- [x] E5. POS Billing (barcode/search, discount, GST, print, Cash/UPI/Online/Approved Khata Credit, offline sync idempotency)

### Module F: B2B Wholesale Marketplace & Business Buyer / Wholesaler Dashboards
- [x] F1. Business Buyer registration & verification (GSTIN optional per business type) (`/api/b2b/business-buyer/*`)
- [x] F2. Wholesaler registration, company profile, verification (`/api/b2b/wholesaler/*`)
- [x] F3. Wholesale product catalogue (MOQ, Max Qty, Carton Qty, Dispatch Time, Return Policy)
- [x] F4. 5-Tier Pricing Engine (Retail, Wholesale, Bulk, Quantity Price Slabs, Buyer-Specific Contract Pricing isolated to authorized buyer) (`resolveWholesaleUnitPrice`)
- [x] F5. Wholesaler price & MOQ comparison (`/api/b2b/compare`)
- [x] F6. RFQ & Price Negotiation Module → Draft Purchase Order (`/api/b2b/rfqs`, `/api/b2b/quotations/*`)
- [x] F7. B2B Order Management, Goods Receipt & Short/Damaged claims (`BusinessBuyerDashboard.tsx`, `WholesalerDashboard.tsx`)

### Module G: Supplier Credit & Third-Party Lender Integration
- [x] G1. Independent Wholesaler Supplier Credit (Apply, Approve/Reject/Block, Limit, Duration, Repay, Ledger)
- [x] G2. [~] Modular Lender Integration Engine + Clearly Marked Mock Lender Adapter (`TEST DATA`) (`/api/lender-applications/*`)
- [x] G3. B2C & B2B Financing (Consent, KYC initiation, Eligibility, KFS & APR Disclosure, Cooling-off period, Agreement, Direct Disbursement, Repayment Schedule, Signed Webhook)

### Module H: Payments, Refunds, Settlements, Delivery & Commission
- [x] H1. Integer paise monetary math (`utils/money.ts`) & Immutable `FinancialLedgerEntries`
- [x] H2. [~] Payment Gateway Sandbox Adapter with server-side signature verification & HMAC-signed webhooks + duplicate `eventId` protection (`/api/payments/*`)
- [x] H3. Refunds & Seller Settlements with UTR reconciliation (`/api/refunds/*`, `/api/admin/settlements/*`)
- [x] H4. Delivery Partner Portal (registration, verification, pincode job queue, accept, pickup/transit/delivered + proof URL, earnings) (`DeliveryDashboard.tsx`)

### Module I: Independent Super Admin Portal (37 Modules + Granular RBAC)
- [x] I1. Independent Enterprise Admin Layout (`AdminLayout.tsx`), Dedicated Admin Auth (`/admin/login` via `AdminLoginPage.tsx`), Port `5175` dedicated mode (`dev:admin` / `VITE_PORTAL_MODE=admin`), zero public shopping chrome inside Admin
- [x] I2. Granular Staff Roles & Permissions (`super_admin`, `admin`, `operations_manager`, `finance_manager`, `verification_officer`, `support_manager`, `analyst`, custom staff roles) enforced server-side via `requirePermission(...)` (`backend/src/middleware/auth.ts`, `backend/src/models/Enterprise.ts`)
- [x] I3. Real-time Dashboard Overview (`AdminOverview.tsx`) with 16 KPIs, 6 multi-series analytics visualizations (Recharts), date filters (`7D`/`30D`/`90D`/custom), and CSV export (`/api/analytics/admin`, `/api/analytics/export`)
- [x] I4. Complete 37-Module Coverage: Dashboard, Customer Management, Business Buyer Management, Retail Shopkeeper Management, Wholesaler Management, Delivery Partner Management, Seller Verification, Pincode Management, Service Area Management, Product Categories, Product Moderation, B2C Orders, B2B Orders, Purchase Orders, RFQ Management, Payment Management, Refund Management, Settlement Management, Shopkeeper Credit Monitoring, Supplier Credit Monitoring, Lender Management, Lender Transactions (read-only underwriting guard), Credit Analytics, Coupons & Promotions, Membership Plans, Versioned Commission Management + Calculation Logs, Subscription Management, Advertising Management, Reviews & Complaints, Reports & Analytics, CMS Management, FAQ Management, Policy Management, Centralized Notification Management (Templates, Delivery Logs, Retries, Role Broadcast), Staff & Role Management, Audit Logs & Domain Event Outbox, System Settings

### Module J: Connected Real-Time Event & Notification Backbone
- [x] J1. Native WebSocket server (`/ws`) + `DomainEventOutbox` (`backend/src/services/events.ts`, `frontend/src/hooks/useRealtimeEvents.ts`) dispatching `ORDER_*`, `PAYMENT_*`, `REFUND_*`, `SELLER_*`, `CREDIT_*`, `RFQ_*`, `QUOTATION_*`, `STOCK_UPDATED`, `SETTLEMENT_COMPLETED`, `COMMISSION_UPDATED`, `NOTIFICATION_DISPATCHED`
- [x] J2. Centralized `notificationService` with `NotificationTemplate`, user `notificationPrefs`, `dedupeKey` duplicate protection, delivery logs, retry API, and explicit `sandbox` marking for Email/SMS/WhatsApp adapters
- [x] J3. Role Analytics Dashboards across Customer, Shopkeeper, Wholesaler, and Admin (`/api/analytics/*`, `RoleAnalyticsPanel.tsx`)

### Module K: Testing, Scalability & Deployment
- [x] K1. Automated Vitest + Supertest integration, concurrency, RBAC, Admin staff permissions, versioned commissions, centralized notifications, analytics, Khata, B2B & webhook tests (`backend/src/tests/api.test.ts`)
- [x] K2. Progressive load benchmark (`loadtest.ts`) + Capacity Planning (`docs/CAPACITY_PLANNING.md`)
- [x] K3. Dockerfiles, `docker-compose.yml`, GitHub Actions CI, OpenAPI/Swagger (`/api/docs`), and full `docs/*` + `README.md`
