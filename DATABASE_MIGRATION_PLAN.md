# DATABASE_MIGRATION_PLAN.md

## 1. Existing Database State
- **Database Engine:** MongoDB Server running locally on `127.0.0.1:27017`.
- **Pre-existing Collections:** None (new database `kiranasetu_dev`).
- **Topology Note:** Local Windows MongoDB service runs as a standalone instance by default. Multi-document ACID transactions (`session.withTransaction`) require a Replica Set (`rs.initiate()`). Our backend includes a `withTransactionOrFallback()` utility that executes native MongoDB transactions when connected to a Replica Set (staging/production) and uses atomic `findOneAndUpdate` + compensating ledger reversals on standalone dev instances.

## 2. Collection Architecture & Indexing Plan

### Authentication & Identity
- `users`: `_id`, `fullName`, `mobile` (unique index), `email` (sparse unique), `passwordHash`, `roles[]`, `activeRole`, `status`, `deletionRequestedAt`
- `user_roles`: `(userId, role)` unique compound index, `approvalStatus`, `approvedBy`, `metadata`
- `sessions`: `userId`, `refreshTokenHash` (unique), `expiresAt` (TTL index), `revokedAt`, `deviceInfo`
- `otp_requests`: `mobile`, `purpose`, `otpHash`, `attempts`, `expiresAt` (TTL index)
- `addresses`: `userId`, `label`, `line1`, `pincode`, `city`, `state`, `location` (2dsphere GeoJSON index), `isDefault`

### Business, Shops, Wholesalers & Service Areas
- `pincode_service_areas`: `pincode` (unique), `city`, `state`, `areaName`, `isServiceable`, `deliveryRadiusKm`, `location` (2dsphere)
- `shops`: `ownerId`, `name`, `slug` (unique), `serviceablePincodes[]` (multikey index), `location` (2dsphere), `approvalStatus`, `isOpen`, `creditEnabled`, `minOrderPaise`
- `wholesalers`: `ownerId`, `companyName`, `slug` (unique), `category`, `gstin`, `serviceablePincodes[]`, `approvalStatus`, `minOrderPaise`, `supplierCreditEnabled`
- `business_profiles`: `userId`, `businessName`, `businessType`, `gstin`, `verificationStatus`, `documents[]`
- `delivery_partners`: `userId`, `vehicleType`, `vehicleNumber`, `serviceablePincodes[]`, `verificationStatus`, `isAvailable`, `totalEarningsPaise`

### Catalog, Multi-Tier Pricing & Inventory
- `categories`: `name`, `slug` (unique), `parentCategoryId`, `displayOrder`, `isActive`
- `products`: `sellerType` (`shop` | `wholesaler`), `sellerId`, `categoryId`, `name`, `sku`, `barcode`, `brand`, `unit`, `packSize`, `mrpPaise`, `sellingPricePaise`, `wholesalePricePaise`, `bulkPricePaise`, `gstBps` (basis points, e.g. 500 = 5%), `moq`, `maxOrderQty`, `isActive` — compound text & filter indexes `(sellerType, sellerId, categoryId, isActive)`
- `quantity_price_slabs`: `productId`, `minQty`, `maxQty`, `pricePaise` — index `(productId, minQty)`
- `contract_prices`: `(wholesalerId, buyerId, productId)` unique index, `contractPricePaise`, `validUntil`
- `inventories`: `(sellerId, productId)` unique index, `totalStock`, `reservedStock`, `availableStock`, `lowStockThreshold`, `batches[]` (`batchNo`, `expiryDate`, `qty`)
- `stock_movements`: `inventoryId`, `sellerId`, `productId`, `type`, `deltaQty`, `referenceId`, `createdBy`, `createdAt`

### Carts, Orders, RFQs & Purchase Orders
- `carts`: `(userId, mode)` unique index, `items[]`
- `orders`: `orderNumber` (unique), `orderType` (`b2c` | `b2b`), `buyerId`, `sellerType`, `sellerId`, `status`, `paymentMode`, `paymentStatus`, `subtotalPaise`, `discountPaise`, `taxPaise`, `deliveryFeePaise`, `platformFeePaise`, `totalPaise`, `idempotencyKey` (sparse unique), `statusHistory[]`, `substitutionPreference`
- `rfqs`: `rfqNumber` (unique), `buyerId`, `productName`, `categoryId`, `quantity`, `expectedPricePaise`, `pincode`, `status`
- `quotations`: `quotationNumber` (unique), `rfqId`, `wholesalerId`, `offeredPricePaise`, `deliveryChargePaise`, `paymentTerms`, `validUntil`, `status`, `negotiationHistory[]`
- `purchase_orders`: `poNumber` (unique), `buyerId`, `wholesalerId`, `quotationId`, `orderId`, `items[]`, `totalPaise`, `status`, `goodsReceipt`

