# API_DOCUMENTATION.md — RashanHub Enterprise REST & WebSocket Reference

- **Base URL:** `/api`
- **Interactive OpenAPI / Swagger UI:** `/api/docs` (when backend is running)
- **WebSocket Stream:** `ws://<host>/ws?token=<JWT_ACCESS_TOKEN>`

## Enterprise Endpoint Groups Added / Extended

### 1. Auth & Staff RBAC (`/api/auth`)
- `POST /api/auth/login` — Returns `accessToken`, `refreshToken`, and `user` including `adminStaffRole` and `adminPermissions[]`.
- `GET /api/auth/me` — Hydrates authenticated user profile + active admin staff permissions.
- `POST /api/auth/switch-role` — Supports `customer`, `business_buyer`, `retail_shopkeeper`, `wholesaler`, `delivery_partner`, `admin`, `super_admin` (only approved roles).

### 2. Role Analytics & CSV Export (`/api/analytics`)
- `GET /api/analytics/customer?from=&to=` — Monthly & category spending, Khata vs lender credit utilization, upcoming due dates.
- `GET /api/analytics/shopkeeper?from=&to=` — Daily online + POS sales, best-selling SKUs, stock report, customer Khata outstanding, recovery, profit summary.
- `GET /api/analytics/wholesaler?from=&to=` — Wholesale GMV, buyer-wise & product-wise sales, PO & dispatch summary, returns count, supplier credit due.
- `GET /api/analytics/admin?from=&to=` — Multi-series revenue (`b2cGmvPaise`, `b2bGmvPaise`, `platformRevenuePaise`), status distribution, top shops/wholesalers, growth series, credit portfolio, payment trends, refund & settlement reconciliation. Requires `reports.view`.
- `GET /api/analytics/export?from=&to=` — Streams CSV ledger summary for date range. Requires `reports.view`.

### 3. Super Admin 37-Module API (`/api/admin/*`)
Protected by `authenticate`, `requireAdminAccess`, and granular `requirePermission(...)`:
- `GET /api/admin/dashboard` (`dashboard.view`)
- `GET /api/admin/users`, `PATCH /api/admin/users/:id/status` (`customers.manage`)
- `GET /api/admin/entities/:type` (`businesses`|`shops`|`wholesalers`|`delivery`) (`businesses.manage` / `shops.manage` / `wholesalers.manage` / `delivery.manage`)
- `GET /api/admin/verifications`, `PATCH /api/admin/verifications/:entityType/:id` (`sellers.verify`)
- `GET/POST/PATCH /api/admin/pincodes` (`pincodes.manage`)
- `GET/POST/PATCH /api/admin/categories` (`categories.manage`)
- `GET /api/admin/products`, `PATCH /api/admin/products/:id/moderate` (`products.moderate`)
- `GET /api/admin/orders`, `GET /api/admin/purchase-orders` (`orders.view`), `GET /api/admin/rfqs` (`rfqs.view`)
- `GET /api/admin/payments` (`payments.view`), `GET/PATCH /api/admin/refunds` (`refunds.manage`)
- `GET/POST/PATCH /api/admin/settlements` (`settlements.manage`)
- `GET /api/admin/credit-monitoring` (`credit.monitor`), `POST /api/admin/lenders` (`lenders.manage`)
- `GET/POST/PATCH /api/admin/coupons` (`promotions.manage`)
- `GET/POST /api/admin/memberships` (`memberships.manage`), `GET /api/admin/subscriptions` (`subscriptions.manage`)
- `GET/POST /api/admin/commissions`, `PATCH /api/admin/commissions/:id/toggle`, `GET /api/admin/commission-logs` (`commissions.manage`)
- `GET/POST/PATCH /api/admin/ads` (`advertising.manage`)
- `GET /api/admin/reviews`, `GET/PATCH /api/admin/support` (`reviews.manage`)
- `GET/PUT /api/admin/cms/:slug`, `GET/POST /api/admin/faqs` (`cms.manage`)
- `GET/PUT /api/admin/notifications/templates`, `GET /api/admin/notifications/logs`, `POST /api/admin/notifications/logs/:id/retry`, `POST /api/admin/notifications/broadcast` (`notifications.manage`)
- `GET /api/admin/permissions`, `GET/POST /api/admin/staff/roles`, `GET/POST /api/admin/staff/assignments` (`staff.manage`)
- `GET /api/admin/audit-logs`, `GET /api/admin/events/outbox` (`audit.view`)
- `GET/PUT /api/admin/settings` (`settings.manage`)
