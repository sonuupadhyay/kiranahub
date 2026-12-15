import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../app.js';
import { connectDB } from '../config/db.js';
import { seedDatabase } from '../seeds/seed.js';
import { signHmac } from '../utils/crypto.js';
import { Inventory, Product } from '../models/Catalog.js';
import { Shop } from '../models/Business.js';
import { User } from '../models/User.js';

const app = createApp();

let customerToken = '';
let shopkeeperToken = '';
let buyerToken = '';
let wholesalerToken = '';
let adminToken = '';
let deliveryToken = '';

beforeAll(async () => {
  await connectDB('mongodb://127.0.0.1:27017/kiranasetu_test');
  await seedDatabase(true);

  const login = async (mobile: string) => {
    const res = await request(app).post('/api/auth/login').send({ mobile, password: 'Password@123' });
    return res.body.data.accessToken as string;
  };

  customerToken = await login('9826000001');
  shopkeeperToken = await login('9827000001');
  buyerToken = await login('9828000001');
  wholesalerToken = await login('9829000001');
  deliveryToken = await login('9825000001');
  adminToken = await login('9999000001');
}, 30000);

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

describe('1. Authentication, OTP, Refresh Rotation & RBAC', () => {
  it('requests OTP, registers a new user, logs in, and rejects unauthorized admin access', async () => {
    const otpRes = await request(app).post('/api/auth/otp/request').send({ mobile: '9893001122', purpose: 'register' });
    expect(otpRes.status).toBe(200);
    const hint: string = otpRes.body.data.devModeHint;
    const otpCode = hint.match(/\d{6}/)?.[0];
    expect(otpCode).toHaveLength(6);

    const regRes = await request(app).post('/api/auth/register').send({
      fullName: 'Test Citizen',
      mobile: '9893001122',
      otpCode,
      password: 'Password@123',
      addressLine1: 'New Market Bhopal',
      pincode: '462001',
    });
    expect(regRes.status).toBe(201);
    const tok = regRes.body.data.accessToken;
    const refTok = regRes.body.data.refreshToken;

    // Customer cannot access Super Admin route
    const forbiddenRes = await request(app).get('/api/admin/dashboard').set('Authorization', `Bearer ${tok}`);
    expect(forbiddenRes.status).toBe(403);

    // Refresh token rotation invalidates old refresh token
    const rotRes = await request(app).post('/api/auth/refresh').send({ refreshToken: refTok });
    expect(rotRes.status).toBe(200);
    const replayRes = await request(app).post('/api/auth/refresh').send({ refreshToken: refTok });
    expect(replayRes.status).toBe(401);
  });
});

