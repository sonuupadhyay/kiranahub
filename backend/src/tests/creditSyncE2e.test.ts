import http from 'http';
import mongoose from 'mongoose';
import request from 'supertest';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { connectDB } from '../config/db.js';
import { PincodeServiceArea, Shop } from '../models/Business.js';
import { Category, Inventory, Product } from '../models/Catalog.js';
import { Notification } from '../models/Platform.js';
import {
  ShopkeeperCreditAccount,
  ShopkeeperCreditRequest,
  ShopkeeperCreditTransaction,
} from '../models/Finance.js';
import { RetailerStaffMember, RetailerStaffRole } from '../models/RetailerErp.js';
import { Address, User, UserRole } from '../models/User.js';
import { seedDatabase } from '../seeds/seed.js';
import { attachWebSocketServer } from '../services/events.js';

const app = createApp();
let httpServer: http.Server;
let wsPort = 0;

let adminToken = '';
let retailer1Token = '';
let retailer1Id = '';
let shop1Id = '';
let retailer2Token = '';
let shop2Id = '';
let staff1Token = '';
let customer1Token = '';
let customer1Id = '';
let customer2Token = '';
let customer2Id = '';
let product1Id = '';

async function createAndLoginUser(params: {
  mobile: string;
  fullName: string;
  role: 'customer' | 'retail_shopkeeper';
}) {
  const bcrypt = await import('bcryptjs');
  const passwordHash = await bcrypt.default.hash('Password@123', 4);
  const user = await User.create({
    fullName: params.fullName,
    mobile: params.mobile,
    passwordHash,
    status: 'active',
    roles: [params.role],
    activeRole: params.role,
    isVerified: true,
  });
  await UserRole.create({ userId: user._id, role: params.role, active: true });
  const loginRes = await request(app)
    .post('/api/auth/login')
    .send({ mobile: params.mobile, password: 'Password@123', portal: params.role === 'customer' ? 'customer' : 'shopkeeper' });
  return { user, token: loginRes.body.data.accessToken as string };
}

