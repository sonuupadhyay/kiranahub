import http from 'http';
import mongoose from 'mongoose';
import request from 'supertest';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { connectDB } from '../config/db.js';
import { PincodeServiceArea, Shop } from '../models/Business.js';
import { Category, Inventory, Product } from '../models/Catalog.js';
import { Coupon } from '../models/Platform.js';
import { Order } from '../models/Orders.js';
import { Payment } from '../models/Finance.js';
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
  await connectDB('mongodb://127.0.0.1:27017/kiranasetu_test_checkout_flow_e2e');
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

  const cat = await Category.findOne({ isActive: true }).lean();
  categoryId = String(cat!._id);
}, 240000);

afterAll(async () => {
  if (httpServer?.listening) {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }
  await mongoose.disconnect();
});

function connectWs(token: string) {
  return new Promise<{ ws: WebSocket; events: Array<{ eventType: string; payload?: Record<string, unknown> }> }>(
    (resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(token)}`);
      const events: Array<{ eventType: string; payload?: Record<string, unknown> }> = [];
      ws.on('open', () => resolve({ ws, events }));
      ws.on('message', (buf) => {
        try {
          const parsed = JSON.parse(String(buf));
          if (parsed?.eventType) events.push(parsed);
        } catch {
          // ignore keepalive frames
        }
      });
      ws.on('error', reject);
    }
  );
}

describe('Complete Cart -> Proceed to Checkout -> Checkout -> Payment -> Order E2E (Tests 1-11)', () => {
  it('verifies MRP ₹480 - Discount ₹55 = Subtotal ₹425 + Delivery ₹20 = ₹445, stock/price/minOrder/coupon guards, multi-retailer split, idempotency, payment fail+retry & WS sync', async () => {
    const uniq = Date.now().toString().slice(-6);
    const pin = '462001';

    await PincodeServiceArea.findOneAndUpdate(
      { pincode: pin },
      { $set: { isServiceable: true, b2cServiceable: true, codAvailable: true, onlinePaymentAvailable: true } },
      { upsert: true }
    );

    // Ensure clean customer address
    const custAddr = await Address.create({
      userId: customerUserId,
      label: 'Home',
      addressType: 'home',
      recipientName: 'Customer Checkout Tester',
      mobile: '9826000001',
      line1: '101 MP Nagar Zone 2',
      city: 'Bhopal',
      state: 'Madhya Pradesh',
      pincode: pin,
      isDefault: true,
    });

    // Create two independent retailers in 462001
    const mkRetailer = async (tag: string, minOrderPaise: number, deliveryFeePaise: number, freeAbovePaise: number) => {
      const mobile = `976${Math.floor(1000000 + Math.random() * 8999999)}`;
      const owner = await User.create({
        fullName: `Owner ${tag} ${uniq}`,
        mobile,
        roles: ['retail_shopkeeper'],
        activeRole: 'retail_shopkeeper',
        status: 'active',
        passwordHash: (await User.findOne({ mobile: '9827000001' }).select('passwordHash').lean())!.passwordHash,
      });
      await UserRole.create({
        userId: owner._id,
        role: 'retail_shopkeeper',
        approvalStatus: 'approved',
        status: 'active',
      });
      const shop = await Shop.create({
        ownerId: owner._id,
        name: `Checkout Store ${tag} ${uniq}`,
        slug: `chk-store-${tag.toLowerCase()}-${uniq}`,
        mobile,
        address: `${tag} Road Bhopal`,
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: pin,
        serviceablePincodes: [pin],
        approvalStatus: 'approved',
        accountStatus: 'active',
        verificationStatus: 'verified',
        isOpen: true,
        acceptingOrders: true,
        discoveryVisible: true,
        deliveryAvailable: true,
        pickupAvailable: true,
        minOrderPaise,
        deliveryFeePaise,
        freeDeliveryAbovePaise: freeAbovePaise,
      });
      const tokRes = await request(app)
        .post('/api/auth/login')
        .send({ mobile, password: 'Password@123', portal: 'shopkeeper' });
      return { shop, owner, token: tokRes.body.data.accessToken as string };
    };

    const retA = await mkRetailer('Alpha', 9900, 2000, 49900); // Min ₹99, Del ₹20, Free above ₹499
    const retB = await mkRetailer('Beta', 20000, 3000, 50000); // Min ₹200, Del ₹30, Free above ₹500

    // Test 2 Exact Reference Numbers on Retailer A:
    // Item A1: MRP ₹280 (28000), Selling ₹250 (25000), Qty 1 -> MRP 28000, Disc 3000
    // Item A2: MRP ₹100 (10000), Selling ₹87.50 (8750), Qty 2 -> MRP 20000, Disc 2500
    // Sum: Total MRP = ₹480 (48000), Discount = ₹55 (5500), Subtotal = ₹425 (42500)
    // Delivery Charges = ₹20 (2000 because ₹425 < ₹499 threshold)
    // taxInclusive = true -> No double GST added! Final Payable = ₹445 (44500)
    const prodA1 = await Product.create({
      sellerType: 'shop',
      sellerId: retA.shop._id,
      categoryId,
      name: `Basmati Gold ${uniq}`,
      slug: `basmati-gold-${uniq}`,
      brand: 'Royal Harvest',
      sku: `SKU-A1-${uniq}`,
      unit: 'kg',
      packSize: '2 kg',
      mrpPaise: 28000,
      sellingPricePaise: 25000,
      gstBps: 500,
      taxInclusive: true,
      gstApplicable: true,
      isActive: true,
      status: 'active',
      approvalStatus: 'approved',
      moderationStatus: 'approved',
      isAvailableForOrder: true,
    });
    const prodA2 = await Product.create({
      sellerType: 'shop',
      sellerId: retA.shop._id,
      categoryId,
      name: `Chakki Atta ${uniq}`,
      slug: `chakki-atta-${uniq}`,
      brand: 'Desi Chakki',
      sku: `SKU-A2-${uniq}`,
      unit: 'kg',
      packSize: '1 kg',
      mrpPaise: 10000,
      sellingPricePaise: 8750,
      gstBps: 500,
      taxInclusive: true,
      gstApplicable: true,
      isActive: true,
      status: 'active',
      approvalStatus: 'approved',
      moderationStatus: 'approved',
      isAvailableForOrder: true,
    });
    const prodB1 = await Product.create({
      sellerType: 'shop',
      sellerId: retB.shop._id,
      categoryId,
      name: `Mustard Oil ${uniq}`,
      slug: `mustard-oil-${uniq}`,
      brand: 'Kachi Ghani',
      sku: `SKU-B1-${uniq}`,
      unit: 'l',
      packSize: '1 L',
      mrpPaise: 22000,
      sellingPricePaise: 19000,
      gstBps: 500,
      taxInclusive: true,
      gstApplicable: true,
      isActive: true,
      status: 'active',
      approvalStatus: 'approved',
      moderationStatus: 'approved',
      isAvailableForOrder: true,
    });

    await Promise.all([
      Inventory.create({ sellerType: 'shop', sellerId: retA.shop._id, productId: prodA1._id, totalStock: 20, availableStock: 20 }),
      Inventory.create({ sellerType: 'shop', sellerId: retA.shop._id, productId: prodA2._id, totalStock: 20, availableStock: 20 }),
      Inventory.create({ sellerType: 'shop', sellerId: retB.shop._id, productId: prodB1._id, totalStock: 10, availableStock: 10 }),
    ]);

    // Clear cart & add Test 2 items
    await request(app).delete('/api/carts?mode=b2c').set('Authorization', `Bearer ${customerToken}`);
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(prodA1._id), quantity: 1, pincode: pin });
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(prodA2._id), quantity: 2, pincode: pin });

    // Validate Cart (Proceed to Checkout backend contract)
    const valRes = await request(app)
      .post('/api/carts/validate')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', pincode: pin });
    expect(valRes.status).toBe(200);
    expect(valRes.body.data.valid).toBe(true);
    expect(valRes.body.data.cart.totalMrpPaise).toBe(48000);
    expect(valRes.body.data.cart.productDiscountPaise).toBe(5500);
    expect(valRes.body.data.cart.subtotalPaise).toBe(42500);
    expect(valRes.body.data.cart.deliveryFeePaise).toBe(2000);
    expect(valRes.body.data.cart.taxPaise).toBe(0);
    expect(valRes.body.data.cart.grandTotalPaise).toBe(44500);

    // Checkout session & review must agree identically (₹480 - ₹55 = ₹425 + ₹20 = ₹445)
    const sessRes = await request(app)
      .get(`/api/checkout/session?addressId=${custAddr._id}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.data.activeTotals.totalMrpPaise).toBe(48000);
    expect(sessRes.body.data.activeTotals.productDiscountPaise).toBe(5500);
    expect(sessRes.body.data.activeTotals.subtotalPaise).toBe(42500);
    expect(sessRes.body.data.activeTotals.deliveryFeePaise).toBe(2000);
    expect(sessRes.body.data.activeTotals.grandTotalPaise).toBe(44500);

    const revRes = await request(app)
      .post('/api/checkout/review')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ addressId: String(custAddr._id), fulfillmentType: 'shop_delivery', paymentMode: 'upi' });
    expect(revRes.status).toBe(200);
    expect(revRes.body.data.financialSummary.finalPayablePaise).toBe(44500);

    // Test 3: Dynamic pricing change detection & acknowledgement
    await Product.updateOne({ _id: prodA2._id }, { $set: { sellingPricePaise: 9000 } });
    const driftVal = await request(app)
      .post('/api/carts/validate')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', pincode: pin });
    expect(driftVal.body.data.hasPriceChanges).toBe(true);
    expect(driftVal.body.data.valid).toBe(false);

    // Restore ₹87.50 and acknowledge
    await Product.updateOne({ _id: prodA2._id }, { $set: { sellingPricePaise: 8750 } });
    await request(app)
      .post('/api/carts/acknowledge-price-changes')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', pincode: pin });

    // Test 4: Stock validation — reduce availableStock of prodA2 to 1 (cart has 2)
    await Inventory.updateOne({ productId: prodA2._id, sellerId: retA.shop._id }, { $set: { totalStock: 1, availableStock: 1 } });
    const lowStockVal = await request(app)
      .post('/api/carts/validate')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', pincode: pin });
    expect(lowStockVal.body.data.valid).toBe(false);
    expect(lowStockVal.body.data.blockingIssues[0].message).toContain('Only 1 units are currently available');
    await Inventory.updateOne({ productId: prodA2._id, sellerId: retA.shop._id }, { $set: { totalStock: 20, availableStock: 20 } });

    // Test 5: Dynamic retailer delivery charge update + pickup = ₹0
    await Shop.updateOne({ _id: retA.shop._id }, { $set: { deliveryFeePaise: 3500 } });
    const sessDelUpd = await request(app)
      .get(`/api/checkout/session?addressId=${custAddr._id}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(sessDelUpd.body.data.activeTotals.deliveryFeePaise).toBe(3500);
    expect(sessDelUpd.body.data.activeTotals.grandTotalPaise).toBe(46000);
    const sessPickup = await request(app)
      .get(`/api/checkout/session?addressId=${custAddr._id}&fulfillmentType=store_pickup`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(sessPickup.body.data.activeTotals.deliveryFeePaise).toBe(0);
    expect(sessPickup.body.data.activeTotals.grandTotalPaise).toBe(42500);
    await Shop.updateOne({ _id: retA.shop._id }, { $set: { deliveryFeePaise: 2000 } });

    // Test 8: Valid & Invalid coupon validation
    await Coupon.create({
      code: `SAVE25${uniq}`,
      title: 'Flat ₹25 Off',
      discountType: 'flat',
      discountValue: 2500,
      minOrderPaise: 40000,
      usageLimit: 10,
      validFrom: new Date(Date.now() - 3600000),
      validUntil: new Date(Date.now() + 86400000),
      isActive: true,
    });
    const badCoupon = await request(app)
      .post('/api/carts/coupon')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ code: `INVALID${uniq}`, mode: 'b2c', pincode: pin });
    expect([400, 404]).toContain(badCoupon.status);

    const goodCoupon = await request(app)
      .post('/api/carts/coupon')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ code: `SAVE25${uniq}`, mode: 'b2c', pincode: pin });
    expect(goodCoupon.status).toBe(200);
    expect(goodCoupon.body.data.discountPaise).toBe(2500);
    const cartWithCoupon = await request(app)
      .get(`/api/carts?mode=b2c&pincode=${pin}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(cartWithCoupon.status).toBe(200);
    expect(cartWithCoupon.body.data.couponDiscountPaise).toBe(2500);
    expect(cartWithCoupon.body.data.grandTotalPaise).toBe(42000); // ₹445 - ₹25 coupon = ₹420
    // Remove coupon before multi-retailer & payment tests so base ₹445 calculation stays exact
    await request(app).delete('/api/carts/coupon?mode=b2c').set('Authorization', `Bearer ${customerToken}`);

    // Test 6 & 7: Multi-retailer cart (add Retailer B prodB1 ₹190 -> below Retailer B's ₹200 minimum!)
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(prodB1._id), quantity: 1, pincode: pin });

    // Alpha's ₹425 CANNOT satisfy Beta's ₹200 minimum order!
    const multiMinBlocked = await request(app)
      .post('/api/carts/validate')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', pincode: pin });
    expect(multiMinBlocked.body.data.canCheckout).toBe(false);
    expect(multiMinBlocked.body.data.blockingIssues.some((i: { code: string }) => i.code === 'MIN_ORDER_NOT_MET')).toBe(true);

    // Increase Beta prodB1 qty to 2 (2 * ₹190 = ₹380 >= ₹200 min, < ₹500 free threshold => ₹30 delivery)
    await request(app)
      .patch(`/api/carts/items/${prodB1._id}`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', quantity: 2 });

    const multiSession = await request(app)
      .get(`/api/checkout/session?addressId=${custAddr._id}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(multiSession.status).toBe(200);
    expect(multiSession.body.data.retailers).toHaveLength(2);
    expect(multiSession.body.data.activeTotals.deliveryFeePaise).toBe(5000); // ₹20 + ₹30 independent delivery
    expect(multiSession.body.data.activeTotals.subtotalPaise).toBe(80500); // ₹425 + ₹380
    expect(multiSession.body.data.activeTotals.grandTotalPaise).toBe(85500); // ₹805 + ₹50

    // Test 1, 9, 10 & WS Sync: Place multi-retailer UPI order, test duplicate idempotency replay, payment fail + retry + verify
    const custWs = await connectWs(customerToken);
    const adminWs = await connectWs(adminToken);
    const retAWs = await connectWs(retA.token);

    try {
      const idemKey = `chk_e2e_${uniq}`;
      const placeRes = await request(app)
        .post('/api/orders/b2c/checkout')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          addressId: String(custAddr._id),
          paymentMode: 'upi',
          fulfillmentType: 'shop_delivery',
          idempotencyKey: idemKey,
        });
      expect(placeRes.status).toBe(201);
      expect(placeRes.body.data.orders).toHaveLength(2);
      expect(placeRes.body.data.paymentActions).toHaveLength(2);
      const ordAlpha = placeRes.body.data.orders.find((o: { sellerId: string }) => o.sellerId === String(retA.shop._id));
      const ordBeta = placeRes.body.data.orders.find((o: { sellerId: string }) => o.sellerId === String(retB.shop._id));
      expect(ordAlpha.totalMrpPaise).toBe(48000);
      expect(ordAlpha.productDiscountPaise).toBe(5500);
      expect(ordAlpha.subtotalPaise).toBe(42500);
      expect(ordAlpha.deliveryFeePaise).toBe(2000);
      expect(ordAlpha.taxPaise).toBe(0);
      expect(ordAlpha.totalPaise).toBe(44500);
      expect(ordAlpha.sellerName).toBe(retA.shop.name);
      expect(ordBeta.subtotalPaise).toBe(38000);
      expect(ordBeta.deliveryFeePaise).toBe(3000);
      expect(ordBeta.totalPaise).toBe(41000);

      // Test 9: Duplicate submission with same idempotencyKey MUST replay the exact 2 orders without creating duplicates!
      const dupRes = await request(app)
        .post('/api/orders/b2c/checkout')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          addressId: String(custAddr._id),
          paymentMode: 'upi',
          fulfillmentType: 'shop_delivery',
          idempotencyKey: idemKey,
        });
      expect(dupRes.status).toBe(200);
      expect(dupRes.body.data.idempotentReplay).toBe(true);
      expect(dupRes.body.data.orders).toHaveLength(2);
      const countInDb = await Order.countDocuments({
        buyerId: customerUserId,
        idempotencyKey: new RegExp(`^${idemKey}`),
      });
      expect(countInDb).toBe(2);

      // Test 10: Simulate gateway payment fail -> order stays failed/unpaid -> Retry -> Verify succeeds -> paid!
      const payA = placeRes.body.data.paymentActions[0];
      const failRes = await request(app)
        .post(`/api/payments/${payA.paymentRef}/fail`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ reason: 'User cancelled UPI intent' });
      expect(failRes.status).toBe(200);
      expect(failRes.body.data.payment.status).toBe('failed');
      const ordAfterFail = await Order.findById(payA.orderId).lean();
      expect(ordAfterFail!.paymentStatus).toBe('failed');

      const retryRes = await request(app)
        .post(`/api/payments/${payA.paymentRef}/retry`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(retryRes.status).toBe(200);
      const retriedPay = retryRes.body.data;
      const verifyRes = await request(app)
        .post('/api/payments/verify')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          paymentRef: retriedPay.paymentRef,
          gatewayOrderId: retriedPay.gateway.gatewayOrderId,
          gatewayPaymentId: `gw_ok_${uniq}`,
          sandboxSimulateSuccess: true,
        });
      expect(verifyRes.status).toBe(200);
      const ordAfterVerify = await Order.findById(payA.orderId).lean();
      expect(ordAfterVerify!.paymentStatus).toBe('paid');
      expect(ordAfterVerify!.status).toBe('confirmed');
      const payDoc = await Payment.findOne({ paymentRef: payA.paymentRef }).lean();
      expect(payDoc!.status).toBe('verified');

      // Test 12: WebSocket sync reached Customer, Retailer A, and Admin
      await new Promise((r) => setTimeout(r, 250));
      expect(custWs.events.some((e) => e.eventType === 'ORDER_CREATED' || e.eventType === 'b2c-order:created')).toBe(true);
      expect(retAWs.events.some((e) => e.eventType === 'b2c-order:created' || e.eventType === 'b2c-order:new')).toBe(true);
      expect(adminWs.events.some((e) => e.eventType === 'ORDER_CREATED' || e.eventType === 'b2c-order:created')).toBe(true);

      // Test 2b: Exclusive GST (taxInclusive: false) adds GST separately once without double counting
      const taxExProd = await Product.create({
        sellerType: 'shop',
        sellerId: retA.shop._id,
        categoryId,
        name: `TaxEx Juice ${uniq}`,
        slug: `taxex-juice-${uniq}`,
        brand: 'FreshPress',
        sku: `SKU-TX-${uniq}`,
        unit: 'pack',
        packSize: '1 L',
        mrpPaise: 12000,
        sellingPricePaise: 10000,
        gstBps: 500,
        taxInclusive: false,
        gstApplicable: true,
        isActive: true,
        status: 'active',
        approvalStatus: 'approved',
        moderationStatus: 'approved',
        isAvailableForOrder: true,
      });
      await Inventory.create({ sellerType: 'shop', sellerId: retA.shop._id, productId: taxExProd._id, totalStock: 10, availableStock: 10 });
      await request(app)
        .post('/api/carts/items')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ mode: 'b2c', productId: String(taxExProd._id), quantity: 1, pincode: pin });
      const taxExVal = await request(app)
        .post('/api/carts/validate')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ mode: 'b2c', pincode: pin });
      expect(taxExVal.body.data.cart.subtotalPaise).toBe(10000);
      expect(taxExVal.body.data.cart.taxPaise).toBe(500); // 5% exclusive GST
      expect(taxExVal.body.data.cart.deliveryFeePaise).toBe(2000);
      expect(taxExVal.body.data.cart.grandTotalPaise).toBe(12500); // 10000 + 500 + 2000
    } finally {
      custWs.ws.close();
      adminWs.ws.close();
      retAWs.ws.close();
    }
  }, 60000);
});