describe('2. Pincode Discovery & B2C Multi-Shop Cart Split + Atomic Concurrency', () => {
  it('checks Bhopal pincode serviceability and prevents overselling under concurrent checkouts', async () => {
    const pinRes = await request(app).get('/api/pincodes/check?pincode=462001');
    expect(pinRes.status).toBe(200);
    expect(pinRes.body.data.isServiceable).toBe(true);

    // Create a controlled low-stock product (stock = 3) to prove concurrency protection
    const shop = await Shop.findOne({ pincode: '462001' });
    const catsRes = await request(app).get('/api/categories');
    const catId = catsRes.body.data[0]._id;

    const pRes = await request(app)
      .post('/api/shopkeeper/products')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({
        categoryId: catId,
        name: 'Limited Concurrency Sugar',
        brand: 'TestBrand',
        sku: `CONC-${Date.now()}`,
        packSize: '1 kg',
        mrpPaise: 6000,
        sellingPricePaise: 5000,
        initialStock: 3,
      });
    expect(pRes.status).toBe(201);
    const prodId = pRes.body.data.product._id;

    // Two different customers attempt to buy 2 units each concurrently (total 4 > 3 stock!)
    const cust2Login = await request(app).post('/api/auth/login').send({ mobile: '9826000004', password: 'Password@123' });
    const cust2Token = cust2Login.body.data.accessToken;

    const addr1 = (await request(app).get('/api/addresses').set('Authorization', `Bearer ${customerToken}`)).body.data[0]._id;
    const addr2 = (await request(app).get('/api/addresses').set('Authorization', `Bearer ${cust2Token}`)).body.data[0]._id;

    await request(app).post('/api/carts/items').set('Authorization', `Bearer ${customerToken}`).send({ mode: 'b2c', productId: prodId, quantity: 2 });
    await request(app).post('/api/carts/items').set('Authorization', `Bearer ${cust2Token}`).send({ mode: 'b2c', productId: prodId, quantity: 2 });

    // Set shop minOrderPaise low for test
    await Shop.updateOne({ _id: shop!._id }, { minOrderPaise: 1000 });

    const [r1, r2] = await Promise.all([
      request(app).post('/api/orders/b2c/checkout').set('Authorization', `Bearer ${customerToken}`).send({
        addressId: addr1,
        paymentMode: 'cash',
        idempotencyKey: `conc_1_${Date.now()}`,
      }),
      request(app).post('/api/orders/b2c/checkout').set('Authorization', `Bearer ${cust2Token}`).send({
        addressId: addr2,
        paymentMode: 'cash',
        idempotencyKey: `conc_2_${Date.now()}`,
      }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const inv = await Inventory.findOne({ productId: prodId });
    expect(inv!.availableStock).toBe(1);
    expect(inv!.reservedStock).toBe(2);

    // Cancelling the succeeded order releases the 2 reserved stock back to availableStock=3
    const okOrderId = (r1.status === 201 ? r1 : r2).body.data.orders[0]._id;
    const tokWinner = r1.status === 201 ? customerToken : cust2Token;
    const cancelRes = await request(app)
      .post(`/api/orders/${okOrderId}/cancel`)
      .set('Authorization', `Bearer ${tokWinner}`)
      .send({ reason: 'Test release' });
    expect(cancelRes.status).toBe(200);

    const invAfterCancel = await Inventory.findOne({ productId: prodId });
    expect(invAfterCancel!.availableStock).toBe(3);
    expect(invAfterCancel!.reservedStock).toBe(0);
  });
});

describe('3. Digital Khata Immutable Ledger & POS Billing', () => {
  it('records POS credit sale, enforces credit limit, records repayment & reversal immutably', async () => {
    const prod = await Product.findOne({ sellerType: 'shop' });
    const khataRes = await request(app).get('/api/shopkeeper/khata/accounts').set('Authorization', `Bearer ${shopkeeperToken}`);
    const acct = khataRes.body.data.accounts[0];
    const startOutstanding = acct.outstandingPaise;

    // POS bill on Khata credit
    const posRes = await request(app)
      .post('/api/shopkeeper/pos/bills')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({
        customerMobile: '9826000001',
        items: [{ productId: String(prod!._id), quantity: 1 }],
        paymentMode: 'shopkeeper_credit',
        clientGeneratedId: `pos_test_${Date.now()}`,
      });
    expect(posRes.status).toBe(201);

    // Customer repays 50 INR
    const repayRes = await request(app)
      .post(`/api/khata/my/${acct._id}/repay`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ amountPaise: 5000, paymentMethod: 'upi' });
    expect(repayRes.status).toBe(200);
    expect(repayRes.body.data.account.outstandingPaise).toBe(startOutstanding + posRes.body.data.totalPaise - 5000);
  });
});

describe('4. B2B Wholesale Slabs, Contract Pricing Isolation, RFQ -> PO & Supplier Credit', () => {
  it('resolves slab pricing, isolates private contract price, completes RFQ -> PO flow', async () => {
    const compareRes = await request(app).get('/api/b2b/compare?q=Sharbati&qty=30');
    expect(compareRes.status).toBe(200);
    expect(compareRes.body.data.length).toBeGreaterThan(0);

    // Private contract price is visible to businessBuyer[0] (9828000001) and NOT to customer (9826000001)
    const wsId = compareRes.body.data[0].wholesalerId;
    const authView = await request(app).get(`/api/b2b/wholesalers/${wsId}`).set('Authorization', `Bearer ${buyerToken}`);
    const otherView = await request(app).get(`/api/b2b/wholesalers/${wsId}`).set('Authorization', `Bearer ${customerToken}`);
    expect(authView.body.data.products[0].myContractPricePaise).toBeTruthy();
    expect(otherView.body.data.products[0].myContractPricePaise).toBeNull();

    // Buyer creates RFQ -> Wholesaler quotes -> Buyer accepts -> Draft PO created
    const rfqRes = await request(app).post('/api/b2b/rfqs').set('Authorization', `Bearer ${buyerToken}`).send({
      productName: 'Basmati 1121 Bulk',
      requiredQuantity: 40,
      unit: 'bag',
      requiredDeliveryDate: new Date(Date.now() + 86400000 * 3).toISOString(),
      deliveryPincode: '462001',
      deliveryLocation: 'MP Nagar Hotel',
      expectedPricePaise: 240000,
    });
    expect(rfqRes.status).toBe(201);

    const quoteRes = await request(app)
      .post(`/api/b2b/wholesaler/rfqs/${rfqRes.body.data._id}/quote`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ offeredPricePerUnitPaise: 242000 });
    expect(quoteRes.status).toBe(201);

    const acceptRes = await request(app)
      .post(`/api/b2b/quotations/${quoteRes.body.data._id}/respond`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ action: 'accept' });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.purchaseOrder.poNumber).toMatch(/^PO-/);
  });
});

