# KiranaSetu — Enterprise B2B + B2C Grocery Commerce & Credit Platform

**"Retail bhi. Wholesale bhi. Credit bhi."** — *Your Local Business Marketplace (Bhopal Launch)*

## Architecture Overview
- **Frontend:** React + TypeScript + Vite + Tailwind CSS + Zustand + TanStack Query + Axios + Recharts
- **Backend:** Node.js + Express + TypeScript Modular Monolith + MongoDB/Mongoose + JWT Refresh Rotation + RBAC + Zod + OpenAPI/Swagger
- **Integrations:** Pluggable adapters for OTP (`mock` in dev), Payment Gateway (`sandbox` HMAC-verified), Third-Party Lender (`mock` RBI-style KFS/APR flow marked `TEST DATA`), and Notifications.

## Quick Start (Local Development)

### 1. Prerequisites
- Node.js `v20+` (verified on `v24.16.0`)
- MongoDB running on `127.0.0.1:27017`

### 2. Install & Seed Bhopal Demo Data
```bash
npm --prefix backend install
npm --prefix frontend install
npm --prefix backend run seed
```

### 3. Run Backend & Frontend
Terminal 1 (Backend API on `http://localhost:5000`, Swagger at `/api/docs`):
```bash
npm --prefix backend run dev
```

Terminal 2 (Frontend UI on `http://localhost:5173`):
```bash
npm --prefix frontend run dev
```

### 4. Run Automated Tests & Load Benchmark
```bash
npm --prefix backend test
npm --prefix backend run loadtest
```

## Local Development Demo Credentials
*(For local development testing only — seeded by `backend/src/seeds/seed.ts`. Password for all demo accounts: `Password@123`)*

| Role | Name | Mobile | Notes |
|---|---|---|---|
| **Super Admin** | Vikramaditya Sharma | `9999000001` | Full ecosystem control |
| **Customer** | Aarav Verma | `9826000001` | Has Digital Khata & Mock Loan |
| **Retail Shopkeeper** | Mahesh Gupta | `9827000001` | Gupta Kirana (462001) + POS + Khata + Business Buyer |
| **Business Buyer** | Ankit Jain | `9828000001` | Narmada Family Restaurant + Contract Price + Supplier Credit |
| **Wholesaler** | Omprakash Bansal | `9829000001` | Bansal Agro & Grain Mills + Slabs + RFQ + Supplier Credit |
| **Delivery Partner** | Ravi Kumar | `9825000001` | Bhopal all pincodes |

## Documentation
- [Feature Inventory](./FEATURE_INVENTORY.md)
- [Existing & Target Architecture](./EXISTING_ARCHITECTURE.md)
- [Development Roadmap](./DEVELOPMENT_ROADMAP.md)
- [Database Migration Plan](./DATABASE_MIGRATION_PLAN.md)
- [Development Progress](./DEVELOPMENT_PROGRESS.md)
- [SRS](./docs/SRS.md) | [Database](./docs/DATABASE.md) | [API](./docs/API.md) | [Workflows](./docs/WORKFLOWS.md) | [Deployment](./docs/DEPLOYMENT.md) | [Capacity Planning](./docs/CAPACITY_PLANNING.md)
