import http from 'http';
import mongoose from 'mongoose';
import request from 'supertest';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { connectDB } from '../config/db.js';
import { Shop } from '../models/Business.js';
import { Category, MasterProduct, Product } from '../models/Catalog.js';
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

beforeAll(async () => {
  await connectDB('mongodb://127.0.0.1:27017/kiranasetu_test_customer_discovery_e2e');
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

  const adm = await login('9999000001', 'admin');
  adminToken = adm.accessToken;

  const cust = await login('9826000001');
  customerToken = cust.accessToken;
  customerUserId = cust.user.id;

  const cat = await Category.findOne({ isActive: true }).lean();
  categoryId = String(cat!._id);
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
  const events: Array<{ eventType?: string; payload?: Record<string, unknown>; guest?: boolean }> = [];
  const ws = new WebSocket(url);
  const ready = new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('WS connect timeout')), 8000);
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

describe('Customer Storefront Discovery, Multi-Retailer, Real-Time WS, PIN Isolation & E2E Workflows', () => {
  it('Workflows A-E: Retailer onboarding -> Admin approval -> 802212 Store/Product/Multi-offer discovery -> Live WS -> Cart/Checkout -> Negative checks', async () => {
    const uniq = String(Date.now()).slice(-6);
    const pinTarget = '802212';
    const pinIsolated = '999888';

    // Connect both a guest Customer WS and an authenticated Customer WS
    const guestSock = connectWsAndCollect(`ws://127.0.0.1:${wsPort}/ws?token=public`);
    const custSock = connectWsAndCollect(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(customerToken)}`);
    try {
    await Promise.all([guestSock.ready, custSock.ready]);

    // Register Customer delivery address in 802212 for checkout
    const custAddr = await Address.create({
      userId: customerUserId,
      label: 'Home 802212',
      recipientName: 'Test Customer',
      mobile: '9826000001',
      line1: '12 Main Bazar Road, Karakat',
      city: 'Rohtas',
      state: 'Bihar',
      pincode: pinTarget,
    });

    // Helper to register and approve a shopkeeper with custom Shop PIN
    const createRetailerShop = async (suffix: string, shopName: string, mob: string, pin: string, servicePins: string[]) => {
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
      const createdShop = await Shop.create({
        ownerId: userDoc!._id,
        name: shopName,
        slug: `${suffix.toLowerCase()}-${uniq}`,
        mobile: mob,
        address: `Plot ${suffix}, Rohtas`,
        city: 'Rohtas',
        state: 'Bihar',
        pincode: pin,
        serviceablePincodes: servicePins,
        estimatedDeliveryMins: suffix === 'A' ? 22 : 16,
        approvalStatus: 'pending',
        accountStatus: 'inactive',
        isOpen: false,
        acceptingOrders: true,
        deliveryAvailable: true,
        discoveryVisible: true,
      });
      const tokRes = await request(app)
        .post('/api/auth/login')
        .send({ mobile: mob, password: 'Password@123', portal: 'shopkeeper' });
      return { shop: createdShop, user: userDoc!, token: tokRes.body.data?.accessToken as string };
    };

    // Pending shop must NOT appear in customer discovery yet (Workflow E)
    const retA = await createRetailerShop('A', `Rohtas Super Mart ${uniq}`, `9510${uniq}`, pinTarget, []);
    const preApproveStores = await request(app).get(`/api/customer/stores/nearby?pinCode=${pinTarget}`);
    expect(preApproveStores.status).toBe(200);
    expect(preApproveStores.body.data.items.some((s: { _id: string }) => s._id === String(retA.shop._id))).toBe(false);

    // Admin approves Retailer A -> triggers SELLER_APPROVED WS event & activates Store
    const approveARes = await request(app)
      .put(`/api/admin/retailers/${retA.shop._id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', activateImmediately: true });
    expect(approveARes.status).toBe(200);

    // Re-login Retailer A now that shop is approved & active
    const retALogin = await request(app)
      .post('/api/auth/login')
      .send({ mobile: `9510${uniq}`, password: 'Password@123', portal: 'shopkeeper' });
    const retAToken = retALogin.body.data.accessToken as string;

    // Customer discovery in 802212 MUST already match Store A even via primary `pincode: '802212'`
    // AND Homepage-feed reflects real storeCount & real ETA (not 0 / not fake when empty)
    const [storesA802212, hp802212BeforeProd, hp999888Empty] = await Promise.all([
      request(app).get(`/api/customer/stores/nearby?pinCode=${pinTarget}`),
      request(app).get(`/api/homepage-feed?pincode=${pinTarget}`),
      request(app).get(`/api/homepage-feed?pincode=${pinIsolated}`),
    ]);
    expect(storesA802212.status).toBe(200);
    expect(storesA802212.body.data.totalEligible).toBe(1);
    expect(storesA802212.body.data.items[0].name).toBe(`Rohtas Super Mart ${uniq}`);
    expect(hp802212BeforeProd.body.data.serviceable).toBe(true);
    expect(hp802212BeforeProd.body.data.storeStats.totalStores).toBe(1);
    expect(hp802212BeforeProd.body.data.storeStats.avgEtaMins).toBe(22);

    // Workflow D: Unserviceable PIN 999888 has 0 stores, serviceable: false, avgEtaMins: null (never fake!)
    expect(hp999888Empty.body.data.serviceable).toBe(false);
    expect(hp999888Empty.body.data.storeStats.totalStores).toBe(0);
    expect(hp999888Empty.body.data.storeStats.avgEtaMins).toBeNull();

    // Workflow D: 462001 Bhopal stores do NOT leak Rohtas store; 802212 does NOT leak Bhopal stores
    const storesBhopal = await request(app).get('/api/customer/stores/nearby?pinCode=462001');
    expect(storesBhopal.body.data.items.some((s: { _id: string }) => s._id === String(retA.shop._id))).toBe(false);

    // Storefront product creation by Retailer A (pending product MUST stay hidden from Customer until Admin approves)
    const prodAReqRes = await request(app)
      .post('/api/shopkeeper/product-requests')
      .set('Authorization', `Bearer ${retAToken}`)
      .send({
        name: `Sonachur Premium Rice ${uniq}`,
        brand: 'Rohtas Harvest',
        sku: `RHT-RICE-${uniq}`,
        categoryId,
        unit: 'kg',
        packSize: '1 kg',
        suggestedMrpPaise: 11000,
        sellerPricePaise: 9500,
        initialStock: 15,
        description: 'Aged Bihar Sonachur rice freshly milled.',
        variants: [
          {
            variantId: 'V1KG',
            label: '1 kg Pack',
            sku: `RHT-RICE-${uniq}-1KG`,
            unit: 'kg',
            packSize: '1 kg',
            mrpPaise: 11000,
            sellingPricePaise: 9500,
            stockQty: 15,
            status: 'active',
          },
        ],
      });
    expect(prodAReqRes.status).toBe(201);
    const reqAId = String(prodAReqRes.body.data._id);
    const prodAId = String(prodAReqRes.body.data.productId);

    // Before Admin approves: hidden from Customer API (`/api/customer/products?pinCode=802212`)
    const custProdsPre = await request(app).get(`/api/customer/products?pinCode=${pinTarget}`);
    expect(custProdsPre.body.data.items.some((p: { _id: string }) => p._id === prodAId)).toBe(false);

    // Admin approves product request -> transitions Product A to active & publishes WS event
    const appProdARes = await request(app)
      .put(`/api/admin/catalogue/approvals/${reqAId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Approved for 802212 storefront' });
    expect(appProdARes.status).toBe(200);

    // Now Store A's product IS dynamically visible across Customer Homepage, Storefront, Search, Categories & Product Detail
    const [custProdsPost, custSearchPost, custCatsPost, storeProdsPost, hpPost] = await Promise.all([
      request(app).get(`/api/customer/products?pinCode=${pinTarget}`),
      request(app).get(`/api/customer/products/search?q=Sonachur&pinCode=${pinTarget}`),
      request(app).get(`/api/customer/categories?pinCode=${pinTarget}`),
      request(app).get(`/api/customer/stores/${retA.shop._id}/products?pinCode=${pinTarget}`),
      request(app).get(`/api/homepage-feed?pincode=${pinTarget}`),
    ]);
    expect(custProdsPost.body.data.items.some((p: { _id: string; sellingPricePaise: number }) => p._id === prodAId && p.sellingPricePaise === 9500)).toBe(true);
    expect(custSearchPost.body.data.items.some((p: { _id: string }) => p._id === prodAId)).toBe(true);
    expect(custCatsPost.body.data.some((c: { _id: string; productCount: number }) => c._id === categoryId && c.productCount >= 1)).toBe(true);
    expect(storeProdsPost.body.data.items.some((p: { _id: string }) => p._id === prodAId)).toBe(true);
    expect(hpPost.body.data.featuredProducts.concat(hpPost.body.data.recommendedProducts).some((p: { _id: string }) => p._id === prodAId)).toBe(true);

    // Workflow B: Retailer B in same PIN 802212 adopts the SAME MasterProduct at lower price (₹88 vs ₹95)
    const masterDoc = await MasterProduct.findOne({ sku: `RHT-RICE-${uniq}` }).lean();
    expect(masterDoc).toBeTruthy();

    const retB = await createRetailerShop('B', `Karakat Mandi Store ${uniq}`, `9520${uniq}`, '802213', ['802213', pinTarget]);
    await request(app)
      .put(`/api/admin/retailers/${retB.shop._id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', activateImmediately: true });
    const retBLogin = await request(app)
      .post('/api/auth/login')
      .send({ mobile: `9520${uniq}`, password: 'Password@123', portal: 'shopkeeper' });
    const retBToken = retBLogin.body.data.accessToken as string;

    const adoptBRes = await request(app)
      .post('/api/retailer/catalogue/my-products')
      .set('Authorization', `Bearer ${retBToken}`)
      .send({
        masterProductId: String(masterDoc!._id),
        mrpPaise: 11000,
        sellingPricePaise: 8800,
        unit: 'kg',
        packSize: '1 kg',
        initialStock: 25,
      });
    expect([200, 201]).toContain(adoptBRes.status);
    const prodBId = String(adoptBRes.body.data._id);
    await Product.updateOne({ _id: prodBId }, { $set: { approvalStatus: 'approved', moderationStatus: 'approved', status: 'active', isActive: true } });

    // Customer checks Product A detail -> sees multi-retailer comparison (`otherRetailerOffers` sorted ₹88, ₹95!)
    const detailCompareRes = await request(app).get(`/api/products/${prodAId}?pincode=${pinTarget}`);
    expect(detailCompareRes.status).toBe(200);
    const offers = detailCompareRes.body.data.otherRetailerOffers as Array<{ sellerId: string; sellingPricePaise: number }>;
    expect(offers).toHaveLength(2);
    expect(offers[0].sellingPricePaise).toBe(8800);
    expect(offers[1].sellingPricePaise).toBe(9500);

    // Workflow A checkout: Customer adds Store B's ₹88 rice to cart & completes checkout in PIN 802212
    const addCartRes = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: prodBId, quantity: 2, pincode: pinTarget, conflictAction: 'clear_and_switch' });
    expect(addCartRes.status).toBe(200);

    const checkoutRes = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: String(custAddr._id),
        shopId: String(retB.shop._id),
        paymentMode: 'cash',
        fulfillmentType: 'shop_delivery',
        idempotencyKey: `E2E-802212-${uniq}`,
      });
    expect(checkoutRes.status).toBe(201);
    expect(checkoutRes.body.data.orders[0].subtotalPaise).toBe(17600); // 2 * ₹88 = ₹176

    // Workflow C & E: Deactivate Store A -> immediately removed from Customer discovery & WS emits updates
    await request(app)
      .put(`/api/admin/retailers/${retA.shop._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountStatus: 'inactive', reason: 'Temporary audit pause' });

    const storesAfterDeactivate = await request(app).get(`/api/customer/stores/nearby?pinCode=${pinTarget}`);
    expect(storesAfterDeactivate.body.data.items.some((s: { _id: string }) => s._id === String(retA.shop._id))).toBe(false);
    expect(storesAfterDeactivate.body.data.items.some((s: { _id: string }) => s._id === String(retB.shop._id))).toBe(true);

    // All-retailers directory (/api/shops?limit=200) must dynamically return approved stores across ALL PINs (including retB in 802212) while hiding deactivated Store A
    const allShopsRes = await request(app).get('/api/shops?limit=200');
    expect(allShopsRes.status).toBe(200);
    expect(allShopsRes.body.data.some((s: { _id: string }) => s._id === String(retB.shop._id))).toBe(true);
    expect(allShopsRes.body.data.some((s: { _id: string }) => s._id === String(retA.shop._id))).toBe(false);

    // Negative checks: Invalid PIN -> 400; Unauthorized store/admin edits -> 401/403/404
    expect((await request(app).get('/api/customer/stores/nearby?pinCode=123')).status).toBe(400);
    expect([403, 404]).toContain((await request(app).put('/api/retailer/store/address').set('Authorization', `Bearer ${customerToken}`).send({ areaName: 'Karakat', city: 'Rohtas', state: 'Bihar', country: 'India', pincode: '802212' })).status);
    expect((await request(app).put(`/api/admin/retailers/${retB.shop._id}/approve`).set('Authorization', `Bearer ${customerToken}`).send({ decision: 'approved' })).status).toBe(403);
    expect((await request(app).put('/api/retailer/store/address').send({ areaName: 'Karakat', city: 'Rohtas', state: 'Bihar', country: 'India', pincode: '802212' })).status).toBe(401);

    // Wait briefly for buffered WS deliveries and verify BOTH guest and customer sockets received storefront updates!
    await new Promise((r) => setTimeout(r, 250));
    expect(guestSock.events.some((e) => ['SELLER_APPROVED', 'RETAILER_STATUS_UPDATED', 'retailer-product:activated'].includes(String(e.eventType)))).toBe(true);
    expect(custSock.events.some((e) => ['SELLER_APPROVED', 'RETAILER_STATUS_UPDATED', 'retailer-product:activated'].includes(String(e.eventType)))).toBe(true);
    } finally {
      guestSock.ws.close();
      custSock.ws.close();
    }
  }, 60000);
});
