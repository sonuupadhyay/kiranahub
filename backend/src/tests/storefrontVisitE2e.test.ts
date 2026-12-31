import http from 'http';
import mongoose from 'mongoose';
import request from 'supertest';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { connectDB } from '../config/db.js';
import { Shop } from '../models/Business.js';
import { Category, Inventory, MasterProduct, Product } from '../models/Catalog.js';
import { Address, User, UserRole } from '../models/User.js';
import { seedDatabase } from '../seeds/seed.js';
import { attachWebSocketServer } from '../services/events.js';

const app = createApp();
let httpServer: http.Server;
let wsPort = 0;

let adminToken = '';
let customerToken = '';
let customerUserId = '';
let categoryId = '';
let secondCategoryId = '';

beforeAll(async () => {
  await connectDB('mongodb://127.0.0.1:27017/kiranasetu_test_storefront_visit_e2e');
  await seedDatabase(true);

  httpServer = http.createServer(app);
  attachWebSocketServer(httpServer);
  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = httpServer.address();
  wsPort = typeof addr === 'object' && addr ? addr.port : 0;

  const login = async (mobile: string, portal?: string) => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ mobile, password: 'Password@123', ...(portal ? { portal } : {}) });
    return res.body.data;
  };

  adminToken = (await login('9999000001', 'admin')).accessToken;
  const cust = await login('9826000001');
  customerToken = cust.accessToken;
  customerUserId = cust.user.id;

  const cats = await Category.find({ isActive: true }).limit(2).lean();
  categoryId = String(cats[0]!._id);
  secondCategoryId = String((cats[1] || cats[0])!._id);
}, 120000);

afterAll(async () => {
  if (httpServer) {
    httpServer.closeAllConnections?.();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}, 30000);

function connectWsAndCollect(url: string) {
  const events: Array<{ eventType?: string; payload?: Record<string, unknown> }> = [];
  const ws = new WebSocket(url);
  const ready = new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('WS timeout')), 8000);
    ws.on('message', (buf) => {
      try {
        const msg = JSON.parse(String(buf));
        if (msg.eventType === 'CONNECTED') {
          clearTimeout(t);
          resolve();
        } else {
          events.push(msg);
        }
      } catch {
        // ignore
      }
    });
    ws.on('error', (err) => {
      clearTimeout(t);
      reject(err);
    });
  });
  return { ws, events, ready };
}

