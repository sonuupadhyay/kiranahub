# VERCEL_RETAILER_DEPLOYMENT.md — RashanHub Retailer Panel Production Guide

## 1. Repository Audit & Root Cause of `404: NOT_FOUND`
- **Repository (`sonuupadhyay/kiranahub`, branch `main`):**
  - `backend/` — Express + TypeScript modular API (`https://kiranahub.onrender.com/api`).
  - `frontend/` — Shared Vite + React + TypeScript application (`kiranasetu-frontend`), which contains the complete Retailer Panel (`frontend/src/pages/shopkeeper/ShopkeeperDashboard.tsx`, Modules 3–17), entry HTML (`frontend/index.html`), Vite config (`frontend/vite.config.ts`), static assets (`frontend/public/favicon.ico`, `frontend/public/site.webmanifest`, `frontend/public/images/*`), and `frontend/vercel.json`.
  - There is **no** separate `retailer/` root package directory.
- **Root Cause on `https://retailerkiranahub.vercel.app/`:**
  1. `curl -I https://retailerkiranahub.vercel.app/` and `https://retailerkiranahub.vercel.app/favicon.ico` both return `HTTP/1.1 404 Not Found` with header `X-Vercel-Error: NOT_FOUND` (not `DEPLOYMENT_NOT_FOUND`), confirming the Vercel project owning `retailerkiranahub.vercel.app` is deployed without `frontend/dist/index.html` and `frontend/dist/favicon.ico` at its output root (misconfigured Vercel **Root Directory** / **Output Directory** / empty build output — e.g. repo root `.`, `retailer`, or `frontend/src/pages/shopkeeper` instead of `frontend`).
  2. The `retailerkiranahub` Vercel project is also not under the `sonu-dc54` team (`team_hS0fc3uZWMBIbYayT79dggoh`, which only lists `kiranahub-customer`), so dashboard project settings must be updated in the Vercel account/team that owns `retailerkiranahub`.
  3. Additionally, `frontend/src/utils/portal.ts` did not previously map `retailerkiranahub.vercel.app` hostnames to `'shopkeeper'`; this has now been fixed so the hosted Retailer domain always boots the Retailer Panel even on standard `npm run build`.

## 2. Exact Vercel Project Settings (`retailerkiranahub`)
In **Vercel Dashboard -> Project (`retailerkiranahub`) -> Settings -> Build & Deployment**:
- **Git Repository:** `https://github.com/sonuupadhyay/kiranahub` (Production Branch: `main`)
- **Root Directory:** `frontend`
- **Framework Preset:** `Vite`
- **Install Command:** `npm install` (override disabled or exact `npm install` — never `npm --prefix frontend install`)
- **Build Command:** `npm run build:shopkeeper` (or `npm run build`)
- **Output Directory:** `dist`
- **Production Domain:** `https://retailerkiranahub.vercel.app`

> [!IMPORTANT]
> If Vercel reports `[STATIC_BUILD_NO_OUT_DIR] No Output Directory named "dist" found after the Build completed` even after Vite prints `dist/index.html`, verify in **Vercel Dashboard -> Settings -> Build & Deployment** that:
> 1. **Root Directory** is strictly set to `frontend` (not empty / repo root `.` paired with `cd frontend && npm run build:shopkeeper`, which writes `frontend/dist` while Vercel looks for `<repo>/dist`).
> 2. **Output Directory** is set to `dist` (or Override OFF so `frontend/vercel.json`'s `"outputDirectory": "dist"` applies), never `frontend/dist` on top of `Root Directory: frontend`.

## 3. Environment Variables (`retailerkiranahub`)
Set in **Vercel -> Project Settings -> Environment Variables** (Production & Preview):
- `VITE_PORTAL_MODE` = `shopkeeper`
- `VITE_API_BASE_URL` = `https://kiranahub.onrender.com/api`

Never expose `JWT_*`, `MONGODB_URI`, `CLOUDINARY_API_SECRET`, or payment secrets via `VITE_*`.

## 4. SPA Routing & Assets (`frontend/vercel.json`)
- Rewrite rule:
  ```json
  {
    "source": "/((?!api(?:/|$)|assets(?:/|$)|images(?:/|$)|favicon\\.ico$|site\\.webmanifest$).*)",
    "destination": "/index.html"
  }
  ```
- Direct navigation & browser refresh work across `/`, `/login`, `/register`, `/forgot-password`, `/registration-status`, `/retailer/staff-activate`, `/dashboard`, `/dashboard/shopkeeper`, and all nested module tabs (`/dashboard/shopkeeper/*`).
- Static assets bundled into `frontend/dist/`: `favicon.ico`, `site.webmanifest`, `images/rashanhub-logo.png`, `images/portal-login-cover.jpg`, `assets/*`.
- Production API URL (`frontend/src/services/api.ts`): `https://kiranahub.onrender.com/api`.
- Production WebSocket URL (`frontend/src/hooks/useRealtimeEvents.ts`): `wss://kiranahub.onrender.com/ws`.

## 5. Verification Commands
```bash
npm --prefix frontend run build:shopkeeper
npm --prefix frontend run build
npm --prefix backend run build
```
