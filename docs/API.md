# API Reference (`docs/API.md`)

Interactive Swagger UI is served live by the backend at:
- **Swagger UI:** `http://localhost:5000/api/docs`
- **OpenAPI JSON:** `http://localhost:5000/api/openapi.json`

## Key Endpoint Groups
- `/api/auth/*` — OTP request, register, login, refresh token rotation, logout, forgot-password, switch-role, profile, account deletion
- `/api/users/*` & `/api/addresses/*` — Address book, wishlist, notifications, support tickets
- `/api/pincodes/*`, `/api/categories`, `/api/shops/*`, `/api/products/*`, `/api/cms/*`, `/api/faqs` — Public discovery, autocomplete, reviews, legal CMS
- `/api/carts/*`, `/api/orders/b2c/checkout`, `/api/orders/*`, `/api/customer/*`, `/api/khata/my` — B2C cart split, checkout, tracking, family lists, planner, subscriptions, customer Khata
- `/api/shopkeeper/*` — Shop settings, retail products, batch/expiry inventory, B2C orders, POS billing, Digital Khata ledger, coupons, staff, reports
- `/api/b2b/*` — Wholesalers directory, price/MOQ comparison, business buyer onboarding, bulk checkout, goods receipt, RFQs, quotations, POs, contract pricing, supplier credit
- `/api/lenders`, `/api/lender-applications/*` — RBI-compliant mock/partner lender eligibility, KFS/APR, agreement, disbursement, repayment, webhook
- `/api/payments/*`, `/api/refunds/*` — Server-side signature verification, HMAC webhooks, refund requests
- `/api/delivery/*` — Delivery partner registration, pincode job queue, status & proof updates
- `/api/admin/*` — Super Admin KPIs, verifications, pincodes, categories, moderation, settlements, credit monitoring, commissions, CMS, audit logs
