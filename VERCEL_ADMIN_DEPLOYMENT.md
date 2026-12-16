# VERCEL_ADMIN_DEPLOYMENT.md — RashanHub Admin Portal Vercel Guide

## 1. Repository Audit & Root Cause
- **Repository Package Layout (`sonuupadhyay/kiranahub`):**
  1. `/package.json` — monorepo helper scripts (`dev:backend`, `dev:frontend`, `seed`, `test:backend`, `build`).
  2. `/backend/package.json` — Express + TypeScript modular monolith API (`https://kiranahub.onrender.com`).
  3. `/frontend/package.json` — Shared Vite + React + TypeScript application (`kiranasetu-frontend`).
- **Admin Architecture Decision:**
  - The Enterprise Super Admin Portal is **NOT** a separate standalone app directory with its own `package.json`. It lives inside the shared `/frontend` Vite workspace:
    - Entry HTML: `frontend/index.html`
    - Router Entry: `frontend/src/main.tsx` -> `frontend/src/App.tsx`
    - Admin Routes: `/admin/login`, `/admin/*`, `/dashboard/admin`
    - Admin Pages & Layout: `frontend/src/layouts/AdminLayout.tsx` (all 37 modules), `frontend/src/pages/admin/AdminLoginPage.tsx`, `AdminDashboard.tsx`, `AdminOverview.tsx`, `AdminEntitiesAndOrders.tsx`, `AdminFinanceCredit.tsx`, `AdminRevenueGovernance.tsx`, `AdminShared.tsx`, `frontend/src/components/charts3d/Chart3D.tsx`.
    - Standalone Portal Mode: Setting `VITE_PORTAL_MODE=admin` (via `frontend/.env.admin` / `npm run build:admin` / Vercel env var) **or** serving from the Admin host (`kiranahub-admin-seven.vercel.app`, `kiranahub-admin*`, `rashanhub-admin.onrender.com`) makes `App.tsx` redirect `/` directly to `/admin/login` (or `/admin` when already signed in as an authorized Admin) without exposing public shopping pages — even when built with `npm run build`.
- **Exact Cause of Vercel `ENOENT` Build Failure (`dpl_eqRssfnLJgbXqQyqUbDHJCqXUk1A`):**
  - The Vercel Admin project (`kiranahub-admin`, `prj_Io3REvFVBvdV0W4zn8bRbjnLnO1v` / recreated `prj_VbON6sssitoi9XAmO7GBiibfa1y8`) had **Root Directory** set to `frontend/src/pages/admin` (a source subfolder containing `.tsx` files and no `package.json`), while the root `vercel.json` supplied `"installCommand": "npm --prefix frontend install"`.
  - Executing `npm --prefix frontend install` from `frontend/src/pages/admin` caused npm to look for `/vercel/build/frontend/src/pages/admin/frontend/package.json` -> `ENOENT`.
- **Repository Fixes Applied:**
  - Removed root `/vercel.json` with nested `npm --prefix frontend` commands so only `frontend/vercel.json` configures Vercel builds.
  - Added `"build:admin": "tsc -b && vite build --mode admin"` in `frontend/package.json` while keeping `"build": "tsc -b && vite build"` and `"dev:admin"` intact.
  - Added `VITE_API_BASE_URL=https://kiranahub.onrender.com/api` alongside `VITE_PORTAL_MODE=admin` in `frontend/.env.admin`.

## 2. Verified Vercel Project Settings (`kiranahub-admin`)
Configure the **existing** `kiranahub-admin` project on Vercel (do not point Root Directory at `frontend/src/pages/admin`):
- **Git Repository:** `https://github.com/sonuupadhyay/kiranahub` (Production Branch: `main`)
- **Root Directory:** `frontend`
- **Framework Preset:** `Vite`
- **Install Command:** `npm install` *(override disabled / empty, or `npm install` — never `npm --prefix frontend install`)*
- **Build Command:** `npm run build` *(or `npm run build:admin`)*
- **Output Directory:** `dist`

## 3. Required Environment Variables (`kiranahub-admin`)
Set in **Vercel -> Project Settings -> Environment Variables** (Production & Preview):
- `VITE_PORTAL_MODE` = `admin` *(isolated Admin Portal entry mode)*
- `VITE_API_BASE_URL` = `https://kiranahub.onrender.com/api`

Never place `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `MONGODB_URI`, or payment/lender secrets in frontend environment variables.

## 4. SPA Routing & Assets (`frontend/vercel.json`)
- **SPA Rewrite (`frontend/vercel.json`):** `"/((?!api(?:/|$)).*)" -> "/index.html"` handles direct URL navigation and browser refresh across `/admin/login`, `/admin`, `/admin?tab=overview`, `/admin/customers`, `/admin/orders`, `/admin/payments`, `/admin/analytics`, `/admin/settings`, and `/dashboard/admin` without rewriting `/api/*` requests.
- **Production Domain:** `https://kiranahub-admin-seven.vercel.app` (e.g. `https://kiranahub-admin-seven.vercel.app/admin/login`).
- Required Admin assets bundled under `frontend/dist/`: `favicon.ico`, `site.webmanifest`, `images/admin-auth-bg.jpg`, `images/rashanhub-logo.png`.
- Backend CORS (`backend/src/app.ts`) allows `https://*.vercel.app` origins with `credentials: true` for Admin cookie/JWT authentication and WebSocket (`/ws`) telemetry.

## 5. Local & Production Verification Commands
```bash
# Clean Admin-mode production build (also sets VITE_PORTAL_MODE=admin)
npm --prefix frontend run build:admin

# Clean shared Customer + Admin build
npm --prefix frontend run build
```

Both shared routes (`/admin/login`, `/admin/*`, `/dashboard/admin` on `https://kiranahub-customer.vercel.app`) and standalone Admin deployment (`https://kiranahub-admin-seven.vercel.app` once `kiranahub-admin` Root Directory is set to `frontend` and redeployed) use the same verified `frontend/` Vite build.