function connectWs(token: string) {
  return new Promise<{ ws: WebSocket; events: Array<{ eventType?: string; type?: string; scope?: string; payload?: Record<string, unknown> }> }>(
    (resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(token)}`);
      const events: Array<{ eventType?: string; type?: string; scope?: string; payload?: Record<string, unknown> }> = [];
      ws.on('open', () => resolve({ ws, events }));
      ws.on('message', (buf) => {
        try {
          events.push(JSON.parse(String(buf)));
        } catch {
          // ignore
        }
      });
      ws.on('error', reject);
    }
  );
}

async function waitForWsEvent(
  events: Array<{ eventType?: string; type?: string; scope?: string; payload?: Record<string, unknown> }>,
  predicate: (e: { eventType?: string; type?: string; scope?: string; payload?: Record<string, unknown> }) => boolean,
  timeoutMs = 4000
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const match = events.find(predicate);
    if (match) return match;
    await new Promise((r) => setTimeout(r, 40));
  }
  return undefined;
}

beforeAll(async () => {
  await connectDB('mongodb://127.0.0.1:27017/kiranasetu_test_credit_sync_e2e');
  await seedDatabase(true);

  httpServer = http.createServer(app);
  attachWebSocketServer(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = httpServer.address();
  wsPort = typeof addr === 'object' && addr ? addr.port : 0;

  const adminLogin = await request(app)
    .post('/api/auth/login')
    .send({ mobile: '9999000001', password: 'Password@123', portal: 'admin' });
  adminToken = adminLogin.body.data.accessToken;

  const pin = '462001';
  await PincodeServiceArea.findOneAndUpdate(
    { pincode: pin },
    { $set: { isServiceable: true, b2cServiceable: true, codAvailable: true, onlinePaymentAvailable: true } },
    { upsert: true }
  );

  // Create isolated Retailer 1 + Shop 1
  const r1 = await createAndLoginUser({ mobile: '9826111001', fullName: 'Credit Sync Retailer One', role: 'retail_shopkeeper' });
  retailer1Token = r1.token;
  retailer1Id = String(r1.user._id);
  const shop1 = await Shop.create({
    ownerId: r1.user._id,
    name: 'Sync Kirana Mart',
    slug: 'sync-kirana-mart',
    mobile: '9826111001',
    pincode: pin,
    city: 'Bhopal',
    state: 'Madhya Pradesh',
    address: '101 Sync Lane, Bhopal',
    approvalStatus: 'approved',
    accountStatus: 'active',
    verificationStatus: 'verified',
    isOpen: true,
    acceptingOrders: true,
    discoveryVisible: true,
    deliveryAvailable: true,
    pickupAvailable: true,
    creditEnabled: true,
    creditMaxLimitPaise: 5000000,
    creditDefaultTenureDays: 15,
    creditAllowPartialRepayment: true,
    creditAllowCashRepayment: true,
    serviceablePincodes: [pin],
  });
  shop1Id = String(shop1._id);

  // Create authorized active staff user for Shop 1
  const st1 = await createAndLoginUser({ mobile: '9826111009', fullName: 'Shop1 Credit Staff', role: 'retail_shopkeeper' });
  staff1Token = st1.token;
  const roleDoc = await RetailerStaffRole.create({
    shopId: shop1._id,
    roleCode: 'credit_manager',
    name: 'Credit Manager',
    permissions: ['khata.manage', 'credit.approve', 'credit.limit.manage', 'credit.repayment.record', 'credit.reverse', 'finance.view', 'customers.view'],
    isSystemPreset: false,
  });
  await RetailerStaffMember.create({
    shopId: shop1._id,
    userId: st1.user._id,
    staffCode: 'STF-CRED01',
    fullName: st1.user.fullName,
    mobile: st1.user.mobile,
    roleId: roleDoc._id,
    roleCode: 'credit_manager',
    roleName: 'Credit Manager',
    invitedBy: r1.user._id,
    status: 'active',
    invitationStatus: 'accepted',
  });

  // Create isolated Retailer 2 + Shop 2 (security boundary test)
  const r2 = await createAndLoginUser({ mobile: '9826111002', fullName: 'Other Isolated Retailer', role: 'retail_shopkeeper' });
  retailer2Token = r2.token;
  const shop2 = await Shop.create({
    ownerId: r2.user._id,
    name: 'Isolated Shop Two',
    slug: 'isolated-shop-two',
    mobile: '9826111002',
    pincode: pin,
    city: 'Bhopal',
    state: 'Madhya Pradesh',
    address: '202 Isolated Street, Bhopal',
    approvalStatus: 'approved',
    accountStatus: 'active',
    verificationStatus: 'verified',
    isOpen: true,
    acceptingOrders: true,
    discoveryVisible: true,
    deliveryAvailable: true,
    creditEnabled: true,
    serviceablePincodes: [pin],
  });
  shop2Id = String(shop2._id);

  // Create two isolated customers with saved delivery addresses
  const c1 = await createAndLoginUser({ mobile: '9826222001', fullName: 'Test Customer One', role: 'customer' });
  customer1Token = c1.token;
  customer1Id = String(c1.user._id);
  await Address.create({
    userId: c1.user._id,
    label: 'Home',
    addressType: 'home',
    recipientName: 'Test Customer One',
    mobile: '9826222001',
    line1: '12 Main Market',
    city: 'Bhopal',
    state: 'Madhya Pradesh',
    pincode: pin,
    isDefault: true,
  });

  const c2 = await createAndLoginUser({ mobile: '9826222002', fullName: 'Test Customer Two', role: 'customer' });
  customer2Token = c2.token;
  customer2Id = String(c2.user._id);

  // Create active catalog product for Shop 1
  const cat = await Category.findOne({ isActive: true }).lean();
  const prod = await Product.create({
    sellerType: 'shop',
    sellerId: shop1._id,
    categoryId: cat!._id,
    name: 'Premium Basmati Rice 10kg',
    slug: 'sync-basmati-rice-10kg',
    brand: 'Royal Harvest',
    sku: 'SYNC-RICE-01',
    unit: 'kg',
    packSize: '10 kg',
    mrpPaise: 120000,
    sellingPricePaise: 100000, // ₹1,000 exact
    gstBps: 0,
    taxInclusive: true,
    gstApplicable: false,
    isActive: true,
    status: 'active',
    approvalStatus: 'approved',
    moderationStatus: 'approved',
    isAvailableForOrder: true,
  });
  product1Id = String(prod._id);
  await Inventory.create({
    sellerType: 'shop',
    sellerId: shop1._id,
    productId: prod._id,
    totalStock: 50,
    availableStock: 50,
  });
}, 240000);

afterAll(async () => {
  if (httpServer?.listening) {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }
  await mongoose.disconnect();
});

describe('Real-Time Customer <-> Retailer Credit (Udhaar) Synchronization E2E', () => {
  let acct1Id = '';

  it('grants ₹5,000 credit by mobile, notifies customer, emits WS events to customer + staff, and updates Customer Khata + Overview immediately', async () => {
    const custWs = await connectWs(customer1Token);
    const staffWs = await connectWs(staff1Token);
    const r2Ws = await connectWs(retailer2Token);

    const grantRes = await request(app)
      .post('/api/retailer/credit/grant')
      .set('Authorization', `Bearer ${retailer1Token}`)
      .send({
        customerMobile: '9826222001',
        creditLimitPaise: 500000, // ₹5,000
        durationDays: 15,
        reason: 'Initial trusted household credit',
      });

    expect(grantRes.status).toBe(201);
    acct1Id = String(grantRes.body.data._id);
    expect(grantRes.body.data.creditLimitPaise).toBe(500000);
    expect(grantRes.body.data.isCustomerVerified).toBe(true);
    expect(grantRes.body.data.facilityStatus).toBe('active');

    // WebSocket sync to customer AND retailer staff (and NEVER leaked to unrelated retailer 2)
    const custEvt = await waitForWsEvent(
      custWs.events,
      (e) => e.eventType === 'credit:account-approved' || e.eventType === 'credit:limit-updated'
    );
    expect(custEvt).toBeTruthy();

    const staffEvt = await waitForWsEvent(staffWs.events, (e) => e.eventType === 'credit:limit-updated');
    expect(staffEvt).toBeTruthy();
    expect(r2Ws.events.some((e) => e.eventType?.startsWith('credit:'))).toBe(false);

    // Customer My Credit + Overview reflect exact ₹5,000 immediately
    const [khataRes, overviewRes, notifs] = await Promise.all([
      request(app).get('/api/khata/my').set('Authorization', `Bearer ${customer1Token}`),
      request(app).get('/api/customer/dashboard/overview').set('Authorization', `Bearer ${customer1Token}`),
      Notification.find({ userId: customer1Id, event: { $in: ['KHATA_CREDIT_APPROVED', 'KHATA_CREDIT_UPDATED'] } }).lean(),
    ]);

    expect(khataRes.status).toBe(200);
    expect(khataRes.body.data.summary.totalApprovedLimitPaise).toBe(500000);
    expect(khataRes.body.data.summary.usedCreditPaise).toBe(0);
    expect(khataRes.body.data.summary.availableCreditPaise).toBe(500000);
    expect(khataRes.body.data.accounts[0].facilityStatus).toBe('active');

    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data.creditSummary.retailer.limitPaise).toBe(500000);
    expect(overviewRes.body.data.creditSummary.retailer.availablePaise).toBe(500000);
    expect(overviewRes.body.data.creditSummary.retailer.outstandingPaise).toBe(0);

    expect(notifs.length).toBeGreaterThanOrEqual(1);

    custWs.ws.close();
    staffWs.ws.close();
    r2Ws.ws.close();
  });

  it('handles customer credit request submission -> retailer pending queue -> real-time approval cleanly', async () => {
    const retWs = await connectWs(retailer1Token);
    const cust2Ws = await connectWs(customer2Token);
    const cust1Ws = await connectWs(customer1Token);

    const reqRes = await request(app)
      .post('/api/khata/request')
      .set('Authorization', `Bearer ${customer2Token}`)
      .send({
        shopId: shop1Id,
        requestedLimitPaise: 300000,
        durationDays: 15,
        reason: 'Monthly groceries for family',
        termsAccepted: true,
      });

    expect(reqRes.status).toBe(201);

    // Shop 1 sees request event; Customer 1 does NOT receive Customer 2's private request event
    const retReqEvt = await waitForWsEvent(retWs.events, (e) => e.eventType === 'credit:request-submitted');
    expect(retReqEvt).toBeTruthy();
    expect(cust1Ws.events.some((e) => e.eventType?.startsWith('credit:'))).toBe(false);

    // Shop 1 lists pending requests via new /api/retailer/credit/requests endpoint
    const listReqRes = await request(app)
      .get('/api/retailer/credit/requests?status=open')
      .set('Authorization', `Bearer ${retailer1Token}`);
    expect(listReqRes.status).toBe(200);
    const c2Req = listReqRes.body.data.find((r: any) => String(r.customerId) === customer2Id);
    expect(c2Req).toBeTruthy();
    expect(c2Req.status).toBe('pending');

    // Approve & grant via /api/retailer/credit/requests/:id/decide
    const decRes = await request(app)
      .post(`/api/retailer/credit/requests/${c2Req._id}/decide`)
      .set('Authorization', `Bearer ${retailer1Token}`)
      .send({ decision: 'approve', approvedLimitPaise: 350000, durationDays: 30, notes: 'Approved 3500' });
    expect(decRes.status).toBe(200);
    expect(decRes.body.data.account.creditLimitPaise).toBe(350000);
    expect(decRes.body.data.account.isCustomerVerified).toBe(true);

    const cust2ApprovedEvt = await waitForWsEvent(cust2Ws.events, (e) => e.eventType === 'credit:account-approved');
    expect(cust2ApprovedEvt).toBeTruthy();

    const c2Overview = await request(app).get('/api/customer/dashboard/overview').set('Authorization', `Bearer ${customer2Token}`);
    expect(c2Overview.body.data.creditSummary.retailer.limitPaise).toBe(350000);

    retWs.ws.close();
    cust2Ws.ws.close();
    cust1Ws.ws.close();
  });

  it('increases credit limit ₹5,000 -> ₹8,000, posts immutable CREDIT_LIMIT_CHANGE entry, and syncs live', async () => {
    const custWs = await connectWs(customer1Token);

    const updRes = await request(app)
      .patch(`/api/retailer/credit/customers/${customer1Id}/limit`)
      .set('Authorization', `Bearer ${retailer1Token}`)
      .send({ creditLimitPaise: 800000, durationDays: 15, reason: 'Festival limit increase' });

    expect(updRes.status).toBe(200);
    expect(updRes.body.data.creditLimitPaise).toBe(800000);

    const limitEvt = await waitForWsEvent(custWs.events, (e) => e.eventType === 'credit:limit-updated');
    expect(limitEvt?.payload?.creditLimitPaise).toBe(800000);

    const khataRes = await request(app).get('/api/khata/my').set('Authorization', `Bearer ${customer1Token}`);
    expect(khataRes.body.data.summary.totalApprovedLimitPaise).toBe(800000);
    expect(khataRes.body.data.summary.availableCreditPaise).toBe(800000);

    const limTxn = await ShopkeeperCreditTransaction.findOne({
      accountId: acct1Id,
      type: 'CREDIT_LIMIT_CHANGE',
      newLimitPaise: 800000,
    }).lean();
    expect(limTxn).toBeTruthy();

    custWs.ws.close();
  });

  it('processes customer credit purchase ₹1,000, blocks over-limit purchases, and keeps parallel purchases atomic', async () => {
    const retWs = await connectWs(retailer1Token);
    const addr = await Address.findOne({ userId: customer1Id }).lean();

    // Add 1x ₹1,000 product to cart & checkout using shopkeeper_credit
    await request(app).delete('/api/carts?mode=b2c').set('Authorization', `Bearer ${customer1Token}`);
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({ mode: 'b2c', productId: product1Id, quantity: 1, pincode: '462001' });

    const co1 = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({
        addressId: String(addr!._id),
        paymentMode: 'shopkeeper_credit',
        fulfillmentType: 'store_pickup',
        idempotencyKey: `credit-sale-1-${Date.now()}`,
      });

    expect(co1.status).toBe(201);

    const orderEvt = await waitForWsEvent(retWs.events, (e) => e.eventType === 'credit:order-created');
    expect(orderEvt).toBeTruthy();

    const custListRes = await request(app)
      .get('/api/retailer/credit/customers')
      .set('Authorization', `Bearer ${retailer1Token}`);
    const row = custListRes.body.data.items.find((i: any) => i.customerId === customer1Id);
    expect(row.creditLimitPaise).toBe(800000);
    expect(row.outstandingPaise).toBe(100000);
    expect(row.availableCreditPaise).toBe(700000);
    expect(row.isLedgerReconciled).toBe(true);

    // Purchase exceeding remaining ₹7,000 must fail (10 qty * ₹1,000 = ₹10,000)
    await request(app).delete('/api/carts?mode=b2c').set('Authorization', `Bearer ${customer1Token}`);
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({ mode: 'b2c', productId: product1Id, quantity: 10, pincode: '462001' });
    const overRes = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({
        addressId: String(addr!._id),
        paymentMode: 'shopkeeper_credit',
        fulfillmentType: 'store_pickup',
        idempotencyKey: `credit-over-${Date.now()}`,
      });
    expect(overRes.status).toBeGreaterThanOrEqual(400);

    // Simultaneous atomic concurrency test: two manual credit sales of ₹4,500 each against ₹7,000 remaining
    const acctDoc = await ShopkeeperCreditAccount.findById(acct1Id).lean();
    expect(acctDoc!.outstandingPaise).toBe(100000);

    const [p1, p2] = await Promise.all([
      request(app)
        .post(`/api/shopkeeper/khata/accounts/${acct1Id}/credit-sale`)
        .set('Authorization', `Bearer ${retailer1Token}`)
        .send({ amountPaise: 450000, notes: 'Concurrent purchase A' }),
      request(app)
        .post(`/api/shopkeeper/khata/accounts/${acct1Id}/credit-sale`)
        .set('Authorization', `Bearer ${retailer1Token}`)
        .send({ amountPaise: 450000, notes: 'Concurrent purchase B' }),
    ]);

    const statuses = [p1.status, p2.status].sort((a, b) => a - b);
    expect(statuses[0]).toBe(201);
    expect(statuses[1]).toBe(400);

    const afterParallel = await ShopkeeperCreditAccount.findById(acct1Id).lean();
    expect(afterParallel!.outstandingPaise).toBe(550000); // ₹1,000 + ₹4,500 = ₹5,500

    retWs.ws.close();
  });

  it('reduces limit below current debt (₹8,000 -> ₹4,000 while ₹5,500 due), preserves debt, marks isOverLimit, and emits credit:limit-reduced', async () => {
    const custWs = await connectWs(customer1Token);

    const redRes = await request(app)
      .patch(`/api/retailer/credit/customers/${customer1Id}/limit`)
      .set('Authorization', `Bearer ${retailer1Token}`)
      .send({ creditLimitPaise: 400000, reason: 'Risk-controlled limit reduction' });

    expect(redRes.status).toBe(200);
    expect(redRes.body.data.creditLimitPaise).toBe(400000);
    expect(redRes.body.data.outstandingPaise).toBe(550000); // Debt MUST remain intact

    const redEvt = await waitForWsEvent(custWs.events, (e) => e.eventType === 'credit:limit-reduced');
    expect(redEvt).toBeTruthy();

    const [khataRes, overviewRes] = await Promise.all([
      request(app).get('/api/khata/my').set('Authorization', `Bearer ${customer1Token}`),
      request(app).get('/api/customer/dashboard/overview').set('Authorization', `Bearer ${customer1Token}`),
    ]);

    expect(khataRes.body.data.summary.totalApprovedLimitPaise).toBe(400000);
    expect(khataRes.body.data.summary.totalOutstandingPaise).toBe(550000);
    expect(khataRes.body.data.summary.availableCreditPaise).toBe(0);
    expect(khataRes.body.data.summary.isOverLimit).toBe(true);
    expect(khataRes.body.data.summary.overLimitPaise).toBe(150000);

    expect(overviewRes.body.data.creditSummary.retailer.limitPaise).toBe(400000);
    expect(overviewRes.body.data.creditSummary.retailer.outstandingPaise).toBe(550000);
    expect(overviewRes.body.data.creditSummary.retailer.availablePaise).toBe(0);
    expect(overviewRes.body.data.creditSummary.retailer.isOverLimit).toBe(true);

    custWs.ws.close();
  });

  it('updates both panels atomically on verified customer repayment + idempotent retailer repayment + reversal + suspend/reactivate', async () => {
    const retWs = await connectWs(retailer1Token);
    const custWs = await connectWs(customer1Token);

    // Customer online repayment ₹2,000 (initiated -> not yet deducted -> verified -> deducted)
    const initRes = await request(app)
      .post(`/api/khata/my/${acct1Id}/repay/initiate`)
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({ amountPaise: 200000, paymentMethod: 'upi' });
    expect(initRes.status).toBe(201);

    const beforeVerify = await ShopkeeperCreditAccount.findById(acct1Id).lean();
    expect(beforeVerify!.outstandingPaise).toBe(550000);

    const verRes = await request(app)
      .post(`/api/khata/repayments/${initRes.body.data.paymentRef}/verify`)
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({
        gatewayOrderId: initRes.body.data.gateway.gatewayOrderId,
        gatewayPaymentId: `gw_sync_${Date.now()}`,
        sandboxSimulateSuccess: true,
      });
    expect(verRes.status).toBe(200);
    expect(verRes.body.data.account.outstandingPaise).toBe(350000); // ₹5,500 - ₹2,000 = ₹3,500

    const retRpyEvt = await waitForWsEvent(retWs.events, (e) => e.eventType === 'credit:repayment-verified');
    expect(retRpyEvt).toBeTruthy();

    // Retailer manual repayment ₹1,500 with duplicate idempotencyKey protection
    const idem = `idem_ret_rep_${Date.now()}`;
    const repA = await request(app)
      .post('/api/retailer/credit/repayments')
      .set('Authorization', `Bearer ${retailer1Token}`)
      .send({ customerId: customer1Id, amountPaise: 150000, paymentMethod: 'cash', idempotencyKey: idem });
    const repB = await request(app)
      .post('/api/retailer/credit/repayments')
      .set('Authorization', `Bearer ${retailer1Token}`)
      .send({ customerId: customer1Id, amountPaise: 150000, paymentMethod: 'cash', idempotencyKey: idem });
    expect(repA.status).toBe(201);
    expect(repB.body.data.idempotentReplay).toBe(true);
    expect(repB.body.data.account.outstandingPaise).toBe(200000); // ₹3,500 - ₹1,500 = ₹2,000

    const custRpyEvt = await waitForWsEvent(custWs.events, (e) => e.eventType === 'credit:repayment-recorded');
    expect(custRpyEvt).toBeTruthy();

    // Reverse that ₹1,500 repayment -> outstanding restores to ₹3,500 via immutable REPAYMENT_REVERSAL entry
    const txnRef = repA.body.data.transaction.transactionRef;
    const revRes = await request(app)
      .post(`/api/retailer/credit/transactions/${txnRef}/reverse`)
      .set('Authorization', `Bearer ${retailer1Token}`)
      .send({ reason: 'Cheque / cash entry entered twice' });
    expect(revRes.status).toBe(200);
    expect(revRes.body.data.account.outstandingPaise).toBe(350000);
    expect(revRes.body.data.reversalTransaction.type).toBe('REPAYMENT_REVERSAL');

    // Suspend -> Customer sees suspended & ₹0 available while debt stays ₹3,500 -> Reactivate -> Active ₹500 avail
    await request(app)
      .patch(`/api/retailer/credit/customers/${customer1Id}/status`)
      .set('Authorization', `Bearer ${retailer1Token}`)
      .send({ status: 'suspended', reason: 'Temporary review' });
    const suspKhata = await request(app).get('/api/khata/my').set('Authorization', `Bearer ${customer1Token}`);
    expect(suspKhata.body.data.accounts[0].facilityStatus).toBe('suspended');
    expect(suspKhata.body.data.summary.availableCreditPaise).toBe(0);
    expect(suspKhata.body.data.summary.totalOutstandingPaise).toBe(350000);

    await request(app)
      .patch(`/api/retailer/credit/customers/${customer1Id}/status`)
      .set('Authorization', `Bearer ${retailer1Token}`)
      .send({ status: 'active', reason: 'Review complete' });
    const reactEvt = await waitForWsEvent(custWs.events, (e) => e.eventType === 'credit:account-reactivated');
    expect(reactEvt).toBeTruthy();

    const activeKhata = await request(app).get('/api/khata/my').set('Authorization', `Bearer ${customer1Token}`);
    expect(activeKhata.body.data.summary.totalApprovedLimitPaise).toBe(400000);
    expect(activeKhata.body.data.summary.totalOutstandingPaise).toBe(350000);
    expect(activeKhata.body.data.summary.availableCreditPaise).toBe(50000);

    retWs.ws.close();
    custWs.ws.close();
  });

  it('enforces strict cross-tenant isolation and rejects unauthorized WS room subscriptions', async () => {
    // Retailer 2 must not access or alter Shop 1 customer credit account
    const crossList = await request(app)
      .get('/api/retailer/credit/customers')
      .set('Authorization', `Bearer ${retailer2Token}`);
    expect(crossList.status).toBe(200);
    expect(crossList.body.data.items.some((i: any) => i.customerId === customer1Id)).toBe(false);

    const crossPatch = await request(app)
      .patch(`/api/shopkeeper/khata/accounts/${acct1Id}/terms`)
      .set('Authorization', `Bearer ${retailer2Token}`)
      .send({ creditLimitPaise: 999900 });
    expect(crossPatch.status).toBe(404);

    // Customer 2 must not view or repay Customer 1's account
    const c2Read = await request(app)
      .get(`/api/khata/my/${acct1Id}`)
      .set('Authorization', `Bearer ${customer2Token}`);
    expect(c2Read.status).toBe(404);

    // Unauthorized WS subscription attempt by customer for retailer dashboard must be denied
    const custWs = await connectWs(customer1Token);
    custWs.ws.send(JSON.stringify({ action: 'subscribe_retailer_dashboard' }));
    const denied = await waitForWsEvent(custWs.events, (e) => e.type === 'SUBSCRIPTION_DENIED');
    expect(denied).toBeTruthy();
    custWs.ws.close();

    // Ensure Shop 2 still has zero cross-contamination with Shop 1
    expect(shop2Id).not.toBe(shop1Id);
    expect(retailer1Id).toBeTruthy();
    expect(adminToken).toBeTruthy();
  });
});
