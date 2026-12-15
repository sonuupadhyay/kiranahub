# PRODUCTION_READINESS.md — Enterprise Checklist & Isolation Verification

## 1. Portal & Security Isolation
- **Independent Admin UI Entry:** `/admin`, `/admin/login`, and `/dashboard/admin` render strictly inside `AdminLayout` with zero public storefront components (`Navbar`, `CartDrawer`, `Footer`).
- **Dedicated Admin Port (`5175`):** Running `npm --prefix frontend run dev:admin` launches Vite with `--port 5175 --mode admin` (`VITE_PORTAL_MODE=admin`), redirecting `/` directly to `/admin`.
- **RBAC Enforcement:** All 37 Admin modules check both UI visibility (`hasAdminPermission`) and backend API enforcement (`requireAdminAccess` + `requirePermission(...)`).
- **Monetary & Credit Separation:** Monetary fields calculate strictly in integer paise (`Math.round`), `CommissionRule` versioning preserves historical order logs (`CommissionCalculationLog`), and Shopkeeper Digital Khata, Supplier Credit, and Partner Lender loans remain separate accounts.

## 2. Sandbox / Unconnected External Integrations
- **SMS / OTP Provider:** `OTP_MODE=mock` in local dev; never logs OTP in production (`NODE_ENV === 'production'`).
- **Email / SMS / WhatsApp Channels:** Unconfigured external channels write `NotificationLog` rows with `status: 'sandbox'` and support manual/queue retries.
- **Payment Gateway & Lending Partners:** Sandbox HMAC gateway verification and `MockLenderAdapter` (`isTestData: true`, badged `TEST DATA`) stand in until merchant keys & RBI-regulated NBFC agreements are connected.

## 3. Operational Scripts
- `npm --prefix backend run build` — Compile backend TypeScript
- `npm --prefix frontend run build` — Type-check and bundle Vite frontend
- `npm --prefix backend test` — Run Vitest + Supertest integration suite
- `npm --prefix frontend run dev` — Public marketplace & role portals (port `5173`)
- `npm --prefix frontend run dev:admin` — Dedicated Super Admin portal (port `5175`)