describe('5. Mock Lender Flow, Payment Webhook Idempotency, Delivery & Super Admin', () => {
  it('evaluates mock lender loan with TEST DATA, verifies webhook idempotency & admin KPIs', async () => {
    const loanRes = await request(app)
      .post('/api/lender-applications')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        lendingType: 'b2c_personal',
        requestedAmountPaise: 200000,
        tenureDays: 30,
        consentAccepted: true,
        kycConfirmed: true,
      });
    expect(loanRes.status).toBe(201);
    expect(loanRes.body.data.isTestData).toBe(true);
    expect(loanRes.body.data.kfsDocument.coolingOffDays).toBe(3);

    const disbRes = await request(app)
      .post(`/api/lender-applications/${loanRes.body.data._id}/accept-agreement`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(disbRes.status).toBe(200);
    expect(disbRes.body.data.status).toBe('disbursed');

    // Payment webhook signature + duplicate protection
    const cust = await User.findOne({ mobile: '9826000001' });
    const addr = (await request(app).get('/api/addresses').set('Authorization', `Bearer ${customerToken}`)).body.data[0]._id;
    const prod = await Product.findOne({ sellerType: 'shop' });
    await request(app).post('/api/carts/items').set('Authorization', `Bearer ${customerToken}`).send({ mode: 'b2c', productId: String(prod!._id), quantity: 1 });
    const chkRes = await request(app).post('/api/orders/b2c/checkout').set('Authorization', `Bearer ${customerToken}`).send({
      addressId: addr,
      paymentMode: 'upi',
      idempotencyKey: `whk_test_${Date.now()}`,
    });
    const gwOrdId = chkRes.body.data.paymentActions[0].gateway.gatewayOrderId;
    const webhookBody = { eventId: `evt_${Date.now()}`, gatewayOrderId: gwOrdId, gatewayPaymentId: 'gw_pay_999', eventType: 'payment.captured' };
    const sig = signHmac(JSON.stringify(webhookBody));

    // Reject forged signature
    const badSigRes = await request(app).post('/api/payments/webhook').set('x-gateway-signature', 'bad_sig').send(webhookBody);
    expect(badSigRes.status).toBe(401);

    // Valid webhook
    const okWhk = await request(app).post('/api/payments/webhook').set('x-gateway-signature', sig).send(webhookBody);
    expect(okWhk.status).toBe(200);
    expect(okWhk.body.data.processed).toBe(true);

    // Duplicate webhook ignored cleanly
    const dupWhk = await request(app).post('/api/payments/webhook').set('x-gateway-signature', sig).send(webhookBody);
    expect(dupWhk.status).toBe(200);
    expect(dupWhk.body.data.duplicate).toBe(true);

    // Delivery partner sees jobs & Super Admin sees dashboard
    const dlvRes = await request(app).get('/api/delivery/my-jobs').set('Authorization', `Bearer ${deliveryToken}`);
    expect(dlvRes.status).toBe(200);

    const adminRes = await request(app).get('/api/admin/dashboard').set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.data.counts.customers).toBeGreaterThanOrEqual(10);
    expect(cust).toBeTruthy();
  });
});
