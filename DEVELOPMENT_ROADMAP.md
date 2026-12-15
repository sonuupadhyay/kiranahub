# DEVELOPMENT_ROADMAP.md

## Phased Execution Plan

| Phase | Name | Scope | Key Deliverables |
|---|---|---|---|
| **Phase 1** | Audit & Foundation | Workspace inspection, planning docs, backend/frontend scaffolding, MongoDB connection, JWT + Refresh Token rotation, OTP adapter, Multi-role RBAC | `FEATURE_INVENTORY.md`, `EXISTING_ARCHITECTURE.md`, `DATABASE_MIGRATION_PLAN.md`, Auth & User models, Auth APIs |
| **Phase 2** | Core Data & Public Website | Complete Mongoose schemas, Bhopal seed data (30+ products, 15+ categories, 5 shops, 5 wholesalers, etc.), Blinkit-inspired Public Home, B2C & B2B Marketplaces, CMS/Legal pages | Seed script, Public APIs, Blinkit-grade responsive UI, Pincode & GPS selector, Search autocomplete |
| **Phase 3** | Customer & B2C Shopping | Cart splitting per shop, B2C Checkout, Order timeline, Product substitutions, Customer Dashboard (all 21 modules incl. Monthly Planner, Family List, Repeat Order) | Cart/Order APIs, Customer Dashboard UI |
| **Phase 4** | Retail Shopkeeper & POS | Shop profile/settings, Product & Batch/Expiry Inventory, Atomic stock reservation, Order processing, POS Billing (barcode, offline sync indicator, thermal print), Digital Khata & Shopkeeper Credit | Shopkeeper APIs, POS UI, Digital Khata ledger |
| **Phase 5** | B2B Wholesale, RFQ & Supplier Credit | Business Buyer & Wholesaler onboarding/verification, 5-tier pricing (Slabs, Bulk, Contract Pricing), Wholesaler comparison, RFQ & Negotiation threads, Quotations, POs, Goods Receipts, Supplier Credit | B2B/RFQ/PO/Supplier Credit APIs & Dashboards |
| **Phase 6** | Third-Party Lender Integration | Modular Lender Adapter, Mock Lender Engine (`TEST DATA`), Consent, KYC initiation, Eligibility, KFS & APR disclosures, Agreement, Disbursement, Repayment schedule & webhooks | Lender APIs, Customer/Business Financing UI |
| **Phase 7** | Payments, Delivery & Admin | Payment Gateway adapter + Idempotency + Webhook verification, Refunds, Settlements, Reconciliation, Delivery Partner Portal (B2C/B2B), Super Admin Dashboard (all 37 modules), Commissions & CMS | Payment/Settlement/Delivery/Admin APIs & UI |
| **Phase 8** | Security, Testing, Load & Deployment | Unit/Integration/Concurrency/RBAC tests, OpenAPI/Swagger, Security audit, Load & Stress testing, Docker, CI/CD, Capacity Planning & Ops Docs | Test suite, Load report, `docs/*`, `README.md` |
