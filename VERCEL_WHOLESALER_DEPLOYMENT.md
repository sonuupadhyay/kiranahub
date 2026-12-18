# VERCEL_WHOLESALER_DEPLOYMENT.md — RashanHub Wholesaler Portal Production Guide

## 1. Repository Audit & Root Cause
- **Repository (`sonuupadhyay/kiranahub`, branch `main`):**
  - `backend/` — Express + TypeScript modular API (`https://kiranahub.onrender.com/api`).
  - `frontend/` — Shared Vite + React + TypeScript application (`kiranasetu-frontend`).
  - `wholesaler/` — Dedicated Wholesaler Portal Vercel root (`kiranasetu-wholesaler`) reusing the shared `../frontend/src` source and `../frontend/public` static assets without duplicating code.
- **Exact Cause of `STATIC_BUILD_NO_OUT_DIR`:**
  - When the `kiranahub-wholesaler` Vercel project had **Root Directory** set to `wholesaler` (or looked for `dist` relative to `wholesaler`), no `wholesaler/` workspace existed / Vite output went to `frontend/dist` rather than `wholesaler/dist`.
  - Adding `wholesaler/package.json`, `wholesaler/tsconfig.json`, `wholesaler/vite.config.ts` (`build.outDir: 'dist'`, `emptyOutDir: true`), `wholesaler/tailwind.config.js`, `wholesaler/postcss.config.js`, `wholesaler/index.html`, `wholesaler/src/main.tsx`, and `wholesaler/vercel.json` ensures `npm install && npm run build` inside `wholesaler/` writes the full production bundle directly to `wholesaler/dist/index.html`.
- **Portal Isolation:**
  - Setting `VITE_PORTAL_MODE=wholesaler` (present in `wholesaler/.env.production` and `wholesaler/.env.wholesaler`) or visiting `https://kiranahub-wholesaler.vercel.app` resolves `CURRENT_PORTAL === 'wholesaler'` in `frontend/src/utils/portal.ts` and mounts dedicated wholesaler routes (`/login`, `/register`, `/registration-status`, `/dashboard`, `/dashboard/wholesaler`, `/onboarding`, `/business-profile`, `/products`, `/inventory`, `/retailers`, `/orders`, `/rfqs`, `/credit`, `/invoices`, `/logistics`, `/finance`, `/payments`, `/promotions`, `/reports`, `/staff`, `/warehouses`, `/notifications`, `/support`, `/settings`, `/service-areas`).

## 2. Verified Vercel Project Settings (`kiranahub-wholesaler`)
- **Git Repository:** `https://github.com/sonuupadhyay/kiranahub` (Production Branch: `main`)
- **Root Directory:** `wholesaler`
- **Include source files outside of the Root Directory:** `Enabled` (`sourceFilesOutsideRootDirectory: true`, required because `wholesaler/` imports `../frontend/src` and `../frontend/public`)
- **Framework Preset:** `Vite`
- **Install Command:** `npm install`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Production Domain:** `https://kiranahub-wholesaler.vercel.app`

## 3. Environment Variables (`kiranahub-wholesaler`)
Set in **Vercel -> Project Settings -> Environment Variables** (Production & Preview):
- `VITE_PORTAL_MODE` = `wholesaler`
- `VITE_API_BASE_URL` = `https://kiranahub.onrender.com/api`

Never place `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `MONGODB_URI`, or API secrets in frontend environment variables.

## 4. SPA Routing & Static Assets (`wholesaler/vercel.json`)
- Rewrite rule in `wholesaler/vercel.json`:
  ```json
  {
    "source": "/((?!api(?:/|$)).*)",
    "destination": "/index.html"
  }
  ```
- Direct navigation & browser refresh on `/`, `/login`, `/register`, `/registration-status`, `/dashboard`, `/dashboard/wholesaler`, `/products`, `/inventory`, `/orders`, `/retailers`, `/credit`, `/invoices`, `/logistics`, `/finance`, `/promotions`, `/reports`, `/staff`, `/warehouses`, `/notifications`, `/support`, `/settings` all resolve cleanly to `/index.html`.
- Verified static assets bundled into `wholesaler/dist/`: `favicon.ico`, `site.webmanifest`, `images/rashanhub-logo.png`, `images/portal-login-cover.jpg`.

## 5. Verification Command
```powershell
cd C:\Users\Sonuu\Desktop\b2c\wholesaler
npm install
npm run build
```
