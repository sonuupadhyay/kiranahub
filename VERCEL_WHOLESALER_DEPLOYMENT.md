# VERCEL_WHOLESALER_DEPLOYMENT.md — RashanHub Wholesaler Portal Production Guide

## 1. Repository Audit & Root Cause
- **Repository (`sonuupadhyay/kiranahub`, branch `main`):**
  - `backend/` — Express + TypeScript modular API (`https://kiranahub.onrender.com/api`).
  - `frontend/` — Shared Vite + React + TypeScript application (`kiranasetu-frontend`).
- **Wholesaler Architecture:**
  - The Enterprise Wholesaler Portal runs inside the shared `frontend/` Vite workspace (`frontend/index.html`, `frontend/src/main.tsx`, `frontend/src/App.tsx`).
  - Wholesaler UI & ERP modules: `frontend/src/layouts/WholesalerErpLayout.tsx`, `frontend/src/pages/wholesaler/WholesalerDashboard.tsx`, `WholesalerRegistrationPage.tsx`, `WholesalerStatusPage.tsx`, and `frontend/src/pages/wholesaler/modules/*`.
  - Portal Isolation: Setting `VITE_PORTAL_MODE=wholesaler` (`npm run build:wholesaler`) or visiting `https://kiranahub-wholesaler.vercel.app` resolves `CURRENT_PORTAL === 'wholesaler'` in `frontend/src/utils/portal.ts` and mounts dedicated wholesaler routes (`/login`, `/register`, `/registration-status`, `/dashboard`, `/dashboard/wholesaler`, `/onboarding`, `/business-profile`, `/products`, `/inventory`, `/retailers`, `/orders`, `/rfqs`, `/credit`, `/invoices`, `/logistics`, `/finance`, `/payments`, `/promotions`, `/reports`, `/staff`, `/warehouses`, `/notifications`, `/support`, `/settings`, `/service-areas`).
- **Why `https://kiranahub-wholesaler.vercel.app` returned `404: NOT_FOUND`:**
  - The Vercel project had an invalid/unset Root Directory (not `frontend`) or missing `dist/` deployment / domain assignment, and `frontend/package.json` lacked a dedicated `build:wholesaler` script.

## 2. Verified Vercel Project Settings (`kiranahub-wholesaler`)
- **Git Repository:** `https://github.com/sonuupadhyay/kiranahub` (Production Branch: `main`)
- **Root Directory:** `frontend`
- **Framework Preset:** `Vite`
- **Install Command:** `npm install`
- **Build Command:** `npm run build:wholesaler`
- **Output Directory:** `dist`
- **Production Domain:** `https://kiranahub-wholesaler.vercel.app`

## 3. Environment Variables (`kiranahub-wholesaler`)
Set in **Vercel -> Project Settings -> Environment Variables** (Production & Preview):
- `VITE_PORTAL_MODE` = `wholesaler`
- `VITE_API_BASE_URL` = `https://kiranahub.onrender.com/api`

Never place `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `MONGODB_URI`, or API secrets in frontend environment variables.

## 4. SPA Routing & Static Assets (`frontend/vercel.json`)
- Rewrite rule in `frontend/vercel.json`:
  ```json
  {
    "source": "/((?!api(?:/|$)).*)",
    "destination": "/index.html"
  }
  ```
- Direct navigation & browser refresh on `/`, `/login`, `/register`, `/registration-status`, `/dashboard`, `/dashboard/wholesaler`, `/products`, `/inventory`, `/orders`, `/retailers`, `/credit`, `/invoices`, `/logistics`, `/finance`, `/promotions`, `/reports`, `/staff`, `/warehouses`, `/notifications`, `/support`, `/settings` all resolve cleanly to `/index.html`.
- Verified static assets bundled into `frontend/dist/`: `favicon.ico`, `site.webmanifest`, `images/rashanhub-logo.png`, `images/portal-login-cover.jpg`.

## 5. Verification Command
```powershell
cd C:\Users\Sonuu\Desktop\b2c\frontend
npm run build:wholesaler
```
