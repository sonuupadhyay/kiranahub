# EXISTING_ARCHITECTURE.md

## 1. Initial State Audit (`c:\Users\Sonuu\Desktop\b2c`)

At inspection time (`2026-12-14`), `c:\Users\Sonuu\Desktop\b2c` contained **no existing code or configuration files**. Therefore, there are no legacy endpoints, tables, or UI routes to preserve or migrate around. Every module is designed cleanly from first principles while strictly adhering to the Master Source of Truth specification.

---

## 2. Target Enterprise Architecture (Modular Monolith)

We adopt a **Modular Monolith** with strict domain boundaries so it can scale horizontally behind load balancers today and extract hot modules (e.g., Search, Notifications, Payments, Ledger) into independent services only if organizational or traffic scale demands it.

```
grocery-platform/ (c:\Users\Sonuu\Desktop\b2c)
├── frontend/                  # React 19 + TypeScript + Vite + Tailwind CSS
│   └── src/
│       ├── components/        # Reusable Blinkit-grade UI primitives & layout shells
│       ├── layouts/           # Public, Customer, Shopkeeper, Business, Wholesaler, Delivery, Admin
│       ├── pages/             # Role-partitioned views (public, customer, business-buyer, shopkeeper, wholesaler, delivery, admin)
│       ├── services/          # Typed Axios API clients + token refresh interceptor
│       ├── hooks/             # TanStack Query hooks & location/debounce utilities
│       ├── store/             # Zustand (auth, activeRole, shoppingMode, location/pincode, cart)
│       ├── routes/            # Role-guarded React Router definitions
│       └── utils/             # Paise formatter (INR), validation schemas, date/IST helpers
├── backend/                   # Node.js + Express + TypeScript Modular Monolith
│   └── src/
│       ├── config/            # Env, DB, Swagger/OpenAPI, Logger, Security config
│       ├── middleware/        # Auth JWT, RBAC, Rate Limit, Sanitization, Error handler, Idempotency
│       ├── models/            # Normalized Mongoose schemas (integer paise, indexes, invariants)
│       ├── modules/           # Domain-driven controllers & services (auth, marketplace, b2b, khata, lender, payments, delivery, admin, pos)
│       ├── integrations/      # Pluggable adapters (OTP, Payment Gateway, Lender Mock/Partner, Maps, WhatsApp/Email, Storage)
│       ├── validators/        # Zod request/response schemas
│       ├── routes/            # Versioned REST API routers + OpenAPI specs
│       ├── seeds/             # Deterministic Bhopal launch dataset seeder
│       ├── tests/             # Vitest + Supertest integration, concurrency & RBAC test suites
│       └── server.ts          # Express bootstrap, graceful shutdown, health/readiness probes
└── docs/                      # SRS, DATABASE, API, WORKFLOWS, DEPLOYMENT, CAPACITY_PLANNING
```

---

## 3. Core Architectural Principles

1. **Financial Integrity (Paise + Immutable Ledger):**
   - All money fields are stored as **integer paise** (`100 paise = ₹1`) to eliminate IEEE-754 floating-point drift.
   - All balance changes (payments, refunds, settlements, shopkeeper credit, supplier credit) write **append-only** entries to `FinancialLedgerEntries` / `*CreditTransactions` with unique `transactionRef` and `idempotencyKey`.
2. **Inventory Concurrency Protection:**
   - Stock mutations use atomic MongoDB conditional updates (`findOneAndUpdate` with `availableStock >= qty`), separating `totalStock`, `reservedStock`, and `availableStock`.
   - Orders reserve stock atomically at placement and release reserved stock on cancellation/expiry/rejection.
   - Multi-document transaction helper automatically uses MongoDB Replica Set sessions when available (`replSet`) and safely falls back to atomic conditional updates + compensating rollbacks on standalone MongoDB instances.
3. **Zero Trust Frontend:**
   - Prices, quantity slabs, contract prices, discounts, GST, delivery fees, credit limits, and payment statuses are **always computed and verified server-side**.
4. **Multi-Role Identity & Isolation:**
   - A single user account (`Users`) can hold multiple roles in `UserRoles`, with seller/wholesaler/delivery operations gated by `Super Admin` verification approval.
   - Shopkeeper credit, Wholesaler supplier credit, and Third-Party Lender loans are strictly separated in schema, UI, and accounting.
5. **Extreme Scalability Design (Target: 100M Users / Minute Capacity Plan):**
   - Explicitly defined and modeled in `docs/CAPACITY_PLANNING.md` (distinguishing active monthly/daily users vs concurrent connections vs peak RPS, read/write split, Redis caching for hot pincode catalogs, CDN edge caching, cursor pagination, async job queues, and MongoDB sharding keys).
