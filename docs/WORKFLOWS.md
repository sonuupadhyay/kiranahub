# End-to-End Business Workflows (`docs/WORKFLOWS.md`)

1. **B2C Pincode Discovery & Multi-Shop Split Checkout:**
   - Customer selects Bhopal pincode (e.g., `462001`) → views only serviceable approved Kiranas → adds items to cart → checkout groups items by `sellerId`, reserves inventory atomically per SKU, and creates independent `Order` + `Delivery` + `Payment` / `ShopkeeperCreditTransaction` records per shop.
2. **Digital Khata & Shopkeeper Credit:**
   - Shopkeeper approves customer mobile with a limit (e.g., ₹5,000) and term (7/15/30 days) → customer buys via Online Checkout or Shopkeeper POS using `shopkeeper_credit` → immutable `ShopkeeperCreditTransaction` is appended → repayments or reversals append new immutable entries without altering history.
3. **B2B 5-Tier Pricing & RFQ-to-PO Flow:**
   - Business Buyer searches & compares wholesalers → pricing engine checks Buyer-Specific `ContractPrice` → `QuantityPriceSlab` → `BulkPrice` → `WholesalePrice` → Buyer posts `RFQ` → Wholesaler submits/revises `Quotation` with auditable negotiation log → Buyer accepts → Draft `PurchaseOrder` created automatically.
4. **Third-Party Lender Financing (Mock Adapter in Sandbox):**
   - Applicant gives explicit RBI borrower consent & KYC initiation → Adapter evaluates eligibility & generates KFS + APR + 3-day cooling-off disclosure (`isTestData: true`) → Applicant accepts agreement → Direct disbursement & repayment schedule recorded.
5. **Payment Verification & Idempotency:**
   - Client initiates checkout with `idempotencyKey` → Gateway order created → Verification happens strictly server-side via `/api/payments/verify` or HMAC-signed `/api/payments/webhook` with duplicate `eventId` protection.
