# Database Architecture (`docs/DATABASE.md`)

KiranaSetu uses MongoDB via Mongoose with normalized collections, strict unique constraints, multikey pincode indexes, and `2dsphere` geospatial indexes.

## Collections Summary
- **Authentication & Users:** `users`, `userroles`, `sessions` (TTL), `otprequests` (TTL), `addresses` (`2dsphere`)
- **Marketplace & Geography:** `pincodeserviceareas` (`2dsphere`), `shops` (`2dsphere`, multikey `serviceablePincodes`), `wholesalers`, `businessprofiles`, `deliverypartners`
- **Catalog & Inventory:** `categories`, `products` (text + compound indexes), `quantitypriceslabs`, `contractprices` (unique `(wholesalerId, buyerId, productId)`), `inventories` (unique `(sellerId, productId)`), `stockmovements`
- **Orders & B2B Trade:** `carts` (unique `(userId, mode)`), `orders` (`idempotencyKey` sparse unique), `rfqs`, `quotations`, `purchaseorders`, `deliveries`, `posbills` (`clientGeneratedId` sparse unique)
- **Finance & Credit:** `shopkeepercreditaccounts`, `shopkeepercredittransactions` (`isImmutable: true`), `suppliercreditaccounts`, `suppliercredittransactions` (`isImmutable: true`), `lenderconfigs`, `lenderapplications`, `lendertransactions`, `payments`, `refunds`, `settlements`, `financialledgerentries` (`isImmutable: true`)
- **Platform:** `coupons`, `subscriptions`, `familylists`, `monthlybudgets`, `reviews`, `notifications`, `supporttickets`, `auditlogs`, `cmspages`, `faqs`, `systemsettings`