### Finance, Khata, Supplier Credit & Lender
- `shopkeeper_credit_accounts`: `(shopId, customerId)` unique index, `creditLimitPaise`, `outstandingPaise`, `durationDays`, `status` (`active` | `blocked`)
- `shopkeeper_credit_transactions`: `transactionRef` (unique), `accountId`, `type` (`credit_sale` | `repayment` | `reversal`), `amountPaise`, `balanceAfterPaise`, `dueDate`, `isImmutable: true`
- `supplier_credit_accounts`: `(wholesalerId, buyerId)` unique index, `creditLimitPaise`, `outstandingPaise`, `durationDays`, `status`
- `supplier_credit_transactions`: `transactionRef` (unique), `accountId`, `type`, `amountPaise`, `balanceAfterPaise`, `dueDate`, `isImmutable: true`
- `lender_configs`: `code` (unique), `name`, `isMock`, `isActive`, `supportedTypes[]`
- `lender_applications`: `applicationNumber` (unique), `applicantId`, `lendingType` (`b2c_personal` | `b2b_business`), `orderId`, `lenderCode`, `requestedAmountPaise`, `status`, `isTestData`, `kfsSummary`, `aprBps`, `consentLog`, `repaymentSchedule[]`
- `lender_transactions`: `transactionRef` (unique), `applicationId`, `eventType`, `amountPaise`, `status`, `isTestData`, `rawPayload`
- `payments`: `paymentRef` (unique), `idempotencyKey` (unique), `orderId`, `payerId`, `mode`, `amountPaise`, `status`, `gatewayOrderId`, `gatewayPaymentId`, `webhookVerified`
- `refunds`: `refundRef` (unique), `paymentId`, `orderId`, `amountPaise`, `reason`, `status`
- `settlements`: `settlementRef` (unique), `sellerType`, `sellerId`, `grossPaise`, `platformFeePaise`, `refundDeductionPaise`, `netPayablePaise`, `status`
- `financial_ledger_entries`: `entryRef` (unique), `domain`, `accountType`, `accountId`, `debitPaise`, `creditPaise`, `referenceType`, `referenceId`, `isTestData`, `createdAt`

### Supporting Collections
- `deliveries`, `coupons`, `subscriptions`, `family_lists`, `monthly_budgets`, `pos_bills`, `reviews`, `notifications`, `support_tickets`, `cms_pages`, `faqs`, `system_settings`, `audit_logs`

### Enterprise Governance, Revenue, Notification & Outbox Collections (`Enterprise.ts`)
- `admin_staff_roles`: `code` (unique lowercase), `name`, `description`, `permissions[]`, `isSystemRole`
- `admin_staff_assignments`: `userId` (unique ref `User`), `staffRoleCode`, `customPermissions[]`, `assignedBy`, `isActive`
- `commission_rules`: `(code, version)` unique compound index, `channel`, `revenueType`, `feeMode` (`percentage` | `fixed`), `rateBps`, `fixedPaise`, `minFeePaise`, `maxFeePaise`, `sellerId`, `effectiveFrom`, `effectiveTo`, `isActive`
- `commission_calculation_logs`: `orderId`, `orderNumber`, `ruleId`, `ruleCode`, `ruleVersion`, `grossOrderPaise`, `discountPaise`, `taxPaise`, `deliveryChargesPaise`, `platformFeePaise`, `sellerPayablePaise`, `refundPaise`, `netSettlementPaise`
- `membership_plans` & `seller_subscriptions`: B2C/B2B/Shopkeeper/Wholesaler recurring revenue plans & active subscriptions
- `ad_campaigns`: Sponsored/featured shop & wholesaler campaigns
- `notification_templates` & `notification_logs`: Event templates (`event`, `enabledChannels`), delivery status (`delivered` | `sandbox` | `failed`), `dedupeKey`, `attempts`
- `domain_event_outboxes`: Durable event log (`eventId`, `eventType`, `aggregateType`, `aggregateId`, `targetRoles`, `targetUserIds`, `status`: `pending` | `dispatched` | `dead_letter`)
- Idempotent Startup Migration: `ensureEnterpriseDefaults()` in `backend/src/seeds/ensureDefaults.ts` runs safely on existing MongoDB databases without modifying or deleting existing user, product, or order records.

## 3. Migration & Rollback Strategy
1. Every schema change is additive with explicit schema `version` tags and migration scripts under `backend/src/migrations/`.
2. Production upgrades require pre-migration `mongodump` snapshots stored with SHA-256 checksums.
3. Indexes are built in the background (`background: true` / rolling index build on replica sets) before code deploys rely on them.
4. Financial collections forbid `updateMany`/`deleteMany` in application code; reversals are strictly appended as compensating ledger rows.