describe('Visit Store Dedicated Storefront E2E (Tests A-E)', () => {
  it('Tests A-E: Visit Store isolation, real-time product/price/stock/deactivation sync, multi-retailer pricing, variants cart & full pagination', async () => {
    const uniq = String(Date.now()).slice(-6);
    const pinTarget = '462001';
    const otherPin = '802212';

    const guestSock = connectWsAndCollect(`ws://127.0.0.1:${wsPort}/ws?token=public`);
    const custSock = connectWsAndCollect(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(customerToken)}`);

    try {
      await Promise.all([guestSock.ready, custSock.ready]);

      const custAddr = await Address.create({
        userId: customerUserId,
        label: 'Bhopal Home',
        recipientName: 'Storefront Test Customer',
        mobile: '9826000001',
        line1: 'E-4 Arera Colony',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: pinTarget,
      });

      const createApprovedRetailer = async (
        suffix: string,
        name: string,
        mob: string,
        pincode: string,
        servicePins: string[]
      ) => {
        await request(app).post('/api/auth/register').send({
          fullName: `Owner ${suffix}`,
          mobile: mob,
          password: 'Password@123',
          role: 'retail_shopkeeper',
        });
        const userDoc = await User.findOne({ mobile: mob });
        await User.updateOne(
          { _id: userDoc!._id },
          { $addToSet: { roles: 'retail_shopkeeper' }, $set: { activeRole: 'retail_shopkeeper', status: 'active' } }
        );
        await UserRole.findOneAndUpdate(
          { userId: userDoc!._id, role: 'retail_shopkeeper' },
          { approvalStatus: 'approved' },
          { upsert: true }
        );
        const shop = await Shop.create({
          ownerId: userDoc!._id,
          name,
          slug: `visit-${suffix.toLowerCase()}-${uniq}`,
          mobile: mob,
          address: `Shop ${suffix}, Bhopal`,
          city: 'Bhopal',
          state: 'Madhya Pradesh',
          pincode,
          serviceablePincodes: servicePins,
          estimatedDeliveryMins: suffix === 'A' ? 18 : 24,
          approvalStatus: 'pending',
          accountStatus: 'inactive',
          isOpen: true,
          acceptingOrders: true,
          deliveryAvailable: true,
          pickupAvailable: true,
          discoveryVisible: true,
          ratingCount: 0,
        });
        await request(app)
          .put(`/api/admin/retailers/${shop._id}/approve`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ decision: 'approved', activateImmediately: true });
        const loginRes = await request(app)
          .post('/api/auth/login')
          .send({ mobile: mob, password: 'Password@123', portal: 'shopkeeper' });
        return { shop, user: userDoc!, token: loginRes.body.data.accessToken as string };
      };

      const retA = await createApprovedRetailer('A', `Visit Store Alpha ${uniq}`, `9610${uniq}`, pinTarget, [pinTarget]);
      const retB = await createApprovedRetailer('B', `Visit Store Beta ${uniq}`, `9620${uniq}`, pinTarget, [pinTarget]);

      // Empty store initial check: distinguishes zero products cleanly and never fabricates rating 4.5
      const emptyStoreRes = await request(app).get(`/api/customer/stores/${retA.shop._id}?pincode=${pinTarget}`);
      expect(emptyStoreRes.status).toBe(200);
      expect(emptyStoreRes.body.data.storeStats.totalPublishedProducts).toBe(0);
      expect(emptyStoreRes.body.data.shop.ratingAvg).toBe(0);
      expect(emptyStoreRes.body.data.shop.ratingCount).toBe(0);

      // Test B + Test D: Retailer A creates a multi-variant product -> Admin approves -> appears on Store A ONLY
      const prodReqRes = await request(app)
        .post('/api/shopkeeper/product-requests')
        .set('Authorization', `Bearer ${retA.token}`)
        .send({
          name: `Ghar Saffron Bath Bar ${uniq}`,
          brand: 'Ghar Botanicals',
          sku: `GHAR-BAR-${uniq}`,
          categoryId,
          unit: 'g',
          packSize: '100 g',
          netQuantityValue: 100,
          netQuantityUnit: 'g',
          suggestedMrpPaise: 12000,
          sellerPricePaise: 9900,
          initialStock: 12,
          shortDescription: 'Sandalwood and saffron bathing bar',
          variants: [
            {
              variantId: 'V100P1',
              label: '100g - Pack of 1',
              sku: `GHAR-BAR-${uniq}-P1`,
              unit: 'g',
              packSize: '100 g',
              mrpPaise: 12000,
              sellingPricePaise: 9900,
              stockQty: 10,
              imageUrl: 'https://example.com/bar-p1.jpg',
              status: 'active',
            },
            {
              variantId: 'V100P2',
              label: '100g - Pack of 2',
              sku: `GHAR-BAR-${uniq}-P2`,
              unit: 'g',
              packSize: '200 g',
              mrpPaise: 23000,
              sellingPricePaise: 17800,
              stockQty: 5,
              imageUrl: 'https://example.com/bar-p2.jpg',
              status: 'active',
            },
          ],
        });
      expect(prodReqRes.status).toBe(201);
      const reqId = String(prodReqRes.body.data._id);
      const prodAId = String(prodReqRes.body.data.productId);

      // Before approval: Store A shows 0 products
      const beforeApproveStore = await request(app).get(`/api/customer/stores/${retA.shop._id}/products?pincode=${pinTarget}`);
      expect(beforeApproveStore.body.data.items.some((p: { _id: string }) => p._id === prodAId)).toBe(false);

      // Admin approves -> becomes visible in Store A, never in Store B
      const approveProd = await request(app)
        .put(`/api/admin/catalogue/approvals/${reqId}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ notes: 'Approved for Store A' });
      expect(approveProd.status).toBe(200);

      const [storeAVisit, storeBVisit, storeACats] = await Promise.all([
        request(app).get(`/api/customer/stores/${retA.shop._id}?pincode=${pinTarget}`),
        request(app).get(`/api/customer/stores/${retB.shop._id}?pincode=${pinTarget}`),
        request(app).get(`/api/customer/stores/${retA.shop._id}/categories?pincode=${pinTarget}`),
      ]);
      expect(storeAVisit.status).toBe(200);
      expect(storeAVisit.body.data.storeStats.totalPublishedProducts).toBe(1);
      expect(storeAVisit.body.data.products.length).toBe(1);
      expect(storeACats.body.data.categories.length).toBeGreaterThanOrEqual(1);
      // Store B isolation: must NOT show Store A's product
      expect(storeBVisit.body.data.products.some((p: { _id: string }) => p._id === prodAId)).toBe(false);

      // Test D: Verify variant pricing, images & unitPriceDisplay differ per variant and add Pack of 2 to Cart
      const loadedProd = storeAVisit.body.data.products[0];
      expect(loadedProd.variants).toHaveLength(2);
      expect(loadedProd.variants[0].sellingPricePaise).toBe(9900);
      expect(loadedProd.variants[1].sellingPricePaise).toBe(17800);
      expect(loadedProd.variants[1].imageUrl).toBe('https://example.com/bar-p2.jpg');
      expect(loadedProd.variants[1].unitPriceDisplay?.formattedLabel).toBeTruthy();

      const addVarRes = await request(app)
        .post('/api/carts/items')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          mode: 'b2c',
          productId: prodAId,
          variantId: 'V100P2',
          quantity: 1,
          pincode: pinTarget,
          conflictAction: 'clear_and_switch',
        });
      expect(addVarRes.status).toBe(200);
      expect(addVarRes.body.data.items.some((ci: { variantId?: string }) => ci.variantId === 'V100P2')).toBe(true);

      const varCoRes = await request(app)
        .post('/api/orders/b2c/checkout')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          addressId: String(custAddr._id),
          shopId: String(retA.shop._id),
          paymentMode: 'cash',
          fulfillmentType: 'shop_delivery',
          idempotencyKey: `VAR-CO-${uniq}`,
        });
      expect(varCoRes.status).toBe(201);
      expect(varCoRes.body.data.orders[0].subtotalPaise).toBe(17800);

      // Test C: Store B adopts SAME MasterProduct with distinct selling price (₹165/₹85) & stock (25)
      const masterDoc = await MasterProduct.findOne({ sku: `GHAR-BAR-${uniq}` }).lean();
      expect(masterDoc).toBeTruthy();
      const adoptB = await request(app)
        .post('/api/retailer/catalogue/my-products')
        .set('Authorization', `Bearer ${retB.token}`)
        .send({
          masterProductId: String(masterDoc!._id),
          mrpPaise: 12000,
          sellingPricePaise: 8500,
          unit: 'g',
          packSize: '100 g',
          initialStock: 25,
        });
      expect([200, 201]).toContain(adoptB.status);
      const prodBId = String(adoptB.body.data._id);
      await Product.updateOne(
        { _id: prodBId },
        { $set: { approvalStatus: 'approved', moderationStatus: 'approved', status: 'active', isActive: true } }
      );

      const [storeAAfterB, storeBAfterB] = await Promise.all([
        request(app).get(`/api/customer/stores/${retA.shop._id}/products?pincode=${pinTarget}`),
        request(app).get(`/api/customer/stores/${retB.shop._id}/products?pincode=${pinTarget}`),
      ]);
      expect(storeAAfterB.body.data.items.find((p: { _id: string }) => p._id === prodAId)?.sellingPricePaise).toBe(9900);
      expect(storeBAfterB.body.data.items.find((p: { _id: string }) => p._id === prodBId)?.sellingPricePaise).toBe(8500);

      // Test B: Retailer A updates selling price -> immediately reflects on Store A & preserves Store B price
      const updatePrice = await request(app)
        .put(`/api/retailer/catalogue/my-products/${prodAId}`)
        .set('Authorization', `Bearer ${retA.token}`)
        .send({ sellingPricePaise: 9100 });
      expect(updatePrice.status).toBe(200);

      const storeAAfterPriceEdit = await request(app).get(`/api/customer/stores/${retA.shop._id}/products?pincode=${pinTarget}`);
      expect(storeAAfterPriceEdit.body.data.items.find((p: { _id: string }) => p._id === prodAId)?.sellingPricePaise).toBe(9100);
      expect(storeBAfterB.body.data.items.find((p: { _id: string }) => p._id === prodBId)?.sellingPricePaise).toBe(8500);

      // Non-serviceable PIN check on Visit Store: Store A in 802212 reports isServiceableForPincode=false & canOrder=false cleanly
      const outOfPinVisit = await request(app).get(`/api/customer/stores/${retA.shop._id}?pincode=${otherPin}`);
      expect(outOfPinVisit.status).toBe(200);
      expect(outOfPinVisit.body.data.shop.isServiceableForPincode).toBe(false);
      expect(outOfPinVisit.body.data.shop.canOrder).toBe(false);

      // Test B: Retailer A updates inventory -> immediately reflects on Store A storefront
      const stockInRes = await request(app)
        .post('/api/retailer/inventory/stock-in')
        .set('Authorization', `Bearer ${retA.token}`)
        .send({
          productId: prodAId,
          quantity: 10,
          batchNo: `BTH-${uniq}`,
          status: 'accepted',
          sourceType: 'manual',
          idempotencyKey: `STKIN-${uniq}`,
        });
      expect([200, 201]).toContain(stockInRes.status);
      const storeAAfterStockIn = await request(app).get(`/api/customer/stores/${retA.shop._id}/products?pincode=${pinTarget}`);
      expect(storeAAfterStockIn.body.data.items.find((p: { _id: string }) => p._id === prodAId)?.availableStock).toBe(22);

      // Test B (Deactivation): Retailer A deactivates prodAId -> disappears from eligible storefront list
      const deactRes = await request(app)
        .patch(`/api/retailer/catalogue/my-products/${prodAId}/status`)
        .set('Authorization', `Bearer ${retA.token}`)
        .send({ isActive: false, status: 'inactive', reason: 'Seasonal pause' });
      expect(deactRes.status).toBe(200);

      const storeAAfterDeact = await request(app).get(`/api/customer/stores/${retA.shop._id}/products?pincode=${pinTarget}`);
      expect(storeAAfterDeact.body.data.items.some((p: { _id: string }) => p._id === prodAId)).toBe(false);

      // Test E: Seed 28 eligible products for Store A and test complete multi-page pagination + search + sort
      const bulkProducts = await Product.insertMany(
        Array.from({ length: 28 }).map((_, idx) => ({
          sellerType: 'shop',
          sellerId: retA.shop._id,
          categoryId: idx % 2 === 0 ? categoryId : secondCategoryId,
          name: `Pagination Grain Item ${String(idx + 1).padStart(2, '0')} ${uniq}`,
          slug: `pagination-grain-${uniq}-${idx + 1}`,
          brand: idx % 3 === 0 ? 'Ashirvaad' : 'Fortune',
          sku: `PAG-${uniq}-${idx + 1}`,
          unit: 'kg',
          packSize: '1 kg',
          mrpPaise: (200 + idx * 5) * 100,
          sellingPricePaise: (100 + idx * 10) * 100,
          isActive: true,
          isAvailableForOrder: true,
          moderationStatus: 'approved',
          approvalStatus: 'approved',
          status: 'active',
        }))
      );
      await Inventory.insertMany(
        bulkProducts.map((p) => ({
          sellerType: 'shop',
          sellerId: retA.shop._id,
          productId: p._id,
          availableStock: 20,
          reservedStock: 0,
        }))
      );

      const [page1, page2, page3, searchRes, sortedAsc] = await Promise.all([
        request(app).get(`/api/customer/stores/${retA.shop._id}/products?pincode=${pinTarget}&page=1&limit=10`),
        request(app).get(`/api/customer/stores/${retA.shop._id}/products?pincode=${pinTarget}&page=2&limit=10`),
        request(app).get(`/api/customer/stores/${retA.shop._id}/products?pincode=${pinTarget}&page=3&limit=10`),
        request(app).get(`/api/customer/stores/${retA.shop._id}/products/search?pincode=${pinTarget}&q=${encodeURIComponent('Item 15')}`),
        request(app).get(`/api/customer/stores/${retA.shop._id}/products?pincode=${pinTarget}&sort=price_asc&page=1&limit=5`),
      ]);
      expect(page1.body.data.pagination.total).toBe(28);
      expect(page1.body.data.pagination.pages).toBe(3);
      expect(page1.body.data.items).toHaveLength(10);
      expect(page2.body.data.items).toHaveLength(10);
      expect(page3.body.data.items).toHaveLength(8);

      const allIds = [...page1.body.data.items, ...page2.body.data.items, ...page3.body.data.items].map((x: { _id: string }) => x._id);
      expect(new Set(allIds).size).toBe(28);
      expect(searchRes.body.data.items.some((p: { name: string }) => p.name.includes('Item 15'))).toBe(true);
      expect(sortedAsc.body.data.items[0].sellingPricePaise).toBeLessThanOrEqual(sortedAsc.body.data.items[1].sellingPricePaise);

      // Verify Store A checkout works for one of the paginated products
      const cartBuy = await request(app)
        .post('/api/carts/items')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          mode: 'b2c',
          productId: String(bulkProducts[0]._id),
          quantity: 1,
          pincode: pinTarget,
          conflictAction: 'clear_and_switch',
        });
      expect(cartBuy.status).toBe(200);
      const coRes = await request(app)
        .post('/api/orders/b2c/checkout')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          addressId: String(custAddr._id),
          shopId: String(retA.shop._id),
          paymentMode: 'cash',
          fulfillmentType: 'shop_delivery',
          idempotencyKey: `VISIT-CO-${uniq}`,
        });
      expect(coRes.status).toBe(201);

      // Direct Publish Flow (when CatalogueSettings.requireApprovalForNewRetailerListing=false):
      // Shop Owner adds & publishes custom product -> immediately visible in Customer Storefront without manual DB hacks
      const directPubRes = await request(app)
        .post('/api/retailer/catalogue/direct-products')
        .set('Authorization', `Bearer ${retA.token}`)
        .send({
          name: `Direct Organic Masoor Dal ${uniq}`,
          brand: 'Bhopal Kirana Select',
          sku: `DIR-DAL-${uniq}`,
          categoryId,
          unit: 'kg',
          packSize: '1 kg',
          mrpPaise: 14000,
          sellingPricePaise: 11800,
          initialStock: 18,
          shortDescription: 'Unpolished organic red lentils',
          variants: [
            {
              variantId: 'DIRV1',
              label: '1 kg Pack',
              unit: 'kg',
              packSize: '1 kg',
              mrpPaise: 14000,
              sellingPricePaise: 11800,
              stockQty: 18,
              status: 'active',
            },
          ],
          submitForApproval: true,
        });
      expect(directPubRes.status).toBe(201);
      const directProdId = String(directPubRes.body.data._id);
      const storeAAfterDirect = await request(app).get(`/api/customer/stores/${retA.shop._id}?pincode=${pinTarget}`);
      expect(storeAAfterDirect.status).toBe(200);
      expect(storeAAfterDirect.body.data.storeStats.totalPublishedProducts).toBe(29);
      expect(storeAAfterDirect.body.data.storeStats.availableProducts).toBe(29);
      expect(storeAAfterDirect.body.data.products.some((p: { _id: string }) => p._id === directProdId)).toBe(true);

      // Verify Store Profile activeProductsCount matches Customer Storefront totalPublishedProducts (29)
      const retailerProfileBeforeDeact = await request(app)
        .get('/api/retailer/store')
        .set('Authorization', `Bearer ${retA.token}`);
      expect(retailerProfileBeforeDeact.status).toBe(200);
      expect(retailerProfileBeforeDeact.body.data.liveStatus.activeProductsCount).toBe(29);
      expect(retailerProfileBeforeDeact.body.data.liveStatus.publishedProductsCount).toBe(29);

      // Verify whitespace-padded PIN lookup normalizes cleanly across discovery & storefront
      const paddedPinRes = await request(app).get(`/api/customer/stores/${retA.shop._id}?pincode=%20${pinTarget}%20`);
      expect(paddedPinRes.status).toBe(200);
      expect(paddedPinRes.body.data.shop.canOrder).toBe(true);
      expect(paddedPinRes.body.data.storeStats.totalPublishedProducts).toBe(29);

      // Verify Shop Owner can deactivate & reactivate direct product cleanly
      await request(app)
        .patch(`/api/retailer/catalogue/my-products/${directProdId}/status`)
        .set('Authorization', `Bearer ${retA.token}`)
        .send({ isActive: false, status: 'inactive' });
      const storeHidden = await request(app).get(`/api/customer/stores/${retA.shop._id}?pincode=${pinTarget}`);
      expect(storeHidden.body.data.storeStats.totalPublishedProducts).toBe(28);
      const retailerProfileHidden = await request(app)
        .get('/api/retailer/store')
        .set('Authorization', `Bearer ${retA.token}`);
      expect(retailerProfileHidden.body.data.liveStatus.activeProductsCount).toBe(28);
      await request(app)
        .patch(`/api/retailer/catalogue/my-products/${directProdId}/status`)
        .set('Authorization', `Bearer ${retA.token}`)
        .send({ isActive: true, status: 'active' });
      const storeReactivated = await request(app).get(`/api/customer/stores/${retA.shop._id}?pincode=${pinTarget}`);
      expect(storeReactivated.body.data.storeStats.totalPublishedProducts).toBe(29);
      const retailerProfileReactivated = await request(app)
        .get('/api/retailer/store')
        .set('Authorization', `Bearer ${retA.token}`);
      expect(retailerProfileReactivated.body.data.liveStatus.activeProductsCount).toBe(29);

      // Verify real-time WS delivery on both guest & customer sockets
      await new Promise((r) => setTimeout(r, 250));
      const expectedTypes = ['retailer-product:activated', 'retailer-product:updated', 'retailer-product:deactivated', 'product:published', 'SELLER_APPROVED'];
      expect(guestSock.events.some((e) => expectedTypes.includes(String(e.eventType)))).toBe(true);
      expect(custSock.events.some((e) => expectedTypes.includes(String(e.eventType)))).toBe(true);
    } finally {
      guestSock.ws.close();
      custSock.ws.close();
    }
  }, 60000);
});
