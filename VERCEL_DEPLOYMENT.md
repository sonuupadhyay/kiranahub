# VERCEL_DEPLOYMENT.md — RashanHub Customer Website Production Guide

## 1. Root Cause of Production `404: NOT_FOUND`
- **Misconfigured Vercel Root Directory & Framework:** The Vercel project `kiranahub-customer` (`prj_qA7ZkwA1YqDKSIohtwVlzmAUqogF`) had its **Root Directory** set to `frontend/src/pages/customer` (which only contains React page files and no `package.json`, `index.html`, or Vite config) and **Framework Preset** set to `null`. Vercel built an empty output directory (`Skipping cache upload because no files were prepared`) on `dpl_6xgwXQXmYiPGFLMEbkgcNRSbPYCy` and later failed on commit `3365652` looking for `/frontend/src/pages/customer/frontend/package.json`.
- **Correct Monorepo Target:** `sonuupadhyay/kiranahub` contains `backend/` and `frontend/`. The Vite/React customer application lives in **`frontend/`** (`frontend/index.html`, `frontend/package.json`, `frontend/vite.config.ts`).
- **Resolved Configuration:** Updated `kiranahub-customer` on Vercel to `rootDirectory: "frontend"`, `framework: "vite"`, `installCommand: "npm install"`, `buildCommand: "npm run build"`, `outputDirectory: "dist"`, and set `VITE_API_BASE_URL=https://kiranahub.onrender.com/api`. Production deployment `dpl_5B2bVUpx249N4qGVSLJ9vjS1NGE4` built `dist/` cleanly and is aliased to `https://kiranahub-customer.vercel.app`.

## 2. Recommended Vercel Project Settings (`kiranahub-customer`)
- **Git Repository:** `https://github.com/sonuupadhyay/kiranahub` (Branch: `main`)
- **Root Directory:** `frontend` *(Required — all `vercel.json`, `package.json`, `index.html`, and Vite source files live under `frontend/`. Root `vercel.json` with nested `npm --prefix frontend` was removed so subfolder root overrides never trigger `ENOENT`)*
- **Framework Preset:** `Vite`
- **Install Command:** `npm install`
- **Build Command:** `npm run build` (`tsc -b && vite build`)
- **Output Directory:** `dist`

## 3. Environment Variables (Frontend — Public Only, No Secrets)
Set in **Vercel Project Settings -> Environment Variables** (also defaulted via `frontend/.env.production`):
- `VITE_API_BASE_URL` = `https://kiranahub.onrender.com/api`

Never expose `JWT_*`, `MONGODB_URI`, `CLOUDINARY_API_SECRET`, or payment/lender secrets in frontend environment variables.

## 4. SPA Routing & Assets (`frontend/vercel.json`)
- All client-side React Router routes (`/`, `/marketplace`, `/shops/:slug`, `/product/:id`, `/b2b`, `/login`, `/register`, `/checkout`, `/dashboard/customer`, etc.) rewrite via `"/(.*)" -> "/index.html"`.
- Backend API calls go directly to `https://kiranahub.onrender.com/api` (configured in `frontend/src/services/api.ts`), and WebSocket events connect to `wss://kiranahub.onrender.com/ws` (`frontend/src/hooks/useRealtimeEvents.ts`).
- Backend CORS (`backend/src/app.ts`) explicitly allows `https://kiranahub-customer.vercel.app` and `https://*.vercel.app` with `credentials: true`.
- Assets verified in `frontend/dist/`: `favicon.ico`, `site.webmanifest`, `images/rashanhub-logo.png`, `images/categories/*.jpg`.

## 5. Deployment & Verification Procedure
1. Verify local production build:
   ```bash
   npm --prefix frontend run build
   ```
2. Push changes to `main`:
   ```bash
   git add -A && git commit -m "fix(vercel): configure Vite SPA routing, assets, CORS & production API" && git push origin main
   ```
3. Or deploy directly via Vercel CLI from `frontend/`:
   ```bash
   npx vercel --prod --cwd frontend
   ```
4. Verify live production endpoints:
   - `https://kiranahub-customer.vercel.app/` (HTTP `200`, HTML title & bundle)
   - Direct refresh on `/marketplace`, `/b2b`, `/login`, `/register`, `/dashboard/customer`, `/checkout` (HTTP `200`)
   - `/favicon.ico` & `/site.webmanifest` (HTTP `200`)
   - Live API connectivity against `https://kiranahub.onrender.com/api/health` and `/api/categories`

## 6. Troubleshooting
- **Still seeing `404: NOT_FOUND` on Vercel:** Check **Vercel Dashboard -> `kiranahub-customer` -> Settings -> Git** to verify it is linked to `sonuupadhyay/kiranahub` (`main` branch), and check **Deployments** to trigger a manual **Redeploy** without build cache.
- **CORS error on API calls:** Confirm `https://kiranahub.onrender.com` has deployed the latest backend commit allowing `https://*.vercel.app`.
