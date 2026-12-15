# KiranaSetu — Software Requirements Specification (SRS)

## 1. Vision & Scope
**"Retail bhi. Wholesale bhi. Credit bhi."** — *Your Local Business Marketplace*  
Launch City: **Bhopal, Madhya Pradesh, India** (`462001`, `462011`, `462016`, `462023`, `462026`, `462030`), engineered for pan-India pincode expansion.

## 2. User Roles & Access Matrix
1. **Customer (`customer`):** Pincode/GPS shop discovery, B2C grocery shopping, multi-shop split checkout, order tracking, wishlist, Digital Khata, lender financing (`Mock Adapter` in dev), monthly planner, family lists, subscriptions.
2. **Business Buyer (`business_buyer`):** Business registration & verification (GSTIN optional per business category), wholesale discovery, supplier price/MOQ comparison, slab & contract pricing, bulk orders, RFQs & quotations, purchase orders, supplier credit, business financing.
3. **Retail Shopkeeper (`retail_shopkeeper`):** Admin-approved local kirana storefront, independent inventory with batches & expiry, POS billing with barcode/offline sync, Digital Khata & shopkeeper credit (7/15/30-day terms), B2C order fulfillment, reports.
4. **Wholesaler / Distributor (`wholesaler`):** Admin-approved wholesale business, bulk SKUs, MOQ, quantity price slabs, buyer-specific contract pricing, RFQ quotations & negotiation, B2B orders & POs, supplier credit management.
5. **Delivery Partner (`delivery_partner`):** Admin-approved courier partner, pincode-scoped delivery queue, pickup/in-transit/delivered updates with proof URL, earnings tracking.
6. **Super Admin (`super_admin`):** Platform governance, seller/buyer/delivery verification approvals, pincodes, categories, product moderation, orders, refunds, settlements, credit monitoring (without overriding lender underwriting), configurable commissions, CMS & legal pages, audit logs.

## 3. Non-Functional Requirements
- **Monetary Integrity:** Integer paise storage (`100 paise = ₹1`) everywhere; append-only immutable ledgers.
- **Inventory Integrity:** Atomic `availableStock >= qty` reservations preventing overselling under concurrency.
- **Security:** `bcryptjs` password hashing, JWT + Refresh Token rotation, Helmet, CORS, rate-limiting, NoSQL sanitization, Zod validation, HMAC-verified webhooks, and RBAC.
