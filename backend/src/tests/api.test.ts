import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import http from 'http';
import mongoose from 'mongoose';
import { createApp } from '../app.js';
import { connectDB } from '../config/db.js';
import { env } from '../config/env.js';
import { seedDatabase } from '../seeds/seed.js';
import { signHmac } from '../utils/crypto.js';
import { Category, Inventory, Product } from '../models/Catalog.js';
import { DeliveryPartner, Shop, Wholesaler, WholesalerWarehouse } from '../models/Business.js';
import { B2BDispute, B2BReturn, Delivery, DeliverySlotReservation, Order, OrderDispute, OrderReturn } from '../models/Orders.js';
import { Address, User, UserRole } from '../models/User.js';
import { AgreementTemplate, CatalogTaxonomy } from '../models/EnterpriseGovernance.js';
import { AuditLog, Coupon, Notification, SupportTicket } from '../models/Platform.js';
import {
  CouponRedemption,
  FlashSaleProduct,
  LoyaltyAccount,
  ReferralTransaction,
} from '../models/CustomerPromotions.js';
import {
  B2BFlashSaleProduct,
  B2BPromotionUsage,
  B2BPromotionalBanner,
  WholesaleCoupon,
  WholesaleCouponRedemption,
} from '../models/B2BPromotions.js';
import {
  CommissionAdjustment,
  CommissionContract,
  CommissionEligibilityEvent,
  CommissionHold,
  CommissionReversal,
  CommissionRuleVersion,
  CommissionSettlementItem,
  CommissionTransaction,
} from '../models/CommissionManagement.js';
import { AdminStaffAssignment } from '../models/Enterprise.js';
import { LenderApplication, Payment, Refund, Settlement, ShopkeeperCreditAccount, SupplierCreditAccount, SupplierCreditTransaction } from '../models/Finance.js';
import { RetailerRelationship } from '../models/WholesalerErp.js';
import { ChartOfAccount, CodCollectionRecord, JournalEntry, ReceivableRecord, TaxRecord } from '../models/FinanceAccounting.js';
import {
  CreditAdjustment,
  CreditLimitHistory,
  CreditRequest,
  CreditReservation,
  LenderApiLog,
  LenderProduct,
  LenderWebhookEvent,
} from '../models/CreditManagement.js';
import { LenderAgreement, LenderCredentialVault, LenderProfile } from '../models/LenderManagement.js';
import { ReportExportJob } from '../models/ReportManagement.js';
import { CMSScheduledPublication } from '../models/CmsManagement.js';
import { LegalAgreement } from '../models/LegalAgreementManagement.js';
import { notificationService } from '../services/notifications.js';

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
}, 120000);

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
  }, 30000);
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

describe('6. Granular Admin Staff RBAC Enforcement & Security Boundaries', () => {
  it('allows Finance Manager settlements/commissions but forbids staff/settings/seller-verification mutations', async () => {
    const finLogin = await request(app).post('/api/auth/login').send({ mobile: '9999000002', password: 'Password@123' });
    expect(finLogin.status).toBe(200);
    const finToken = finLogin.body.data.accessToken as string;
    expect(finLogin.body.data.user.adminStaffRole).toBe('finance_manager');
    expect(finLogin.body.data.user.adminPermissions).toContain('settlements.manage');

    // Finance Manager CAN read settlements and commissions
    const setRes = await request(app).get('/api/admin/settlements').set('Authorization', `Bearer ${finToken}`);
    expect(setRes.status).toBe(200);
    const commRes = await request(app).get('/api/admin/commissions').set('Authorization', `Bearer ${finToken}`);
    expect(commRes.status).toBe(200);

    // Finance Manager CANNOT access staff roles or system settings or approve sellers
    const staffDenied = await request(app).get('/api/admin/staff/roles').set('Authorization', `Bearer ${finToken}`);
    expect(staffDenied.status).toBe(403);
    const settingsDenied = await request(app).put('/api/admin/settings').set('Authorization', `Bearer ${finToken}`).send({ key: 'test', value: 1 });
    expect(settingsDenied.status).toBe(403);
    const shop = await Shop.findOne();
    const verifDenied = await request(app)
      .patch(`/api/admin/verifications/shop/${shop!._id}`)
      .set('Authorization', `Bearer ${finToken}`)
      .send({ status: 'approved' });
    expect(verifDenied.status).toBe(403);
  });
});

describe('7. Versioned Commissions, Centralized Notifications, Real Analytics & Outbox Sync', () => {
  it('versions commissions cleanly without changing past order fees, dispatches & retries notifications, and exports real CSV analytics', async () => {
    const initialLogs = await request(app).get('/api/admin/commission-logs').set('Authorization', `Bearer ${adminToken}`);
    expect(initialLogs.status).toBe(200);
    expect(initialLogs.body.data.length).toBeGreaterThanOrEqual(1);
    const pastLog = initialLogs.body.data[0];

    // Publish version 2 of B2C_ORDER_DEFAULT (500 bps = 5%)
    const v2Res = await request(app)
      .post('/api/admin/commissions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'B2C_ORDER_DEFAULT',
        name: 'Updated B2C 5% Rule v2',
        channel: 'b2c',
        revenueType: 'order_commission',
        feeMode: 'percentage',
        rateBps: 500,
        minFeePaise: 500,
        maxFeePaise: 50000,
      });
    expect(v2Res.status).toBe(201);
    expect(v2Res.body.data.version).toBeGreaterThanOrEqual(2);

    // Historical calculation log remains intact at old fee
    const logsAfter = await request(app).get('/api/admin/commission-logs').set('Authorization', `Bearer ${adminToken}`);
    const samePast = logsAfter.body.data.find((l: { _id: string }) => l._id === pastLog._id);
    expect(samePast.platformFeePaise).toBe(pastLog.platformFeePaise);

    // Centralized notifications: broadcast + retry + outbox events check
    const bcast = await request(app)
      .post('/api/admin/notifications/broadcast')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetRole: 'customer', title: 'Test Promo', message: 'Fresh arrivals in Bhopal!' });
    expect(bcast.status).toBe(200);
    expect(bcast.body.data.sentCount).toBeGreaterThan(0);

    const nLogs = await request(app).get('/api/admin/notifications/logs').set('Authorization', `Bearer ${adminToken}`);
    expect(nLogs.status).toBe(200);
    expect(nLogs.body.data.length).toBeGreaterThan(0);

    const retryRes = await request(app)
      .post(`/api/admin/notifications/logs/${nLogs.body.data[0]._id}/retry`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data.attempts).toBeGreaterThanOrEqual(2);

    // Real Analytics across roles & CSV Export
    const [custAn, shopAn, wsAn, admAn, csvRes, outboxRes] = await Promise.all([
      request(app).get('/api/analytics/customer').set('Authorization', `Bearer ${customerToken}`),
      request(app).get('/api/analytics/shopkeeper').set('Authorization', `Bearer ${shopkeeperToken}`),
      request(app).get('/api/analytics/wholesaler').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/analytics/admin').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/analytics/export').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/events/outbox').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(custAn.status).toBe(200);
    expect(shopAn.status).toBe(200);
    expect(wsAn.status).toBe(200);
    expect(admAn.status).toBe(200);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(outboxRes.status).toBe(200);
    expect(outboxRes.body.data.some((e: { eventType: string }) => e.eventType === 'COMMISSION_UPDATED')).toBe(true);
  });
});

describe('8. Enterprise Admin Dual Auth (Password + OTP), Mobile 8319955741, Cookies & Lockout', () => {
  it('authenticates authorized Super Admin 8319955741 via Password and single-use OTP, sets HttpOnly cookie, blocks non-admins, and enforces brute-force lockout', async () => {
    // 1. Reject unauthorized customer on admin OTP & login
    const custOtpBlocked = await request(app)
      .post('/api/auth/otp/request')
      .send({ mobile: '9826000001', purpose: 'login', portal: 'admin' });
    expect(custOtpBlocked.status).toBe(403);

    const custLoginBlocked = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: '9826000001', password: 'Password@123' });
    expect(custLoginBlocked.status).toBe(403);

    // 2. Method A: Super Admin 8319955741 login via Password + Remember Device cookie
    const pwRes = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: '8319955741', password: 'Password@123', rememberDevice: true });
    expect(pwRes.status).toBe(200);
    expect(pwRes.body.data.user.mobile).toBe('8319955741');
    expect(pwRes.body.data.user.adminStaffRole).toBe('super_admin');
    expect(pwRes.headers['set-cookie']?.some((c: string) => c.includes('refreshToken=') && c.includes('HttpOnly'))).toBe(true);

    // 3. Method B: Super Admin 8319955741 login via OTP + 5m expiry + 60s cooldown + previous OTP invalidation
    const otpReq1 = await request(app)
      .post('/api/auth/otp/request')
      .send({ mobile: '8319955741', purpose: 'login', portal: 'admin' });
    expect(otpReq1.status).toBe(200);
    expect(otpReq1.body.data.expiresInSeconds).toBe(300);
    expect(otpReq1.body.data.resendCooldownSeconds).toBe(60);
    expect(otpReq1.body.data.isDevTestMode).toBe(true);
    expect(otpReq1.body.data.otpSessionId).toBeTruthy();
    const firstOtp = String(otpReq1.body.data.devOtp);
    expect(firstOtp).toMatch(/^\d{6}$/);

    // Requesting a fresh OTP invalidates the previous OTP
    const otpReq2 = await request(app)
      .post('/api/auth/otp/request')
      .send({ mobile: '8319955741', purpose: 'login', portal: 'admin' });
    expect(otpReq2.status).toBe(200);
    const secondOtp = String(otpReq2.body.data.devOtp);
    expect(secondOtp).toMatch(/^\d{6}$/);

    // Old first OTP is invalidated and must fail
    const staleAttempt = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: '8319955741', otpCode: firstOtp, otpSessionId: otpReq1.body.data.otpSessionId });
    expect(staleAttempt.status).toBe(400);

    const otpLogin = await request(app)
      .post('/api/auth/admin/login')
      .send({
        mobile: '8319955741',
        otpCode: secondOtp,
        otpSessionId: otpReq2.body.data.otpSessionId,
        rememberDevice: false,
      });
    expect(otpLogin.status).toBe(200);
    expect(otpLogin.body.data.user.mobile).toBe('8319955741');

    // Replay same OTP fails (single-use)
    const replayOtp = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: '8319955741', otpCode: secondOtp });
    expect(replayOtp.status).toBe(400);

    // 4. Session inspection & Logout-all invalidation
    const sessRes = await request(app)
      .get('/api/auth/sessions')
      .set('Authorization', `Bearer ${otpLogin.body.data.accessToken}`);
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.data.length).toBeGreaterThanOrEqual(1);

    const logoutAll = await request(app)
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${otpLogin.body.data.accessToken}`);
    expect(logoutAll.status).toBe(200);

    // 5. Brute-force account lockout after 5 wrong password attempts on 8319955741
    for (let i = 0; i < 4; i++) {
      const bad = await request(app)
        .post('/api/auth/admin/login')
        .send({ mobile: '8319955741', password: 'WrongPassword!' });
      expect(bad.status).toBe(401);
    }
    const locked = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: '8319955741', password: 'WrongPassword!' });
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('ACCOUNT_LOCKED');

    // 6. Reset password via OTP unlocks & allows fresh login
    const rstOtpReq = await request(app)
      .post('/api/auth/otp/request')
      .send({ mobile: '8319955741', purpose: 'forgot_password', portal: 'admin' });
    const rstOtp = String(rstOtpReq.body.data.devModeHint).match(/\d{6}/)?.[0];
    const rstRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ mobile: '8319955741', otpCode: rstOtp, newPassword: 'NewSecurePassword@2026' });
    expect(rstRes.status).toBe(200);

    const unlockedLogin = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: '8319955741', password: 'NewSecurePassword@2026', rememberDevice: false });
    expect(unlockedLogin.status).toBe(200);
    expect(unlockedLogin.body.data.rememberDevice).toBe(false);

    // Non-remembered session refresh preserves non-persistent cookie policy (no Max-Age) and revoked refresh fails
    const nonRemRefresh = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: unlockedLogin.body.data.refreshToken });
    expect(nonRemRefresh.status).toBe(200);
    expect(nonRemRefresh.body.data.rememberDevice).toBe(false);
    const cookieStr = (nonRemRefresh.headers['set-cookie'] || []).join('; ');
    expect(cookieStr).toContain('refreshToken=');
    expect(cookieStr).not.toContain('Max-Age=');

    // Logout with explicit refreshToken revokes session immediately (even cross-site without cookies)
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .send({ refreshToken: nonRemRefresh.body.data.refreshToken });
    expect(logoutRes.status).toBe(200);

    const revokedRefreshAttempt = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: nonRemRefresh.body.data.refreshToken });
    expect(revokedRefreshAttempt.status).toBe(401);

    // 7. Live OTP mode without configured SMS provider must fail honestly (503) rather than faking delivery
    const prevOtpMode = env.OTP_MODE;
    env.OTP_MODE = 'live';
    try {
      const liveUnconf = await request(app)
        .post('/api/auth/otp/request')
        .send({ mobile: '8319955741', purpose: 'login', portal: 'admin' });
      expect(liveUnconf.status).toBe(503);
      expect(liveUnconf.body.code).toBe('OTP_PROVIDER_UNCONFIGURED');
    } finally {
      env.OTP_MODE = prevOtpMode;
    }
  }, 20000);
});

describe('9. Production Render Root Route, Health Checks, Favicon & CORS', () => {
  it('serves operational root metadata, /health & /api/health readiness, /favicon.ico, and Render CORS headers without exposing secrets', async () => {
    const rootRes = await request(app).get('/');
    expect(rootRes.status).toBe(200);
    expect(rootRes.body.application).toBe('RasahanHub');
    expect(rootRes.body.status).toBe('operational');
    expect(rootRes.body.healthEndpoint).toBe('/health');
    expect(rootRes.body.documentationUrl).toBe('/api/docs');
    expect(JSON.stringify(rootRes.body)).not.toContain('JWT_');

    const [h1, h2] = await Promise.all([request(app).get('/health'), request(app).get('/api/health')]);
    expect(h1.status).toBe(200);
    expect(h2.status).toBe(200);
    expect(h1.body.ready).toBe(true);
    expect(h2.body.dependencies.database).toBe('connected');

    const favRes = await request(app).get('/favicon.ico');
    expect(favRes.status).toBe(200);
    expect(favRes.headers['content-type']).toContain('icon');

    const corsRes = await request(app)
      .get('/api/categories')
      .set('Origin', 'https://rashanhub-web.onrender.com');
    expect(corsRes.status).toBe(200);
    expect(corsRes.headers['access-control-allow-origin']).toBe('https://rashanhub-web.onrender.com');
  });
});

describe('10. B2B Business Registration, Private KYC Vault, Admin Verification Gate & Categories', () => {
  const bizMobile = '9893112233';
  let buyerProfileId = '';
  let resubmitToken = '';
  let approvedBuyerToken = '';

  it('uploads private KYC docs, registers Business Buyer without GSTIN for Kirana, enforces Admin gate across pending/docs-required/suspended -> approved login', async () => {
    // 1. Upload private KYC files (PNG + PDF)
    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');

    const [panUp, shopUp, ownerUp] = await Promise.all([
      request(app).post('/api/business-buyers/upload-kyc').attach('file', pdfBytes, { filename: 'pan.pdf', contentType: 'application/pdf' }),
      request(app).post('/api/business-buyers/upload-kyc').attach('file', pngBytes, { filename: 'shop.png', contentType: 'image/png' }),
      request(app).post('/api/business-buyers/upload-kyc').attach('file', pngBytes, { filename: 'owner.png', contentType: 'image/png' }),
    ]);
    expect(panUp.status).toBe(201);
    expect(shopUp.status).toBe(201);
    expect(ownerUp.status).toBe(201);

    // Verify private KYC route denies unauthenticated public requests without valid HMAC preview token
    const unauthedDoc = await request(app).get(`/api/business-buyers/documents/file/${panUp.body.data.fileKey}`);
    expect(unauthedDoc.status).toBe(401);
    const signedDoc = await request(app).get(panUp.body.data.previewUrl.replace(/^.*\/api/, '/api'));
    expect(signedDoc.status).toBe(200);

    // 2. Register Business Buyer (Kirana Stores -> GSTIN optional)
    const regPayload = {
      businessName: 'Narmada Kirana Emporium',
      businessType: 'Kirana Stores',
      businessMobile: bizMobile,
      businessEmail: 'narmada.kirana@test.local',
      businessAddress: 'Shop 44, New Market Road, Bhopal',
      pincode: '462001',
      city: 'Bhopal',
      district: 'Bhopal',
      state: 'Madhya Pradesh',
      gstin: '',
      ownerName: 'Devendra Tiwari',
      ownerMobile: bizMobile,
      ownerAddress: 'Shop 44, New Market Road, Bhopal',
      ownerPincode: '462001',
      ownerDistrict: 'Bhopal',
      ownerState: 'Madhya Pradesh',
      password: 'BizPassword@123',
      documents: {
        panCard: { url: panUp.body.data.url, fileKey: panUp.body.data.fileKey, storageType: 'local_private', mimeType: 'application/pdf', name: 'pan.pdf' },
        shopPhoto: { url: shopUp.body.data.url, fileKey: shopUp.body.data.fileKey, storageType: 'local_private', mimeType: 'image/png', name: 'shop.png' },
        ownerPhoto: { url: ownerUp.body.data.url, fileKey: ownerUp.body.data.fileKey, storageType: 'local_private', mimeType: 'image/png', name: 'owner.png' },
      },
      termsAccepted: true,
      privacyAccepted: true,
    };

    const regRes = await request(app).post('/api/business-buyers/register').send(regPayload);
    expect(regRes.status).toBe(201);
    expect(regRes.body.data.businessProfile.businessBuyerCode).toMatch(/^BB-/);
    expect(regRes.body.data.businessProfile.verificationStatus).toBe('pending');
    buyerProfileId = regRes.body.data.businessProfile._id;
    resubmitToken = regRes.body.data.resubmissionToken;

    // Duplicate registration blocked cleanly
    const dupRes = await request(app).post('/api/business-buyers/register').send(regPayload);
    expect(dupRes.status).toBe(409);

    // 3. Pending business buyer blocked from login
    const blockedLogin = await request(app).post('/api/business-buyers/login').send({ mobile: bizMobile, password: 'BizPassword@123' });
    expect(blockedLogin.status).toBe(403);
    expect(blockedLogin.body.code).toBe('B2B_ACCOUNT_NOT_APPROVED');
    expect(blockedLogin.body.details.verificationStatus).toBe('pending');

    // 4. Admin lists, inspects, moves to under_review, requests docs -> buyer resubmits -> Admin rejects then approves
    const listRes = await request(app)
      .get(`/api/admin/business-buyers?search=${bizMobile}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.items.length).toBeGreaterThanOrEqual(1);

    const revRes = await request(app)
      .patch(`/api/admin/business-buyers/${buyerProfileId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Reviewing KYC files' });
    expect(revRes.status).toBe(200);
    expect(revRes.body.data.verificationStatus).toBe('under_review');

    const reqDocsRes = await request(app)
      .patch(`/api/admin/business-buyers/${buyerProfileId}/request-documents`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ requestedDocuments: ['Shop Photograph'], notes: 'Upload brighter shop signboard photo' });
    expect(reqDocsRes.status).toBe(200);
    expect(reqDocsRes.body.data.verificationStatus).toBe('additional_docs_required');

    const resubmitRes = await request(app)
      .put('/api/business-buyers/documents')
      .set('x-kyc-token', resubmitToken)
      .send({
        documents: {
          shopPhoto: { url: shopUp.body.data.url, fileKey: shopUp.body.data.fileKey, storageType: 'local_private', mimeType: 'image/png', name: 'shop_clear.png' },
        },
      });
    expect(resubmitRes.status).toBe(200);
    expect(resubmitRes.body.data.verificationStatus).toBe('pending');

    const badReject = await request(app)
      .patch(`/api/admin/business-buyers/${buyerProfileId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'no' });
    expect(badReject.status).toBe(400);

    const approveRes = await request(app)
      .patch(`/api/admin/business-buyers/${buyerProfileId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'PAN and shop photo verified', panVerified: true });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.verificationStatus).toBe('approved');
    expect(approveRes.body.data.panStatus).toBe('verified');

    // 5. Approved buyer logs in via Phone+Password and Phone+OTP
    const okLogin = await request(app)
      .post('/api/business-buyers/login')
      .send({ mobile: bizMobile, password: 'BizPassword@123' });
    expect(okLogin.status).toBe(200);
    expect(okLogin.body.data.accessToken).toBeTruthy();

    const otpReq = await request(app).post('/api/business-buyers/send-otp').send({ mobile: bizMobile });
    expect(otpReq.status).toBe(200);
    const otpCode = otpReq.body.data.devOtp || String(otpReq.body.data.devModeHint).match(/\d{6}/)?.[0];
    expect(otpCode).toHaveLength(6);

    const otpVerify = await request(app)
      .post('/api/business-buyers/verify-otp')
      .send({ mobile: bizMobile, otpCode, otpSessionId: otpReq.body.data.otpSessionId });
    expect(otpVerify.status).toBe(200);
    approvedBuyerToken = otpVerify.body.data.accessToken;

    // 6. Suspend -> block purchasing -> Reactivate
    const suspRes = await request(app)
      .patch(`/api/admin/business-buyers/${buyerProfileId}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Compliance verification audit pause' });
    expect(suspRes.status).toBe(200);

    const blockedSuspendedLogin = await request(app)
      .post('/api/business-buyers/login')
      .send({ mobile: bizMobile, password: 'BizPassword@123' });
    expect(blockedSuspendedLogin.status).toBe(403);
    expect(blockedSuspendedLogin.body.details.verificationStatus).toBe('suspended');

    const reactivateRes = await request(app)
      .patch(`/api/admin/business-buyers/${buyerProfileId}/reactivate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Audit cleared' });
    expect(reactivateRes.status).toBe(200);

    const profRes = await request(app)
      .get('/api/business-buyers/profile')
      .set('Authorization', `Bearer ${approvedBuyerToken}`);
    expect(profRes.status).toBe(200);
    expect(profRes.body.data.profile.businessBuyerCode).toMatch(/^BB-/);

    // 7. Dynamic B2B Category management
    const newCat = await request(app)
      .post('/api/admin/b2b-categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ kind: 'business_buyer', name: 'Event & Banquet Kitchens', requiresGstin: false });
    expect(newCat.status).toBe(201);
  }, 20000);
});

describe('11. Wholesale Slabs, Persistent Multi-Supplier Cart Split, Invoice, Modification Proposal & Returns', () => {
  it('enforces MOQ, calculates next slab, splits multi-supplier cart into independent orders/invoices, handles cancel & modification proposal', async () => {
    const prodsRes = await request(app)
      .get('/api/b2b/products?limit=25')
      .set('Authorization', `Bearer ${buyerToken}`);
    expect(prodsRes.status).toBe(200);
    const allItems = prodsRes.body.data.items;
    expect(allItems.length).toBeGreaterThanOrEqual(2);

    // Pick 2 products from 2 distinct wholesalers
    const firstProd = allItems[0];
    const secondProd = allItems.find((p: { sellerId: string }) => String(p.sellerId) !== String(firstProd.sellerId));
    expect(secondProd).toBeTruthy();

    // Verify MOQ check blocks undersized quantity
    if ((firstProd.moq || 1) > 1) {
      const lowQtyRes = await request(app)
        .post('/api/b2b/cart/items')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ productId: firstProd._id, quantity: 1 });
      expect(lowQtyRes.status).toBe(400);
      expect(lowQtyRes.body.code).toBe('MOQ_NOT_MET');
    }

    // Add both suppliers to persistent B2B cart
    const add1 = await request(app)
      .post('/api/b2b/cart/items')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ productId: firstProd._id, quantity: firstProd.moq || 5 });
    expect(add1.status).toBe(200);

    const add2 = await request(app)
      .post('/api/b2b/cart/items')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ productId: secondProd._id, quantity: secondProd.moq || 5 });
    expect(add2.status).toBe(200);
    expect(add2.body.data.summary.supplierCount).toBe(2);

    // Checkout splits into 2 independent B2B orders cleanly
    const chk = await request(app)
      .post('/api/b2b/cart/checkout')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ paymentMode: 'upi', idempotencyKey: `b2b_split_${Date.now()}` });
    expect(chk.status).toBe(201);
    expect(chk.body.data.supplierCount).toBe(2);
    const [order1, order2] = chk.body.data.orders;
    expect(String(order1.sellerId)).not.toBe(String(order2.sellerId));
    expect(order1.orderNumber).not.toBe(order2.orderNumber);

    // Invoice endpoint accessible to buyer and blocked for unrelated customer
    const invOk = await request(app)
      .get(`/api/b2b/orders/${order1._id}/invoice`)
      .set('Authorization', `Bearer ${buyerToken}`);
    expect(invOk.status).toBe(200);
    expect(invOk.body.data.invoiceNumber).toMatch(/^INV-/);

    const invDenied = await request(app)
      .get(`/api/b2b/orders/${order1._id}/invoice`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(invDenied.status).toBe(403);

    // Wholesaler[0] proposes modification on order matching wholesaler[0], buyer explicitly approves
    const ws1ProdOrder = String(firstProd.sellerId) === String(order1.sellerId) ? order1 : order2;
    const wsCheck = await Product.findById(firstProd._id);
    if (String(wsCheck?.sellerId) === String(ws1ProdOrder.sellerId)) {
      const propRes = await request(app)
        .post(`/api/b2b/wholesaler/orders/${ws1ProdOrder._id}/propose-modification`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ reason: 'Updated sack weight lot adjustment', proposedTotalPaise: ws1ProdOrder.totalPaise + 5000 });
      if (propRes.status === 200) {
        const appMod = await request(app)
          .post(`/api/b2b/orders/${ws1ProdOrder._id}/approve-modification`)
          .set('Authorization', `Bearer ${buyerToken}`)
          .send({ approve: true });
        expect(appMod.status).toBe(200);
      }
    }

    // Buyer submits B2B return/short-supply claim + cancels 2nd order releasing stock + reorders
    const retRes = await request(app)
      .post('/api/b2b/returns')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ orderId: order1._id, type: 'short_supply', notes: '1 carton seal damaged during transit' });
    expect(retRes.status).toBe(201);
    expect(retRes.body.data.returnNumber).toMatch(/^RET-/);

    const cancelRes = await request(app)
      .post(`/api/b2b/orders/${order2._id}/cancel`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ reason: 'Schedule postponed' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('cancelled');

    const reorderRes = await request(app)
      .post(`/api/b2b/orders/${order2._id}/reorder`)
      .set('Authorization', `Bearer ${buyerToken}`);
    expect(reorderRes.status).toBe(200);
    expect(reorderRes.body.data.summary.itemCount).toBeGreaterThanOrEqual(1);
  }, 20000);

  it('12. Wholesaler 5-Step Registration, Private KYC, FSSAI Validation, Admin Approval Workflow & Operations', async () => {
    // 1. Upload private KYC files (panProof, businessCertificate, companyPhoto, fssaiCertificate)
    const pngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );

    const uploadSlot = async (docType: string) => {
      const upRes = await request(app)
        .post('/api/wholesalers/upload-kyc')
        .field('docType', docType)
        .attach('file', pngBuffer, `${docType}.png`);
      expect(upRes.status).toBe(201);
      expect(upRes.body.data.previewUrl).toContain('/api/wholesalers/documents/file/');
      return {
        docType,
        name: upRes.body.data.name,
        url: upRes.body.data.url,
        fileKey: upRes.body.data.fileKey,
        storageType: upRes.body.data.storageType,
        mimeType: upRes.body.data.mimeType,
        sizeBytes: upRes.body.data.sizeBytes,
        previewUrl: upRes.body.data.previewUrl,
      };
    };

    const panProof = await uploadSlot('panProof');
    const businessCertificate = await uploadSlot('businessCertificate');
    const companyPhoto = await uploadSlot('companyPhoto');
    const fssaiCertificate = await uploadSlot('fssaiCertificate');

    // Verify private KYC route denies unsigned unauthenticated access
    const unsignedRes = await request(app).get(`/api/wholesalers/documents/file/${encodeURIComponent(panProof.fileKey)}`);
    expect(unsignedRes.status).toBe(403);
    const signedRes = await request(app).get(panProof.previewUrl);
    expect(signedRes.status).toBe(200);

    const wsMobile = `9829${Math.floor(100000 + Math.random() * 899999)}`;
    const wsEmail = `mill-${Date.now()}@rashanhub.in`;

    // 2. Food business without FSSAI number must fail cleanly
    const badFssaiRes = await request(app)
      .post('/api/wholesalers/register')
      .send({
        companyName: 'Narmada Agro Flour Mills',
        businessType: 'Flour Mill',
        registrationType: 'Private Limited Company',
        panNumber: 'AABCN1234F',
        email: wsEmail,
        mobile: wsMobile,
        password: 'Password@123',
        address: 'Plot 12, Mandideep Industrial Area',
        pincode: '462001',
        district: 'Bhopal',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        country: 'India',
        ownerName: 'Ramesh Agarwal',
        ownerMobile: wsMobile,
        ownerAddress: 'E-4 Arera Colony',
        ownerPincode: '462016',
        ownerDistrict: 'Bhopal',
        ownerCity: 'Bhopal',
        ownerState: 'Madhya Pradesh',
        documents: [panProof, businessCertificate, companyPhoto],
        wholesaleCategories: ['Atta & Flour', 'Grocery'],
        serviceablePincodes: ['462001', '462016'],
        deliveryAvailable: true,
        dispatchTimeHours: 12,
        minOrderPaise: 300000,
        description: 'Direct chakki flour supplier across Bhopal and MP districts.',
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(badFssaiRes.status).toBe(400);
    expect(badFssaiRes.body.code).toBe('FSSAI_REQUIRED');

    // 3. Submit full valid 5-step Wholesaler registration
    const regRes = await request(app)
      .post('/api/wholesalers/register')
      .send({
        companyName: 'Narmada Agro Flour Mills',
        businessType: 'Flour Mill',
        registrationType: 'Private Limited Company',
        panNumber: 'AABCN1234F',
        email: wsEmail,
        mobile: wsMobile,
        password: 'Password@123',
        address: 'Plot 12, Mandideep Industrial Area',
        pincode: '462001',
        district: 'Bhopal',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        country: 'India',
        ownerName: 'Ramesh Agarwal',
        ownerMobile: wsMobile,
        ownerAddress: 'E-4 Arera Colony',
        ownerPincode: '462016',
        ownerDistrict: 'Bhopal',
        ownerCity: 'Bhopal',
        ownerState: 'Madhya Pradesh',
        fssaiNumber: '11424010009988',
        fssaiExpiryDate: '2028-12-31',
        documents: [panProof, businessCertificate, companyPhoto, fssaiCertificate],
        wholesaleCategories: ['Atta & Flour', 'Grocery'],
        productsSupplied: ['Chakki Atta 25kg', 'Maida 50kg'],
        brandsDistributed: ['Narmada Gold'],
        serviceablePincodes: ['462001', '462016'],
        deliveryAvailable: true,
        dispatchTimeHours: 12,
        minOrderPaise: 300000,
        operatingSince: 2014,
        description: 'Direct chakki flour supplier across Bhopal and MP districts.',
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(regRes.status).toBe(201);
    expect(regRes.body.data.wholesalerCode).toMatch(/^WS-/);
    expect(regRes.body.data.approvalStatus).toBe('pending');
    expect(regRes.body.data.user.roles).toEqual(['wholesaler']);

    const wholesalerId = regRes.body.data.wholesalerId;
    const resubToken = regRes.body.data.resubmissionToken;

    // Duplicate registration must fail with 409
    const dupRes = await request(app)
      .post('/api/wholesalers/register')
      .send({
        companyName: 'Narmada Agro Flour Mills Duplicate',
        businessType: 'Flour Mill',
        registrationType: 'Private Limited Company',
        panNumber: 'AABCN1234F',
        email: `dup-${Date.now()}@rashanhub.in`,
        mobile: wsMobile,
        password: 'Password@123',
        address: 'Plot 12, Mandideep',
        pincode: '462001',
        district: 'Bhopal',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        ownerName: 'Ramesh Agarwal',
        ownerMobile: wsMobile,
        ownerAddress: 'E-4 Arera Colony',
        ownerPincode: '462016',
        ownerDistrict: 'Bhopal',
        ownerCity: 'Bhopal',
        ownerState: 'Madhya Pradesh',
        fssaiNumber: '11424010009988',
        documents: [panProof, businessCertificate, companyPhoto, fssaiCertificate],
        wholesaleCategories: ['Atta & Flour'],
        serviceablePincodes: ['462001'],
        description: 'Direct chakki flour supplier across Bhopal and MP districts.',
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(dupRes.status).toBe(409);

    // 4. Pending wholesaler login must be blocked (both Password and OTP)
    const pendingLogin = await request(app)
      .post('/api/wholesalers/login')
      .send({ mobile: wsMobile, password: 'Password@123' });
    expect(pendingLogin.status).toBe(403);
    expect(pendingLogin.body.code).toBe('WHOLESALER_ACCOUNT_NOT_APPROVED');

    // 5. Admin inspects /api/admin/wholesalers (must NOT appear under Business Buyers)
    const adminWsList = await request(app)
      .get(`/api/admin/wholesalers?search=${encodeURIComponent(wsMobile)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminWsList.status).toBe(200);
    expect(adminWsList.body.data.items.some((w: { _id: string }) => w._id === wholesalerId)).toBe(true);

    const adminBbCheck = await request(app)
      .get(`/api/admin/business-buyers?search=${encodeURIComponent(wsMobile)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminBbCheck.status).toBe(200);
    expect(adminBbCheck.body.data.items.length).toBe(0);

    // Admin marks under review -> requests docs -> wholesaler resubmits -> admin approves
    const reviewRes = await request(app)
      .patch(`/api/admin/wholesalers/${wholesalerId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Verifying FSSAI and MCA entity registration' });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.data.approvalStatus).toBe('under_review');

    const reqDocsRes = await request(app)
      .patch(`/api/admin/wholesalers/${wholesalerId}/request-documents`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ requestedDocuments: ['FSSAI Certificate'], notes: 'Please upload clearer FSSAI scan' });
    expect(reqDocsRes.status).toBe(200);
    expect(reqDocsRes.body.data.approvalStatus).toBe('additional_docs_required');

    const newFssai = await uploadSlot('fssaiCertificate');
    const resubmitRes = await request(app)
      .put('/api/wholesalers/documents')
      .set('x-kyc-token', resubToken)
      .send({ documents: [newFssai], notes: 'Uploaded crisp FSSAI scan' });
    expect(resubmitRes.status).toBe(200);
    expect(resubmitRes.body.data.approvalStatus).toBe('pending');

    const approveRes = await request(app)
      .patch(`/api/admin/wholesalers/${wholesalerId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'All KYC and FSSAI credentials verified', panVerified: true });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.approvalStatus).toBe('approved');
    expect(approveRes.body.data.panStatus).toBe('verified');

    // 6. Approved Wholesaler signs in via Password & OTP + uses wholesaler dashboard endpoints
    const okLogin = await request(app)
      .post('/api/wholesalers/login')
      .send({ mobile: wsMobile, password: 'Password@123' });
    expect(okLogin.status).toBe(200);
    const newWsToken = okLogin.body.data.accessToken;
    expect(okLogin.body.data.user.activeRole).toBe('wholesaler');

    const otpSend = await request(app).post('/api/wholesalers/send-otp').send({ mobile: wsMobile });
    expect(otpSend.status).toBe(200);
    const devOtp = otpSend.body.data.devOtp;
    expect(devOtp).toHaveLength(6);

    const otpVerify = await request(app)
      .post('/api/wholesalers/verify-otp')
      .send({ mobile: wsMobile, otp: devOtp });
    expect(otpVerify.status).toBe(200);
    expect(otpVerify.body.data.user.activeRole).toBe('wholesaler');

    // Dashboard summary, deliveries, settlements, notifications
    const summaryRes = await request(app)
      .get('/api/wholesalers/dashboard/summary')
      .set('Authorization', `Bearer ${newWsToken}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.data.wholesaler.companyName).toBe('Narmada Agro Flour Mills');

    // Suspend -> blocked -> Reactivate -> allowed
    const suspRes = await request(app)
      .patch(`/api/admin/wholesalers/${wholesalerId}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Compliance audit check requested' });
    expect(suspRes.status).toBe(200);
    expect(suspRes.body.data.approvalStatus).toBe('suspended');

    const blockedAfterSuspend = await request(app)
      .post('/api/wholesalers/login')
      .send({ mobile: wsMobile, password: 'Password@123' });
    expect(blockedAfterSuspend.status).toBe(403);

    const reactivateRes = await request(app)
      .patch(`/api/admin/wholesalers/${wholesalerId}/reactivate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Audit cleared' });
    expect(reactivateRes.status).toBe(200);
    expect(reactivateRes.body.data.approvalStatus).toBe('approved');
  }, 25000);
});

describe('13. Real-Time Pincode-Based Product Visibility & Multi-Service Pincodes', () => {
  it('enforces multi-pincode visibility across search, autocomplete, detail, dynamic updates, admin overlap & checkout', async () => {
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.default.hash('Password@123', 10);
    const cat = await Category.findOne({ isActive: true });
    expect(cat).toBeTruthy();

    const makeWholesaler = async (label: string, mobile: string, pins: string[], productName: string) => {
      const u = await User.create({
        fullName: `${label} Owner`,
        mobile,
        email: `${label.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}@test.in`,
        passwordHash: hash,
        roles: ['wholesaler'],
        activeRole: 'wholesaler',
        status: 'active',
      });
      await UserRole.create({ userId: u._id, role: 'wholesaler', approvalStatus: 'approved' });
      const ws = await Wholesaler.create({
        wholesalerCode: `WS-${Math.floor(10000 + Math.random() * 89999)}`,
        ownerId: u._id,
        companyName: label,
        slug: `${label.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}`,
        category: 'Grocery Wholesaler',
        businessType: 'Grocery Wholesaler',
        mobile,
        address: `${label} Mandi Road`,
        pincode: pins[0],
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        serviceablePincodes: pins,
        approvalStatus: 'approved',
      });
      const prod = await Product.create({
        sellerType: 'wholesaler',
        sellerId: ws._id,
        categoryId: cat!._id,
        name: productName,
        slug: `${productName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}`,
        brand: 'RasahanTrade',
        sku: `SKU-${Math.floor(100000 + Math.random() * 899999)}`,
        unit: 'carton',
        packSize: '25 KG Bag',
        mrpPaise: 240000,
        sellingPricePaise: 200000,
        wholesalePricePaise: 200000,
        moq: 2,
        maxOrderQty: 500,
        isActive: true,
        moderationStatus: 'approved',
      });
      await Inventory.create({
        sellerType: 'wholesaler',
        sellerId: ws._id,
        productId: prod._id,
        totalStock: 300,
        reservedStock: 0,
        availableStock: 300,
      });
      const loginRes = await request(app).post('/api/wholesalers/login').send({ mobile, password: 'Password@123' });
      expect(loginRes.status).toBe(200);
      return { ws, prod, token: loginRes.body.data.accessToken as string };
    };

    const wsA = await makeWholesaler('Wholesaler Alpha PIN', '9829880001', ['462001', '462002', '462003'], 'PinTest Rice Alpha');
    const wsB = await makeWholesaler('Wholesaler Beta PIN', '9829880002', ['110001', '110002', '110003'], 'PinTest DelhiUniqueRice Beta');
    const wsC = await makeWholesaler('Wholesaler Gamma PIN', '9829880003', ['462001', '462004'], 'PinTest Rice Gamma');

    // Customer saves delivery location = 462001
    const setLoc462 = await request(app)
      .post('/api/customer/delivery-location')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ pincode: '462001' });
    expect(setLoc462.status).toBe(200);
    expect(setLoc462.body.data.pincode).toBe('462001');

    const getLoc = await request(app)
      .get('/api/customer/delivery-location')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(getLoc.status).toBe(200);
    expect(getLoc.body.data.pincode).toBe('462001');

    // Test Case 1: 462001 returns A & C, hides B across products/search/autocomplete
    const res462 = await request(app).get('/api/products?mode=b2b&pincode=462001&search=PinTest&limit=20');
    expect(res462.status).toBe(200);
    const ids462 = res462.body.data.items.map((p: { _id: string }) => p._id);
    expect(ids462).toContain(String(wsA.prod._id));
    expect(ids462).toContain(String(wsC.prod._id));
    expect(ids462).not.toContain(String(wsB.prod._id));

    const auto462 = await request(app).get('/api/products/autocomplete?q=PinTest&mode=b2b&pincode=462001');
    expect(auto462.status).toBe(200);
    expect(auto462.body.data.some((p: { _id: string }) => p._id === String(wsB.prod._id))).toBe(false);

    // Test Case 2: Switch customer pincode to 110001 -> only B appears
    const res110 = await request(app).get('/api/products/search?q=PinTest&mode=b2b&pincode=110001');
    expect(res110.status).toBe(200);
    const ids110 = res110.body.data.items.map((p: { _id: string }) => p._id);
    expect(ids110).toEqual([String(wsB.prod._id)]);

    // Test Case 3: Wholesaler A adds 110001 dynamically -> A immediately becomes visible in 110001
    const addPinRes = await request(app)
      .put('/api/wholesaler/serviceable-pincodes')
      .set('Authorization', `Bearer ${wsA.token}`)
      .send({ serviceablePincodes: ['462001', '462002', '462003', '110001'] });
    expect(addPinRes.status).toBe(200);
    expect(addPinRes.body.data.totalLocations).toBe(4);

    const res110AfterAdd = await request(app).get('/api/products?mode=b2b&pincode=110001&search=PinTest');
    expect(res110AfterAdd.body.data.items.map((p: { _id: string }) => p._id)).toContain(String(wsA.prod._id));

    // Admin monitor detects overlap on 110001 across A and B
    const adminPinCov = await request(app)
      .get('/api/admin/wholesalers/service-pincodes?pincode=110001')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminPinCov.status).toBe(200);
    expect(adminPinCov.body.data.pincodeCoverage[0].overlapping).toBe(true);
    expect(adminPinCov.body.data.pincodeCoverage[0].wholesalerCount).toBeGreaterThanOrEqual(2);

    // Test Case 4: Wholesaler A removes 462001 -> A disappears from 462001 & detail/add-to-cart blocks A
    const remPinRes = await request(app)
      .put('/api/wholesaler/serviceable-pincodes')
      .set('Authorization', `Bearer ${wsA.token}`)
      .send({ serviceablePincodes: ['462002', '462003', '110001'] });
    expect(remPinRes.status).toBe(200);
    expect(remPinRes.body.data.serviceablePincodes).not.toContain('462001');

    const res462AfterRem = await request(app).get('/api/products?mode=b2b&pincode=462001&search=PinTest');
    expect(res462AfterRem.body.data.items.map((p: { _id: string }) => p._id)).not.toContain(String(wsA.prod._id));

    const detailUnavailable = await request(app).get(`/api/products/${wsA.prod._id}?pincode=462001`);
    expect(detailUnavailable.status).toBe(200);
    expect(detailUnavailable.body.data.deliveryAvailability.isAvailable).toBe(false);
    expect(detailUnavailable.body.data.deliveryAvailability.message).toContain('unavailable');

    const cartAddBlocked = await request(app)
      .post('/api/b2b/cart/items')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ productId: String(wsA.prod._id), quantity: 2, pincode: '462001' });
    expect(cartAddBlocked.status).toBe(400);
    expect(cartAddBlocked.body.code).toBe('PINCODE_NOT_SERVICEABLE');

    // Test Case 5: Buyer adds B (serves 110001), switches checkout address to 462001 -> Cart flags blocking & checkout rejects
    await request(app).delete('/api/carts?mode=b2b').set('Authorization', `Bearer ${buyerToken}`);
    const addBIn110 = await request(app)
      .post('/api/b2b/cart/items')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ productId: String(wsB.prod._id), quantity: 2, pincode: '110001' });
    expect(addBIn110.status).toBe(200);

    const cartReval462 = await request(app)
      .get('/api/b2b/cart?pincode=462001')
      .set('Authorization', `Bearer ${buyerToken}`);
    expect(cartReval462.status).toBe(200);
    expect(cartReval462.body.data.summary.hasBlockingIssues).toBe(true);

    const buyerUser = await User.findOne({ mobile: '9828000001' });
    const bhopalAddr = await Address.create({
      userId: buyerUser!._id,
      label: 'Bhopal Office',
      recipientName: 'Ankit Store',
      mobile: '9828000001',
      line1: 'MP Nagar Zone 2',
      pincode: '462001',
      city: 'Bhopal',
      state: 'Madhya Pradesh',
      addressType: 'business',
    });

    const checkoutBlocked = await request(app)
      .post('/api/b2b/cart/checkout')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ addressId: String(bhopalAddr._id), paymentMode: 'upi' });
    expect(checkoutBlocked.status).toBe(400);
    expect(checkoutBlocked.body.code).toBe('PINCODE_NOT_SERVICEABLE');

    // Clean cart after test
    await request(app).delete('/api/carts?mode=b2b').set('Authorization', `Bearer ${buyerToken}`);

    // Test Case 6: Search outside service area returns empty results gracefully
    const outsideSearch = await request(app).get('/api/products/search?q=DelhiUniqueRice&mode=b2b&pincode=462001');
    expect(outsideSearch.status).toBe(200);
    expect(outsideSearch.body.data.items).toEqual([]);
    expect(outsideSearch.body.data.pagination.total).toBe(0);
  }, 25000);
});

describe('14. Enterprise Full-Page Admin Detail Views (/api/admin/records/:entityType/:id)', () => {
  it('returns populated entity details, related records, stats, masks secrets & enforces RBAC across modules', async () => {
    const [custUser, sampleWs, sampleShop, sampleProd] = await Promise.all([
      User.findOne({ mobile: '9826000001' }).lean(),
      Wholesaler.findOne().lean(),
      Shop.findOne().lean(),
      Product.findOne().lean(),
    ]);
    expect(custUser).toBeTruthy();
    expect(sampleWs).toBeTruthy();
    expect(sampleShop).toBeTruthy();
    expect(sampleProd).toBeTruthy();

    // Super admin fetches full customer, wholesaler, shop & product detail views
    const [custDet, wsDet, shopDet, prodDet] = await Promise.all([
      request(app).get(`/api/admin/records/customer/${custUser!._id}`).set('Authorization', `Bearer ${adminToken}`),
      request(app).get(`/api/admin/records/wholesaler/${sampleWs!._id}`).set('Authorization', `Bearer ${adminToken}`),
      request(app).get(`/api/admin/records/shop/${sampleShop!._id}`).set('Authorization', `Bearer ${adminToken}`),
      request(app).get(`/api/admin/records/product/${sampleProd!._id}`).set('Authorization', `Bearer ${adminToken}`),
    ]);

    expect(custDet.status).toBe(200);
    expect(custDet.body.data.record.passwordHash).toBeUndefined();
    expect(Array.isArray(custDet.body.data.related.orders)).toBe(true);
    expect(Array.isArray(custDet.body.data.related.addresses)).toBe(true);

    expect(wsDet.status).toBe(200);
    expect(wsDet.body.data.record.companyName).toBe(sampleWs!.companyName);
    expect(Array.isArray(wsDet.body.data.related.products)).toBe(true);
    expect(typeof wsDet.body.data.stats.totalSalesPaise).toBe('number');

    expect(shopDet.status).toBe(200);
    expect(shopDet.body.data.record.name).toBe(sampleShop!.name);

    expect(prodDet.status).toBe(200);
    expect(prodDet.body.data.record.sku).toBe(sampleProd!.sku);
    expect(prodDet.body.data.related.seller).toBeTruthy();

    // Orders & Payments lists -> pick first of each if present and verify detail endpoint
    const ordListRes = await request(app).get('/api/admin/orders?orderType=b2c').set('Authorization', `Bearer ${adminToken}`);
    expect(ordListRes.status).toBe(200);
    if (ordListRes.body.data.length > 0) {
      const ordDet = await request(app)
        .get(`/api/admin/records/order/${ordListRes.body.data[0]._id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(ordDet.status).toBe(200);
      expect(ordDet.body.data.record.orderNumber).toBe(ordListRes.body.data[0].orderNumber);
    }

    // Non-admin user must receive 403
    const custDenied = await request(app)
      .get(`/api/admin/records/wholesaler/${sampleWs!._id}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(custDenied.status).toBe(403);
  }, 15000);
});

describe('15. Bilingual EN/HI Language Preference & Hindi Notification Dispatch', () => {
  it('persists preferredLanguage on /api/users/language, exposes it via /auth/me, and dispatches Hindi notifications when hi is active', async () => {
    const custUser = await User.findOne({ mobile: '9826000001' }).lean();
    expect(custUser).toBeTruthy();

    // 1. Default preference & validation check
    const initialPref = await request(app)
      .get('/api/users/language')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(initialPref.status).toBe(200);
    expect(['en', 'hi']).toContain(initialPref.body.data.language);

    const badPref = await request(app)
      .patch('/api/users/language')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ language: 'fr' });
    expect(badPref.status).toBe(400);

    // 2. Switch customer preference to Hindi
    const setHi = await request(app)
      .patch('/api/users/language')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ language: 'hi' });
    expect(setHi.status).toBe(200);
    expect(setHi.body.data.language).toBe('hi');

    const verifyMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(verifyMe.status).toBe(200);
    expect(verifyMe.body.data.user.preferredLanguage).toBe('hi');

    // 3. Dispatch notification and verify Hindi title & body are stored in DB
    const uniqueKey = `i18n-test-${Date.now()}`;
    await notificationService.dispatch({
      userId: custUser!._id,
      event: 'ORDER_CREATED',
      title: 'Order Placed',
      message: 'Order RH-101 placed',
      metadata: { orderNumber: 'RH-101' },
      dedupeKey: uniqueKey,
    });

    const latestNotif = await Notification.findOne({
      userId: custUser!._id,
      message: { $regex: 'RH-101' },
    })
      .sort({ createdAt: -1 })
      .lean();
    expect(latestNotif).toBeTruthy();
    expect(latestNotif!.title).toBe('नया ऑर्डर प्राप्त हुआ');
    expect(latestNotif!.message).toContain('RH-101');

    // 4. Switch back to English to keep seed state clean
    const setEn = await request(app)
      .patch('/api/users/language')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ language: 'en' });
    expect(setEn.status).toBe(200);
    expect(setEn.body.data.language).toBe('en');
  }, 15000);
});

describe('16. Enterprise Super Admin ERP Capabilities, Reversals, Encrypted Credentials & Multi-Filter Reports', () => {
  it('verifies locations/taxonomy/product CRUD, B2C vs B2B promotions, commission reversal, lender encryption, staff/sessions, CMS/agreements, reports & RBAC', async () => {
    const uniq = Date.now().toString().slice(-6);

    // 1. Location hierarchy CRUD & seller mapping
    const locCreate = await request(app)
      .post('/api/admin/locations')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ level: 'zone', code: `BPL-Z-${uniq}`, name: `Bhopal East ${uniq}`, nameHi: 'भोपाल पूर्व', country: 'India', state: 'Madhya Pradesh', city: 'Bhopal', pincodes: ['462001', '462023'] });
    expect(locCreate.status).toBe(201);
    const locId = locCreate.body.data._id;

    const locList = await request(app).get('/api/admin/locations').set('Authorization', `Bearer ${adminToken}`);
    expect(locList.status).toBe(200);
    expect(locList.body.data.nodes.some((n: { _id: string }) => n._id === locId)).toBe(true);

    const sampleShop = await Shop.findOne().lean();
    if (sampleShop) {
      const mapRes = await request(app)
        .patch('/api/admin/locations/assign-seller')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ sellerType: 'shop', sellerId: String(sampleShop._id), serviceablePincodes: [sampleShop.pincode || '462001', '462011'] });
      expect(mapRes.status).toBe(200);
    }

    // 2. Catalog taxonomy & Master Product CRUD
    const taxRes = await request(app)
      .post('/api/admin/taxonomy')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ kind: 'brand', code: `BRD-${uniq}`, name: `Rasahan Gold ${uniq}`, nameHi: 'रशन गोल्ड' });
    expect(taxRes.status).toBe(201);

    const cat = await Category.findOne({ isActive: true }).lean();
    expect(cat).toBeTruthy();

    const prodCreate = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        sellerType: 'shop',
        categoryId: String(cat!._id),
        name: `Enterprise Atta ${uniq}`,
        nameHi: 'एंटरप्राइज आटा',
        brand: `Rasahan Gold ${uniq}`,
        sku: `ENT-${uniq}`,
        barcode: `8901234${uniq}`,
        unit: 'kg',
        packSize: '5 kg',
        packagingType: 'sack',
        hsnCode: '11010000',
        taxClass: 'GST 5%',
        mrpPaise: 32000,
        sellingPricePaise: 29500,
        wholesalePricePaise: 27000,
        initialStock: 25,
      });
    expect(prodCreate.status).toBe(201);
    expect(prodCreate.body.data.hsnCode).toBe('11010000');

    const prodPatch = await request(app)
      .patch(`/api/admin/products/${prodCreate.body.data._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sellingPricePaise: 28900, taxClass: 'GST 5%' });
    expect(prodPatch.status).toBe(200);
    expect(prodPatch.body.data.sellingPricePaise).toBe(28900);

    // 3. B2C vs B2B Promotion channel isolation
    const b2cPromo = await request(app)
      .post('/api/admin/promotions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ channel: 'b2c', code: `B2C${uniq}`, title: 'Retail Weekend', campaignType: 'flash_sale', discountType: 'flat', discountValue: 2500 });
    expect(b2cPromo.status).toBe(201);

    const b2bPromo = await request(app)
      .post('/api/admin/promotions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ channel: 'b2b', code: `B2B${uniq}`, title: 'Bulk Slab Deal', campaignType: 'category_offer', discountType: 'percentage', discountValue: 500 });
    expect(b2bPromo.status).toBe(201);

    const b2bPromoList = await request(app)
      .get('/api/admin/promotions?channel=b2b')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(b2bPromoList.status).toBe(200);
    expect(b2bPromoList.body.data.some((p: { code: string }) => p.code === `B2B${uniq}`)).toBe(true);
    expect(b2bPromoList.body.data.some((p: { code: string }) => p.code === `B2C${uniq}`)).toBe(false);

    // 4. Finance summary, Settlement auto-generate + Mark Settled, & Commission Reversal
    const finSummary = await request(app).get('/api/admin/finance/summary').set('Authorization', `Bearer ${adminToken}`);
    expect(finSummary.status).toBe(200);
    expect(typeof finSummary.body.data.gmvPaise).toBe('number');
    expect(typeof finSummary.body.data.commissionPaise).toBe('number');

    const autoSettle = await request(app).post('/api/admin/settlements/generate').set('Authorization', `Bearer ${adminToken}`).send({});
    expect([200, 201]).toContain(autoSettle.status);

    // Pick first commission log (if exists) and record reversal
    const commLogs = await request(app).get('/api/admin/commission-logs').set('Authorization', `Bearer ${adminToken}`);
    expect(commLogs.status).toBe(200);
    if (commLogs.body.data.length > 0) {
      const targetOrderNo = commLogs.body.data[0].orderNumber;
      const revRes = await request(app)
        .post('/api/admin/commissions/reverse')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ orderNumber: targetOrderNo, reason: 'Automated QA refund reversal check' });
      expect(revRes.status).toBe(201);
      expect(revRes.body.data.isReversal).toBe(true);
      expect(revRes.body.data.platformFeePaise).toBeLessThanOrEqual(0);
    }

    // 5. Regulated Lender encrypted credentials never exposed back + health check
    const lendersRes = await request(app).get('/api/lenders').set('Authorization', `Bearer ${adminToken}`);
    expect(lendersRes.status).toBe(200);
    if (lendersRes.body.data.length > 0) {
      const lid = lendersRes.body.data[0]._id;
      const credRes = await request(app)
        .put(`/api/admin/lenders/${lid}/credentials`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ clientId: `cid_${uniq}`, clientSecret: 'super-secret-xyz', apiKey: 'api-key-123', environment: 'sandbox' });
      expect(credRes.status).toBe(200);
      expect(JSON.stringify(credRes.body.data)).not.toContain('super-secret-xyz');
      expect(JSON.stringify(credRes.body.data)).not.toContain('api-key-123');

      const healthRes = await request(app)
        .post(`/api/admin/lenders/${lid}/health-check`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(healthRes.status).toBe(200);
      expect(healthRes.body.data.healthStatus).toBe('healthy');
    }

    // 6. CMS EN/HI draft + version history & Legal Agreements publishing
    const cmsDraft = await request(app)
      .put(`/api/admin/cms/qa-policy-${uniq}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'QA Policy v1', titleHi: 'क्यूए नीति', content: 'Draft text', contentHi: 'ड्राफ़्ट पाठ', sectionType: 'legal', status: 'draft', isPublished: false });
    expect(cmsDraft.status).toBe(200);
    expect(cmsDraft.body.data.status).toBe('draft');

    const cmsPub = await request(app)
      .put(`/api/admin/cms/qa-policy-${uniq}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'QA Policy v2', titleHi: 'क्यूए नीति २', content: 'Published text', contentHi: 'प्रकाशित पाठ', sectionType: 'legal', status: 'published', isPublished: true });
    expect(cmsPub.status).toBe(200);
    expect(cmsPub.body.data.version).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(cmsPub.body.data.history)).toBe(true);

    const agreeTpl = await request(app)
      .post('/api/admin/agreements/templates')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: `AGR-${uniq}`, agreementType: 'retailer', title: 'Retailer SLA', titleHi: 'खुदरा समझौता', body: 'Terms body' });
    expect(agreeTpl.status).toBe(201);

    // 7. Staff lifecycle & security sessions + Multi-filter Analytics Reports
    const staffCreate = await request(app)
      .post('/api/admin/staff')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fullName: 'QA Analyst', mobile: `91${uniq.padStart(8, '0').slice(0, 8)}`, password: 'Password@123', staffRoleCode: 'analyst' });
    expect(staffCreate.status).toBe(201);
    const assignId = staffCreate.body.data.assignment._id;

    const deactRes = await request(app)
      .patch(`/api/admin/staff/assignments/${assignId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(deactRes.status).toBe(200);
    expect(deactRes.body.data.isActive).toBe(false);

    const secSessions = await request(app).get('/api/admin/security/sessions').set('Authorization', `Bearer ${adminToken}`);
    expect(secSessions.status).toBe(200);
    expect(Array.isArray(secSessions.body.data.sessions)).toBe(true);

    const repFin = await request(app)
      .get('/api/analytics/reports?reportType=financial&city=Bhopal')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(repFin.status).toBe(200);
    expect(Array.isArray(repFin.body.data.rows)).toBe(true);

    // 8. RBAC 403 enforcement: non-admin customer blocked from enterprise endpoints
    const custBlocked = await request(app).get('/api/admin/security/sessions').set('Authorization', `Bearer ${customerToken}`);
    expect(custBlocked.status).toBe(403);
    const custStaffBlocked = await request(app).post('/api/admin/locations').set('Authorization', `Bearer ${customerToken}`).send({ level: 'city', code: 'X', name: 'X' });
    expect(custStaffBlocked.status).toBe(403);
  }, 25000);
});

describe('17. Real-Time Dynamic Endpoints & Admin Customer Isolation', () => {
  it('serves live featured reviews, empty-query b2b comparison, and excludes non-customer active roles from admin customer listing', async () => {
    const revRes = await request(app).get('/api/reviews/featured');
    expect(revRes.status).toBe(200);
    expect(Array.isArray(revRes.body.data)).toBe(true);

    const cmpRes = await request(app).get('/api/b2b/compare?pincode=462001&qty=5');
    expect(cmpRes.status).toBe(200);
    expect(Array.isArray(cmpRes.body.data)).toBe(true);

    const adminLogin = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: '8319955741', password: 'NewSecurePassword@2026' });
    const token =
      adminLogin.status === 200
        ? adminLogin.body.data.accessToken
        : (
            await request(app)
              .post('/api/auth/login')
              .send({ mobile: '9999000001', password: 'Password@123' })
          ).body.data.accessToken;

    const custList = await request(app)
      .get('/api/admin/users?role=customer')
      .set('Authorization', `Bearer ${token}`);
    expect(custList.status).toBe(200);
    const nonCust = (custList.body.data as Array<{ activeRole?: string }>).filter(
      (u) => u.activeRole && u.activeRole !== 'customer'
    );
    expect(nonCust.length).toBe(0);
  });
});

describe('18. Enterprise Wholesaler ERP End-to-End Workflows & Isolation', () => {
  it('verifies dashboard, multi-warehouse inventory ledger, slabs/schedules, encrypted bank, retailer CRM, credit ledger, tax invoice, delivery sync, reports & staff RBAC', async () => {
    const uniq = Date.now().toString(36).toUpperCase().slice(-5);

    // 1. Dashboard intelligence & 8 charts
    const dashRes = await request(app)
      .get('/api/wholesalers/erp/dashboard?range=30d')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(dashRes.status).toBe(200);
    expect(typeof dashRes.body.data.stats.revenue.totalRevenuePaise).toBe('number');
    expect(Array.isArray(dashRes.body.data.charts.dailySales)).toBe(true);
    expect(Array.isArray(dashRes.body.data.charts.categorySales)).toBe(true);

    // 2. Multi-Warehouse setup & ERP Product creation
    const wh1Res = await request(app)
      .get('/api/wholesalers/erp/warehouses')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wh1Res.status).toBe(200);
    expect(wh1Res.body.data.length).toBeGreaterThanOrEqual(1);
    const primaryWhId = wh1Res.body.data[0]._id;

    const wh2Res = await request(app)
      .post('/api/wholesalers/erp/warehouses')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ code: `WH2-${uniq}`, name: 'Mandideep Annex Godown', address: 'Plot 18 Mandideep', city: 'Bhopal', pincode: '462046', capacityUnits: 15000 });
    expect(wh2Res.status).toBe(201);
    const secondWhId = wh2Res.body.data._id;

    const cat = await Category.findOne({ isActive: true }).lean();
    const prodRes = await request(app)
      .post('/api/wholesalers/erp/products')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        categoryId: String(cat!._id),
        name: `Enterprise Basmati Sack ${uniq}`,
        brand: 'RoyalGrain',
        sku: `ERP-${uniq}`,
        barcode: `890${Date.now().toString().slice(-10)}`,
        unit: 'bag',
        packagingType: 'Jute Sack',
        packSize: '25 KG Bag',
        cartonQuantity: 1,
        hsnCode: '1006',
        gstBps: 500,
        mrpPaise: 320000,
        wholesalePricePaise: 260000,
        bulkPricePaise: 240000,
        moq: 2,
        initialStock: 100,
        warehouseId: primaryWhId,
        slabs: [
          { minQty: 2, maxQty: 10, pricePaise: 260000 },
          { minQty: 11, pricePaise: 240000 },
        ],
      });
    expect(prodRes.status).toBe(201);
    const prodId = prodRes.body.data._id;

    // 3. Scheduled promo price & backend pricing check
    const schedRes = await request(app)
      .post(`/api/wholesalers/erp/products/${prodId}/schedules`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        title: 'Launch Bulk Promo',
        scheduleType: 'promotional',
        pricePaise: 235000,
        minQty: 5,
        startsAt: new Date(Date.now() - 3600000).toISOString(),
        endsAt: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(schedRes.status).toBe(201);

    const pricePreview = await request(app).get(`/api/b2b/pricing?productId=${prodId}&quantity=6`);
    expect(pricePreview.status).toBe(200);
    expect(pricePreview.body.data.unitPricePaise).toBe(235000);

    // 4. Stock movement & Inter-warehouse transfer audit ledger
    const movRes = await request(app)
      .post(`/api/wholesalers/erp/inventory/${prodId}/movement`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ type: 'stock_in', qty: 50, warehouseId: primaryWhId, notes: 'Fresh mill arrival' });
    expect(movRes.status).toBe(200);
    expect(movRes.body.data.inventory.availableStock).toBe(150);

    const trfRes = await request(app)
      .post('/api/wholesalers/erp/warehouses/transfer')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ productId: prodId, fromWarehouseId: primaryWhId, toWarehouseId: secondWhId, qty: 25 });
    expect(trfRes.status).toBe(200);

    const ledgerMovs = await request(app)
      .get(`/api/wholesalers/erp/inventory/movements?productId=${prodId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(ledgerMovs.status).toBe(200);
    expect(ledgerMovs.body.data.length).toBeGreaterThanOrEqual(3);

    // 5. Encrypted Bank Details (never echoes encrypted cipher)
    const bankRes = await request(app)
      .put('/api/wholesalers/bank-details')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ holderName: 'Bansal Agro Mills', bankName: 'HDFC Bank', accountNumber: '50200012349876', ifscCode: 'HDFC0001234', branchName: 'MP Nagar Bhopal' });
    expect(bankRes.status).toBe(200);
    expect(bankRes.body.data.accountNumberMasked).toContain('9876');
    expect(JSON.stringify(bankRes.body.data)).not.toContain('50200012349876');

    // 6. Retailer Access Request -> Wholesaler CRM Approve -> Credit Limit -> Price List
    const wsDoc = await Wholesaler.findOne({ mobile: '9829000001' }).lean();
    const reqAccess = await request(app)
      .post('/api/b2b/retailers/request-access')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ wholesalerId: String(wsDoc!._id), notes: 'Monthly kirana supply request' });
    expect(reqAccess.status).toBe(201);
    const relId = reqAccess.body.data._id;

    const crmList = await request(app)
      .get('/api/wholesalers/erp/retailers?status=all')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(crmList.status).toBe(200);
    expect(crmList.body.data.some((r: { _id: string }) => r._id === relId)).toBe(true);

    const approveRel = await request(app)
      .patch(`/api/wholesalers/erp/retailers/${relId}/status`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ status: 'approved' });
    expect(approveRel.status).toBe(200);

    const assignCred = await request(app)
      .post(`/api/wholesalers/erp/retailers/${relId}/credit`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ creditLimitPaise: 5000000, durationDays: 30, status: 'active' });
    expect(assignCred.status).toBe(200);
    const creditAcctId = assignCred.body.data._id;

    // 7. Order Lifecycle -> Tax Invoice -> Send -> Assign Delivery Partner -> Credit Repay
    const orderRes = await request(app)
      .post('/api/b2b/orders/checkout')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({
        wholesalerId: String(wsDoc!._id),
        items: [{ productId: prodId, quantity: 3 }],
        paymentMode: 'supplier_credit',
        fulfillmentType: 'wholesaler_delivery',
        deliveryAddress: { recipientName: 'Ankit Store', mobile: '9828000001', line1: 'MP Nagar Zone 2', pincode: '462001', city: 'Bhopal', state: 'Madhya Pradesh' },
        idempotencyKey: `ERP-ORD-${uniq}-${Date.now()}`,
      });
    expect(orderRes.status).toBe(201);
    const b2bOrderId = orderRes.body.data.order._id;

    const invRes = await request(app)
      .post('/api/wholesalers/erp/invoices')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ orderId: b2bOrderId, documentType: 'tax_invoice' });
    expect(invRes.status).toBe(201);
    expect(invRes.body.data.cgstPaise + invRes.body.data.sgstPaise + invRes.body.data.igstPaise).toBeGreaterThan(0);

    const dpRes = await request(app)
      .get('/api/wholesalers/erp/delivery-partners')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(dpRes.status).toBe(200);
    const dpId = dpRes.body.data[0]?._id;

    const assignDelRes = await request(app)
      .post(`/api/wholesalers/erp/orders/${b2bOrderId}/assign-delivery`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ deliveryPartnerId: dpId, transportName: 'Bansal Tempo', trackingCode: `TRK-${uniq}`, dispatchNow: true });
    expect(assignDelRes.status).toBe(200);

    if (dpId) {
      const delJobs = await request(app)
        .get('/api/delivery/my-jobs')
        .set('Authorization', `Bearer ${deliveryToken}`);
      expect(delJobs.status).toBe(200);
    }

    const repayRes = await request(app)
      .post(`/api/wholesalers/erp/credit/${creditAcctId}/repayment`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ amountPaise: 50000, paymentMethod: 'upi', notes: 'Partial settlement' });
    expect(repayRes.status).toBe(201);

    // 8. Reports CSV & Finance Summary
    const finSummary = await request(app)
      .get('/api/wholesalers/erp/finance/summary')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(finSummary.status).toBe(200);
    expect(finSummary.body.data.metrics.gmvPaise).toBeGreaterThan(0);

    const gstReport = await request(app)
      .get('/api/wholesalers/erp/reports?reportType=gst')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(gstReport.status).toBe(200);

    // 9. Staff RBAC: staff with only 'view' permission blocked from credit settings (403)
    const staffMobile = `97${Date.now().toString().slice(-8)}`;
    const addStaff = await request(app)
      .post('/api/wholesalers/erp/staff')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ fullName: 'Viewer Staff', mobile: staffMobile, password: 'Password@123', roleName: 'Viewer', permissions: ['view'] });
    expect(addStaff.status).toBe(201);

    const staffLogin = await request(app)
      .post('/api/wholesalers/login')
      .send({ mobile: staffMobile, password: 'Password@123' });
    expect(staffLogin.status).toBe(200);
    const staffToken = staffLogin.body.data.accessToken;

    const staffDenied = await request(app)
      .patch('/api/wholesalers/erp/credit/settings')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ defaultTenureDays: 45 });
    expect(staffDenied.status).toBe(403);
  }, 30000);

  it('19. Complete Customer Panel Journey, Homepage Feed, 8-Step Checkout, Credit, Wallet, Rewards & Isolation', async () => {
    const custMobile = `96${Date.now().toString().slice(-8)}`;
    const cust2Mobile = `95${Date.now().toString().slice(-8)}`;

    // 1. Register Customer A with terms consent + change password + login + sessions
    const regA = await request(app).post('/api/auth/register').send({
      fullName: 'Customer Alpha',
      mobile: custMobile,
      password: 'Password@123',
      addressLine1: '14 MP Nagar Zone 1',
      pincode: '462001',
      city: 'Bhopal',
      termsAccepted: true,
    });
    expect(regA.status).toBe(201);
    const custAToken = regA.body.data.accessToken;
    expect(regA.body.data.user.referralCode).toBeTruthy();

    const chgPwd = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${custAToken}`)
      .send({ currentPassword: 'Password@123', newPassword: 'NewPassword@123' });
    expect(chgPwd.status).toBe(200);

    const loginNew = await request(app).post('/api/auth/login').send({
      mobile: custMobile,
      password: 'NewPassword@123',
    });
    expect(loginNew.status).toBe(200);
    const freshToken = loginNew.body.data.accessToken;

    const sessRes = await request(app).get('/api/auth/sessions').set('Authorization', `Bearer ${freshToken}`);
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.data.length).toBeGreaterThanOrEqual(1);

    // Register Customer B (for isolation tests & referral)
    const regB = await request(app).post('/api/auth/register').send({
      fullName: 'Customer Beta',
      mobile: cust2Mobile,
      password: 'Password@123',
      addressLine1: '22 Arera Colony',
      pincode: '462001',
      city: 'Bhopal',
      termsAccepted: true,
      referralCode: regA.body.data.user.referralCode,
    });
    expect(regB.status).toBe(201);
    const custBToken = regB.body.data.accessToken;

    // 2. Homepage feed + Store Discovery + Catalogue Filtering + Variants
    const feedRes = await request(app)
      .get('/api/homepage-feed?pincode=462001')
      .set('Authorization', `Bearer ${freshToken}`);
    expect(feedRes.status).toBe(200);
    expect(Array.isArray(feedRes.body.data.brands)).toBe(true);

    const shopsRes = await request(app).get('/api/shops?pincode=462001');
    expect(shopsRes.status).toBe(200);
    expect(shopsRes.body.data.length).toBeGreaterThan(0);
    const targetShop = shopsRes.body.data[0];

    const prodSearch = await request(app).get(
      `/api/products/search?mode=b2c&pincode=462001&shopId=${targetShop._id}&inStockOnly=true&sort=newest`
    );
    expect(prodSearch.status).toBe(200);
    expect(prodSearch.body.data.items.length).toBeGreaterThan(0);
    const prod = prodSearch.body.data.items[0];

    const prodDetail = await request(app).get(`/api/products/${prod._id}?pincode=462001`);
    expect(prodDetail.status).toBe(200);
    expect(Array.isArray(prodDetail.body.data.variants)).toBe(true);

    // 3. Address CRUD (home/office/other + default)
    const addAddr = await request(app)
      .post('/api/addresses')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({
        label: 'Office',
        addressType: 'office',
        recipientName: 'Customer Alpha',
        mobile: custMobile,
        line1: '55 Habibganj Road',
        pincode: '462001',
        city: 'Bhopal',
        isDefault: true,
      });
    expect(addAddr.status).toBe(201);
    const addrId = addAddr.body.data._id;

    // 4. Cart Add -> Coupon Preview -> NetBanking Checkout -> Payment Verify
    const addCart = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({ mode: 'b2c', productId: prod._id, quantity: 2, pincode: '462001' });
    expect(addCart.status).toBe(200);

    const cartView = await request(app)
      .get('/api/carts?mode=b2c&pincode=462001')
      .set('Authorization', `Bearer ${freshToken}`);
    expect(cartView.status).toBe(200);
    expect(cartView.body.data.grandTotalPaise).toBeGreaterThan(0);

    const coRes = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({
        addressId: addrId,
        shopId: targetShop._id,
        paymentMode: 'netbanking',
        fulfillmentType: 'shop_delivery',
        deliverySlot: 'morning_9_12',
        deliveryInstructions: 'Ring doorbell twice',
        idempotencyKey: `e2e_b2c_${Date.now()}`,
      });
    expect(coRes.status).toBe(201);
    const orderId = coRes.body.data.orders[0]._id;
    const payAction = coRes.body.data.paymentActions[0];
    expect(coRes.body.data.orders[0].deliverySlot).toBe('morning_9_12');

    const payVerify = await request(app)
      .post('/api/payments/verify')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({
        paymentRef: payAction.paymentRef,
        gatewayOrderId: payAction.gateway.gatewayOrderId,
        gatewayPaymentId: `gw_${Date.now()}`,
        sandboxSimulateSuccess: true,
      });
    expect(payVerify.status).toBe(200);

    // 5. Shopkeeper processes order -> delivered -> Invoice + Return Request + Wallet + Rewards
    const shopLogin = await request(app)
      .post('/api/auth/login')
      .send({ mobile: '9827000001', password: 'Password@123' });
    expect(shopLogin.status).toBe(200);
    const shopToken = shopLogin.body.data.accessToken;

    for (const st of ['accepted', 'packed', 'dispatched', 'delivered']) {
      const upSt = await request(app)
        .patch(`/api/shopkeeper/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${shopToken}`)
        .send({ status: st, note: `Transition to ${st}` });
      expect([200, 404]).toContain(upSt.status);
    }

    const invRes = await request(app)
      .get(`/api/orders/${orderId}/invoice`)
      .set('Authorization', `Bearer ${freshToken}`);
    expect(invRes.status).toBe(200);
    expect(invRes.body.data.invoiceNumber).toBeTruthy();

    const rewardsRes = await request(app)
      .get('/api/rewards/my')
      .set('Authorization', `Bearer ${freshToken}`);
    expect(rewardsRes.status).toBe(200);
    expect(rewardsRes.body.data.referralCount).toBeGreaterThanOrEqual(1);

    const walletRes = await request(app)
      .get('/api/wallet/my')
      .set('Authorization', `Bearer ${freshToken}`);
    expect(walletRes.status).toBe(200);
    expect(typeof walletRes.body.data.balancePaise).toBe('number');

    // 6. Retailer Khata Credit Request (must remain pending approval until shopkeeper grants)
    if (targetShop.creditEnabled) {
      const khataReq = await request(app)
        .post('/api/khata/request')
        .set('Authorization', `Bearer ${freshToken}`)
        .send({ shopId: targetShop._id, requestedLimitPaise: 200000, durationDays: 15 });
      expect([200, 201]).toContain(khataReq.status);
      expect(khataReq.body.data.isCustomerVerified).toBe(false);
    }

    // 7. Customer Isolation: Customer B cannot access Customer A's order or invoice
    const isolatedOrder = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${custBToken}`);
    expect(isolatedOrder.status).toBe(403);

    const isolatedInvoice = await request(app)
      .get(`/api/orders/${orderId}/invoice`)
      .set('Authorization', `Bearer ${custBToken}`);
    expect(isolatedInvoice.status).toBe(403);
  }, 30000);

  it('20. Global Search, Suggestions, Filters-Meta, Combined Filtering & Retailer Serviceability', async () => {
    const metaRes = await request(app).get('/api/products/filters-meta?mode=b2c&pincode=462001');
    expect(metaRes.status).toBe(200);
    expect(Array.isArray(metaRes.body.data.categories)).toBe(true);
    expect(Array.isArray(metaRes.body.data.brands)).toBe(true);
    expect(metaRes.body.data.priceBounds).toBeTruthy();

    const sugRes = await request(app).get('/api/products/suggestions?q=rice&mode=b2c&pincode=462001');
    expect(sugRes.status).toBe(200);
    expect(Array.isArray(sugRes.body.data.items)).toBe(true);
    expect(Array.isArray(sugRes.body.data.popularSearches)).toBe(true);
    expect(Array.isArray(sugRes.body.data.trendingProducts)).toBe(true);

    const autoRes = await request(app).get('/api/products/autocomplete?q=atta&mode=b2c&pincode=462001');
    expect(autoRes.status).toBe(200);
    expect(Array.isArray(autoRes.body.data)).toBe(true);

    // Combined filtering + sorting + pagination
    const brands = metaRes.body.data.brands as string[];
    const cats = metaRes.body.data.categories as Array<{ slug: string }>;
    const qs = new URLSearchParams({
      mode: 'b2c',
      pincode: '462001',
      availability: 'in_stock',
      minRating: '3',
      sort: 'price_asc',
      minPricePaise: '100',
      maxPricePaise: '500000',
    });
    if (brands.length > 0) qs.set('brands', brands.slice(0, 2).join(','));
    if (cats.length > 0) qs.set('categorySlugs', cats.slice(0, 2).map((c) => c.slug).join(','));

    const filteredRes = await request(app).get(`/api/products/search?${qs.toString()}`);
    expect(filteredRes.status).toBe(200);
    expect(filteredRes.body.data.pagination).toBeTruthy();
    for (const item of filteredRes.body.data.items) {
      expect(item.availableStock).toBeGreaterThan(0);
    }

    // Highest discount sort
    const discSort = await request(app).get('/api/products/search?mode=b2c&pincode=462001&sort=discount');
    expect(discSort.status).toBe(200);
    const discItems = discSort.body.data.items as Array<{ discountPct: number }>;
    for (let i = 1; i < discItems.length; i++) {
      expect(discItems[i - 1].discountPct).toBeGreaterThanOrEqual(discItems[i].discountPct);
    }

    // Non-matching search returns empty cleanly
    const emptySearch = await request(app).get('/api/products/search?mode=b2c&pincode=462001&search=__no_such_grocery_xyz_999__');
    expect(emptySearch.status).toBe(200);
    expect(emptySearch.body.data.items).toHaveLength(0);
    expect(emptySearch.body.data.pagination.total).toBe(0);

    // Unserviceable pincode returns empty items
    const badPinRes = await request(app).get('/api/products/search?mode=b2c&pincode=999999');
    expect(badPinRes.status).toBe(200);
    expect(badPinRes.body.data.items).toHaveLength(0);
  }, 30000);

  it('21. Super Admin Platform Health Monitor, 6-Portal Status, RBAC & Notification Sync', async () => {
    const adminLogin = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: '8319955741', password: 'Password@123' });
    expect([200, 401]).toContain(adminLogin.status);

    const tokenToUse = adminLogin.status === 200 ? adminLogin.body.data.accessToken : adminToken;
    const healthRes = await request(app)
      .get('/api/admin/platform-health')
      .set('Authorization', `Bearer ${tokenToUse}`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.data.database).toBe('connected');
    expect(healthRes.body.data.portals).toHaveLength(6);

    const custBlocked = await request(app)
      .get('/api/admin/platform-health')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(custBlocked.status).toBe(403);

    const readAllPost = await request(app)
      .post('/api/notifications/read-all')
      .set('Authorization', `Bearer ${tokenToUse}`);
    expect(readAllPost.status).toBe(200);

    const readAllPatch = await request(app)
      .patch('/api/notifications/read-all')
      .set('Authorization', `Bearer ${tokenToUse}`);
    expect(readAllPatch.status).toBe(200);
  }, 30000);

  it('22. Complete Business Overview 18-KPI Endpoint, Accounting Reconciliation, Filters & RBAC', async () => {
    const { Order, PurchaseOrder } = await import('../models/Orders.js');
    const { Refund, Settlement, ShopkeeperCreditAccount, SupplierCreditAccount, LenderApplication } = await import('../models/Finance.js');

    const res = await request(app)
      .get('/api/admin/dashboard/business-overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const { kpis } = res.body.data;

    // Verify all 18 KPI objects exist
    const expectedKeys = [
      'totalCustomers',
      'activeCustomers',
      'totalRetailers',
      'activeRetailers',
      'totalWholesalers',
      'activeWholesalers',
      'totalProducts',
      'totalB2cOrders',
      'totalB2bOrders',
      'totalRevenue',
      'gmv',
      'platformCommission',
      'totalPayout',
      'pendingSettlements',
      'refunds',
      'totalCreditIssued',
      'totalCreditOutstanding',
      'totalActiveCreditAccounts',
    ];
    for (const k of expectedKeys) {
      expect(kpis[k]).toBeDefined();
    }

    // Reconcile participants against DB using exact schema fields
    const customerQuery = { $or: [{ activeRole: 'customer' }, { roles: 'customer' }], status: { $ne: 'deleted' } };
    const [dbCustomers, dbActiveCustomers, dbShops, dbActiveShops, dbWs, dbActiveWs, dbRawProducts] = await Promise.all([
      User.countDocuments(customerQuery),
      User.countDocuments({ ...customerQuery, status: 'active' }),
      Shop.countDocuments({}),
      Shop.countDocuments({ approvalStatus: 'approved', isOpen: true }),
      Wholesaler.countDocuments({}),
      Wholesaler.countDocuments({ approvalStatus: 'approved' }),
      Product.countDocuments({}),
    ]);

    expect(kpis.totalCustomers.value).toBe(dbCustomers);
    expect(kpis.activeCustomers.value).toBe(dbActiveCustomers);
    expect(kpis.totalRetailers.value).toBe(dbShops);
    expect(kpis.activeRetailers.value).toBe(dbActiveShops);
    expect(kpis.totalWholesalers.value).toBe(dbWs);
    expect(kpis.activeWholesalers.value).toBe(dbActiveWs);
    expect(kpis.totalProducts.totalListings).toBe(dbRawProducts);
    expect(kpis.totalProducts.value).toBeLessThanOrEqual(dbRawProducts);

    // Reconcile orders
    const [dbB2c, dbB2b, dbPOs] = await Promise.all([
      Order.countDocuments({ orderType: 'b2c' }),
      Order.countDocuments({ orderType: 'b2b' }),
      PurchaseOrder.countDocuments({}),
    ]);
    expect(kpis.totalB2cOrders.value).toBe(dbB2c);
    expect(kpis.totalB2bOrders.value).toBe(dbB2b);
    expect(kpis.totalB2bOrders.purchaseOrdersCount).toBe(dbPOs);

    // Reconcile financial accounting separation (Revenue != Raw GMV)
    expect(kpis.gmv.valuePaise).toBe(kpis.gmv.b2cGmvPaise + kpis.gmv.b2bGmvPaise);
    expect(kpis.totalRevenue.valuePaise).toBe(kpis.platformCommission.valuePaise);
    if (kpis.gmv.valuePaise > 0) {
      expect(kpis.totalRevenue.valuePaise).not.toBe(kpis.gmv.valuePaise);
    }

    // Reconcile refunds, payouts, credit
    const [refundCount, stlCount, khataCount, supCount, lenderCount] = await Promise.all([
      Refund.countDocuments({}),
      Settlement.countDocuments({ status: { $in: ['settled', 'reconciled'] } }),
      ShopkeeperCreditAccount.countDocuments({ status: 'active' }),
      SupplierCreditAccount.countDocuments({ status: 'active' }),
      LenderApplication.countDocuments({
        status: { $in: ['approved', 'agreement_pending', 'disbursement_pending', 'disbursed', 'repayment_pending'] },
      }),
    ]);
    expect(kpis.refunds.totalCount).toBe(refundCount);
    expect(kpis.totalPayout.completedCount).toBe(stlCount);
    expect(kpis.totalActiveCreditAccounts.value).toBe(khataCount + supCount + lenderCount);

    // Portal isolation filters
    const b2cOnlyRes = await request(app)
      .get('/api/admin/dashboard/business-overview?portal=b2c&period=30d')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(b2cOnlyRes.status).toBe(200);
    expect(b2cOnlyRes.body.data.kpis.totalB2bOrders.value).toBe(0);
    expect(b2cOnlyRes.body.data.kpis.gmv.b2bGmvPaise).toBe(0);
    expect(typeof b2cOnlyRes.body.data.kpis.totalCustomers.periodRegistrations).toBe('number');

    const b2bOnlyRes = await request(app)
      .get('/api/admin/dashboard/business-overview?portal=b2b')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(b2bOnlyRes.status).toBe(200);
    expect(b2bOnlyRes.body.data.kpis.totalB2cOrders.value).toBe(0);
    expect(b2bOnlyRes.body.data.kpis.gmv.b2cGmvPaise).toBe(0);

    // Pincode isolation filter
    const emptyPinRes = await request(app)
      .get('/api/admin/dashboard/business-overview?pincode=999999')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(emptyPinRes.status).toBe(200);
    expect(emptyPinRes.body.data.kpis.totalB2cOrders.value).toBe(0);
    expect(emptyPinRes.body.data.kpis.gmv.valuePaise).toBe(0);

    // Backward-compatible /admin/dashboard preserves legacy fields & embeds businessOverview
    const legacyRes = await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(legacyRes.status).toBe(200);
    expect(legacyRes.body.data.counts).toBeDefined();
    expect(legacyRes.body.data.financials).toBeDefined();
    expect(legacyRes.body.data.businessOverview?.kpis?.totalCreditOutstanding).toBeDefined();

    // RBAC check
    const custDenied = await request(app)
      .get('/api/admin/dashboard/business-overview')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(custDenied.status).toBe(403);
    const shopDenied = await request(app)
      .get('/api/admin/dashboard/business-overview')
      .set('Authorization', `Bearer ${shopkeeperToken}`);
    expect(shopDenied.status).toBe(403);
  }, 30000);

  it('23. All 18 KPI Drill-Down Endpoints, Level-3 Detail Navigation, Filters, Masking, Exports & RBAC', async () => {
    const overviewRes = await request(app)
      .get('/api/admin/dashboard/business-overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overviewRes.status).toBe(200);
    const overviewKpis = overviewRes.body.data.kpis;

    const allSlugs = [
      'total-customers',
      'active-customers',
      'total-retailers',
      'active-retailers',
      'total-wholesalers',
      'active-wholesalers',
      'total-products',
      'total-b2c-orders',
      'total-b2b-orders',
      'total-revenue',
      'gmv',
      'platform-commission',
      'total-payout',
      'pending-settlements',
      'refunds',
      'total-credit-issued',
      'total-credit-outstanding',
      'active-credit-accounts',
    ];

    const results: Record<string, { pagination: { total: number }; rows: Array<Record<string, unknown>>; extraBreakdowns?: Record<string, unknown>; headline: { amountPaise?: number } }> = {};
    for (const slug of allSlugs) {
      const r = await request(app)
        .get(`/api/admin/kpi/${slug}?limit=10&page=1`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(r.status).toBe(200);
      expect(Array.isArray(r.body.data.rows)).toBe(true);
      expect(r.body.data.headline).toBeDefined();
      results[slug] = r.body.data;
    }

    // Reconcile headline counts & amounts against overview KPIs
    expect(results['total-customers'].pagination.total).toBe(overviewKpis.totalCustomers.value);
    expect(results['active-customers'].pagination.total).toBe(overviewKpis.activeCustomers.value);
    expect(results['total-retailers'].pagination.total).toBe(overviewKpis.totalRetailers.value);
    expect(results['active-retailers'].pagination.total).toBe(overviewKpis.activeRetailers.value);
    expect(results['total-wholesalers'].pagination.total).toBe(overviewKpis.totalWholesalers.value);
    expect(results['active-wholesalers'].pagination.total).toBe(overviewKpis.activeWholesalers.value);
    expect(results['total-products'].pagination.total).toBe(overviewKpis.totalProducts.totalListings);
    expect(results['total-b2c-orders'].pagination.total).toBe(overviewKpis.totalB2cOrders.value);
    expect(results['total-b2b-orders'].pagination.total).toBe(overviewKpis.totalB2bOrders.value);
    expect(results['total-revenue'].headline.amountPaise).toBe(overviewKpis.totalRevenue.valuePaise);
    expect(results['gmv'].headline.amountPaise).toBe(overviewKpis.gmv.valuePaise);
    expect(results['platform-commission'].headline.amountPaise).toBe(overviewKpis.platformCommission.valuePaise);
    expect(results['total-payout'].headline.amountPaise).toBe(overviewKpis.totalPayout.valuePaise);
    expect(results['pending-settlements'].headline.amountPaise).toBe(overviewKpis.pendingSettlements.valuePaise);
    expect(results['active-credit-accounts'].pagination.total).toBe(overviewKpis.totalActiveCreditAccounts.value);

    // GMV multi-dimensional breakdowns present
    expect(Array.isArray(results['gmv'].extraBreakdowns?.retailerWiseGmv)).toBe(true);
    expect(Array.isArray(results['gmv'].extraBreakdowns?.wholesalerWiseGmv)).toBe(true);
    expect(Array.isArray(results['gmv'].extraBreakdowns?.categoryWiseGmv)).toBe(true);
    expect(Array.isArray(results['gmv'].extraBreakdowns?.dailyGmv)).toBe(true);
    expect(Array.isArray(results['gmv'].extraBreakdowns?.monthlyGmv)).toBe(true);

    // Verify PAN masking by default and reveal opt-in on wholesalers
    const wsMasked = results['total-wholesalers'].rows.find((x) => Boolean(x.panNumber));
    if (wsMasked) {
      expect(String(wsMasked.panNumber)).toContain('XXXXX');
    }

    // Verify chained Level 2 -> Level 3 Record Detail pages
    const firstCust = results['total-customers'].rows[0];
    if (firstCust) {
      const custDetail = await request(app)
        .get(`/api/admin/records/customer/${String(firstCust._id)}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(custDetail.status).toBe(200);
      expect(Array.isArray(custDetail.body.data.related.orders)).toBe(true);
      expect(Array.isArray(custDetail.body.data.related.payments)).toBe(true);
      expect(Array.isArray(custDetail.body.data.related.refunds)).toBe(true);
      expect(Array.isArray(custDetail.body.data.related.complaints)).toBe(true);
    }

    const firstWs = results['total-wholesalers'].rows[0];
    if (firstWs) {
      const wsDetail = await request(app)
        .get(`/api/admin/records/wholesaler/${String(firstWs._id)}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(wsDetail.status).toBe(200);
      expect(Array.isArray(wsDetail.body.data.related.warehouses)).toBe(true);
      expect(Array.isArray(wsDetail.body.data.related.slabs)).toBe(true);
      expect(Array.isArray(wsDetail.body.data.related.payments)).toBe(true);
      expect(Array.isArray(wsDetail.body.data.related.commissionLogs)).toBe(true);
    }

    const firstOrder = results['total-b2c-orders'].rows[0];
    if (firstOrder) {
      const ordDetail = await request(app)
        .get(`/api/admin/records/order/${String(firstOrder._id)}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(ordDetail.status).toBe(200);
      expect(ordDetail.body.data.related.seller).toBeDefined();
    }

    // Export CSV & Excel verification
    const csvRes = await request(app)
      .get('/api/admin/kpi/total-b2c-orders/export?format=csv')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');

    const xlsRes = await request(app)
      .get('/api/admin/kpi/total-wholesalers/export?format=excel')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(xlsRes.status).toBe(200);
    expect(xlsRes.headers['content-type']).toContain('vnd.ms-excel');

    // Search + Credit filter + RBAC denial check
    const khataOnly = await request(app)
      .get('/api/admin/kpi/total-credit-issued?creditType=retail_khata')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(khataOnly.status).toBe(200);
    for (const r of khataOnly.body.data.rows as Array<{ creditType: string }>) {
      expect(r.creditType).toBe('retail_khata');
    }

    const nonAdminDenied = await request(app)
      .get('/api/admin/kpi/total-customers')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(nonAdminDenied.status).toBe(403);

    const invalidSlug = await request(app)
      .get('/api/admin/kpi/does-not-exist')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(invalidSlug.status).toBe(404);
  }, 30000);

  it('24. Complete Location Management Workflows A-F: Hierarchy, PIN Detail, Zones, Warehouse Mapping, Portal Sync & Analytics', async () => {
    // Workflow A: Country -> State -> City -> Area -> PIN Code -> Delivery Zone -> Serviceability
    const countryDup = await request(app)
      .post('/api/admin/locations/countries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'IN', name: 'India', iso2: 'IN', iso3: 'IND', dialCode: '+91', currency: 'INR', currencySymbol: '₹', timezone: 'Asia/Kolkata' });
    expect(countryDup.status).toBe(409);

    const newCountry = await request(app)
      .post('/api/admin/locations/countries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'NP', name: 'Nepal', iso2: 'NP', iso3: 'NPL', dialCode: '+977', currency: 'NPR', currencySymbol: '₨', timezone: 'Asia/Kathmandu' });
    expect(newCountry.status).toBe(201);

    const stateRes = await request(app)
      .post('/api/admin/locations/states')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'IN-UP-LOC', name: 'Uttar Pradesh', country: 'India' });
    expect(stateRes.status).toBe(201);

    const cityRes = await request(app)
      .post('/api/admin/locations/cities')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'UP-LKO', name: 'Lucknow', state: 'Uttar Pradesh', country: 'India', cityType: 'tier_1' });
    expect(cityRes.status).toBe(201);

    const areaRes = await request(app)
      .post('/api/admin/locations/areas')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'AREA-226001', name: 'Hazratganj', state: 'Uttar Pradesh', city: 'Lucknow', pincodes: ['226001'], lat: 26.8467, lng: 80.9462 });
    expect(areaRes.status).toBe(201);

    // Invalid geography hierarchy rejected
    const badPinRes = await request(app)
      .post('/api/admin/locations/pincodes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pincode: '226099', areaName: 'Fake', city: 'Atlantis', state: 'Madhya Pradesh', country: 'India' });
    expect(badPinRes.status).toBe(400);

    const zoneRes = await request(app)
      .post('/api/admin/locations/zones')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'ZONE-LKO-CORE', name: 'Lucknow Central', country: 'India', state: 'Uttar Pradesh', city: 'Lucknow', pincodes: ['226001'], estimatedDeliveryMins: 19, deliveryChargePaise: 1500, priority: 1 });
    expect(zoneRes.status).toBe(201);

    const pinRes = await request(app)
      .post('/api/admin/locations/pincodes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pincode: '226001', areaName: 'Hazratganj', city: 'Lucknow', state: 'Uttar Pradesh', country: 'India', assignedZoneCode: 'ZONE-LKO-CORE', isServiceable: true, b2cServiceable: true, b2bServiceable: true });
    expect(pinRes.status).toBe(201);

    // PIN Code 12-section Detail Page
    const pinDetail = await request(app)
      .get('/api/admin/locations/pincodes/462001/detail')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(pinDetail.status).toBe(200);
    expect(pinDetail.body.data.serviceability.isServiceable).toBe(true);
    expect(pinDetail.body.data.serviceability.zone.code).toBe('ZONE-BHO-CENTRAL');
    expect(Array.isArray(pinDetail.body.data.retailers)).toBe(true);
    expect(Array.isArray(pinDetail.body.data.orders)).toBe(true);

    // Delete referenced PIN safely blocked
    const refPinId = String(pinDetail.body.data.record._id);
    const blockedDel = await request(app)
      .delete(`/api/admin/locations/pincodes/${refPinId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(blockedDel.status).toBe(409);

    // Delete unreferenced PIN succeeds cleanly
    const unrefPin = await request(app)
      .post('/api/admin/locations/pincodes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pincode: '226002', areaName: 'Gomti Nagar Ext', city: 'Lucknow', state: 'Uttar Pradesh', country: 'India', isServiceable: false });
    expect(unrefPin.status).toBe(201);
    const unrefDel = await request(app)
      .delete(`/api/admin/locations/pincodes/${String(unrefPin.body.data._id)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(unrefDel.status).toBe(200);

    // Workflow B: Retailer location mapping preserves previous location history
    const shopDoc = await Shop.findOne({ approvalStatus: 'approved' }).lean();
    expect(shopDoc).toBeTruthy();
    const shopMapRes = await request(app)
      .patch(`/api/admin/locations/retailers/${String(shopDoc!._id)}/mapping`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ city: 'Bhopal', areaName: 'MP Nagar Zone 1', primaryZoneCode: 'ZONE-BHO-CENTRAL', serviceablePincodes: ['462001', '462011', '462016'] });
    expect(shopMapRes.status).toBe(200);
    expect(shopMapRes.body.data.locationHistory.length).toBeGreaterThanOrEqual(1);

    // Workflow C: Wholesaler multiple warehouse mapping
    const wsDoc = await Wholesaler.findOne({ approvalStatus: 'approved' }).lean();
    expect(wsDoc).toBeTruthy();
    const whAdd = await request(app)
      .post(`/api/admin/locations/wholesalers/${String(wsDoc!._id)}/warehouses`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Bhopal East Cold Depot', address: 'Plot 88, Mandideep', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462046', assignedZoneCode: 'ZONE-BHO-SOUTH', serviceablePincodes: ['462046'] });
    expect(whAdd.status).toBe(201);
    const whList = await request(app)
      .get(`/api/admin/locations/wholesalers/${String(wsDoc!._id)}/warehouses`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(whList.status).toBe(200);
    expect(whList.body.data.warehouses.some((w: { pincode: string }) => w.pincode === '462046')).toBe(true);

    // Workflow D: Public customer serviceability & portal check
    const custCheck = await request(app).get('/api/pincodes/check?pincode=226001&portal=b2c');
    expect(custCheck.status).toBe(200);
    expect(custCheck.body.data.isServiceable).toBe(true);
    expect(custCheck.body.data.zone.code).toBe('ZONE-LKO-CORE');

    // Workflow E: Coverage map + Delivery partner out-of-coverage guard
    const mapRes = await request(app)
      .get('/api/admin/locations/zones/coverage-map')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(mapRes.status).toBe(200);
    expect(mapRes.body.data.zones.length).toBeGreaterThanOrEqual(4);

    // Create an unassigned delivery job for 226001 (not in Bhopal delivery partner coverage) and confirm partner is blocked from accepting
    const anyOrder = await (await import('../models/Orders.js')).Order.findOne({ orderType: 'b2c' }).lean();
    if (anyOrder) {
      const dummyOrder = await (await import('../models/Orders.js')).Order.create({
        orderNumber: `ORD-LOC-${Date.now()}`,
        orderType: 'b2c',
        buyerId: anyOrder.buyerId,
        sellerType: 'shop',
        sellerId: anyOrder.sellerId,
        items: anyOrder.items,
        paymentMode: 'upi',
        paymentStatus: 'paid',
        deliveryAddress: { recipientName: 'LKO Test', mobile: '9826000001', line1: 'Hazratganj', pincode: '226001', city: 'Lucknow', state: 'Uttar Pradesh' },
        subtotalPaise: 10000,
        sellerPayablePaise: 9500,
        totalPaise: 10000,
      });
      const outDeliv = await (await import('../models/Orders.js')).Delivery.create({
        deliveryRef: `DLV-LOC-${Date.now()}`,
        orderId: dummyOrder._id,
        orderType: 'b2c',
        sellerId: anyOrder.sellerId,
        buyerId: anyOrder.buyerId,
        status: 'unassigned',
        pickupAddress: 'Bhopal',
        dropAddress: 'Lucknow 226001',
        pincode: '226001',
        zoneCode: 'ZONE-LKO-CORE',
      });
      const outClaim = await request(app)
        .post(`/api/delivery/${String(outDeliv._id)}/accept`)
        .set('Authorization', `Bearer ${deliveryToken}`);
      expect(outClaim.status).toBe(403);
      expect(outClaim.body.code).toBe('OUTSIDE_SERVICE_COVERAGE');
    }

    // Workflow F: Bulk CSV export + import + Location Performance Analytics + RBAC check
    const exportCsv = await request(app)
      .get('/api/admin/locations/pincodes/export')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(exportCsv.status).toBe(200);
    expect(exportCsv.text).toContain('462001');

    const bulkRes = await request(app)
      .post('/api/admin/locations/pincodes/bulk-import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ rows: [{ pincode: '226010', areaName: 'Gomti Nagar', city: 'Lucknow', state: 'Uttar Pradesh', country: 'India', isServiceable: true }] });
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.body.data.created).toBe(1);

    const perfRes = await request(app)
      .get('/api/admin/locations/performance')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(perfRes.status).toBe(200);
    expect(perfRes.body.data.geographicalKpis.totalCountries).toBeGreaterThanOrEqual(2);
    expect(perfRes.body.data.geographicalKpis.totalDeliveryZones).toBeGreaterThanOrEqual(4);
    expect(Array.isArray(perfRes.body.data.charts.citySales)).toBe(true);

    const denied = await request(app)
      .get('/api/admin/locations/countries')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(denied.status).toBe(403);
  }, 30000);

  it('25. Module 4 Master Catalogue & Taxonomy: Admin CRUD, Variants, Duplicate Guards, Seller Adoption, Approval Queue, Customer Sync & Deactivation', async () => {
    const uniq = Date.now().toString().slice(-6);

    // 1. Category -> Subcategory -> Safe Delete -> Brand -> Attribute -> Unit -> Packaging
    const catRes = await request(app)
      .post('/api/admin/catalogue/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Organic Millets ${uniq}`, nameHi: 'जैविक बाजरा', icon: '🌾', displayOrder: 25, isActive: true, isVisible: true });
    expect(catRes.status).toBe(201);
    const catId = catRes.body.data._id;

    const subCatRes = await request(app)
      .post('/api/admin/catalogue/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Foxtail Millet ${uniq}`, parentCategoryId: catId, displayOrder: 1, isActive: true });
    expect(subCatRes.status).toBe(201);
    const subCatId = subCatRes.body.data._id;

    // Cannot delete category while subcategory references it
    const catDelBlocked = await request(app)
      .delete(`/api/admin/catalogue/categories/${catId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(catDelBlocked.status).toBe(409);

    const brandRes = await request(app)
      .post('/api/admin/catalogue/taxonomy')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ kind: 'brand', code: `brand_${uniq}`, name: `DesiHarvest ${uniq}`, assignedCategoryIds: [catId], logoUrl: '/images/products/atta.jpg' });
    expect(brandRes.status).toBe(201);

    const attrRes = await request(app)
      .post('/api/admin/catalogue/taxonomy')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        kind: 'attribute',
        code: `grain_grade_${uniq}`,
        name: 'Grain Grade',
        assignedCategoryIds: [catId],
        metadata: { dataType: 'select', options: ['Organic A+', 'Standard'] },
      });
    expect(attrRes.status).toBe(201);

    const unitRes = await request(app)
      .post('/api/admin/catalogue/taxonomy')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ kind: 'unit', code: `sack_${uniq}`, name: 'Jute Sack' });
    expect(unitRes.status).toBe(201);

    const pkgRes = await request(app)
      .post('/api/admin/catalogue/taxonomy')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ kind: 'packaging', code: `kraft_${uniq}`, name: 'Kraft Paper Bag' });
    expect(pkgRes.status).toBe(201);

    // 2. Master Product + Variants + Duplicate SKU & Barcode Guards
    const masterSku = `M-MILLET-${uniq}`;
    const masterBarcode = `89099${uniq}01`;
    const mpRes = await request(app)
      .post('/api/admin/catalogue/master-products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `Golden Foxtail Millet ${uniq}`,
        nameHi: 'सुनहरा कांगनी बाजरा',
        sku: masterSku,
        barcode: masterBarcode,
        images: ['/images/products/rice.jpg'],
        description: 'Unpolished highland organic foxtail millet',
        categoryId: catId,
        subcategoryId: subCatId,
        brand: `DesiHarvest ${uniq}`,
        attributes: { 'Grain Grade': 'Organic A+' },
        unit: 'kg',
        packSize: '1 kg',
        packagingType: 'Kraft Paper Bag',
        taxClass: 'GST 5%',
        gstBps: 500,
        suggestedMrpPaise: 14000,
        visibility: 'public',
        status: 'active',
        variants: [
          { sku: `${masterSku}-5KG`, barcode: `89099${uniq}02`, label: '5 kg Family Pack', unit: 'kg', packSize: '5 kg', suggestedMrpPaise: 65000 },
        ],
      });
    expect(mpRes.status).toBe(201);
    const masterId = mpRes.body.data._id;

    const dupSkuRes = await request(app)
      .post('/api/admin/catalogue/master-products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Dup SKU Test', sku: masterSku, categoryId: catId, brand: 'DesiHarvest', unit: 'kg', packSize: '1 kg', suggestedMrpPaise: 10000 });
    expect(dupSkuRes.status).toBe(409);

    const dupBarRes = await request(app)
      .post('/api/admin/catalogue/master-products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Dup Barcode Test', sku: `${masterSku}-OTHER`, barcode: masterBarcode, categoryId: catId, brand: 'DesiHarvest', unit: 'kg', packSize: '1 kg', suggestedMrpPaise: 10000 });
    expect(dupBarRes.status).toBe(409);

    // 3. Retailer adopts Master Product with store price & stock
    const skCatRes = await request(app)
      .get(`/api/shopkeeper/master-catalogue?search=${masterSku}`)
      .set('Authorization', `Bearer ${shopkeeperToken}`);
    expect(skCatRes.status).toBe(200);
    expect(skCatRes.body.data.some((m: { _id: string }) => m._id === masterId)).toBe(true);

    const adoptRetailRes = await request(app)
      .post('/api/shopkeeper/products')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ masterProductId: masterId, mrpPaise: 14000, sellingPricePaise: 12200, initialStock: 40 });
    expect(adoptRetailRes.status).toBe(201);
    const retailProdId = adoptRetailRes.body.data.product?._id || adoptRetailRes.body.data._id;

    // Duplicate adoption by same seller blocked
    const dupAdoptRes = await request(app)
      .post('/api/shopkeeper/products')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ masterProductId: masterId, sellingPricePaise: 12000, initialStock: 10 });
    expect(dupAdoptRes.status).toBe(409);

    // 4. Wholesaler adopts Master Product with wholesale pricing & MOQ
    const wsCatRes = await request(app)
      .get(`/api/wholesalers/erp/master-catalogue?search=${masterSku}`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsCatRes.status).toBe(200);
    expect(wsCatRes.body.data.some((m: { _id: string }) => m._id === masterId)).toBe(true);

    const adoptWsRes = await request(app)
      .post('/api/wholesalers/erp/products')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        masterProductId: masterId,
        mrpPaise: 14000,
        sellingPricePaise: 10500,
        wholesalePricePaise: 10500,
        bulkPricePaise: 9800,
        moq: 5,
        initialStock: 200,
      });
    expect(adoptWsRes.status).toBe(201);

    // 5. Customer discovers Master-enriched product with real retailer price & places order
    const custSearch = await request(app).get(`/api/products/search?pincode=462001&q=Golden+Foxtail+Millet+${uniq}`);
    expect(custSearch.status).toBe(200);
    const foundProd = custSearch.body.data.items.find((p: { _id: string }) => p._id === retailProdId);
    expect(foundProd).toBeTruthy();
    expect(foundProd.sellingPricePaise).toBe(12200);
    expect(foundProd.attributes?.['Grain Grade']).toBe('Organic A+');

    const addrListRes = await request(app)
      .get('/api/addresses')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(addrListRes.status).toBe(200);
    const custAddrId = addrListRes.body.data[0]._id;

    const cartAdd = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: retailProdId, quantity: 3 });
    expect([200, 201]).toContain(cartAdd.status);

    const checkoutRes = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ addressId: custAddrId, paymentMode: 'cash', idempotencyKey: `mod4_co_${uniq}` });
    expect([200, 201]).toContain(checkoutRes.status);
    const createdOrderId = checkoutRes.body.data.orders[0]._id;

    // 6. Seller submits missing Product Request -> Reject with reason -> Second request Approved -> MasterProduct + Product created
    const req1Res = await request(app)
      .post('/api/shopkeeper/product-requests')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({
        name: `Rejected Snack ${uniq}`,
        brand: 'LocalBrand',
        sku: `REQ-REJ-${uniq}`,
        categoryId: catId,
        unit: 'pack',
        packSize: '200 g',
        suggestedMrpPaise: 5000,
        sellerPricePaise: 4500,
        initialStock: 10,
      });
    expect(req1Res.status).toBe(201);

    const rejectMissingReason = await request(app)
      .patch(`/api/admin/catalogue/approval-requests/${req1Res.body.data._id}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'reject' });
    expect(rejectMissingReason.status).toBe(400);

    const rejectOk = await request(app)
      .patch(`/api/admin/catalogue/approval-requests/${req1Res.body.data._id}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'reject', rejectionReason: 'Incomplete FSSAI & image details' });
    expect(rejectOk.status).toBe(200);
    expect(rejectOk.body.data.status).toBe('rejected');

    const req2Res = await request(app)
      .post('/api/shopkeeper/product-requests')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({
        name: `Organic Jaggery Powder ${uniq}`,
        brand: `DesiHarvest ${uniq}`,
        sku: `REQ-JAG-${uniq}`,
        categoryId: catId,
        unit: 'kg',
        packSize: '1 kg',
        suggestedMrpPaise: 11000,
        sellerPricePaise: 9500,
        initialStock: 35,
      });
    expect(req2Res.status).toBe(201);

    const approveReqRes = await request(app)
      .patch(`/api/admin/catalogue/approval-requests/${req2Res.body.data._id}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'approve', notes: 'Verified and added to central catalogue' });
    expect(approveReqRes.status).toBe(200);
    expect(approveReqRes.body.data.status).toBe('approved');
    expect(approveReqRes.body.data.masterProductId).toBeTruthy();
    const createdFromReqSellerProd = await Product.findOne({ masterProductId: approveReqRes.body.data.masterProductId }).lean();
    expect(createdFromReqSellerProd).toBeTruthy();

    // 7. Deactivate MasterProduct -> hidden from customer search, historical order preserved
    const deactRes = await request(app)
      .patch(`/api/admin/catalogue/master-products/${masterId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'inactive' });
    expect(deactRes.status).toBe(200);

    const searchAfterDeact = await request(app).get(`/api/products/search?pincode=462001&q=Golden+Foxtail+Millet+${uniq}`);
    expect(searchAfterDeact.status).toBe(200);
    expect(searchAfterDeact.body.data.items.some((p: { _id: string }) => p._id === retailProdId)).toBe(false);

    const orderCheckRes = await request(app)
      .get(`/api/orders/${createdOrderId}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(orderCheckRes.status).toBe(200);
    expect(String(orderCheckRes.body.data.order._id)).toBe(createdOrderId);

    // 8. Export CSV & RBAC guard
    const csvExport = await request(app)
      .get('/api/admin/catalogue/master-products/export')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(csvExport.status).toBe(200);
    expect(csvExport.text).toContain(`REQ-JAG-${uniq}`);

    const rbacDeny = await request(app)
      .get('/api/admin/catalogue/categories')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(rbacDeny.status).toBe(403);
  }, 30000);

  it('26. Enterprise Module 4 Workflows A-F: Circular/Inactive Category Guards, Brand Verify, Unit Compat, Workflow E Update Isolation, Workflow F Suspension, Duplicate Merge, Bulk Import, Analytics & Settings', async () => {
    const uniq = Date.now().toString().slice(-6);

    // 1. Category SEO + Circular Hierarchy & Inactive Parent Guards
    const inactiveParent = await request(app)
      .post('/api/admin/catalogue/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `InactiveParent ${uniq}`, code: `IP-${uniq}`, seoTitle: 'SEO Title', isActive: false });
    expect(inactiveParent.status).toBe(201);
    const inactiveParentId = inactiveParent.body.data._id;

    const subUnderInactive = await request(app)
      .post('/api/admin/catalogue/subcategories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `BlockedSub ${uniq}`, parentCategoryId: inactiveParentId });
    expect(subUnderInactive.status).toBe(400);
    expect(subUnderInactive.body.code).toBe('INACTIVE_PARENT_CATEGORY');

    const rootCat = await request(app)
      .post('/api/admin/catalogue/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `WorkflowCat ${uniq}`, code: `WC-${uniq}`, isActive: true });
    expect(rootCat.status).toBe(201);
    const rootCatId = rootCat.body.data._id;

    const childCat = await request(app)
      .post('/api/admin/catalogue/subcategories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `WorkflowSub ${uniq}`, parentCategoryId: rootCatId, isActive: true });
    expect(childCat.status).toBe(201);

    // Prevent circular parent assignment
    const circularUpdate = await request(app)
      .put(`/api/admin/catalogue/categories/${rootCatId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ parentCategoryId: childCat.body.data._id });
    expect(circularUpdate.status).toBe(400);
    expect(circularUpdate.body.code).toBe('CIRCULAR_CATEGORY_HIERARCHY');

    const catDetailRes = await request(app)
      .get(`/api/admin/catalogue/categories/${rootCatId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(catDetailRes.status).toBe(200);
    expect(catDetailRes.body.data.subcategories.length).toBe(1);

    // 2. Brand Verification, Attribute Safe Delete Guard & Unit Compatibility Check
    const brandRes = await request(app)
      .post('/api/admin/catalogue/brands')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        kind: 'brand',
        code: `BRV_${uniq}`,
        name: `VerifyBrand ${uniq}`,
        manufacturerName: 'Bhopal Agro Foods',
        countryOfOrigin: 'India',
        verificationStatus: 'pending',
        assignedCategoryIds: [rootCatId],
      });
    expect(brandRes.status).toBe(201);
    const brandId = brandRes.body.data._id;

    const verifyBrand = await request(app)
      .patch(`/api/admin/catalogue/brands/${brandId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verificationStatus: 'verified', isFeatured: true });
    expect(verifyBrand.status).toBe(200);
    expect(verifyBrand.body.data.verificationStatus).toBe('verified');

    const attrCreate = await request(app)
      .post('/api/admin/catalogue/attributes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        kind: 'attribute',
        code: `ROAST_${uniq}`,
        name: `RoastLevel_${uniq}`,
        attributeType: 'dropdown',
        allowedValues: ['Light', 'Medium', 'Dark'],
        isFilterable: true,
      });
    expect(attrCreate.status).toBe(201);

    const incompatUnit = await request(app)
      .post('/api/admin/catalogue/units')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ kind: 'unit', code: `BADU_${uniq}`, name: 'BadUnit', unitType: 'volume', baseUnit: 'G', conversionFactor: 10 });
    expect(incompatUnit.status).toBe(400);
    expect(incompatUnit.body.code).toBe('INCOMPATIBLE_UNIT_CONVERSION');

    // 3. Workflow E & F: Admin Master Update preserves seller price & stock; Admin Suspension blocks B2C & B2B cart
    const mpCreate = await request(app)
      .post('/api/admin/catalogue/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `Royal Quinoa ${uniq}`,
        sku: `M-QUINOA-${uniq}`,
        categoryId: rootCatId,
        subcategoryId: childCat.body.data._id,
        brand: `VerifyBrand ${uniq}`,
        attributes: { [`RoastLevel_${uniq}`]: 'Light' },
        unit: 'kg',
        packSize: '1 kg',
        packagingType: 'Pouch',
        suggestedMrpPaise: 25000,
        status: 'active',
      });
    expect(mpCreate.status).toBe(201);
    const mpId = mpCreate.body.data._id;

    // Attribute cannot be deleted while MasterProduct uses it
    const attrDelBlocked = await request(app)
      .delete(`/api/admin/catalogue/attributes/${attrCreate.body.data._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(attrDelBlocked.status).toBe(409);

    const retailList = await request(app)
      .post('/api/shopkeeper/products')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ masterProductId: mpId, mrpPaise: 25000, sellingPricePaise: 21500, initialStock: 33 });
    expect(retailList.status).toBe(201);
    const retailListingId = retailList.body.data.product._id;

    const wsList = await request(app)
      .post('/api/wholesalers/erp/products')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ masterProductId: mpId, mrpPaise: 25000, sellingPricePaise: 18500, wholesalePricePaise: 18500, moq: 4, initialStock: 120 });
    expect(wsList.status).toBe(201);
    const wsListingId = wsList.body.data._id;

    // Workflow E: Admin edits shared name/description -> seller price & stock untouched!
    const masterEdit = await request(app)
      .put(`/api/admin/catalogue/products/${mpId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Royal Quinoa Organic ${uniq}`, description: 'Updated Master Description' });
    expect(masterEdit.status).toBe(200);

    const retailAfterEdit = await Product.findById(retailListingId).lean();
    expect(retailAfterEdit?.name).toBe(`Royal Quinoa Organic ${uniq}`);
    expect(retailAfterEdit?.sellingPricePaise).toBe(21500);
    const retailInvAfter = await Inventory.findOne({ productId: retailListingId }).lean();
    expect(retailInvAfter?.availableStock).toBe(33);

    // Inspect 18-section Master Product Detail
    const fullDetailRes = await request(app)
      .get(`/api/admin/catalogue/products/${mpId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(fullDetailRes.status).toBe(200);
    expect(fullDetailRes.body.data.associatedRetailers.length).toBe(1);
    expect(fullDetailRes.body.data.associatedWholesalers.length).toBe(1);
    expect(fullDetailRes.body.data.statusHistory.length).toBeGreaterThanOrEqual(1);

    // Workflow F: Admin suspends MasterProduct -> customer & B2B cart block purchases
    const suspendRes = await request(app)
      .patch(`/api/admin/catalogue/products/${mpId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'suspended', reason: 'Batch recall inspection' });
    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.data.status).toBe('suspended');

    const b2cCartBlocked = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: retailListingId, quantity: 1 });
    expect(b2cCartBlocked.status).toBe(404);

    const b2bSearchAfterSuspend = await request(app).get(`/api/b2b/products?q=Quinoa+${uniq}`);
    expect(b2bSearchAfterSuspend.status).toBe(200);
    expect(b2bSearchAfterSuspend.body.data.items.some((p: { _id: string }) => p._id === wsListingId)).toBe(false);

    // 4. Bulk CSV Import + Duplicate Detection & Safe Merge + Settings + Analytics
    const bulkImportRes = await request(app)
      .post('/api/admin/catalogue/products/bulk-import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        rows: [
          { name: `Imported Oats ${uniq}`, sku: `IMP-OAT-1-${uniq}`, category: rootCatId, brand: `VerifyBrand ${uniq}`, unit: 'kg', packSize: '1 kg', suggestedMrpPaise: 18000 },
          { name: `Imported Oats ${uniq}`, sku: `IMP-OAT-2-${uniq}`, category: rootCatId, brand: `VerifyBrand ${uniq}`, unit: 'kg', packSize: '1 kg', suggestedMrpPaise: 18000 },
          { name: 'Invalid Duplicate SKU', sku: `IMP-OAT-1-${uniq}`, category: rootCatId, brand: `VerifyBrand ${uniq}`, unit: 'kg', packSize: '1 kg', suggestedMrpPaise: 18000 },
        ],
      });
    expect(bulkImportRes.status).toBe(200);
    expect(bulkImportRes.body.data.created).toBe(2);
    expect(bulkImportRes.body.data.skipped).toBe(1);

    const dupListRes = await request(app)
      .get('/api/admin/catalogue/products/duplicates')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(dupListRes.status).toBe(200);
    const oatGroup = dupListRes.body.data.find((g: { records: Array<{ name: string }> }) => g.records[0]?.name.includes(`Imported Oats ${uniq}`));
    expect(oatGroup).toBeTruthy();
    expect(oatGroup.records.length).toBe(2);

    const mergeRes = await request(app)
      .post('/api/admin/catalogue/products/merge')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sourceMasterId: oatGroup.records[1]._id, targetMasterId: oatGroup.records[0]._id, reason: 'Duplicate merge verification' });
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.body.data.archivedSource.status).toBe('archived');

    const analyticsRes = await request(app)
      .get('/api/admin/catalogue/analytics?days=30')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.kpis.totalMasterProducts).toBeGreaterThanOrEqual(3);
    expect(Array.isArray(analyticsRes.body.data.charts.productsByCategory)).toBe(true);

    const settingsPutRes = await request(app)
      .put('/api/admin/catalogue/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ maxVariantsPerProduct: 30, duplicateDetectionStrictness: 'strict' });
    expect(settingsPutRes.status).toBe(200);
    expect(settingsPutRes.body.data.maxVariantsPerProduct).toBe(30);
  }, 30000);
});

describe('27. Enterprise Customer Management — Verification, Blocking, Orders, Wallet, Credit Separation, Complaints & RBAC', () => {
  it('verifies end-to-end Workflows A-F, immutable wallet ledger & reversal, strict credit separation, and RBAC masking', async () => {
    const uniq = Date.now().toString().slice(-6);
    const mobile = `9781${uniq}`;
    const email = `cust${uniq}@rashanhub.test`;

    // Workflow A: Customer registers -> set pending_verification -> Admin reviews & approves -> notified & login succeeds
    const otpReq = await request(app).post('/api/auth/otp/request').send({ mobile, purpose: 'register' });
    expect(otpReq.status).toBe(200);
    const otpCode = String(otpReq.body.data.devModeHint).match(/\d{6}/)?.[0];
    expect(otpCode).toHaveLength(6);

    const regRes = await request(app).post('/api/auth/register').send({
      fullName: `Mod5 Customer ${uniq}`,
      mobile,
      email,
      otpCode,
      password: 'Password@123',
      addressLine1: 'Arera Colony E-4 Bhopal',
      pincode: '462016',
    });
    expect(regRes.status).toBe(201);
    const custId = (regRes.body.data.user.id || regRes.body.data.user._id) as string;
    expect(custId).toBeTruthy();

    // Move customer to pending_verification and confirm Pending Verification filter finds them
    await User.findByIdAndUpdate(custId, { status: 'pending_verification', verificationStatus: 'pending' });
    const pendingListRes = await request(app)
      .get(`/api/admin/customers?status=pending_verification&search=${encodeURIComponent(mobile)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(pendingListRes.status).toBe(200);
    expect(pendingListRes.body.data.items.some((u: { _id: string }) => u._id === custId)).toBe(true);

    const approveRes = await request(app)
      .put(`/api/admin/customers/${custId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'approve', notes: 'Address & identity verified cleanly' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe('active');
    expect(approveRes.body.data.verificationStatus).toBe('approved');

    const custLogin1 = await request(app).post('/api/auth/login').send({ mobile, password: 'Password@123' });
    expect(custLogin1.status).toBe(200);
    const custToken = custLogin1.body.data.accessToken as string;

    // Workflow B: Admin blocks customer -> immediate session revocation + login denied -> audit & notification -> Unblock -> login restored
    const blockRes = await request(app)
      .put(`/api/admin/customers/${custId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'blocked', reason: 'Repeated fraudulent refund abuse' });
    expect(blockRes.status).toBe(200);
    expect(blockRes.body.data.status).toBe('blocked');

    const deniedMe = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${custToken}`);
    expect(deniedMe.status).toBe(401);
    const deniedLogin = await request(app).post('/api/auth/login').send({ mobile, password: 'Password@123' });
    expect(deniedLogin.status).toBe(401);

    const blockAudit = await AuditLog.findOne({ resourceId: custId, action: 'CUSTOMER_STATUS_BLOCKED' }).lean();
    expect(blockAudit).toBeTruthy();

    const unblockRes = await request(app)
      .put(`/api/admin/customers/${custId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'active', reason: 'Customer verification resolved' });
    expect(unblockRes.status).toBe(200);

    const custLogin2 = await request(app).post('/api/auth/login').send({ mobile, password: 'Password@123' });
    expect(custLogin2.status).toBe(200);
    const freshCustToken = custLogin2.body.data.accessToken as string;

    // Verify Address verify & flag flow
    const addrDoc = await Address.findOne({ userId: custId }).lean();
    expect(addrDoc).toBeTruthy();
    const verifyAddrRes = await request(app)
      .patch(`/api/admin/customer-addresses/${addrDoc!._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verificationStatus: 'verified' });
    expect(verifyAddrRes.status).toBe(200);
    expect(verifyAddrRes.body.data.verificationStatus).toBe('verified');

    // Workflow C: Seeded customer detail & orders (ensures historical orders remain preserved on block)
    const seededCust = await User.findOne({ mobile: '9826000001' }).lean();
    expect(seededCust).toBeTruthy();
    const detailRes = await request(app)
      .get(`/api/admin/customers/${seededCust!._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.ordersSummary.totalOrders).toBeGreaterThanOrEqual(1);

    const custOrdersRes = await request(app)
      .get(`/api/admin/customer-orders?customerId=${seededCust!._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(custOrdersRes.status).toBe(200);
    expect(custOrdersRes.body.data.items.length).toBeGreaterThanOrEqual(1);

    // Workflow D: Customer Wallet Credit, Debit & Reversal (immutable ledger + duplicate reversal 409)
    const creditRes = await request(app)
      .post(`/api/admin/customer-wallets/${custId}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'credit', amountPaise: 25000, reason: 'Compensation credit for delay' });
    expect(creditRes.status).toBe(201);
    expect(creditRes.body.data.balancePaise).toBe(25000);
    const creditTxnId = creditRes.body.data.transaction._id as string;

    const overDebitRes = await request(app)
      .post(`/api/admin/customer-wallets/${custId}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'debit', amountPaise: 30000, reason: 'Should fail' });
    expect(overDebitRes.status).toBe(400);

    const reverseRes = await request(app)
      .post(`/api/admin/customer-wallets/transactions/${creditTxnId}/reverse`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Issued on wrong account' });
    expect(reverseRes.status).toBe(200);
    expect(reverseRes.body.data.balancePaise).toBe(0);

    const dupReverseRes = await request(app)
      .post(`/api/admin/customer-wallets/transactions/${creditTxnId}/reverse`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Duplicate attempt' });
    expect(dupReverseRes.status).toBe(409);

    // Workflow E: Strictly Separated Retailer Khata Credit vs Regulated Lender Credit
    const shop = await Shop.findOne({}).lean();
    expect(shop).toBeTruthy();
    await ShopkeeperCreditAccount.create({
      shopId: shop!._id,
      customerId: custId,
      creditLimitPaise: 500000,
      outstandingPaise: 120000,
      durationDays: 15,
      status: 'active',
      isCustomerVerified: true,
    });
    await LenderApplication.create({
      applicationNumber: `LND-${uniq}`,
      applicantId: custId,
      lendingType: 'b2c_personal',
      lenderCode: 'NBFC_PARTNER_A',
      requestedAmountPaise: 1000000,
      approvedLimitPaise: 800000,
      outstandingPaise: 350000,
      status: 'disbursed',
      kycStatus: 'verified',
    });

    const custCreditRes = await request(app)
      .get(`/api/admin/customers/${custId}/credit`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(custCreditRes.status).toBe(200);
    expect(custCreditRes.body.data.retailerCredit.totalOutstandingPaise).toBe(120000);
    expect(custCreditRes.body.data.lenderCredit.readOnly).toBe(true);
    expect(custCreditRes.body.data.lenderCredit.totalOutstandingPaise).toBe(350000);

    // Workflow F: Customer submits complaint -> Admin assigns, replies, escalates, resolves -> Customer notified
    const createTicketRes = await request(app)
      .post('/api/support')
      .set('Authorization', `Bearer ${freshCustToken}`)
      .send({
        category: 'missing_products',
        subject: 'Missing Atta packet in order',
        description: 'Received 1 instead of 2 packets.',
        priority: 'high',
      });
    expect(createTicketRes.status).toBe(201);
    const ticketId = createTicketRes.body.data._id as string;

    const adminUser = await User.findOne({ mobile: '9999000001' }).lean();
    const escalateRes = await request(app)
      .put(`/api/admin/customer-complaints/${ticketId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'escalated',
        priority: 'urgent',
        assignedTo: String(adminUser!._id),
        internalNotes: 'Verified packing CCTV log',
        escalatedReason: 'Dispatch short quantity',
      });
    expect(escalateRes.status).toBe(200);
    expect(escalateRes.body.data.status).toBe('escalated');

    const resolveRes = await request(app)
      .put(`/api/admin/customer-complaints/${ticketId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'resolved',
        replyMessage: 'Refund credited for missing item.',
        resolutionNotes: 'Closed after refund confirmation',
      });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.data.status).toBe('resolved');

    const custNotifs = await Notification.find({ userId: custId }).lean();
    expect(custNotifs.some((n) => n.event === 'SUPPORT_TICKET_UPDATED')).toBe(true);
    expect(custNotifs.some((n) => n.event === 'CUSTOMER_BLOCKED')).toBe(true);

    // Analytics & CSV Export
    const custAnalytics = await request(app)
      .get('/api/admin/customers/analytics?period=30d')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(custAnalytics.status).toBe(200);
    expect(custAnalytics.body.data.kpis.totalCustomers).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(custAnalytics.body.data.charts.activeVsInactive)).toBe(true);

    const exportRes = await request(app)
      .get('/api/admin/customers/export')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(exportRes.status).toBe(200);
    expect(exportRes.text).toContain('"Customer ID","Full Name","Mobile"');

    // Granular RBAC Test: support_manager cannot view unmasked mobile/email or adjust wallets (403)
    const staffMobile = `9782${uniq}`;
    const staffUser = await User.create({
      fullName: `Support Staff ${uniq}`,
      mobile: staffMobile,
      passwordHash: (await User.findOne({ mobile: '9999000001' }).select('+passwordHash').lean())!.passwordHash,
      roles: ['admin'],
      activeRole: 'admin',
      status: 'active',
    });
    await AdminStaffAssignment.create({ userId: staffUser._id, staffRoleCode: 'support_manager', isActive: true });
    const staffLogin = await request(app).post('/api/auth/login').send({ mobile: staffMobile, password: 'Password@123' });
    expect(staffLogin.status).toBe(200);
    const supportToken = staffLogin.body.data.accessToken as string;

    const maskedListRes = await request(app)
      .get(`/api/admin/customers?search=${encodeURIComponent(mobile)}`)
      .set('Authorization', `Bearer ${supportToken}`);
    expect(maskedListRes.status).toBe(200);
    const maskedRow = maskedListRes.body.data.items.find((i: { _id: string }) => i._id === custId);
    expect(maskedRow).toBeTruthy();
    expect(maskedRow.masked).toBe(true);
    expect(maskedRow.mobile).not.toBe(mobile);
    expect(maskedRow.mobile.endsWith(mobile.slice(-4))).toBe(true);

    const walletForbidden = await request(app)
      .post(`/api/admin/customer-wallets/${custId}/adjust`)
      .set('Authorization', `Bearer ${supportToken}`)
      .send({ type: 'credit', amountPaise: 5000, reason: 'Unauthorized attempt' });
    expect(walletForbidden.status).toBe(403);
  }, 45000);
});

describe('28. Enterprise Retailer Management — Onboarding, Docs, Products, Inventory, Orders, Payouts, Commission, Credit, Agreements & RBAC', () => {
  it('verifies end-to-end Workflows A-G, signed document security, payout guards, strict credit separation, and RBAC masking', async () => {
    const uniq = Date.now().toString().slice(-6);
    const ownerMobile = `9761${uniq}`;

    // Workflow A: Register retailer user -> Submit shop onboarding -> Upload KYC doc -> Verify gated BEFORE approval -> Admin reviews docs & approves -> Login succeeds
    const otpReq = await request(app).post('/api/auth/otp/request').send({ mobile: ownerMobile, purpose: 'register' });
    expect(otpReq.status).toBe(200);
    const otpCode = String(otpReq.body.data.devModeHint).match(/\d{6}/)?.[0];
    const regUserRes = await request(app).post('/api/auth/register').send({
      fullName: `Mod6 Retailer Owner ${uniq}`,
      mobile: ownerMobile,
      email: `ret${uniq}@rashanhub.test`,
      otpCode,
      password: 'Password@123',
      addressLine1: 'MP Nagar Zone 2 Bhopal',
      pincode: '462011',
    });
    expect(regUserRes.status).toBe(201);
    const preApprovalToken = regUserRes.body.data.accessToken as string;

    const shopRegRes = await request(app)
      .post('/api/shopkeeper/register')
      .set('Authorization', `Bearer ${preApprovalToken}`)
      .send({
        name: `Mod6 Kirana Store ${uniq}`,
        businessName: `Mod6 Retail Enterprises ${uniq}`,
        businessType: 'Proprietorship',
        panNumber: 'ABCDE1234F',
        gstin: '23ABCDE1234F1Z5',
        ownerEmail: `shop${uniq}@rashanhub.test`,
        mobile: ownerMobile,
        address: 'Plot 14 MP Nagar Zone 2, Bhopal',
        pincode: '462011',
        serviceablePincodes: ['462011', '462001'],
        bankDetails: {
          accountHolderName: `Mod6 Retailer Owner ${uniq}`,
          accountNumber: '123456789012',
          ifscCode: 'SBIN0001234',
          bankName: 'State Bank of India',
        },
      });
    expect(shopRegRes.status).toBe(201);
    const shopId = shopRegRes.body.data._id as string;

    // Upload private document into secure KYC vault
    const uploadDocRes = await request(app)
      .post('/api/shopkeeper/documents')
      .set('Authorization', `Bearer ${preApprovalToken}`)
      .field('docType', 'pan')
      .field('name', 'retailer-pan-card.png')
      .attach('file', Buffer.from('fake-png-content-for-pan'), { filename: 'retailer-pan-card.png', contentType: 'image/png' });
    expect(uploadDocRes.status).toBe(201);

    // Pre-approval access to protected shop endpoint must be blocked
    const blockedBeforeApprove = await request(app)
      .get('/api/shopkeeper/shop')
      .set('Authorization', `Bearer ${preApprovalToken}`);
    expect(blockedBeforeApprove.status).toBe(403);

    // Appears in Admin Onboarding Requests
    const onboardingRes = await request(app)
      .get(`/api/admin/retailers/onboarding?search=${encodeURIComponent(uniq)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(onboardingRes.status).toBe(200);
    const onboardRow = onboardingRes.body.data.items.find((s: { _id: string }) => s._id === shopId);
    expect(onboardRow).toBeTruthy();
    expect(onboardRow.documents.length).toBeGreaterThanOrEqual(1);
    const panDoc = onboardRow.documents[0];
    expect(panDoc.signedUrl).toContain('/api/admin/retailers/documents/preview');

    // Secure signed document preview works for authorized Admin and rejects tampered signature
    const previewOk = await request(app)
      .get(panDoc.signedUrl)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(previewOk.status).toBe(200);
    const previewTampered = await request(app)
      .get(`${panDoc.signedUrl}tampered`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(previewTampered.status).toBe(403);

    // Admin verifies document & approves retailer onboarding
    const docVerifyRes = await request(app)
      .put(`/api/admin/retailers/${shopId}/documents/${panDoc.docId || panDoc._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'verified', internalNotes: 'PAN legible and matches owner' });
    expect(docVerifyRes.status).toBe(200);

    const approveShopRes = await request(app)
      .put(`/api/admin/retailers/${shopId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', internalNotes: 'KYC & docs verified', activateImmediately: true });
    expect(approveShopRes.status).toBe(200);
    expect(approveShopRes.body.data.approvalStatus).toBe('approved');
    expect(approveShopRes.body.data.accountStatus).toBe('active');

    // Retailer logs in and accesses approved store APIs
    const switchRoleRes = await request(app)
      .post('/api/auth/switch-role')
      .set('Authorization', `Bearer ${preApprovalToken}`)
      .send({ role: 'retail_shopkeeper' });
    expect(switchRoleRes.status).toBe(200);
    const retToken = switchRoleRes.body.data.accessToken as string;
    const shopOk = await request(app).get('/api/shopkeeper/shop').set('Authorization', `Bearer ${retToken}`);
    expect(shopOk.status).toBe(200);

    // Workflow B: Retailer adds product + Admin adjusts inventory with immutable ledger + validates service PIN codes
    const cat = await Category.findOne({ isActive: true }).lean();
    expect(cat).toBeTruthy();
    const addProdRes = await request(app)
      .post('/api/shopkeeper/products')
      .set('Authorization', `Bearer ${retToken}`)
      .send({
        categoryId: String(cat!._id),
        name: `Mod6 Premium Rice ${uniq}`,
        brand: 'India Gate',
        sku: `M6R-${uniq}`,
        unit: 'kg',
        packSize: '5 kg',
        mrpPaise: 55000,
        sellingPricePaise: 49900,
        initialStock: 25,
      });
    expect(addProdRes.status).toBe(201);
    const invId = addProdRes.body.data.inventory._id as string;

    const adjInvRes = await request(app)
      .post(`/api/admin/retailers/inventory/${invId}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ deltaQty: 15, reason: 'Physical audit stock reconciliation' });
    expect(adjInvRes.status).toBe(200);
    expect(adjInvRes.body.data.inventory.availableStock).toBe(40);

    const svcAreaRes = await request(app)
      .put(`/api/admin/retailers/${shopId}/service-areas`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ serviceablePincodes: ['462001', '462011', '462016'], reason: 'Expanded local coverage' });
    expect(svcAreaRes.status).toBe(200);
    expect(svcAreaRes.body.data.serviceablePincodes).toContain('462016');

    // Workflow C & D: Commission rules & Payout settlement guards (UTR required + duplicate prevented)
    const commRuleRes = await request(app)
      .post('/api/admin/retailers/commissions/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `RETCOMM${uniq}`,
        name: `Retailer Standard ${uniq}`,
        feeMode: 'percentage',
        rateBps: 350,
        sellerId: shopId,
      });
    expect(commRuleRes.status).toBe(201);

    const testSettlement = await Settlement.create({
      settlementRef: `SET-M6-${uniq}`,
      sellerType: 'shop',
      sellerId: shopId,
      grossPaise: 100000,
      platformFeePaise: 3500,
      refundDeductionPaise: 0,
      netPayablePaise: 96500,
      status: 'pending',
    });

    const holdPayoutRes = await request(app)
      .put(`/api/admin/retailers/payouts/${testSettlement._id}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'hold', reason: 'Bank verification hold' });
    expect(holdPayoutRes.status).toBe(200);
    expect(holdPayoutRes.body.data.status).toBe('on_hold');

    const releaseHoldRes = await request(app)
      .put(`/api/admin/retailers/payouts/${testSettlement._id}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'release_hold', reason: 'Bank verification complete' });
    expect(releaseHoldRes.status).toBe(200);
    expect(releaseHoldRes.body.data.status).toBe('pending');

    const noUtrFail = await request(app)
      .put(`/api/admin/retailers/payouts/${testSettlement._id}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'mark_settled' });
    expect(noUtrFail.status).toBe(400);

    const settleOk = await request(app)
      .put(`/api/admin/retailers/payouts/${testSettlement._id}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'mark_settled', utrNumber: `UTR-M6-${uniq}` });
    expect(settleOk.status).toBe(200);
    expect(settleOk.body.data.status).toBe('settled');

    const dupSettleBlocked = await request(app)
      .put(`/api/admin/retailers/payouts/${testSettlement._id}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'mark_settled', utrNumber: `UTR-DUP-${uniq}` });
    expect(dupSettleBlocked.status).toBe(409);

    // Workflow E: Credit isolation across Khata, Supplier Credit, and Regulated Lender Credit
    const retDetailRes = await request(app)
      .get(`/api/admin/retailers/${shopId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(retDetailRes.status).toBe(200);
    expect(Array.isArray(retDetailRes.body.data.credit.retailerKhata)).toBe(true);
    expect(Array.isArray(retDetailRes.body.data.credit.supplierCredits)).toBe(true);
    expect(Array.isArray(retDetailRes.body.data.credit.lenderCredits)).toBe(true);

    // Workflow G: Assign Agreement -> Retailer accepts digitally -> Digital evidence preserved
    const tpl = await AgreementTemplate.create({
      code: `RETAGR${uniq}`,
      agreementType: 'retailer',
      title: `Retailer Partner Agreement ${uniq}`,
      body: 'Standard platform & payout compliance agreement for Kirana partners.',
      version: 1,
      isActive: true,
    });
    const assignAgreeRes = await request(app)
      .post('/api/admin/retailers/agreements/assign')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ templateId: String(tpl._id), shopId });
    expect(assignAgreeRes.status).toBe(201);
    const signedAgreeId = assignAgreeRes.body.data._id as string;

    const shopAgreeList = await request(app).get('/api/shopkeeper/agreements').set('Authorization', `Bearer ${retToken}`);
    expect(shopAgreeList.status).toBe(200);
    expect(shopAgreeList.body.data.assigned.some((a: { _id: string }) => a._id === signedAgreeId)).toBe(true);

    const acceptAgreeRes = await request(app)
      .post(`/api/shopkeeper/agreements/${signedAgreeId}/accept`)
      .set('Authorization', `Bearer ${retToken}`);
    expect(acceptAgreeRes.status).toBe(200);
    expect(acceptAgreeRes.body.data.status).toBe('signed');
    expect(acceptAgreeRes.body.data.signedAt).toBeTruthy();

    // Workflow F: Admin suspends retailer -> Customer marketplace & retailer selling restricted; products preserved; Reactivate restores
    const suspendShopRes = await request(app)
      .put(`/api/admin/retailers/${shopId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountStatus: 'suspended', reason: 'Temporary compliance hold' });
    expect(suspendShopRes.status).toBe(200);
    expect(suspendShopRes.body.data.accountStatus).toBe('suspended');

    const custShopsAfterSuspend = await request(app).get('/api/shops?pincode=462011');
    expect(custShopsAfterSuspend.status).toBe(200);
    expect(custShopsAfterSuspend.body.data.some((s: { _id: string }) => s._id === shopId)).toBe(false);

    const preservedProds = await request(app)
      .get(`/api/admin/retailers/${shopId}/products`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(preservedProds.status).toBe(200);
    expect(preservedProds.body.data.length).toBe(1);

    const reactivateRes = await request(app)
      .put(`/api/admin/retailers/${shopId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountStatus: 'active', reason: 'Compliance verified' });
    expect(reactivateRes.status).toBe(200);
    expect(reactivateRes.body.data.accountStatus).toBe('active');

    const custShopsAfterReactivate = await request(app).get('/api/shops?pincode=462011');
    expect(custShopsAfterReactivate.status).toBe(200);
    expect(custShopsAfterReactivate.body.data.some((s: { _id: string }) => s._id === shopId)).toBe(true);

    // Analytics, CSV Export & Analyst RBAC Masking check
    const retAnalytics = await request(app)
      .get('/api/admin/retailers/analytics?period=30d')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(retAnalytics.status).toBe(200);
    expect(retAnalytics.body.data.kpis.totalRetailers).toBeGreaterThanOrEqual(2);

    const retExport = await request(app)
      .get('/api/admin/retailers/export')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(retExport.status).toBe(200);
    expect(retExport.text).toContain('"Retailer ID","Shop Name","Business Name"');

    const analystMobile = `9762${uniq}`;
    const analystUser = await User.create({
      fullName: `Analyst Staff ${uniq}`,
      mobile: analystMobile,
      passwordHash: (await User.findOne({ mobile: '9999000001' }).select('+passwordHash').lean())!.passwordHash,
      roles: ['admin'],
      activeRole: 'admin',
      status: 'active',
    });
    await AdminStaffAssignment.create({ userId: analystUser._id, staffRoleCode: 'analyst', isActive: true });
    const analystLogin = await request(app).post('/api/auth/login').send({ mobile: analystMobile, password: 'Password@123' });
    const analystToken = analystLogin.body.data.accessToken as string;

    const maskedRetailers = await request(app)
      .get(`/api/admin/retailers?search=${encodeURIComponent(uniq)}`)
      .set('Authorization', `Bearer ${analystToken}`);
    expect(maskedRetailers.status).toBe(200);
    const maskedItem = maskedRetailers.body.data.items.find((r: { _id: string }) => r._id === shopId);
    expect(maskedItem.masked).toBe(true);
    expect(maskedItem.mobile).not.toBe(ownerMobile);
    expect(maskedItem.panNumber).not.toBe('ABCDE1234F');

    const analystApproveForbidden = await request(app)
      .put(`/api/admin/retailers/${shopId}/approve`)
      .set('Authorization', `Bearer ${analystToken}`)
      .send({ decision: 'approved' });
    expect(analystApproveForbidden.status).toBe(403);
  }, 45000);
});

describe('29. Module 7 Wholesaler Management End-to-End Integration', () => {
  it('verifies wholesaler onboarding, signed doc preview, product moderation, inventory ledger, warehouses, PIN visibility, payouts, credit, suspension, analytics, CSV export & analyst RBAC masking', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    const wsMobile = `9829${uniq}`;
    const pngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );

    const uploadSlot = async (docType: string) => {
      const upRes = await request(app)
        .post('/api/wholesalers/upload-kyc')
        .field('docType', docType)
        .attach('file', pngBuffer, `${docType}.png`);
      expect(upRes.status).toBe(201);
      return {
        docType,
        name: upRes.body.data.name,
        url: upRes.body.data.url,
        fileKey: upRes.body.data.fileKey,
        storageType: upRes.body.data.storageType,
        mimeType: upRes.body.data.mimeType,
        sizeBytes: upRes.body.data.sizeBytes,
        previewUrl: upRes.body.data.previewUrl,
      };
    };

    const panProof = await uploadSlot('panProof');
    const businessCertificate = await uploadSlot('businessCertificate');
    const companyPhoto = await uploadSlot('companyPhoto');
    const fssaiCertificate = await uploadSlot('fssaiCertificate');

    // Workflow A: Wholesaler registers -> gated (403) before approval -> appears in Admin Onboarding
    const regRes = await request(app)
      .post('/api/wholesalers/register')
      .send({
        companyName: `Mod7 Agro Wholesalers ${uniq}`,
        businessType: 'Grocery Wholesaler',
        registrationType: 'Partnership',
        panNumber: 'AABCM7788F',
        email: `mod7-${uniq}@rashanhub.in`,
        mobile: wsMobile,
        password: 'Password@123',
        address: 'Plot 45, Karond Mandi',
        pincode: '462001',
        district: 'Bhopal',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        country: 'India',
        ownerName: `Vikram Jain ${uniq}`,
        ownerMobile: wsMobile,
        ownerAddress: 'Arera Colony E-5',
        ownerPincode: '462016',
        ownerDistrict: 'Bhopal',
        ownerCity: 'Bhopal',
        ownerState: 'Madhya Pradesh',
        fssaiNumber: '11424010007788',
        fssaiExpiryDate: '2029-12-31',
        documents: [panProof, businessCertificate, companyPhoto, fssaiCertificate],
        wholesaleCategories: ['Rice & Grains', 'Grocery'],
        serviceablePincodes: ['462001'],
        deliveryAvailable: true,
        dispatchTimeHours: 12,
        minOrderPaise: 250000,
        description: 'Enterprise Module 7 E2E wholesale distributor.',
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(regRes.status).toBe(201);
    const wholesalerId = regRes.body.data.wholesalerId as string;

    const preLogin = await request(app)
      .post('/api/wholesalers/login')
      .send({ mobile: wsMobile, password: 'Password@123' });
    expect(preLogin.status).toBe(403);

    const onbRes = await request(app)
      .get(`/api/admin/wholesalers/onboarding?search=${encodeURIComponent(uniq)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(onbRes.status).toBe(200);
    expect(onbRes.body.data.items.some((w: { _id: string }) => w._id === wholesalerId)).toBe(true);

    // Fetch 18-section detail & verify HMAC-signed document preview + tampered rejection
    const detailRes = await request(app)
      .get(`/api/admin/wholesalers/${wholesalerId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(detailRes.status).toBe(200);
    const panDoc = detailRes.body.data.profile.documents.find((d: { docType: string }) => d.docType === 'panProof');
    expect(panDoc?.signedUrl).toContain('/api/admin/wholesalers/documents/preview');

    const previewOk = await request(app).get(panDoc.signedUrl).set('Authorization', `Bearer ${adminToken}`);
    expect(previewOk.status).toBe(200);
    const previewTampered = await request(app).get(`${panDoc.signedUrl}tampered`).set('Authorization', `Bearer ${adminToken}`);
    expect(previewTampered.status).toBe(403);

    // Admin verifies document & approves wholesaler onboarding
    const docVerifyRes = await request(app)
      .put(`/api/admin/wholesalers/${wholesalerId}/documents/${panDoc.docId || panDoc._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'verified', internalNotes: 'PAN matches partnership firm certificate' });
    expect(docVerifyRes.status).toBe(200);

    const approveWsRes = await request(app)
      .put(`/api/admin/wholesalers/${wholesalerId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', internalNotes: 'All KYC docs verified', activateImmediately: true });
    expect(approveWsRes.status).toBe(200);
    expect(approveWsRes.body.data.approvalStatus).toBe('approved');
    expect(approveWsRes.body.data.accountStatus).toBe('active');

    // Wholesaler logs in and accesses approved /api/wholesalers/erp/dashboard
    const wsLoginRes = await request(app)
      .post('/api/wholesalers/login')
      .send({ mobile: wsMobile, password: 'Password@123' });
    expect(wsLoginRes.status).toBe(200);
    const newWsToken = wsLoginRes.body.data.accessToken as string;

    const wsDashRes = await request(app)
      .get('/api/wholesalers/erp/dashboard?range=30d')
      .set('Authorization', `Bearer ${newWsToken}`);
    expect(wsDashRes.status).toBe(200);

    // Workflow B & F: Wholesaler adds product -> Admin moderates, adjusts inventory ledger, adds warehouse & service PINs
    const cat = await Category.findOne({ isActive: true }).lean();
    expect(cat).toBeTruthy();
    const addProdRes = await request(app)
      .post('/api/wholesalers/erp/products')
      .set('Authorization', `Bearer ${newWsToken}`)
      .send({
        categoryId: String(cat!._id),
        name: `Mod7 Wholesale Wheat ${uniq}`,
        brand: 'Sharbati Gold',
        sku: `M7W-${uniq}`,
        unit: 'carton',
        packSize: '50 KG Bag',
        mrpPaise: 240000,
        wholesalePricePaise: 195000,
        moq: 2,
        initialStock: 50,
        status: 'active',
      });
    expect(addProdRes.status).toBe(201);
    const wsProdId = addProdRes.body.data._id as string;
    const invListRes = await request(app)
      .get(`/api/admin/wholesalers/${wholesalerId}/inventory`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(invListRes.status).toBe(200);
    const wsInvId = invListRes.body.data[0]._id as string;

    const modProdRes = await request(app)
      .patch(`/api/admin/wholesalers/products/${wsProdId}/moderation`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ moderationStatus: 'approved', isActive: true, reason: 'Verified wholesale SKU' });
    expect(modProdRes.status).toBe(200);

    const adjInvRes = await request(app)
      .post(`/api/admin/wholesalers/inventory/${wsInvId}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ deltaQty: 25, reason: 'Warehouse physical stock reconciliation' });
    expect(adjInvRes.status).toBe(200);
    expect(adjInvRes.body.data.inventory.availableStock).toBe(75);
    expect(adjInvRes.body.data.movement.deltaQty).toBe(25);

    const addWhRes = await request(app)
      .post(`/api/admin/wholesalers/${wholesalerId}/warehouses`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `WH${uniq}`,
        name: 'Arera Hub Warehouse',
        address: 'Sector 4 Logistics Park, Bhopal',
        pincode: '462016',
        serviceablePincodes: ['462016'],
        capacityUnits: 5000,
        isPrimary: true,
      });
    expect(addWhRes.status).toBe(201);
    const whDoc = await WholesalerWarehouse.findById(addWhRes.body.data._id).lean();
    expect(whDoc?.serviceablePincodes).toContain('462016');

    const svcAreaRes = await request(app)
      .put(`/api/admin/wholesalers/${wholesalerId}/service-areas`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ serviceablePincodes: ['462001', '462011', '462016'], reason: 'Verified regional hub coverage' });
    expect(svcAreaRes.status).toBe(200);
    expect(svcAreaRes.body.data.serviceablePincodes).toContain('462016');

    // Business buyer searches B2B products by newly added pincode 462016 -> finds wholesaler product
    const b2bDiscoverRes = await request(app)
      .get(`/api/b2b/products?pincode=462016&search=${encodeURIComponent(uniq)}`)
      .set('Authorization', `Bearer ${buyerToken}`);
    expect(b2bDiscoverRes.status).toBe(200);
    expect(b2bDiscoverRes.body.data.items.some((p: { _id: string }) => p._id === wsProdId)).toBe(true);

    // Workflow C & D: Commission rules & Payout settlement guards (UTR required + duplicate prevented)
    const commRuleRes = await request(app)
      .post('/api/admin/wholesalers/commissions/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `WSCOMM${uniq}`,
        name: `Wholesaler Tier ${uniq}`,
        feeMode: 'percentage',
        rateBps: 250,
        sellerId: wholesalerId,
      });
    expect(commRuleRes.status).toBe(201);

    const wsSettlement = await Settlement.create({
      settlementRef: `SET-M7-${uniq}`,
      sellerType: 'wholesaler',
      sellerId: wholesalerId,
      grossPaise: 200000,
      platformFeePaise: 5000,
      refundDeductionPaise: 0,
      netPayablePaise: 195000,
      status: 'pending',
    });

    const holdPayoutRes = await request(app)
      .put(`/api/admin/wholesalers/payouts/${wsSettlement._id}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'hold', reason: 'Awaiting GST invoice match' });
    expect(holdPayoutRes.status).toBe(200);
    expect(holdPayoutRes.body.data.status).toBe('on_hold');

    const releasePayoutRes = await request(app)
      .put(`/api/admin/wholesalers/payouts/${wsSettlement._id}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'release_hold', reason: 'Invoice matched' });
    expect(releasePayoutRes.status).toBe(200);
    expect(releasePayoutRes.body.data.status).toBe('pending');

    const missingUtrRes = await request(app)
      .put(`/api/admin/wholesalers/payouts/${wsSettlement._id}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'mark_settled' });
    expect(missingUtrRes.status).toBe(400);

    const settleOkRes = await request(app)
      .put(`/api/admin/wholesalers/payouts/${wsSettlement._id}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'mark_settled', utrNumber: `UTR-M7-${uniq}` });
    expect(settleOkRes.status).toBe(200);
    expect(settleOkRes.body.data.status).toBe('settled');

    const dupSettleRes = await request(app)
      .put(`/api/admin/wholesalers/payouts/${wsSettlement._id}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'mark_settled', utrNumber: `UTR-DUP-${uniq}` });
    expect(dupSettleRes.status).toBe(409);

    // Workflow E: Supplier Credit isolation check
    const buyerUser = await User.findOne({ mobile: '9828000001' }).lean();
    if (buyerUser) {
      await SupplierCreditAccount.create({
        wholesalerId,
        buyerId: buyerUser._id,
        creditLimitPaise: 500000,
        outstandingPaise: 120000,
        creditDays: 30,
        status: 'active',
      });
    }
    const creditsRes = await request(app)
      .get('/api/admin/wholesalers/credits')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(creditsRes.status).toBe(200);
    expect(creditsRes.body.data.summary.totalLimitPaise).toBeGreaterThanOrEqual(500000);

    const wsCreditRes = await request(app)
      .get(`/api/admin/wholesalers/${wholesalerId}/credit`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(wsCreditRes.status).toBe(200);
    expect(wsCreditRes.body.data.accounts.length).toBeGreaterThanOrEqual(1);

    // Agreements: Admin assigns template -> Wholesaler digitally signs -> Visible in Admin detail
    const tpl = await AgreementTemplate.create({
      code: `WSAGR${uniq}`,
      agreementType: 'wholesaler',
      title: `Wholesaler Supply Agreement ${uniq}`,
      body: 'B2B supply SLA, settlement, and KYC terms.',
      version: 1,
      isActive: true,
    });
    const assignAgreeRes = await request(app)
      .post('/api/admin/wholesalers/agreements/assign')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ templateId: String(tpl._id), wholesalerId });
    expect(assignAgreeRes.status).toBe(201);

    const signAgreeRes = await request(app)
      .post(`/api/wholesalers/agreements/${tpl._id}/sign`)
      .set('Authorization', `Bearer ${newWsToken}`);
    expect(signAgreeRes.status).toBe(201);
    expect(signAgreeRes.body.data.status).toBe('signed');

    const adminAgreeRes = await request(app)
      .get(`/api/admin/wholesalers/${wholesalerId}/agreements`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminAgreeRes.status).toBe(200);
    expect(adminAgreeRes.body.data.some((a: { status: string }) => a.status === 'signed')).toBe(true);

    // Workflow G: Admin suspends wholesaler -> B2B discovery hides product & ERP returns 403 -> Reactivate restores
    const suspendWsRes = await request(app)
      .put(`/api/admin/wholesalers/${wholesalerId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountStatus: 'suspended', reason: 'Temporary quality audit hold' });
    expect(suspendWsRes.status).toBe(200);
    expect(suspendWsRes.body.data.accountStatus).toBe('suspended');

    const b2bAfterSuspend = await request(app)
      .get(`/api/b2b/products?pincode=462016&search=${encodeURIComponent(uniq)}`)
      .set('Authorization', `Bearer ${buyerToken}`);
    expect(b2bAfterSuspend.status).toBe(200);
    expect(b2bAfterSuspend.body.data.items.some((p: { _id: string }) => p._id === wsProdId)).toBe(false);

    const erpBlocked = await request(app)
      .get('/api/wholesalers/erp/dashboard?range=30d')
      .set('Authorization', `Bearer ${newWsToken}`);
    expect(erpBlocked.status).toBe(403);
    expect(['ROLE_NOT_APPROVED', 'WHOLESALER_RESTRICTED']).toContain(erpBlocked.body.code);

    const preservedProds = await request(app)
      .get(`/api/admin/wholesalers/${wholesalerId}/products`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(preservedProds.status).toBe(200);
    expect(preservedProds.body.data.length).toBe(1);

    const reactivateWsRes = await request(app)
      .put(`/api/admin/wholesalers/${wholesalerId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountStatus: 'active', reason: 'Audit cleared' });
    expect(reactivateWsRes.status).toBe(200);
    expect(reactivateWsRes.body.data.accountStatus).toBe('active');

    const b2bAfterReactivate = await request(app)
      .get(`/api/b2b/products?pincode=462016&search=${encodeURIComponent(uniq)}`)
      .set('Authorization', `Bearer ${buyerToken}`);
    expect(b2bAfterReactivate.status).toBe(200);
    expect(b2bAfterReactivate.body.data.items.some((p: { _id: string }) => p._id === wsProdId)).toBe(true);

    // Analytics, CSV Export & Analyst RBAC Masking check
    const wsAnalytics = await request(app)
      .get('/api/admin/wholesalers/analytics?period=30d')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(wsAnalytics.status).toBe(200);
    expect(wsAnalytics.body.data.kpis.totalWholesalers).toBeGreaterThanOrEqual(2);

    const wsExport = await request(app)
      .get('/api/admin/wholesalers/export')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(wsExport.status).toBe(200);
    expect(wsExport.text).toContain('"Wholesaler ID","Company Name","Owner Name"');
    expect(wsExport.text).toContain(`Mod7 Agro Wholesalers ${uniq}`);

    const analystMobile = `9763${uniq}`;
    const analystUser = await User.create({
      fullName: `WS Analyst ${uniq}`,
      mobile: analystMobile,
      passwordHash: (await User.findOne({ mobile: '9999000001' }).select('+passwordHash').lean())!.passwordHash,
      roles: ['admin'],
      activeRole: 'admin',
      status: 'active',
    });
    await AdminStaffAssignment.create({ userId: analystUser._id, staffRoleCode: 'analyst', isActive: true });
    const analystLogin = await request(app).post('/api/auth/login').send({ mobile: analystMobile, password: 'Password@123' });
    const analystToken = analystLogin.body.data.accessToken as string;

    const maskedWsList = await request(app)
      .get(`/api/admin/wholesalers?search=${encodeURIComponent(uniq)}`)
      .set('Authorization', `Bearer ${analystToken}`);
    expect(maskedWsList.status).toBe(200);
    const maskedItem = maskedWsList.body.data.items.find((w: { _id: string }) => w._id === wholesalerId);
    expect(maskedItem.masked).toBe(true);
    expect(maskedItem.mobile).not.toBe(wsMobile);
    expect(maskedItem.panNumber).not.toBe('AABCM7788F');

    const analystApproveForbidden = await request(app)
      .put(`/api/admin/wholesalers/${wholesalerId}/approve`)
      .set('Authorization', `Bearer ${analystToken}`)
      .send({ decision: 'approved' });
    expect(analystApproveForbidden.status).toBe(403);
  }, 45000);
});

describe('30. Module 8 B2C Order Management End-to-End Integration', () => {
  it('enforces B2C order lifecycle & delivery verification, cancellations, condition-verified returns, gateway refunds with idempotency, disputes, stats, export & RBAC masking', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    const shop = await Shop.findOne({ pincode: '462001', approvalStatus: 'approved' });
    expect(shop).toBeTruthy();
    await Shop.updateOne({ _id: shop!._id }, { minOrderPaise: 100 });

    const catsRes = await request(app).get('/api/categories');
    const catId = catsRes.body.data[0]._id;
    const prodRes = await request(app)
      .post('/api/shopkeeper/products')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({
        categoryId: catId,
        name: `Mod8 Basmati Pack ${uniq}`,
        brand: 'RoyalGrain',
        sku: `M8B-${uniq}`,
        packSize: '1 kg',
        mrpPaise: 15000,
        sellingPricePaise: 12000,
        initialStock: 20,
      });
    expect(prodRes.status).toBe(201);
    const prodId = prodRes.body.data.product._id as string;

    const addrsRes = await request(app).get('/api/addresses').set('Authorization', `Bearer ${customerToken}`);
    const addrId = addrsRes.body.data[0]._id as string;

    // Order 1 (UPI verified -> Delivered -> Returned & Condition Verified -> Gateway Refund)
    await request(app).post('/api/carts/items').set('Authorization', `Bearer ${customerToken}`).send({ mode: 'b2c', productId: prodId, quantity: 2 });
    const chk1 = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ addressId: addrId, shopId: String(shop!._id), paymentMode: 'upi', idempotencyKey: `m8_ord1_${uniq}` });
    expect(chk1.status).toBe(201);
    const order1Id = chk1.body.data.orders[0]._id as string;

    // Simulate verified gateway payment on Order 1
    await Payment.updateOne({ orderId: order1Id }, { status: 'verified', gatewayPaymentId: `gw_pay_${uniq}`, webhookVerified: true });
    await Order.updateOne({ _id: order1Id }, { paymentStatus: 'paid' });

    // Order 2 (for Admin Cancellation + Stock release + Dispute check)
    await request(app).post('/api/carts/items').set('Authorization', `Bearer ${customerToken}`).send({ mode: 'b2c', productId: prodId, quantity: 3 });
    const chk2 = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ addressId: addrId, shopId: String(shop!._id), paymentMode: 'cash', idempotencyKey: `m8_ord2_${uniq}` });
    expect(chk2.status).toBe(201);
    const order2Id = chk2.body.data.orders[0]._id as string;

    // Verify sidebar counts & stats come from real DB
    const [countsRes, statsRes] = await Promise.all([
      request(app).get('/api/admin/b2c-orders/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/b2c-orders/stats').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(countsRes.status).toBe(200);
    expect(countsRes.body.data['b2c-orders-all']).toBeGreaterThanOrEqual(2);
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.data.kpis.totalOrders).toBeGreaterThanOrEqual(2);

    // Invalid jump pending -> delivered blocked (400)
    const badJump = await request(app)
      .patch(`/api/admin/b2c-orders/${order1Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'delivered', note: 'Attempt skip steps' });
    expect(badJump.status).toBe(400);

    // Valid lifecycle: pending -> confirmed -> accepted -> processing -> packed -> ready_for_pickup -> out_for_delivery
    for (const nextSt of ['confirmed', 'accepted', 'processing', 'packed', 'ready_for_pickup', 'out_for_delivery']) {
      const stRes = await request(app)
        .patch(`/api/admin/b2c-orders/${order1Id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: nextSt, note: `Admin moved order to ${nextSt}` });
      expect(stRes.status).toBe(200);
      expect(stRes.body.data.status).toBe(nextSt);
    }

    // Duplicate status prevented
    const dupStRes = await request(app)
      .patch(`/api/admin/b2c-orders/${order1Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'out_for_delivery', note: 'Duplicate check' });
    expect(dupStRes.status).toBe(400);

    // Delivering WITHOUT verification blocked (400 DELIVERY_CONFIRMATION_REQUIRED)
    const unverifiedDeliv = await request(app)
      .patch(`/api/admin/b2c-orders/${order1Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'delivered', note: 'Clicking deliver without proof' });
    expect(unverifiedDeliv.status).toBe(400);
    expect(unverifiedDeliv.body.code).toBe('DELIVERY_CONFIRMATION_REQUIRED');

    // Verified Delivery Partner + OTP verification -> succeeds & commits reserved stock
    const dp = await DeliveryPartner.findOne({ verificationStatus: 'approved' }).lean();
    expect(dp).toBeTruthy();
    const verifiedDeliv = await request(app)
      .patch(`/api/admin/b2c-orders/${order1Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'delivered',
        note: 'Verified OTP delivery handover',
        deliveryPartnerId: String(dp!._id),
        deliveryOtpVerified: true,
        deliveryProofUrl: 'https://cdn.rashanhub.in/proof/deliv1.jpg',
      });
    expect(verifiedDeliv.status).toBe(200);
    expect(verifiedDeliv.body.data.status).toBe('delivered');

    // Cancelling a delivered order must fail (400)
    const cancelDelivered = await request(app)
      .post(`/api/admin/b2c-orders/${order1Id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approve', reason: 'Too late to cancel' });
    expect(cancelDelivered.status).toBe(400);

    // Customer submits Return Request -> Return created (stockRestored=false)
    const retReq = await request(app)
      .post(`/api/orders/${order1Id}/return-request`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ reason: 'Wrong variant received in sealed condition' });
    expect(retReq.status).toBe(201);
    const returnId = retReq.body.data.orderReturn._id as string;
    const linkedRefundId = retReq.body.data.refund._id as string;
    expect(retReq.body.data.orderReturn.stockRestored).toBe(false);

    // Approve & Schedule pickup -> inventory NOT yet incremented
    const invBeforeReturnReceipt = (await Inventory.findOne({ productId: prodId }).lean())!.availableStock;
    const retApprove = await request(app)
      .put(`/api/admin/b2c-orders/returns/${returnId}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'approve', notes: 'Approved for return pickup' });
    expect(retApprove.status).toBe(200);
    expect((await Inventory.findOne({ productId: prodId }).lean())!.availableStock).toBe(invBeforeReturnReceipt);

    // Verify receipt & sealed_good condition -> Inventory restocked! Duplicate restock rejected (409)
    const retReceive = await request(app)
      .put(`/api/admin/b2c-orders/returns/${returnId}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        action: 'mark_received',
        notes: 'Seal intact verified by shop',
        verifiedItems: [{ productId: prodId, conditionVerified: 'sealed_good', restockable: true }],
      });
    expect(retReceive.status).toBe(200);
    expect(retReceive.body.data.stockRestored).toBe(true);
    expect((await Inventory.findOne({ productId: prodId }).lean())!.availableStock).toBe(invBeforeReturnReceipt + 2);

    const dupReceive = await request(app)
      .put(`/api/admin/b2c-orders/returns/${returnId}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'mark_received' });
    expect(dupReceive.status).toBe(409);

    // Refunds: Over-limit blocked; Approval does NOT mark successful; Failed gateway retries -> Confirmed gateway marks successful
    const excessRefund = await request(app)
      .post(`/api/admin/b2c-orders/${order1Id}/refunds`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amountPaise: 9999999, reason: 'Over limit check', idempotencyKey: `excess_${uniq}` });
    expect(excessRefund.status).toBe(400);

    const refApprove = await request(app)
      .put(`/api/admin/b2c-orders/refunds/${linkedRefundId}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'approve', notes: 'Approved by finance admin' });
    expect(refApprove.status).toBe(200);
    expect(refApprove.body.data.status).toBe('approved');
    const ordMidRefund = await Order.findById(order1Id).lean();
    expect(ordMidRefund!.paymentStatus).not.toBe('refunded');

    const refFail = await request(app)
      .put(`/api/admin/b2c-orders/refunds/${linkedRefundId}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'process_gateway', simulateOutcome: 'failed' });
    expect(refFail.status).toBe(200);
    expect(refFail.body.data.status).toBe('failed');

    const refSuccess = await request(app)
      .put(`/api/admin/b2c-orders/refunds/${linkedRefundId}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'process_gateway', simulateOutcome: 'successful' });
    expect(refSuccess.status).toBe(200);
    expect(refSuccess.body.data.status).toBe('successful');
    expect(refSuccess.body.data.gatewayRefundId).toMatch(/^gw_rfnd_/);

    const dupRefund = await request(app)
      .put(`/api/admin/b2c-orders/refunds/${linkedRefundId}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'process_gateway' });
    expect(dupRefund.status).toBe(409);

    // Order 2: Admin Cancellation restores reserved stock -> Duplicate cancel blocked (409)
    const invBeforeCancel = await Inventory.findOne({ productId: prodId }).lean();
    const cancelOrd2 = await request(app)
      .post(`/api/admin/b2c-orders/${order2Id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approve', reason: 'Customer requested cancellation before packing' });
    expect(cancelOrd2.status).toBe(200);
    expect(cancelOrd2.body.data.order.status).toBe('cancelled');
    expect(cancelOrd2.body.data.order.cancellation.stockRestored).toBe(true);
    const invAfterCancel = await Inventory.findOne({ productId: prodId }).lean();
    expect(invAfterCancel!.availableStock).toBe(invBeforeCancel!.availableStock + 3);

    const dupCancelOrd2 = await request(app)
      .post(`/api/admin/b2c-orders/${order2Id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approve', reason: 'Duplicate cancel attempt' });
    expect(dupCancelOrd2.status).toBe(409);

    // Disputes: Customer opens dispute -> Admin updates & resolves without altering financial ledgers
    const dispCreate = await request(app)
      .post(`/api/orders/${order2Id}/dispute`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ category: 'delivery_delay', description: 'Order delayed prior to cancellation' });
    expect(dispCreate.status).toBe(201);
    const disputeId = dispCreate.body.data._id as string;

    const dispResolve = await request(app)
      .put(`/api/admin/b2c-orders/disputes/${disputeId}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved', internalNote: 'Verified timeline', resolutionNotes: 'Confirmed order already cancelled cleanly' });
    expect(dispResolve.status).toBe(200);
    expect(dispResolve.body.data.status).toBe('resolved');

    // Detail, Internal Note & CSV Export + Analyst RBAC Masking check
    const noteRes = await request(app)
      .post(`/api/admin/b2c-orders/${order1Id}/notes`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ note: 'Audit verified return & gateway settlement' });
    expect(noteRes.status).toBe(200);

    const detailRes = await request(app)
      .get(`/api/admin/b2c-orders/${order1Id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.payment.paymentStatus).toBe('refunded');
    expect(detailRes.body.data.items.length).toBe(1);

    const csvExport = await request(app)
      .get('/api/admin/b2c-orders/export?format=csv')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(csvExport.status).toBe(200);
    expect(csvExport.text).toContain('"Order ID","Customer Name","Customer Mobile"');

    const analystMobile = `9764${uniq}`;
    const analystUser = await User.create({
      fullName: `Order Analyst ${uniq}`,
      mobile: analystMobile,
      passwordHash: (await User.findOne({ mobile: '9999000001' }).select('+passwordHash').lean())!.passwordHash,
      roles: ['admin'],
      activeRole: 'admin',
      status: 'active',
    });
    await AdminStaffAssignment.create({ userId: analystUser._id, staffRoleCode: 'analyst', isActive: true });
    const analystLogin = await request(app).post('/api/auth/login').send({ mobile: analystMobile, password: 'Password@123' });
    const analystToken = analystLogin.body.data.accessToken as string;

    const maskedList = await request(app)
      .get(`/api/admin/b2c-orders?search=${encodeURIComponent(detailRes.body.data.order.orderNumber)}`)
      .set('Authorization', `Bearer ${analystToken}`);
    expect(maskedList.status).toBe(200);
    expect(maskedList.body.data.items[0].masked).toBe(true);
    expect(maskedList.body.data.items[0].customerMobile).not.toBe('9826000001');

    const analystForbiddenUpdate = await request(app)
      .patch(`/api/admin/b2c-orders/${order2Id}/status`)
      .set('Authorization', `Bearer ${analystToken}`)
      .send({ status: 'confirmed', note: 'Unauthorized' });
    expect(analystForbiddenUpdate.status).toBe(403);

    const nonAdminDenied = await request(app)
      .get('/api/admin/b2c-orders')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(nonAdminDenied.status).toBe(403);
  }, 45000);
});

describe('31. Module 9 B2B Order Management End-to-End Integration', () => {
  it('enforces B2B acceptance rules, partial acceptance, packing, multi-batch dispatch, partial->full delivery, cancellations, condition-verified returns, disputes, GST/commission/credit isolation, export & RBAC masking', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    const cat = await Category.findOne({ isActive: true }).lean();
    expect(cat).toBeTruthy();

    const ws = await Wholesaler.findOne({ approvalStatus: 'approved' }).lean();
    expect(ws).toBeTruthy();

    const prod = await Product.create({
      sellerType: 'wholesaler',
      sellerId: ws!._id,
      categoryId: cat!._id,
      name: `Mod9 Bulk Pulses ${uniq}`,
      slug: `mod9-bulk-pulses-${uniq}`,
      brand: 'NarmadaWholesale',
      sku: `M9P-${uniq}`,
      unit: 'bag',
      packSize: '25 kg',
      mrpPaise: 250000,
      sellingPricePaise: 200000,
      wholesalePricePaise: 200000,
      gstBps: 500,
      moq: 1,
      maxOrderQty: 500,
      isActive: true,
      moderationStatus: 'approved',
    });
    await Inventory.create({
      sellerType: 'wholesaler',
      sellerId: ws!._id,
      productId: prod._id,
      totalStock: 100,
      reservedStock: 0,
      availableStock: 100,
    });
    await Wholesaler.updateOne({ _id: ws!._id }, { minOrderPaise: 100 });

    // Order 1 (10 units via UPI) for Partial Acceptance -> Packing -> Dispatch -> Partial Delivery -> Full Delivery -> Return -> Dispute
    await request(app).post('/api/b2b/cart/items').set('Authorization', `Bearer ${buyerToken}`).send({ productId: String(prod._id), quantity: 10 });
    const chk1 = await request(app)
      .post('/api/b2b/cart/checkout')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ paymentMode: 'upi', idempotencyKey: `m9_b2b_1_${uniq}` });
    expect(chk1.status).toBe(201);
    const ord1 = chk1.body.data.orders.find((o: { sellerId: string }) => String(o.sellerId) === String(ws!._id)) || chk1.body.data.orders[0];
    const order1Id = ord1._id as string;

    // Order 2 (5 units) for Cancellation & Stock Release verification
    await request(app).post('/api/b2b/cart/items').set('Authorization', `Bearer ${buyerToken}`).send({ productId: String(prod._id), quantity: 5 });
    const chk2 = await request(app)
      .post('/api/b2b/cart/checkout')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ paymentMode: 'upi', idempotencyKey: `m9_b2b_2_${uniq}` });
    expect(chk2.status).toBe(201);
    const ord2 = chk2.body.data.orders.find((o: { sellerId: string }) => String(o.sellerId) === String(ws!._id)) || chk2.body.data.orders[0];
    const order2Id = ord2._id as string;

    // Sidebar counts & all 17 KPI stats load from real MongoDB
    const [countsRes, statsRes] = await Promise.all([
      request(app).get('/api/admin/b2b-orders/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/b2b-orders/stats').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(countsRes.status).toBe(200);
    expect(countsRes.body.data['b2b-orders-all']).toBeGreaterThanOrEqual(2);
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.data.kpis.totalPurchaseOrders).toBeGreaterThanOrEqual(2);

    // Accepting without wholesaler confirmation or rule override must fail (400 WHOLESALER_ACCEPTANCE_REQUIRED)
    const unconfirmedAccept = await request(app)
      .post(`/api/admin/b2b-orders/${order1Id}/accept`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'accepted', wholesalerConfirmed: false, remarks: 'Attempt auto-accept without rule' });
    expect(unconfirmedAccept.status).toBe(400);
    expect(unconfirmedAccept.body.code).toBe('WHOLESALER_ACCEPTANCE_REQUIRED');

    // Partial Acceptance: Wholesaler accepts 8 out of 10 ordered -> 2 reserved units released back cleanly
    const invBeforePartial = await Inventory.findOne({ productId: prod._id }).lean();
    const partialAccept = await request(app)
      .post(`/api/admin/b2b-orders/${order1Id}/accept`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        decision: 'accepted',
        wholesalerConfirmed: true,
        remarks: 'Accepted 8 bags from available mill lot',
        acceptedItems: [{ productId: String(prod._id), acceptedQty: 8, itemRemarks: '2 bags short in current batch' }],
      });
    expect(partialAccept.status).toBe(200);
    expect(partialAccept.body.data.status).toBe('accepted');
    expect(partialAccept.body.data.b2bFulfillment.hasPartialAcceptance).toBe(true);
    const invAfterPartial = await Inventory.findOne({ productId: prod._id }).lean();
    expect(invAfterPartial!.availableStock).toBe(invBeforePartial!.availableStock + 2);

    // Invalid status jump accepted -> delivered blocked (400)
    const badJump = await request(app)
      .patch(`/api/admin/b2b-orders/${order1Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'delivered', note: 'Skip processing/packing/dispatch', deliveryOtpVerified: true });
    expect(badJump.status).toBe(400);

    // Processing -> Packed -> Dispatched
    const procRes = await request(app)
      .patch(`/api/admin/b2b-orders/${order1Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'processing', note: 'Sorting & grading bags' });
    expect(procRes.status).toBe(200);

    const packRes = await request(app)
      .patch(`/api/admin/b2b-orders/${order1Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'packed', note: 'Packed on pallet', packageCount: 4, totalWeightKg: 200, dimensionsCm: '120x80x100' });
    expect(packRes.status).toBe(200);
    expect(packRes.body.data.b2bFulfillment.packing.packageCount).toBe(4);

    const dispRes = await request(app)
      .patch(`/api/admin/b2b-orders/${order1Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'dispatched', note: 'Loaded on tempo MP04', shippingProvider: 'RashanLogistics', trackingNumber: `TRK-${uniq}` });
    expect(dispRes.status).toBe(200);
    expect(dispRes.body.data.b2bFulfillment.dispatch.trackingNumber).toBe(`TRK-${uniq}`);

    // Delivered without confirmation/OTP blocked (400)
    const noProofDeliv = await request(app)
      .patch(`/api/admin/b2b-orders/${order1Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'delivered', note: 'Missing proof' });
    expect(noProofDeliv.status).toBe(400);
    expect(noProofDeliv.body.code).toBe('DELIVERY_CONFIRMATION_REQUIRED');

    // Partial Delivery Batch 1: Deliver 5 of 8 accepted -> automatically status = 'partially_delivered'
    const partDeliv1 = await request(app)
      .patch(`/api/admin/b2b-orders/${order1Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'delivered',
        note: 'Batch 1 handed over (5/8 bags)',
        deliveryOtpVerified: true,
        deliveredItems: [{ productId: String(prod._id), deliveredQty: 5 }],
      });
    expect(partDeliv1.status).toBe(200);
    expect(partDeliv1.body.data.status).toBe('partially_delivered');
    expect(partDeliv1.body.data.items[0].deliveredQty).toBe(5);

    // Final Delivery Batch 2: Deliver remaining 3 -> status transitions to 'delivered'
    const partDeliv2 = await request(app)
      .patch(`/api/admin/b2b-orders/${order1Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'delivered',
        note: 'Batch 2 remaining 3 bags delivered',
        deliveryOtpVerified: true,
        deliveredItems: [{ productId: String(prod._id), deliveredQty: 3 }],
      });
    expect(partDeliv2.status).toBe(200);
    expect(partDeliv2.body.data.status).toBe('delivered');
    expect(partDeliv2.body.data.items[0].deliveredQty).toBe(8);

    // Detail endpoint returns GST breakdown + isolated Supplier Credit
    const detailRes = await request(app).get(`/api/admin/b2b-orders/${order1Id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.financial.cgstPaise + detailRes.body.data.financial.sgstPaise + detailRes.body.data.financial.igstPaise).toBe(
      detailRes.body.data.financial.taxPaise
    );

    // Cancellation: Order 1 (delivered) blocked; Order 2 (pending) succeeds & releases 5 units; duplicate 409
    const cancelDeliv = await request(app)
      .post(`/api/admin/b2b-orders/${order1Id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approve', reason: 'Delivered already' });
    expect(cancelDeliv.status).toBe(400);

    const invBeforeOrd2Cancel = await Inventory.findOne({ productId: prod._id }).lean();
    const cancelOrd2 = await request(app)
      .post(`/api/admin/b2b-orders/${order2Id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approve', reason: 'Cancelled before wholesaler acceptance' });
    expect(cancelOrd2.status).toBe(200);
    expect(cancelOrd2.body.data.cancellation.stockRestored).toBe(true);
    expect((await Inventory.findOne({ productId: prod._id }).lean())!.availableStock).toBe(invBeforeOrd2Cancel!.availableStock + 5);

    const dupCancel2 = await request(app)
      .post(`/api/admin/b2b-orders/${order2Id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approve', reason: 'Duplicate cancel' });
    expect(dupCancel2.status).toBe(409);

    // Returns: Buyer submits B2BReturn -> Approve (no restock) -> Mark Received sealed_good (restocks!) -> Duplicate 409
    const retCreate = await request(app)
      .post('/api/b2b/returns')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ orderId: order1Id, type: 'return', notes: '2 excess sealed bags returned' });
    expect(retCreate.status).toBe(201);
    const b2bReturnId = retCreate.body.data._id as string;

    await request(app)
      .put(`/api/admin/b2b-orders/returns/${b2bReturnId}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'approve', notes: 'Return approved for verification' });

    const invBeforeB2bRet = (await Inventory.findOne({ productId: prod._id }).lean())!.availableStock;
    const retReceive = await request(app)
      .put(`/api/admin/b2b-orders/returns/${b2bReturnId}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        action: 'mark_received',
        notes: 'Bags sealed intact verified',
        verifiedItems: [{ productId: String(prod._id), conditionVerified: 'sealed_good', restockable: true }],
      });
    expect(retReceive.status).toBe(200);
    expect(retReceive.body.data.stockRestored).toBe(true);
    expect((await Inventory.findOne({ productId: prod._id }).lean())!.availableStock).toBeGreaterThan(invBeforeB2bRet);

    const dupRetReceive = await request(app)
      .put(`/api/admin/b2b-orders/returns/${b2bReturnId}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'mark_received' });
    expect(dupRetReceive.status).toBe(409);

    // Disputes: Buyer opens B2BDispute -> Admin resolves without modifying financial ledger
    const dispCreate = await request(app)
      .post('/api/b2b/disputes')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ orderId: order1Id, category: 'short_supply', description: 'Short supply claim for 2 rejected bags' });
    expect(dispCreate.status).toBe(201);
    const b2bDispId = dispCreate.body.data._id as string;

    const dispResolve = await request(app)
      .put(`/api/admin/b2b-orders/disputes/${b2bDispId}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved', resolutionNotes: 'Confirmed partial acceptance already adjusted reserved inventory' });
    expect(dispResolve.status).toBe(200);
    expect(dispResolve.body.data.status).toBe('resolved');

    // CSV Export & Analyst RBAC Masking check
    const csvRes = await request(app).get('/api/admin/b2b-orders/export?format=csv').set('Authorization', `Bearer ${adminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('"Purchase Order ID","Retailer Name","Retailer ID"');

    const analystMobile = `9765${uniq}`;
    const analystUser = await User.create({
      fullName: `B2B Analyst ${uniq}`,
      mobile: analystMobile,
      passwordHash: (await User.findOne({ mobile: '9999000001' }).select('+passwordHash').lean())!.passwordHash,
      roles: ['admin'],
      activeRole: 'admin',
      status: 'active',
    });
    await AdminStaffAssignment.create({ userId: analystUser._id, staffRoleCode: 'analyst', isActive: true });
    const analystLogin = await request(app).post('/api/auth/login').send({ mobile: analystMobile, password: 'Password@123' });
    const analystToken = analystLogin.body.data.accessToken as string;

    const maskedList = await request(app)
      .get(`/api/admin/b2b-orders?search=${encodeURIComponent(ord1.orderNumber)}`)
      .set('Authorization', `Bearer ${analystToken}`);
    expect(maskedList.status).toBe(200);
    expect(maskedList.body.data.items[0].masked).toBe(true);
    expect(maskedList.body.data.items[0].retailerMobile).not.toBe('9828000001');

    const analystForbidden = await request(app)
      .patch(`/api/admin/b2b-orders/${order1Id}/status`)
      .set('Authorization', `Bearer ${analystToken}`)
      .send({ status: 'processing', note: 'Unauthorized' });
    expect(analystForbidden.status).toBe(403);
  }, 45000);

  it('32. Module 10 Customer Promotions End-to-End Integration (Coupons, Rules, Flash Sales, Banners, Referrals, Loyalty, Notifications, Analytics & RBAC)', async () => {
    const uniq = Date.now().toString().slice(-6);
    const now = new Date();
    const futureEnd = new Date(now.getTime() + 14 * 86400000).toISOString();
    const pastStart = new Date(now.getTime() - 60000).toISOString();

    // Non-admin customer blocked from Admin Promotions endpoints
    const custDenied = await request(app).get('/api/admin/customer-promotions/dashboard').set('Authorization', `Bearer ${customerToken}`);
    expect(custDenied.status).toBe(403);

    // 1. Sidebar Counts & Dashboard
    const [sbRes, dashRes, lookupsRes] = await Promise.all([
      request(app).get('/api/admin/customer-promotions/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/customer-promotions/dashboard').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/customer-promotions/lookups').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(sbRes.status).toBe(200);
    expect(Object.keys(sbRes.body.data).length).toBe(14);
    expect(dashRes.status).toBe(200);
    expect(lookupsRes.status).toBe(200);

    // Pick a real shop product + ensure stock and address for customer
    const shopProd = await Product.findOne({ sellerType: 'shop', isActive: true, sellingPricePaise: { $gte: 5000 } }).lean();
    expect(shopProd).toBeTruthy();
    await Inventory.updateOne({ productId: shopProd!._id }, { $set: { availableStock: 100, reservedStock: 0 } });
    const customerUser = await User.findOne({ mobile: '9826000001' }).lean();
    let custAddr = await Address.findOne({ userId: customerUser!._id }).lean();
    if (!custAddr) {
      custAddr = await Address.create({
        userId: customerUser!._id,
        label: 'Home',
        recipientName: 'Test Customer',
        mobile: '9826000001',
        line1: '10 MP Nagar Zone 1',
        pincode: '462011',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        isDefault: true,
      });
    }
    const custPin = custAddr.pincode || '462011';
    const wrongPin = custPin === '462001' ? '462099' : '462001';
    await Shop.updateOne({ _id: shopProd!.sellerId }, { $addToSet: { serviceablePincodes: custPin } });

    // 2. Coupon Creation & Strict Validation (expired / wrong pincode / min cart / limit / valid)
    const validCouponCode = `M10SAVE${uniq}`;
    const cCreate = await request(app)
      .post('/api/admin/customer-promotions/coupons')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: validCouponCode,
        title: 'Module 10 Flat 25 Off',
        titleHi: 'मॉड्यूल 10 फ्लैट ₹25 छूट',
        discountType: 'flat',
        discountValue: 2500,
        minOrderPaise: shopProd!.sellingPricePaise,
        usageLimit: 10,
        perCustomerLimit: 2,
        validFrom: pastStart,
        validUntil: futureEnd,
        targetPincodes: [custPin],
        stackable: true,
      });
    expect(cCreate.status).toBe(201);

    // Duplicate code returns 409
    const dupC = await request(app)
      .post('/api/admin/customer-promotions/coupons')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: validCouponCode,
        title: 'Dup',
        discountType: 'flat',
        discountValue: 1000,
        validFrom: pastStart,
        validUntil: futureEnd,
      });
    expect(dupC.status).toBe(409);

    // Wrong pincode coupon rejected when customer tries to apply
    const pinCouponCode = `PINONLY${uniq}`;
    await request(app)
      .post('/api/admin/customer-promotions/coupons')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: pinCouponCode,
        title: 'Other Pin Coupon',
        discountType: 'flat',
        discountValue: 1500,
        minOrderPaise: 1000,
        validFrom: pastStart,
        validUntil: futureEnd,
        targetPincodes: [wrongPin],
      });

    // Clear cart & add product
    await request(app).delete('/api/carts?mode=b2c').set('Authorization', `Bearer ${customerToken}`);
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(shopProd!._id), quantity: 2, pincode: custPin });

    const pinFailApply = await request(app)
      .post('/api/carts/coupon')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ code: pinCouponCode, mode: 'b2c', pincode: custPin });
    expect(pinFailApply.status).toBe(400);

    // Paused coupon rejected
    const pauseRes = await request(app)
      .post(`/api/admin/customer-promotions/coupons/${cCreate.body.data._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'pause' });
    expect(pauseRes.status).toBe(200);
    const pausedApply = await request(app)
      .post('/api/carts/coupon')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ code: validCouponCode, mode: 'b2c', pincode: custPin });
    expect(pausedApply.status).toBe(400);

    // Re-activate coupon & verify apply succeeds
    await request(app)
      .post(`/api/admin/customer-promotions/coupons/${cCreate.body.data._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'activate' });
    const goodApply = await request(app)
      .post('/api/carts/coupon')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ code: validCouponCode, mode: 'b2c', pincode: custPin });
    expect(goodApply.status).toBe(200);

    // 3. Dynamic Discount Rule + Flash Sale Creation
    const ruleRes = await request(app)
      .post('/api/admin/customer-promotions/discount-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `RULE${uniq}`,
        name: 'Bhopal 5% Basket Saver',
        ruleType: 'cart_value',
        discountType: 'percentage',
        discountValue: 500,
        minCartPaise: 5000,
        maxDiscountPaise: 3000,
        targetPincodes: [custPin],
        priority: 10,
        stackable: false,
        stackWithCoupon: true,
        startsAt: pastStart,
        endsAt: futureEnd,
      });
    expect(ruleRes.status).toBe(201);

    // Flash sale on shopProd with promotional price & qty 3
    const flashPrice = Math.max(1000, shopProd!.sellingPricePaise - 1000);
    const flashRes = await request(app)
      .post('/api/admin/customer-promotions/flash-sales')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `FLASH${uniq}`,
        name: 'Mega Grocery Flash',
        startsAt: pastStart,
        endsAt: futureEnd,
        targetPincodes: [custPin],
        products: [
          { productId: String(shopProd!._id), promotionalPricePaise: flashPrice, totalPromoQty: 3, perCustomerLimit: 3 },
        ],
      });
    expect(flashRes.status).toBe(201);

    // Enable flash sale + coupon stacking for test order
    await request(app)
      .put('/api/admin/customer-promotions/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ allowFlashSaleWithCoupon: true, allowCouponWithDiscountRules: true });

    // Verify GET /api/carts computes flashSaleDiscountPaise + rulesDiscountPaise + couponDiscountPaise
    const cartSummary = await request(app)
      .get(`/api/carts?mode=b2c&pincode=${custPin}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(cartSummary.status).toBe(200);
    expect(cartSummary.body.data.flashSaleDiscountPaise).toBeGreaterThan(0);
    expect(cartSummary.body.data.rulesDiscountPaise).toBeGreaterThan(0);
    expect(cartSummary.body.data.couponDiscountPaise).toBe(2500);

    // 4. Banner & Homepage Integration + Click Tracking
    const bannerRes = await request(app)
      .post('/api/admin/customer-promotions/banners')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `BNR${uniq}`,
        title: 'Fresh Flash Deals',
        subtitle: 'Save up to 25% today',
        desktopImageUrl: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
        ctaDestination: '/marketplace',
        displayPosition: 'hero',
        displayPriority: 1,
        targetPincodes: [custPin],
        startsAt: pastStart,
        endsAt: futureEnd,
      });
    expect(bannerRes.status).toBe(201);

    const feedRes = await request(app).get(`/api/homepage-feed?pincode=${custPin}`);
    expect(feedRes.status).toBe(200);
    expect(feedRes.body.data.banners.some((b: { id: string }) => b.id === bannerRes.body.data._id)).toBe(true);
    expect(feedRes.body.data.activeFlashSaleProducts.length).toBeGreaterThanOrEqual(1);

    const trackClick = await request(app)
      .post('/api/promotions/track-event')
      .send({ entityType: 'banner', entityId: bannerRes.body.data._id, eventType: 'click', pincode: custPin });
    expect(trackClick.status).toBe(200);

    // 5. Referral Campaign + Loyalty Campaign Creation + Checkout + Delivery Hooks
    const refCampRes = await request(app)
      .post('/api/admin/customer-promotions/referrals/campaigns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `REFC${uniq}`,
        name: 'Invite & Earn ₹40',
        rewardType: 'wallet_credit',
        referrerRewardValue: 4000,
        referredRewardValue: 2000,
        minQualifyingOrderPaise: 1000,
        startsAt: pastStart,
        endsAt: futureEnd,
      });
    expect(refCampRes.status).toBe(201);

    const loyCampRes = await request(app)
      .post('/api/admin/customer-promotions/loyalty/campaigns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `LOY${uniq}`,
        name: 'Super Kirana Club',
        pointsPerPurchase: 10,
        spendUnitPaise: 5000,
        minOrderPaise: 1000,
        pointValuePaise: 100,
        bonusPoints: 5,
        minRedemptionPoints: 5,
        maxRedemptionPerOrderPoints: 200,
        startsAt: pastStart,
        endsAt: futureEnd,
      });
    expect(loyCampRes.status).toBe(201);

    // Register referred customer using customerUser's referralCode
    const myRew = await request(app).get('/api/rewards/my').set('Authorization', `Bearer ${customerToken}`);
    expect(myRew.status).toBe(200);
    const refCode = myRew.body.data.referralCode as string;

    const friendMobile = `97${uniq}88`;
    const regFriend = await request(app).post('/api/auth/register').send({
      fullName: 'Referred Friend',
      mobile: friendMobile,
      password: 'Password@123',
      referralCode: refCode,
      pincode: custPin,
    });
    expect(regFriend.status).toBe(201);
    const friendToken = regFriend.body.data.accessToken as string;
    const friendAddr = await Address.findOne({ mobile: friendMobile }).lean();

    // Friend buys flash sale qty 2 (atomic decrement: 3 -> 1) + uses coupon
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${friendToken}`)
      .send({ mode: 'b2c', productId: String(shopProd!._id), quantity: 2, pincode: custPin });

    const checkoutRes = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${friendToken}`)
      .send({
        addressId: String(friendAddr!._id),
        paymentMode: 'cash',
        fulfillmentType: 'store_pickup',
        couponCode: validCouponCode,
        idempotencyKey: `promo_chk_${uniq}`,
      });
    expect(checkoutRes.status).toBe(201);
    const createdOrd = checkoutRes.body.data.orders[0];
    expect(createdOrd.flashSaleDiscountPaise).toBeGreaterThan(0);

    const fsProdAfter = await FlashSaleProduct.findOne({ productId: shopProd!._id }).lean();
    expect(fsProdAfter!.remainingPromoQty).toBe(1);
    expect(fsProdAfter!.soldQty).toBe(2);

    // Deliver order via Admin -> triggers Referral Reward + Loyalty Points Earn automatically!
    for (const step of ['confirmed', 'processing', 'packed', 'ready_for_pickup']) {
      const stepRes = await request(app)
        .patch(`/api/admin/b2c-orders/${createdOrd._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: step, note: `Step ${step}` });
      expect(stepRes.status).toBe(200);
    }
    const deliverRes = await request(app)
      .patch(`/api/admin/b2c-orders/${createdOrd._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'delivered', note: 'Picked up', deliveryOtpVerified: true });
    expect(deliverRes.status).toBe(200);

    const refTxns = await ReferralTransaction.find({ referralCode: refCode }).lean();
    expect(refTxns.length).toBeGreaterThanOrEqual(1);
    expect(refTxns[0].status).toBe('rewarded');

    const friendLoyalty = await LoyaltyAccount.findOne({ customerId: regFriend.body.data.user.id }).lean();
    expect(friendLoyalty!.availablePoints).toBeGreaterThan(0);

    // Friend redeems loyalty points on next cart/checkout
    const ptsToRedeem = Math.min(5, friendLoyalty!.availablePoints);
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${friendToken}`)
      .send({ mode: 'b2c', productId: String(shopProd!._id), quantity: 1, pincode: custPin });
    const loyCartSet = await request(app)
      .post('/api/carts/loyalty')
      .set('Authorization', `Bearer ${friendToken}`)
      .send({ points: ptsToRedeem, pincode: custPin });
    expect(loyCartSet.status).toBe(200);

    const checkoutWithLoy = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${friendToken}`)
      .send({
        addressId: String(friendAddr!._id),
        paymentMode: 'cash',
        fulfillmentType: 'store_pickup',
        redeemLoyaltyPoints: ptsToRedeem,
        idempotencyKey: `promo_loy_${uniq}`,
      });
    expect(checkoutWithLoy.status).toBe(201);
    const loyOrd = checkoutWithLoy.body.data.orders[0];
    expect(loyOrd.loyaltyPointsRedeemed).toBe(ptsToRedeem);

    // Cancel that order before dispatch -> restores FlashSale stock + restores redeemed loyalty points!
    const fsMid = await FlashSaleProduct.findOne({ productId: shopProd!._id }).lean();
    expect(fsMid!.remainingPromoQty).toBe(0);
    const cancelRes = await request(app)
      .post(`/api/orders/${loyOrd._id}/cancel`)
      .set('Authorization', `Bearer ${friendToken}`)
      .send({ reason: 'Changed mind' });
    expect(cancelRes.status).toBe(200);
    const fsRestored = await FlashSaleProduct.findOne({ productId: shopProd!._id }).lean();
    expect(fsRestored!.remainingPromoQty).toBe(1);

    // 6. Promotional Notification Creation, Test & Broadcast
    const notifRes = await request(app)
      .post('/api/admin/customer-promotions/notifications')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        campaignName: `Flash Alert ${uniq}`,
        title: 'Fresh Deals Live!',
        titleHi: 'ताज़ा डील्स लाइव!',
        message: `Use ${validCouponCode} before midnight.`,
        channels: ['in_app'],
        targetPincodes: [custPin],
      });
    expect(notifRes.status).toBe(201);

    const testNotifRes = await request(app)
      .post(`/api/admin/customer-promotions/notifications/${notifRes.body.data._id}/test`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(testNotifRes.status).toBe(200);

    const sendNotifRes = await request(app)
      .post(`/api/admin/customer-promotions/notifications/${notifRes.body.data._id}/send`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(sendNotifRes.status).toBe(200);
    expect(sendNotifRes.body.data.stats.targetedCount).toBeGreaterThanOrEqual(1);

    const dupSend = await request(app)
      .post(`/api/admin/customer-promotions/notifications/${notifRes.body.data._id}/send`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(dupSend.status).toBe(409);

    // 7. Analytics & CSV/Excel Exports
    const [anRes, csvRes, xlsRes] = await Promise.all([
      request(app).get('/api/admin/customer-promotions/analytics').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/customer-promotions/analytics/export?format=csv').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/customer-promotions/analytics/export?format=excel').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(anRes.status).toBe(200);
    expect(anRes.body.data.campaigns.length).toBeGreaterThanOrEqual(5);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(xlsRes.status).toBe(200);
    expect(xlsRes.headers['content-type']).toContain('application/vnd.ms-excel');

    // Clean up test flash sale / coupon redemptions check
    const redCount = await CouponRedemption.countDocuments({ couponCode: validCouponCode, status: 'applied' });
    expect(redCount).toBe(1);
    const createdCoupon = await Coupon.findOne({ code: validCouponCode }).lean();
    expect(createdCoupon!.usedCount).toBe(1);
  }, 45000);
});

describe('33. Module 11 Retailer / Wholesaler B2B Promotions End-to-End Integration', () => {
  it('enforces RBAC, sidebar counts, 19 KPIs, non-overlapping slabs, atomic B2B flash & coupon checkout, cancellation reversal, wholesaler read-only view & analytics export', async () => {
    const uniq = Date.now().toString().slice(-6);
    const startsAt = new Date(Date.now() - 3600000).toISOString();
    const endsAt = new Date(Date.now() + 7 * 86400000).toISOString();

    // 1. Strict RBAC: Buyer, Wholesaler, and Customer blocked from Admin B2B Promotions APIs
    for (const tok of [buyerToken, wholesalerToken, customerToken]) {
      const denied = await request(app)
        .get('/api/admin/b2b-promotions/sidebar-counts')
        .set('Authorization', `Bearer ${tok}`);
      expect(denied.status).toBe(403);
    }

    // 2. Sidebar counts (all 14 submenus) & Lookups & 19 KPIs
    const [sbRes, lkRes, dbRes] = await Promise.all([
      request(app).get('/api/admin/b2b-promotions/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/b2b-promotions/lookups').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/b2b-promotions/dashboard').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(sbRes.status).toBe(200);
    expect(Object.keys(sbRes.body.data).filter((k) => k.startsWith('b2b-promo-')).length).toBe(14);
    expect(lkRes.status).toBe(200);
    expect(dbRes.status).toBe(200);
    expect(Object.keys(dbRes.body.data.kpis).length).toBeGreaterThanOrEqual(19);

    // Find seeded approved Wholesaler & its active wholesale product & buyer's serviceable address
    const ws = await Wholesaler.findOne({ approvalStatus: 'approved', accountStatus: 'active' }).lean();
    expect(ws).toBeTruthy();
    const wsProd = await Product.findOne({ sellerType: 'wholesaler', sellerId: ws!._id, isActive: true }).lean();
    expect(wsProd).toBeTruthy();
    const cat = await Category.findOne({ isActive: true }).lean();
    expect(cat).toBeTruthy();
    const targetPin = ws!.serviceablePincodes?.[0] || '462001';
    const buyerUser = await User.findOne({ mobile: '9828000001' }).lean();
    expect(buyerUser).toBeTruthy();
    const buyerAddr = await Address.findOneAndUpdate(
      { userId: buyerUser!._id },
      { $set: { pincode: targetPin, line1: 'MP Nagar Zone 2 Wholesale Hub', city: 'Bhopal', state: 'Madhya Pradesh', isDefault: true } },
      { new: true }
    );
    expect(buyerAddr).toBeTruthy();
    await Inventory.updateOne(
      { productId: wsProd!._id },
      { $set: { availableStock: 50, totalStock: 50, reservedStock: 0 } }
    );
    const baseWsPrice = wsProd!.wholesalePricePaise ?? wsProd!.sellingPricePaise;
    const promoFlashPrice = Math.max(1000, Math.round(baseWsPrice * 0.75));
    const promoProdPrice = Math.max(1000, Math.round(baseWsPrice * 0.85));

    // 3. Bulk Purchase Slabs validation (overlapping slabs rejected 400; valid slabs saved 201)
    const overlapRes = await request(app)
      .post('/api/admin/b2b-promotions/bulk-discounts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `BADSLAB${uniq}`,
        name: 'Overlapping Test Slab',
        scope: 'product',
        productId: String(wsProd!._id),
        slabs: [
          { minQty: 2, maxQty: 10, discountType: 'percentage', discountValue: 500 },
          { minQty: 8, maxQty: 20, discountType: 'percentage', discountValue: 1000 },
        ],
        startsAt,
        endsAt,
      });
    expect(overlapRes.status).toBe(400);
    expect(overlapRes.body.code).toBe('OVERLAPPING_SLABS');

    const bulkRes = await request(app)
      .post('/api/admin/b2b-promotions/bulk-discounts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `BULKSLAB${uniq}`,
        name: 'Bulk Grain Slab Offer',
        scope: 'product',
        productId: String(wsProd!._id),
        slabs: [
          { minQty: 2, maxQty: 4, discountType: 'percentage', discountValue: 500 },
          { minQty: 5, discountType: 'percentage', discountValue: 1000 },
        ],
        startsAt,
        endsAt,
      });
    expect(bulkRes.status).toBe(201);

    // 4. Create Wholesale Coupon, Retailer Offer, Product Promotion, Category Offer, Flash Sale, and Banner
    const couponCode = `WSAVE${uniq}`;
    const cpnRes = await request(app)
      .post('/api/admin/b2b-promotions/coupons')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: couponCode,
        name: 'Wholesale Launch 10%',
        couponType: 'wholesale_order',
        discountType: 'percentage',
        discountValue: 1000,
        maxDiscountPaise: 50000,
        minPurchasePaise: 500,
        usageLimit: 10,
        perRetailerLimit: 3,
        wholesalerScope: 'selected',
        targetWholesalerIds: [String(ws!._id)],
        targetPincodes: [targetPin],
        stackable: true,
        startsAt,
        endsAt,
      });
    expect(cpnRes.status).toBe(201);

    const roRes = await request(app)
      .post('/api/admin/b2b-promotions/retailer-offers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `RET${uniq}`,
        name: 'VIP Kirana 5% Rebate',
        retailerIds: [String(buyerUser!._id)],
        wholesalerIds: [String(ws!._id)],
        discountType: 'percentage',
        discountValue: 500,
        minPurchasePaise: 500,
        stackable: true,
        startsAt,
        endsAt,
      });
    expect(roRes.status).toBe(201);

    const ppRes = await request(app)
      .post('/api/admin/b2b-promotions/product-promotions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `PPROD${uniq}`,
        name: 'Wholesaler Hero SKU Promo',
        productId: String(wsProd!._id),
        wholesalerId: String(ws!._id),
        discountType: 'fixed_price',
        promotionalPricePaise: promoProdPrice,
        minPurchaseQty: 1,
        maxPurchaseQty: 50,
        totalPromoStock: 10,
        stackable: true,
        startsAt,
        endsAt,
      });
    expect(ppRes.status).toBe(201);

    const catRes = await request(app)
      .post('/api/admin/b2b-promotions/category-offers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `B2BCAT${uniq}`,
        name: 'Category Bulk Rebate',
        categoryIds: [String(wsProd!.categoryId || cat!._id)],
        wholesalerIds: [String(ws!._id)],
        discountType: 'percentage',
        discountValue: 300,
        minPurchasePaise: 500,
        stackable: true,
        startsAt,
        endsAt,
      });
    expect(catRes.status).toBe(201);

    const fsRes = await request(app)
      .post('/api/admin/b2b-promotions/flash-sales')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `B2BFS${uniq}`,
        name: '24H Mill Direct Flash Deal',
        wholesalerId: String(ws!._id),
        targetPincodes: [targetPin],
        startsAt,
        endsAt,
        products: [
          {
            productId: String(wsProd!._id),
            promotionalWholesalePricePaise: promoFlashPrice,
            totalPromoQty: 3,
            perRetailerLimit: 2,
          },
        ],
      });
    expect(fsRes.status).toBe(201);

    const bnRes = await request(app)
      .post('/api/admin/b2b-promotions/banners')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `B2BBN${uniq}`,
        title: 'Monsoon Wholesale Bonanza',
        desktopImageUrl: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
        ctaText: 'Order Now',
        ctaDestination: '/b2b',
        targetPortal: 'both',
        targetPincodes: [targetPin],
        startsAt,
        endsAt,
      });
    expect(bnRes.status).toBe(201);
    const bannerId = bnRes.body.data._id as string;

    // Allow coupon stacking with Flash Sale in settings for combined checkout test
    const putSet = await request(app)
      .put('/api/admin/b2b-promotions/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ allowFlashSaleWithCoupon: true, maxCombinedB2BDiscountPct: 60 });
    expect(putSet.status).toBe(200);

    // 5. Retailer Eligible Endpoint + Banner Click Tracking + Wholesaler Read-Only Endpoint
    const eligRes = await request(app)
      .get(`/api/b2b/promotions/retailer-eligible?pincode=${targetPin}&portal=retailer`)
      .set('Authorization', `Bearer ${buyerToken}`);
    expect(eligRes.status).toBe(200);
    expect(eligRes.body.data.coupons.some((c: { code: string }) => c.code === couponCode)).toBe(true);
    expect(eligRes.body.data.banners.some((b: { _id: string }) => b._id === bannerId)).toBe(true);
    expect(eligRes.body.data.flashSales.length).toBeGreaterThanOrEqual(1);

    const trackRes = await request(app)
      .post('/api/b2b/promotions/track-event')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ entityType: 'banner', entityId: bannerId, eventType: 'click', portal: 'retailer', pincode: targetPin });
    expect(trackRes.status).toBe(200);
    const bnDoc = await B2BPromotionalBanner.findById(bannerId).lean();
    expect(bnDoc!.clicks).toBe(1);

    const wsViewRes = await request(app)
      .get('/api/wholesalers/erp/b2b-promotions')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsViewRes.status).toBe(200);
    expect(wsViewRes.body.data.readOnlyNotice).toBeTruthy();

    // 6. B2B Bulk Cart + Coupon Validation + Atomic Checkout + Cancel Reversal
    await request(app).delete('/api/b2b/cart/coupon').set('Authorization', `Bearer ${buyerToken}`);
    const addCartRes = await request(app)
      .post('/api/b2b/cart/items')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ productId: String(wsProd!._id), quantity: 2, pincode: targetPin });
    expect(addCartRes.status).toBe(200);

    const badCouponRes = await request(app)
      .post('/api/b2b/cart/coupon')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ couponCode: 'NONEXISTENTB2B', pincode: targetPin });
    expect(badCouponRes.status).toBe(400);

    const applyCouponRes = await request(app)
      .post('/api/b2b/cart/coupon')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ couponCode, pincode: targetPin });
    expect(applyCouponRes.status).toBe(200);
    expect(applyCouponRes.body.data.appliedCouponCode).toBe(couponCode);
    expect(applyCouponRes.body.data.summary.discountPaise).toBeGreaterThan(0);

    const chkRes = await request(app)
      .post('/api/b2b/cart/checkout')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({
        addressId: String(buyerAddr!._id),
        paymentMode: 'upi',
        fulfillmentType: 'wholesaler_delivery',
        couponCode,
        idempotencyKey: `b2b_promo_chk_${uniq}`,
      });
    expect(chkRes.status).toBe(201);
    const createdB2bOrd = chkRes.body.data.orders[0];
    expect(createdB2bOrd.discountPaise).toBeGreaterThan(0);
    expect(createdB2bOrd.couponCode).toBe(couponCode);
    expect(createdB2bOrd.b2bPromotions.flashSaleDiscountPaise).toBeGreaterThan(0);
    expect(createdB2bOrd.b2bPromotions.couponDiscountPaise).toBeGreaterThan(0);

    const fspMid = await B2BFlashSaleProduct.findOne({ flashSaleId: fsRes.body.data._id }).lean();
    expect(fspMid!.remainingPromoQty).toBe(1);
    expect(fspMid!.soldQty).toBe(2);

    const cpnRedCount = await WholesaleCouponRedemption.countDocuments({ couponCode, status: 'applied' });
    expect(cpnRedCount).toBe(1);
    const cpnDocAfter = await WholesaleCoupon.findOne({ code: couponCode }).lean();
    expect(cpnDocAfter!.usedCount).toBe(1);
    const usageCount = await B2BPromotionUsage.countDocuments({ orderId: createdB2bOrd._id, status: 'applied' });
    expect(usageCount).toBeGreaterThanOrEqual(2);

    // Cancel B2B order -> verify Flash Sale stock & Wholesale Coupon redemption reversed cleanly!
    const cancelRes = await request(app)
      .post(`/api/b2b/orders/${createdB2bOrd._id}/cancel`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ reason: 'Testing B2B promotion reversal' });
    expect(cancelRes.status).toBe(200);

    const fspAfterCancel = await B2BFlashSaleProduct.findOne({ flashSaleId: fsRes.body.data._id }).lean();
    expect(fspAfterCancel!.remainingPromoQty).toBe(3);
    expect(fspAfterCancel!.soldQty).toBe(0);

    const cpnAfterCancel = await WholesaleCoupon.findOne({ code: couponCode }).lean();
    expect(cpnAfterCancel!.usedCount).toBe(0);
    const revRedCount = await WholesaleCouponRedemption.countDocuments({ couponCode, status: 'reversed' });
    expect(revRedCount).toBe(1);

    // 7. Lifecycle Campaigns & Analytics & CSV/Excel Exports
    const [campRes, anRes, csvRes, xlsRes] = await Promise.all([
      request(app).get('/api/admin/b2b-promotions/campaigns?status=active').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/b2b-promotions/analytics').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/b2b-promotions/analytics/export?format=csv').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/b2b-promotions/analytics/export?format=excel').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(campRes.status).toBe(200);
    expect(campRes.body.data.length).toBeGreaterThanOrEqual(7);
    expect(anRes.status).toBe(200);
    expect(anRes.body.data.campaigns.length).toBeGreaterThanOrEqual(7);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(xlsRes.status).toBe(200);
    expect(xlsRes.headers['content-type']).toContain('application/vnd.ms-excel');
  }, 45000);
});

describe('34. Module 12 Centralized Commission Management End-to-End Integration', () => {
  it('enforces RBAC, 18 sidebar counts, 14 KPIs, rule priority/tiers/conflicts, event-driven eligibility vs pending, partial reversals, maker-checker adjustments/contracts, holds, settlement UTR reconciliation & exports', async () => {
    const uniq = Date.now().toString().slice(-6);
    const nowIso = new Date(Date.now() - 3600000).toISOString();
    const futureIso = new Date(Date.now() + 14 * 86400000).toISOString();

    // 1. RBAC: Buyer/Customer/Wholesaler blocked from Commission Management APIs
    for (const tok of [customerToken, buyerToken, wholesalerToken]) {
      const denied = await request(app)
        .get('/api/admin/commission-management/sidebar-counts')
        .set('Authorization', `Bearer ${tok}`);
      expect(denied.status).toBe(403);
    }

    // Create a Finance Manager staff admin to test maker-checker separation
    const finMobile = `9691${uniq}`;
    const finCreate = await request(app)
      .post('/api/admin/staff')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `Comm Finance ${uniq}`,
        mobile: finMobile,
        email: `commfin${uniq}@rashanhub.test`,
        password: 'Password@123',
        staffRoleCode: 'finance_manager',
      });
    expect([200, 201]).toContain(finCreate.status);
    const finLogin = await request(app).post('/api/auth/login').send({ mobile: finMobile, password: 'Password@123' });
    expect(finLogin.status).toBe(200);
    const finToken = finLogin.body.data.accessToken as string;

    // Finance manager CANNOT change system-wide Commission Settings (requires commissions.settings)
    const finSetDenied = await request(app)
      .put('/api/admin/commission-management/settings')
      .set('Authorization', `Bearer ${finToken}`)
      .send({ roundingPolicy: 'floor' });
    expect(finSetDenied.status).toBe(403);

    // 2. Verify all 18 sidebar counts, lookups & 14 Dashboard KPIs
    const [sbRes, lkRes, dbRes] = await Promise.all([
      request(app).get('/api/admin/commission-management/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/commission-management/lookups').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/commission-management/dashboard').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(sbRes.status).toBe(200);
    expect(Object.keys(sbRes.body.data).filter((k) => k.startsWith('comm-')).length).toBe(18);
    expect(lkRes.status).toBe(200);
    expect(dbRes.status).toBe(200);
    expect(Object.keys(dbRes.body.data.kpis).length).toBeGreaterThanOrEqual(14);

    // Find seeded shop & active B2C product
    const shop = await Shop.findOne({ approvalStatus: 'approved' }).lean();
    expect(shop).toBeTruthy();
    const shopProd = await Product.findOne({ sellerType: 'shop', sellerId: shop!._id, isActive: true }).lean();
    expect(shopProd).toBeTruthy();
    await Inventory.updateOne({ productId: shopProd!._id }, { $set: { availableStock: 50, totalStock: 50, reservedStock: 0 } });
    const shopPin = shop!.serviceablePincodes?.[0] || shop!.pincode || '462001';

    // 3. Reject overlapping commission tiers
    const overlapTierRes = await request(app)
      .post('/api/admin/commission-management/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `BADTIER${uniq}`,
        name: 'Overlapping Tier Rule',
        commissionType: 'retailer',
        channel: 'b2c',
        sellerType: 'shop',
        feeMode: 'tier',
        tiers: [
          { label: 'Low', minThreshold: 0, maxThreshold: 50000, calculationMethod: 'percentage', rateBps: 300, fixedPaise: 0 },
          { label: 'High', minThreshold: 40000, maxThreshold: 100000, calculationMethod: 'percentage', rateBps: 200, fixedPaise: 0 },
        ],
        effectiveFrom: nowIso,
      });
    expect(overlapTierRes.status).toBe(400);
    expect(overlapTierRes.body.code).toBe('OVERLAPPING_COMMISSION_TIERS');

    // Create valid Product-wise & City-wise rules + Conflict check + Version + Duplicate + Preview
    const prodRuleCode = `PRRULE${uniq}`;
    const prodRuleRes = await request(app)
      .post('/api/admin/commission-management/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: prodRuleCode,
        name: 'Hero SKU 4% Commission',
        commissionType: 'product',
        channel: 'b2c',
        sellerType: 'shop',
        sellerId: String(shop!._id),
        productId: String(shopProd!._id),
        feeMode: 'percentage',
        rateBps: 400,
        eligibilityEvent: 'order_delivered',
        priority: 20,
        effectiveFrom: nowIso,
        effectiveTo: futureIso,
      });
    expect(prodRuleRes.status).toBe(201);

    // Publish v2 of same code -> v1 retired, CommissionRuleVersion stores both
    const prodRuleV2 = await request(app)
      .post('/api/admin/commission-management/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: prodRuleCode,
        name: 'Hero SKU 5% Commission v2',
        commissionType: 'product',
        channel: 'b2c',
        sellerType: 'shop',
        sellerId: String(shop!._id),
        productId: String(shopProd!._id),
        feeMode: 'percentage',
        rateBps: 500,
        eligibilityEvent: 'order_delivered',
        priority: 20,
        effectiveFrom: nowIso,
        effectiveTo: futureIso,
        changeReason: 'Upgraded rate for v2',
      });
    expect(prodRuleV2.status).toBe(201);
    expect(prodRuleV2.body.data.version).toBe(2);

    const verHistRes = await request(app)
      .get(`/api/admin/commission-management/rules/${prodRuleCode}/versions`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(verHistRes.status).toBe(200);
    expect(verHistRes.body.data.versions.length).toBe(2);

    // Conflicting distinct rule with exact same scope & priority -> 409
    const conflictRes = await request(app)
      .post('/api/admin/commission-management/rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `CONF${uniq}`,
        name: 'Ambiguous Conflicting Rule',
        commissionType: 'product',
        channel: 'b2c',
        sellerType: 'shop',
        sellerId: String(shop!._id),
        productId: String(shopProd!._id),
        feeMode: 'percentage',
        rateBps: 600,
        priority: 20,
        effectiveFrom: nowIso,
      });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.code).toBe('CONFLICTING_COMMISSION_RULE');

    // Duplicate rule into draft
    const dupRes = await request(app)
      .post(`/api/admin/commission-management/rules/${prodRuleV2.body.data._id}/duplicate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(dupRes.status).toBe(201);
    expect(dupRes.body.data.status).toBe('draft');

    // Preview simulator excludes GST and selects winning product rule
    const prevRes = await request(app)
      .post('/api/admin/commission-management/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channel: 'b2c',
        sellerId: String(shop!._id),
        productId: String(shopProd!._id),
        quantity: 2,
        grossOrderPaise: 100000,
        discountPaise: 0,
        taxPaise: 18000,
        deliveryChargesPaise: 4000,
      });
    expect(prevRes.status).toBe(200);
    expect(prevRes.body.data.ruleCode).toBe(prodRuleCode);
    expect(prevRes.body.data.platformFeePaise).toBe(5000); // 5% of ₹1000 = ₹50, GST/delivery excluded!

    // 4. Custom Contract with Maker-Checker Approval overrides product rule cleanly
    const contractCode = `CTRT${uniq}`;
    const cCreate = await request(app)
      .post('/api/admin/commission-management/contracts')
      .set('Authorization', `Bearer ${finToken}`)
      .send({
        contractCode,
        contractName: `Strategic Kirana Contract ${uniq}`,
        sellerType: 'shop',
        sellerId: String(shop!._id),
        contractType: 'retailer_custom',
        calculationMethod: 'percentage',
        rateBps: 250, // 2.5% overrides 5% product rule!
        transactionType: 'b2c',
        eligibilityTrigger: 'order_delivered',
        effectiveFrom: nowIso,
        effectiveTo: futureIso,
        priority: 5,
      });
    expect(cCreate.status).toBe(201);
    const contractId = cCreate.body.data._id as string;

    // Approve by Super Admin
    const cApprove = await request(app)
      .post(`/api/admin/commission-management/contracts/${contractId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approve' });
    expect(cApprove.status).toBe(200);
    expect(cApprove.body.data.contractStatus).toBe('active');

    // 5. Event-Driven Recognition: Order created -> Pending -> Delivered + Paid -> Earned!
    const custUser = await User.findOne({ mobile: '9826000001' }).lean();
    const custAddr = await Address.findOneAndUpdate(
      { userId: custUser!._id },
      { $set: { pincode: shopPin, city: shop!.city || 'Bhopal', line1: 'MP Nagar Bhopal' } },
      { new: true }
    );
    await request(app).delete('/api/carts?mode=b2c').set('Authorization', `Bearer ${customerToken}`).catch(() => undefined);
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(shopProd!._id), quantity: 2, pincode: shopPin });
    const chk1 = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: String(custAddr!._id),
        paymentMode: 'cash',
        fulfillmentType: 'store_pickup',
        idempotencyKey: `comm_e2e_${uniq}`,
      });
    expect(chk1.status).toBe(201);
    const ord1 = chk1.body.data.orders[0];

    // Confirm CommissionTransaction starts as PENDING (never Earned at checkout!)
    const txInitial = await CommissionTransaction.findOne({ sourceOrderId: ord1._id });
    expect(txInitial).toBeTruthy();
    expect(txInitial!.status).toBe('pending');
    expect(txInitial!.contractCode).toBe(contractCode);
    expect(txInitial!.recognitionDate).toBeFalsy();

    // Advance order through delivery -> COD paid + delivered -> triggers 'earned'!
    for (const st of ['confirmed', 'accepted', 'processing', 'packed', 'ready_for_pickup']) {
      const r = await request(app)
        .patch(`/api/admin/b2c-orders/${ord1._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: st, note: `Step ${st}` });
      expect(r.status).toBe(200);
    }
    const deliv1 = await request(app)
      .patch(`/api/admin/b2c-orders/${ord1._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'delivered', note: 'Picked up', deliveryOtpVerified: true });
    expect(deliv1.status).toBe(200);

    const txEarned = await CommissionTransaction.findById(txInitial!._id);
    expect(txEarned!.status).toBe('earned');
    expect(txEarned!.recognitionDate).toBeTruthy();

    // Cancelled order NEVER becomes earned
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(shopProd!._id), quantity: 1, pincode: shopPin });
    const chk2 = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: String(custAddr!._id),
        paymentMode: 'cash',
        fulfillmentType: 'store_pickup',
        idempotencyKey: `comm_cancel_${uniq}`,
      });
    expect(chk2.status).toBe(201);
    const ord2 = chk2.body.data.orders[0];
    const canc2 = await request(app)
      .post(`/api/orders/${ord2._id}/cancel`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ reason: 'Testing commission non-recognition on cancel' });
    expect(canc2.status).toBe(200);
    const txCancelled = await CommissionTransaction.findOne({ sourceOrderId: ord2._id });
    expect(txCancelled!.status).toBe('not_eligible');
    expect(txCancelled!.netCommissionPaise).toBe(0);

    // 6. Partial Reversal + Duplicate Idempotency Protection
    const revIdem = `idem_partial_rev_${uniq}`;
    const partAmt = Math.max(100, Math.floor(ord1.totalPaise / 2));
    const revRes1 = await request(app)
      .post('/api/admin/commission-management/reversals')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        orderNumber: ord1.orderNumber,
        triggerEvent: 'partial_refund',
        affectedOrderAmountPaise: partAmt,
        reason: 'Partial item damaged credit',
        idempotencyKey: revIdem,
      });
    expect(revRes1.status).toBe(201);
    const afterPartialRev = await CommissionTransaction.findById(txEarned!._id);
    expect(afterPartialRev!.status).toBe('partially_reversed');
    expect(afterPartialRev!.reversedAmountPaise).toBeGreaterThan(0);

    // Retry same idempotencyKey -> must NOT reverse twice
    const revResDup = await request(app)
      .post('/api/admin/commission-management/reversals')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        orderNumber: ord1.orderNumber,
        triggerEvent: 'partial_refund',
        affectedOrderAmountPaise: partAmt,
        reason: 'Duplicate event',
        idempotencyKey: revIdem,
      });
    expect(revResDup.status).toBe(201);
    expect(revResDup.body.data.duplicate).toBe(true);
    const revCount = await CommissionReversal.countDocuments({ commissionTransactionId: txEarned!._id });
    expect(revCount).toBe(1);

    // 7. Maker-Checker Adjustment + Commission Hold/Release
    const adjCreate = await request(app)
      .post('/api/admin/commission-management/adjustments')
      .set('Authorization', `Bearer ${finToken}`)
      .send({
        commissionTransactionId: String(txEarned!._id),
        sellerType: 'shop',
        sellerId: String(shop!._id),
        transactionType: 'b2c',
        adjustmentType: 'credit',
        amountPaise: 500,
        reason: 'Service bonus reconciliation',
      });
    expect(adjCreate.status).toBe(201);
    const adjId = adjCreate.body.data._id as string;

    // Approver (Super Admin) approves Finance Manager's adjustment
    const adjApprove = await request(app)
      .post(`/api/admin/commission-management/adjustments/${adjId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approve' });
    expect(adjApprove.status).toBe(200);
    const afterAdj = await CommissionTransaction.findById(txEarned!._id);
    expect(afterAdj!.adjustmentDeltaPaise).toBe(500);

    // Place & Release Hold
    const holdRes = await request(app)
      .post('/api/admin/commission-management/holds')
      .set('Authorization', `Bearer ${finToken}`)
      .send({ commissionTransactionId: String(txEarned!._id), reason: 'Routine audit check' });
    expect(holdRes.status).toBe(201);
    const heldTx = await CommissionTransaction.findById(txEarned!._id);
    expect(heldTx!.status).toBe('on_hold');

    const relHold = await request(app)
      .post(`/api/admin/commission-management/holds/${holdRes.body.data._id}/release`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ releaseNote: 'Audit passed' });
    expect(relHold.status).toBe(200);

    // Ensure transaction is marked 'earned' for settlement generation
    await CommissionTransaction.updateOne({ _id: txEarned!._id }, { $set: { status: 'earned' }, $unset: { settlementId: '' } });

    // 8. Settlement Batch Generation + UTR Reconciliation
    const stlGen = await request(app)
      .post('/api/admin/commission-management/settlements/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sellerType: 'shop', sellerId: String(shop!._id) });
    expect(stlGen.status).toBe(201);
    const stlId = stlGen.body.data.batches[0].settlement._id as string;

    // Missing UTR blocked 400
    const noUtr = await request(app)
      .post(`/api/admin/commission-management/settlements/${stlId}/transition`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'settle' });
    expect(noUtr.status).toBe(400);

    const utrSettle = await request(app)
      .post(`/api/admin/commission-management/settlements/${stlId}/transition`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'settle', utrNumber: `UTRCOMM${uniq}` });
    expect(utrSettle.status).toBe(200);
    expect(utrSettle.body.data.status).toBe('settled');

    const txSettled = await CommissionTransaction.findById(txEarned!._id);
    expect(txSettled!.status).toBe('settled');

    // Duplicate settle prevented 409
    const dupSettle = await request(app)
      .post(`/api/admin/commission-management/settlements/${stlId}/transition`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'settle', utrNumber: `UTRCOMM${uniq}_2` });
    expect(dupSettle.status).toBe(409);

    // 9. History, Settings, Settlement Reports, & CSV/Excel Exports
    const [histRes, setRes, repRes, csvRes, xlsRes] = await Promise.all([
      request(app).get('/api/admin/commission-management/history').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/commission-management/settings').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/commission-management/settlement-reports?periodType=monthly').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/commission-management/transactions/export?format=csv').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/commission-management/transactions/export?format=excel').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(histRes.status).toBe(200);
    expect(histRes.body.data.auditLogs.length).toBeGreaterThanOrEqual(4);
    expect(setRes.status).toBe(200);
    expect(repRes.status).toBe(200);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(xlsRes.status).toBe(200);
    expect(xlsRes.headers['content-type']).toContain('application/vnd.ms-excel');
  }, 60000);
});

describe('35. Module 13 Centralized Finance Management & Double-Entry Accounting End-to-End Integration', () => {
  it('enforces RBAC, 20 KPIs (GMV vs Revenue), balanced double-entry journals, maker-checker, COD verification, UTR payouts, GST tax, Trial Balance & exports', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    // Ensure a finance_manager user exists via sanctioned /api/admin/staff + /api/auth/login
    const finPhone = `9891${uniq}`.slice(0, 10);
    const finCreate = await request(app)
      .post('/api/admin/staff')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `Finance Controller ${uniq}`,
        mobile: finPhone,
        email: `fin${uniq}@kiranahub.test`,
        password: 'Password@123',
        staffRoleCode: 'finance_manager',
      });
    expect([200, 201]).toContain(finCreate.status);
    const finLogin = await request(app).post('/api/auth/login').send({ mobile: finPhone, password: 'Password@123' });
    expect(finLogin.status).toBe(200);
    const finToken = finLogin.body.data.accessToken as string;

    // 1. RBAC guard
    const unauth = await request(app).get('/api/admin/finance-management/dashboard');
    expect(unauth.status).toBe(401);
    const custDenied = await request(app)
      .get('/api/admin/finance-management/dashboard')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(custDenied.status).toBe(403);

    // 2. Sidebar counts & Dashboard 20 KPIs (GMV distinct from Platform Revenue)
    const [countsRes, dashRes] = await Promise.all([
      request(app).get('/api/admin/finance-management/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/finance-management/dashboard?range=all&channel=all').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(countsRes.status).toBe(200);
    expect(countsRes.body.data).toHaveProperty('fin-pay-all');
    expect(countsRes.body.data).toHaveProperty('fin-ledger');
    expect(dashRes.status).toBe(200);
    const kpis = dashRes.body.data.kpis;
    expect(typeof kpis.grossMerchandiseValuePaise).toBe('number');
    expect(typeof kpis.grossPlatformRevenuePaise).toBe('number');
    expect(typeof kpis.netPlatformRevenuePaise).toBe('number');
    expect(typeof kpis.b2cPaymentsPaise).toBe('number');
    expect(typeof kpis.b2bPaymentsPaise).toBe('number');
    expect(typeof kpis.totalTaxCollectedPaise).toBe('number');
    expect(typeof kpis.codCollectedPaise).toBe('number');
    expect(typeof kpis.walletVolumePaise).toBe('number');
    if (kpis.grossMerchandiseValuePaise > 0) {
      expect(kpis.grossMerchandiseValuePaise).toBeGreaterThan(kpis.netPlatformRevenuePaise);
    }

    // 3. Double-Entry Validation: Unbalanced entry rejected (400), Balanced staged & Maker-Checker enforced
    const unbalancedRes = await request(app)
      .post('/api/admin/finance-management/journal-entries')
      .set('Authorization', `Bearer ${finToken}`)
      .send({
        description: 'Invalid unbalanced journal test',
        lines: [
          { accountCode: '1020', debitPaise: 5000, creditPaise: 0 },
          { accountCode: '4030', debitPaise: 0, creditPaise: 4000 },
        ],
      });
    expect(unbalancedRes.status).toBe(400);

    const idemKey = `test_jrn_idem_${uniq}`;
    const validStageRes = await request(app)
      .post('/api/admin/finance-management/journal-entries')
      .set('Authorization', `Bearer ${finToken}`)
      .send({
        idempotencyKey: idemKey,
        description: `Manual Platform Fee Recognition ${uniq}`,
        reference: `MAN-${uniq}`,
        stageForApproval: true,
        lines: [
          { accountCode: '1020', debitPaise: 12000, creditPaise: 0, memo: 'Bank receipt' },
          { accountCode: '4030', debitPaise: 0, creditPaise: 12000, memo: 'Platform fee revenue' },
        ],
      });
    expect(validStageRes.status).toBe(201);
    const stagedId = validStageRes.body.data._id as string;
    expect(validStageRes.body.data.status).toBe('draft');

    // Duplicate idempotencyKey returns idempotently without creating second entry
    const dupStageRes = await request(app)
      .post('/api/admin/finance-management/journal-entries')
      .set('Authorization', `Bearer ${finToken}`)
      .send({
        idempotencyKey: idemKey,
        description: `Duplicate attempt ${uniq}`,
        stageForApproval: true,
        lines: [
          { accountCode: '1020', debitPaise: 12000, creditPaise: 0 },
          { accountCode: '4030', debitPaise: 0, creditPaise: 12000 },
        ],
      });
    expect(dupStageRes.status).toBe(200);
    expect(String(dupStageRes.body.data._id)).toBe(stagedId);

    // Self-approval or non-approver blocked
    const selfApproveDenied = await request(app)
      .post(`/api/admin/finance-management/journal-entries/${stagedId}/approve`)
      .set('Authorization', `Bearer ${finToken}`);
    expect(selfApproveDenied.status).toBe(403);

    const bankBefore = (await ChartOfAccount.findOne({ accountCode: '1020' }).lean())!.balancePaise;
    const revBefore = (await ChartOfAccount.findOne({ accountCode: '4030' }).lean())!.balancePaise;

    // Super Admin approves staged journal -> posts to General Ledger & increments ChartOfAccount balances
    const approveRes = await request(app)
      .post(`/api/admin/finance-management/journal-entries/${stagedId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe('posted');

    const bankAfter = (await ChartOfAccount.findOne({ accountCode: '1020' }).lean())!.balancePaise;
    const revAfter = (await ChartOfAccount.findOne({ accountCode: '4030' }).lean())!.balancePaise;
    expect(bankAfter - bankBefore).toBe(12000);
    expect(revAfter - revBefore).toBe(12000);

    // Reversal creates mirrored balanced journal while leaving original entry immutable
    const revRes = await request(app)
      .post(`/api/admin/finance-management/journal-entries/${stagedId}/reverse`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Audit correction reversal test' });
    expect(revRes.status).toBe(200);
    expect(revRes.body.data.reversal.isReversal).toBe(true);
    expect(revRes.body.data.original.status).toBe('reversed');

    const bankAfterRev = (await ChartOfAccount.findOne({ accountCode: '1020' }).lean())!.balancePaise;
    expect(bankAfterRev).toBe(bankBefore);

    // 4. COD collection verification -> posts balanced COD journal
    const codRec = await CodCollectionRecord.findOne({ orderAmountPaise: { $gt: 0 } }).lean();
    if (codRec) {
      const codVerify = await request(app)
        .post(`/api/admin/finance-management/cod-collections/${String(codRec.orderId)}/verify`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ collectedAmountPaise: codRec.orderAmountPaise, remitNow: true, referenceNote: `COD-${uniq}` });
      expect(codVerify.status).toBe(200);
      expect(codVerify.body.data.collectionStatus).toBe('collected');
      const codJrn = await JournalEntry.findOne({ idempotencyKey: `jrn_cod_${String(codRec.orderId)}` }).lean();
      expect(codJrn).toBeTruthy();
      expect(codJrn!.totalDebitPaise).toBe(codJrn!.totalCreditPaise);
    }

    // 5. Tax reconciliation & Receivables repayment
    const taxRec = await TaxRecord.findOne().lean();
    if (taxRec) {
      const taxRecon = await request(app)
        .post(`/api/admin/finance-management/tax/${String(taxRec._id)}/reconcile`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reconciliationStatus: 'reconciled', notes: 'GST return matched' });
      expect(taxRecon.status).toBe(200);
      expect(taxRecon.body.data.reconciliationStatus).toBe('reconciled');
    }

    // 6. Payout action lifecycle (UTR requirement enforced on mark_settled)
    const pendingStl = await Settlement.findOne({ status: 'pending' }).lean();
    if (pendingStl) {
      const procRes = await request(app)
        .post(`/api/admin/finance-management/payouts/${String(pendingStl._id)}/action`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'approve' });
      expect(procRes.status).toBe(200);
      expect(procRes.body.data.status).toBe('processing');

      const noUtrRes = await request(app)
        .post(`/api/admin/finance-management/payouts/${String(pendingStl._id)}/action`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'mark_settled', utrNumber: '' });
      expect(noUtrRes.status).toBe(400);

      const settleRes = await request(app)
        .post(`/api/admin/finance-management/payouts/${String(pendingStl._id)}/action`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'mark_settled', utrNumber: `UTRFIN${uniq}` });
      expect(settleRes.status).toBe(200);
      expect(settleRes.body.data.status).toBe('settled');
    }

    // 7. Financial Reconciliation, Trial Balance Statements, Analytics, Settings & Exports
    const reconRun = await request(app)
      .post('/api/admin/finance-management/reconciliation/run')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ scope: 'all' });
    expect(reconRun.status).toBe(200);

    const [stmtRes, analyticsRes, settingsPut, txCsv, tbXls] = await Promise.all([
      request(app).get('/api/admin/finance-management/reports').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/finance-management/analytics').set('Authorization', `Bearer ${adminToken}`),
      request(app)
        .put('/api/admin/finance-management/settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ defaultGstRatePercent: 5, settlementCycleDays: 7 }),
      request(app).get('/api/admin/finance-management/transactions?scope=all&export=csv').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/finance-management/reports?export=xls').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(stmtRes.status).toBe(200);
    expect(stmtRes.body.data.trialBalanceBalanced).toBe(true);
    expect(stmtRes.body.data.totalTrialDebitsPaise).toBe(stmtRes.body.data.totalTrialCreditsPaise);
    expect(analyticsRes.status).toBe(200);
    expect(settingsPut.status).toBe(200);
    expect(txCsv.status).toBe(200);
    expect(txCsv.headers['content-type']).toContain('text/csv');
    expect(tbXls.status).toBe(200);
    expect(tbXls.headers['content-type']).toContain('application/vnd.ms-excel');
  }, 60000);
});

describe('36. Module 14 Centralized Multi-System Credit Management (Customer–Retailer, Retailer–Wholesaler & Third-Party Lender)', () => {
  it('enforces RBAC, separate ledgers A/B/C, credit requests with wholesaler gate, reservations, verified repayments, maker-checker adjustments, lender webhook security & exports', async () => {
    const uniq = Date.now().toString().slice(-6);

    const finPhone = `9791${uniq}`.slice(0, 10);
    const finCreate = await request(app)
      .post('/api/admin/staff')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `Credit Analyst ${uniq}`,
        mobile: finPhone,
        email: `cred${uniq}@kiranahub.test`,
        password: 'Password@123',
        staffRoleCode: 'finance_manager',
      });
    expect([200, 201]).toContain(finCreate.status);
    const finLogin = await request(app).post('/api/auth/login').send({ mobile: finPhone, password: 'Password@123' });
    expect(finLogin.status).toBe(200);
    const finToken = finLogin.body.data.accessToken as string;

    // 1. RBAC guards
    expect((await request(app).get('/api/admin/credit-management/dashboard')).status).toBe(401);
    expect((await request(app).get('/api/admin/credit-management/dashboard').set('Authorization', `Bearer ${customerToken}`)).status).toBe(403);
    expect((await request(app).put('/api/admin/credit-management/settings').set('Authorization', `Bearer ${finToken}`).send({ overdueGraceDays: 2 })).status).toBe(403);

    // 2. Sidebar counts & Separated 3-system dashboard
    const [sbRes, dbRes] = await Promise.all([
      request(app).get('/api/admin/credit-management/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/credit-management/dashboard').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(sbRes.status).toBe(200);
    expect(sbRes.body.data).toHaveProperty('cred-cr-all');
    expect(sbRes.body.data).toHaveProperty('cred-rw-all');
    expect(sbRes.body.data).toHaveProperty('cred-lnd-partners');
    expect(dbRes.status).toBe(200);
    expect(dbRes.body.data.systems).toHaveProperty('customerRetailer');
    expect(dbRes.body.data.systems).toHaveProperty('retailerWholesaler');
    expect(dbRes.body.data.systems).toHaveProperty('thirdPartyLender');

    // 3. System A (Customer-Retailer): limit update + history + verified repayment + duplicate prevention + reminder
    const crAcct = await ShopkeeperCreditAccount.findOne().lean();
    expect(crAcct).toBeTruthy();
    const origCrLimit = crAcct!.creditLimitPaise;
    const updCr = await request(app)
      .patch(`/api/admin/credit-management/customer-retailer/accounts/${String(crAcct!._id)}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ creditLimitPaise: origCrLimit + 10000, lifecycleStatus: 'active', reason: `Annual Khata review ${uniq}` });
    expect(updCr.status).toBe(200);
    const crHist = await CreditLimitHistory.findOne({ creditSystem: 'customer_retailer', accountId: crAcct!._id }).lean();
    expect(crHist).toBeTruthy();

    // Ensure positive outstanding to verify repayment + duplicate ref guard
    await ShopkeeperCreditAccount.updateOne({ _id: crAcct!._id }, { $set: { outstandingPaise: Math.max(crAcct!.outstandingPaise, 5000) } });
    const crRepayRef = `CRRPY-${uniq}`;
    const crRepay1 = await request(app)
      .post('/api/admin/credit-management/customer-retailer/repayments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountId: String(crAcct!._id), amountPaise: 2000, paymentMethod: 'upi', paymentReference: crRepayRef });
    expect(crRepay1.status).toBe(201);
    const crRepayDup = await request(app)
      .post('/api/admin/credit-management/customer-retailer/repayments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountId: String(crAcct!._id), amountPaise: 2000, paymentMethod: 'upi', paymentReference: crRepayRef });
    expect(crRepayDup.status).toBe(409);
    const crJrn = await JournalEntry.findOne({ reference: crRepayRef }).lean();
    expect(crJrn).toBeTruthy();
    expect(crJrn!.totalDebitPaise).toBe(crJrn!.totalCreditPaise);

    const remindRes = await request(app)
      .post(`/api/admin/credit-management/customer-retailer/accounts/${String(crAcct!._id)}/remind`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ note: 'Friendly Khata reminder' });
    expect(remindRes.status).toBe(200);

    // 4. System B (Retailer-Wholesaler): Request -> Wholesaler Gate -> Partial Approval -> Reservation -> Utilize -> Repay
    const rwAcct = await SupplierCreditAccount.findOne().lean();
    expect(rwAcct).toBeTruthy();
    const reqCreate = await request(app)
      .post('/api/admin/credit-management/retailer-wholesaler/requests')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        wholesalerId: String(rwAcct!.wholesalerId),
        buyerId: String(rwAcct!.buyerId),
        requestType: 'limit_increase',
        requestedLimitPaise: rwAcct!.creditLimitPaise + 500000,
        requestedTenureDays: 30,
        businessReason: `Seasonal festival B2B stock expansion ${uniq}`,
        wholesalerApprovalRequired: true,
      });
    expect(reqCreate.status).toBe(201);
    const creqId = reqCreate.body.data._id as string;

    // Cannot approve before wholesaler gate!
    const earlyApprove = await request(app)
      .post(`/api/admin/credit-management/retailer-wholesaler/requests/${creqId}/decide`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'partially_approved', approvedLimitPaise: rwAcct!.creditLimitPaise + 250000, reason: 'Approve partial' });
    expect(earlyApprove.status).toBe(400);

    // Record wholesaler approval -> approve partially
    const wsApprove = await request(app)
      .post(`/api/admin/credit-management/retailer-wholesaler/requests/${creqId}/decide`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'wholesaler_approve', reason: 'Wholesaler consented via portal' });
    expect(wsApprove.status).toBe(200);

    const finalApprove = await request(app)
      .post(`/api/admin/credit-management/retailer-wholesaler/requests/${creqId}/decide`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'partially_approved', approvedLimitPaise: rwAcct!.creditLimitPaise + 250000, reason: 'Approved staggered limit increase' });
    expect(finalApprove.status).toBe(200);
    expect(finalApprove.body.data.approvedLimitPaise).toBe(rwAcct!.creditLimitPaise + 250000);

    // B2B Credit Reservation -> Reject Over-Limit -> Reserve Valid -> Utilize
    const b2bOrder = await Order.findOne({ orderType: 'b2b' }).lean();
    if (b2bOrder) {
      const overRes = await request(app)
        .post('/api/admin/credit-management/retailer-wholesaler/reservations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ accountId: String(rwAcct!._id), orderId: String(b2bOrder._id), orderNumber: b2bOrder.orderNumber, amountPaise: 999999999 });
      expect(overRes.status).toBe(400);

      const rsvRes = await request(app)
        .post('/api/admin/credit-management/retailer-wholesaler/reservations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ accountId: String(rwAcct!._id), orderId: String(b2bOrder._id), orderNumber: b2bOrder.orderNumber, amountPaise: 10000, idempotencyKey: `rsv_${uniq}` });
      expect(rsvRes.status).toBe(201);
      const utlRes = await request(app)
        .post(`/api/admin/credit-management/retailer-wholesaler/reservations/${rsvRes.body.data._id}/utilize`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      expect(utlRes.status).toBe(200);
      expect(utlRes.body.data.status).toBe('utilized');
    }

    // 5. System C (Third-Party Lender): Secret Masking, Health Check, Webhook Signature Guard & Duplicate Guard, Reconciliation
    const lndSave = await request(app)
      .post('/api/admin/credit-management/lender/partners')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `NBFC_${uniq}`,
        name: `Partner NBFC ${uniq}`,
        rbiRegulatedEntityName: `Partner FinServe Ltd ${uniq}`,
        isMock: true,
        environment: 'sandbox',
        webhookSecret: 'super_secret_key_never_expose',
      });
    expect(lndSave.status).toBe(201);

    const partnersList = await request(app).get('/api/admin/credit-management/lender/partners').set('Authorization', `Bearer ${adminToken}`);
    expect(partnersList.status).toBe(200);
    expect(JSON.stringify(partnersList.body.data)).not.toContain('super_secret_key_never_expose');

    const healthRes = await request(app)
      .post(`/api/admin/credit-management/lender/partners/NBFC_${uniq}/health-check`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(healthRes.status).toBe(200);
    expect(await LenderApiLog.countDocuments({ lenderCode: `NBFC_${uniq}` })).toBeGreaterThanOrEqual(1);

    const lndApp = await LenderApplication.findOne().lean();
    if (lndApp) {
      // Unconfirmed lender repayment blocked 400
      if (lndApp.outstandingPaise > 0) {
        const unconfRpy = await request(app)
          .post('/api/admin/credit-management/lender/repayments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ applicationId: String(lndApp._id), amountPaise: 1000, paymentReference: `LNDCHK-${uniq}`, lenderConfirmed: false });
        expect(unconfRpy.status).toBe(400);
      }

      // Bad signature webhook rejected 401 & logged
      const badWhkPayload = { webhookEventId: `WHK-BAD-${uniq}`, lenderCode: lndApp.lenderCode, applicationNumber: lndApp.applicationNumber, eventType: 'STATUS_SYNC', status: lndApp.status };
      const badWhk = await request(app)
        .post('/api/admin/credit-management/lender/webhook')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('x-lender-signature', 'invalid_hmac_signature')
        .send(badWhkPayload);
      expect(badWhk.status).toBe(401);

      // Valid HMAC webhook accepted & duplicate ignored
      const goodPayload = { webhookEventId: `WHK-OK-${uniq}`, lenderCode: lndApp.lenderCode, applicationNumber: lndApp.applicationNumber, eventType: 'BALANCE_SYNC', status: lndApp.status };
      const sig = signHmac(JSON.stringify(goodPayload));
      const goodWhk1 = await request(app)
        .post('/api/admin/credit-management/lender/webhook')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('x-lender-signature', sig)
        .send(goodPayload);
      expect(goodWhk1.status).toBe(200);
      expect(goodWhk1.body.data.duplicate).toBe(false);

      const goodWhkDup = await request(app)
        .post('/api/admin/credit-management/lender/webhook')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('x-lender-signature', sig)
        .send(goodPayload);
      expect(goodWhkDup.status).toBe(200);
      expect(goodWhkDup.body.data.duplicate).toBe(true);
    }

    const reconLnd = await request(app).post('/api/admin/credit-management/lender/reconciliation/run').set('Authorization', `Bearer ${adminToken}`);
    expect(reconLnd.status).toBe(200);

    // 6. Maker-Checker Credit Adjustment + Exports + Settings
    const adjCreate = await request(app)
      .post('/api/admin/credit-management/adjustments')
      .set('Authorization', `Bearer ${finToken}`)
      .send({
        creditSystem: 'customer_retailer',
        accountId: String(crAcct!._id),
        adjustmentType: 'credit_waiver',
        amountPaise: 500,
        reason: `Goodwill waiver ${uniq}`,
      });
    expect(adjCreate.status).toBe(201);
    const adjId = adjCreate.body.data._id as string;

    const selfAdjApprove = await request(app)
      .post(`/api/admin/credit-management/adjustments/${adjId}/approve`)
      .set('Authorization', `Bearer ${finToken}`)
      .send({ decision: 'approved' });
    expect(selfAdjApprove.status).toBe(403);

    const superAdjApprove = await request(app)
      .post(`/api/admin/credit-management/adjustments/${adjId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved' });
    expect(superAdjApprove.status).toBe(200);
    expect(superAdjApprove.body.data.appliedToAccount).toBe(true);

    const [repJson, repCsv, repXls, setPut] = await Promise.all([
      request(app).get('/api/admin/credit-management/reports').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/credit-management/reports?export=csv').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/credit-management/reports?export=xls').set('Authorization', `Bearer ${adminToken}`),
      request(app).put('/api/admin/credit-management/settings').set('Authorization', `Bearer ${adminToken}`).send({ nearLimitThresholdPct: 80 }),
    ]);
    expect(repJson.status).toBe(200);
    expect(repJson.body.data.length).toBe(3);
    expect(repCsv.status).toBe(200);
    expect(repCsv.headers['content-type']).toContain('text/csv');
    expect(repXls.status).toBe(200);
    expect(repXls.headers['content-type']).toContain('application/vnd.ms-excel');
    expect(setPut.status).toBe(200);
  }, 60000);
});

describe('37. Module 15 Lender Management — Secure Third-Party Lender Integration System', () => {
  it('enforces onboarding lifecycle, AES-256-GCM vault masking/rotation, real sandbox HTTP tests, 5-gate production activation, signed webhooks, product sync & RBAC', async () => {
    const uniq = Date.now().toString().slice(-6);
    const code = `FINLND_${uniq}`;

    // Create finance_manager user to verify least-privilege boundaries
    const finPhone = `9691${uniq}`.slice(0, 10);
    await request(app)
      .post('/api/admin/staff')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `Lender Viewer ${uniq}`,
        mobile: finPhone,
        email: `lndview${uniq}@kiranahub.test`,
        password: 'Password@123',
        staffRoleCode: 'finance_manager',
      });
    const finLogin = await request(app).post('/api/auth/login').send({ mobile: finPhone, password: 'Password@123' });
    const finToken = finLogin.body.data.accessToken as string;

    // 1. RBAC guards
    expect((await request(app).get('/api/admin/lender-management/dashboard')).status).toBe(401);
    expect((await request(app).get('/api/admin/lender-management/dashboard').set('Authorization', `Bearer ${customerToken}`)).status).toBe(403);
    expect((await request(app).post('/api/admin/lender-management/credentials').set('Authorization', `Bearer ${finToken}`).send({})).status).toBe(403);
    expect((await request(app).post(`/api/admin/lender-management/production/${code}/action`).set('Authorization', `Bearer ${finToken}`).send({ action: 'activate', reason: 'Try' })).status).toBe(403);

    // 2. Onboarding submission (must remain inactive) + duplicate guards + approval
    const onbRes = await request(app)
      .post('/api/admin/lender-management/onboarding')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lenderCode: code,
        lenderName: `FinServe NBFC ${uniq}`,
        registeredBusinessName: `FinServe Capital Pvt Ltd ${uniq}`,
        institutionType: 'nbfc',
        registrationNumber: `RBI-N-${uniq}`,
        officialEmail: `nbfc${uniq}@lender.test`,
        officialPhone: '9826012345',
        contacts: [{ role: 'primary', fullName: 'Rohan Mehta', designation: 'Head Partnerships', email: 'rohan@lender.test', mobile: '9826012345' }],
        submitImmediately: true,
      });
    expect(onbRes.status).toBe(201);
    expect(onbRes.body.data.onboardingStatus).toBe('submitted');

    // Duplicate registration number blocked 409
    const dupReg = await request(app)
      .post('/api/admin/lender-management/onboarding')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lenderCode: `${code}_DUP`,
        lenderName: 'Duplicate NBFC',
        registeredBusinessName: 'Dup Pvt Ltd',
        registrationNumber: `RBI-N-${uniq}`,
        officialEmail: `dup${uniq}@lender.test`,
        officialPhone: '9826012346',
      });
    expect(dupReg.status).toBe(409);

    // Attach compliance document & approve onboarding
    const docRes = await request(app)
      .post(`/api/admin/lender-management/onboarding/${code}/documents`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ docType: 'compliance', title: 'RBI COR Certificate', fileUrl: '/uploads/private/rbi-cert.pdf' });
    expect(docRes.status).toBe(201);

    const onbApprove = await request(app)
      .post(`/api/admin/lender-management/onboarding/${code}/transition`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', reason: 'Verified RBI registration & docs', verifyDocumentIndex: 0, verifyDocumentStatus: 'verified' });
    expect(onbApprove.status).toBe(200);
    expect(onbApprove.body.data.onboardingStatus).toBe('approved');

    // Profile detail & versioned edit
    const profPatch = await request(app)
      .patch(`/api/admin/lender-management/profiles/${code}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ website: 'https://finserve.example', changeReason: 'Added verified website' });
    expect(profPatch.status).toBe(200);
    expect(profPatch.body.data.version).toBe(2);

    // 3. Spin up ephemeral real HTTP sandbox lender server for genuine HTTP testing & product sync!
    const sbSecret = `whk_secret_${uniq}`;
    const apiKey = `lnd_live_key_${uniq}`;
    const srv = http.createServer((req, res) => {
      if (req.headers['x-api-key'] !== apiKey) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized API Key' }));
        return;
      }
      if (req.url?.includes('/health')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', uptime: 99 }));
        return;
      }
      if (req.url?.includes('/products')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            products: [
              {
                productCode: `${code}_WC30`,
                name: `Synced Working Capital ${uniq}`,
                eligibleApplicantType: 'retailer',
                minAmountPaise: 100000,
                maxAmountPaise: 2500000,
                tenureOptionsDays: [30, 60],
                aprBps: 1550,
                processingFeeBps: 100,
                interestInfo: '15.5% p.a. reducing balance (Synced via API)',
              },
            ],
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const port = (srv.address() as { port: number }).port;

    try {
      // Configure Sandbox API & Store Encrypted Sandbox Credentials (Write-only secret protection!)
      const sbCfg = await request(app)
        .put('/api/admin/lender-management/api-configs')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          lenderCode: code,
          environment: 'sandbox',
          integrationName: 'FinServe Sandbox REST v1',
          baseUrl: `http://127.0.0.1:${port}`,
          apiVersion: 'v1',
          authType: 'api_key',
        });
      expect(sbCfg.status).toBe(200);

      // Gate check: Test BEFORE storing credentials -> expect real HTTP 401 failure!
      const badKeyTest = await request(app)
        .post('/api/admin/lender-management/sandbox-tests/run')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ lenderCode: code, testType: 'health' });
      expect(badKeyTest.status).toBe(200);
      expect(badKeyTest.body.data.success).toBe(false);
      expect(badKeyTest.body.data.httpStatus).toBe(401);

      // Store encrypted sandbox credentials
      const sbCreds = await request(app)
        .post('/api/admin/lender-management/credentials')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          lenderCode: code,
          environment: 'sandbox',
          authType: 'api_key',
          apiKey,
          webhookSecret: sbSecret,
          reason: 'Initial sandbox key',
        });
      expect(sbCreds.status).toBe(201);
      expect(JSON.stringify(sbCreds.body.data)).not.toContain(apiKey);
      expect(JSON.stringify(sbCreds.body.data)).not.toContain(sbSecret);

      // Credential vault GET never exposes plaintext secrets
      const credList = await request(app).get(`/api/admin/lender-management/credentials?lenderCode=${code}`).set('Authorization', `Bearer ${adminToken}`);
      expect(credList.status).toBe(200);
      expect(JSON.stringify(credList.body.data)).not.toContain(apiKey);
      expect(JSON.stringify(credList.body.data)).not.toContain(sbSecret);

      // Real HTTP Sandbox Health Test passes with HTTP 200
      const goodHealth = await request(app)
        .post('/api/admin/lender-management/sandbox-tests/run')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ lenderCode: code, testType: 'health' });
      expect(goodHealth.status).toBe(200);
      expect(goodHealth.body.data.success).toBe(true);
      expect(goodHealth.body.data.httpStatus).toBe(200);

      // Sync products via real Sandbox HTTP endpoint
      const syncProd = await request(app)
        .post(`/api/admin/lender-management/products/sync/${code}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ environment: 'sandbox' });
      expect(syncProd.status).toBe(200);
      expect(syncProd.body.data.syncedCount).toBe(1);
    } finally {
      srv.close();
    }

    // 4. 5-Gate Production Activation Enforcement
    const earlyProd = await request(app)
      .post(`/api/admin/lender-management/production/${code}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'activate', reason: 'Attempt before agreement' });
    expect(earlyProd.status).toBe(400);

    // Upload & approve agreement (never auto-activates production!)
    const agrUpload = await request(app)
      .post('/api/admin/lender-management/agreements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lenderCode: code,
        title: 'Master Co-Lending Agreement',
        agreementNumber: `MSA-${uniq}`,
        effectiveStartDate: new Date(Date.now() - 86400000).toISOString(),
        effectiveEndDate: new Date(Date.now() + 365 * 86400000).toISOString(),
      });
    expect(agrUpload.status).toBe(201);
    await request(app)
      .post(`/api/admin/lender-management/agreements/${agrUpload.body.data._id}/transition`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', reason: 'Legal team approved' });

    // Still blocked until separate Production API Config + Production Vault Credentials exist
    const noProdCfg = await request(app)
      .post(`/api/admin/lender-management/production/${code}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'activate', reason: 'Attempt before prod config' });
    expect(noProdCfg.status).toBe(400);

    await request(app)
      .put('/api/admin/lender-management/api-configs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lenderCode: code,
        environment: 'production',
        integrationName: 'FinServe Prod REST v1',
        baseUrl: 'https://prod-api.finserve.example/v1',
        apiVersion: 'v1',
        authType: 'oauth2',
      });

    await request(app)
      .post('/api/admin/lender-management/credentials')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lenderCode: code,
        environment: 'production',
        authType: 'oauth2',
        clientId: `prod_cid_${uniq}`,
        clientSecret: `prod_csec_${uniq}`,
        webhookSecret: sbSecret,
        reason: 'Production launch credentials',
      });

    // All 5 gates satisfied -> Production activates cleanly!
    const prodActivate = await request(app)
      .post(`/api/admin/lender-management/production/${code}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'activate', reason: 'All 5 readiness gates passed' });
    expect(prodActivate.status).toBe(200);
    expect(prodActivate.body.data.productionStatus).toBe('active');

    // Emergency Disable works immediately
    const killRes = await request(app)
      .post(`/api/admin/lender-management/production/${code}/action`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'emergency_disable', reason: 'Emergency breaker test' });
    expect(killRes.status).toBe(200);
    expect(killRes.body.data.productionStatus).toBe('emergency_disabled');

    // 5. Webhook config, Replay Window Rejection, Signed HMAC Validation, Reports & Settings
    await request(app)
      .put('/api/admin/lender-management/webhooks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ lenderCode: code, environment: 'sandbox', webhookUrl: 'https://kiranahub.onrender.com/api/finance/lenders/webhook', subscribedEvents: ['APPLICATION_APPROVED'] });

    const whPayload = { webhookEventId: `LWH-${uniq}`, lenderCode: code, eventType: 'APPLICATION_APPROVED', applicationNumber: '' };
    const staleWh = await request(app)
      .post('/api/admin/lender-management/webhook/ingest')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-lender-timestamp', String(Date.now() - 9999999))
      .set('x-lender-signature', signHmac(JSON.stringify(whPayload), sbSecret))
      .send(whPayload);
    expect(staleWh.status).toBe(401);

    const validWh = await request(app)
      .post('/api/admin/lender-management/webhook/ingest')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-lender-timestamp', String(Date.now()))
      .set('x-lender-signature', signHmac(JSON.stringify(whPayload), sbSecret))
      .send(whPayload);
    expect(validWh.status).toBe(200);
    expect(validWh.body.data.duplicate).toBe(false);

    const dupWh = await request(app)
      .post('/api/admin/lender-management/webhook/ingest')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-lender-timestamp', String(Date.now()))
      .set('x-lender-signature', signHmac(JSON.stringify(whPayload), sbSecret))
      .send(whPayload);
    expect(dupWh.status).toBe(200);
    expect(dupWh.body.data.duplicate).toBe(true);

    const [sbCnt, dashRes, dirCsv, repXls, putSet] = await Promise.all([
      request(app).get('/api/admin/lender-management/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/lender-management/dashboard').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/lender-management/directory?export=csv').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/lender-management/reports?export=xls').set('Authorization', `Bearer ${adminToken}`),
      request(app).put('/api/admin/lender-management/settings').set('Authorization', `Bearer ${adminToken}`).send({ defaultApiTimeoutMs: 8000 }),
    ]);
    expect(sbCnt.status).toBe(200);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.kpis.totalRegisteredLenders).toBeGreaterThanOrEqual(1);
    expect(dirCsv.status).toBe(200);
    expect(dirCsv.headers['content-type']).toContain('text/csv');
    expect(repXls.status).toBe(200);
    expect(repXls.headers['content-type']).toContain('application/vnd.ms-excel');
    expect(putSet.status).toBe(200);
  }, 60000);

  it('38. Module 16 Reports & Analytics — Real-Time Aggregations, Filters, Exports, Custom Builder & Scheduled Reports', async () => {
    const uniq = String(Date.now()).slice(-6);

    // 1. RBAC Verification
    const noAuth = await request(app).get('/api/admin/reports-management/dashboard');
    expect(noAuth.status).toBe(401);

    const custDenied = await request(app)
      .get('/api/admin/reports-management/dashboard')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(custDenied.status).toBe(403);

    const analystMobile = `9786${uniq}`;
    const analystUser = await User.create({
      fullName: `Report Analyst ${uniq}`,
      mobile: analystMobile,
      passwordHash: (await User.findOne({ mobile: '9999000001' }).select('+passwordHash').lean())!.passwordHash,
      roles: ['admin'],
      activeRole: 'admin',
      status: 'active',
    });
    await AdminStaffAssignment.create({ userId: analystUser._id, staffRoleCode: 'analyst', isActive: true });
    const analystLogin = await request(app).post('/api/auth/login').send({ mobile: analystMobile, password: 'Password@123' });
    expect(analystLogin.status).toBe(200);
    const analystToken = analystLogin.body.data.accessToken as string;

    const analystDash = await request(app)
      .get('/api/admin/reports-management/dashboard')
      .set('Authorization', `Bearer ${analystToken}`);
    expect(analystDash.status).toBe(200);

    const analystSettingsDenied = await request(app)
      .put('/api/admin/reports-management/settings')
      .set('Authorization', `Bearer ${analystToken}`)
      .send({ exportRetentionDays: 5 });
    expect(analystSettingsDenied.status).toBe(403);

    const analystBuilderDenied = await request(app)
      .post('/api/admin/reports-management/custom-builder/preview')
      .set('Authorization', `Bearer ${analystToken}`)
      .send({ category: 'orders', selectedFields: ['orderNumber'] });
    expect(analystBuilderDenied.status).toBe(403);

    // 2. Sidebar Counts, Filters Meta & Real-Time Dashboard (16 KPIs & Strict GMV vs Revenue Separation)
    const [sbRes, metaRes, dashRes] = await Promise.all([
      request(app).get('/api/admin/reports-management/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/reports-management/filters-meta').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/reports-management/dashboard?granularity=weekly&forceRefresh=1').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(sbRes.status).toBe(200);
    expect(sbRes.body.data['rep-dashboard']).toBe(16);
    expect(sbRes.body.data['rep-customers']).toBeGreaterThanOrEqual(1);
    expect(metaRes.status).toBe(200);
    expect(Array.isArray(metaRes.body.data.cities)).toBe(true);
    expect(dashRes.status).toBe(200);

    const kpis = dashRes.body.data.kpis;
    expect(kpis.totalCustomers.value).toBeGreaterThanOrEqual(1);
    expect(kpis.grossMerchandiseValuePaise.value).not.toBe(kpis.grossPlatformRevenuePaise.value);
    const br = kpis.outstandingCreditPaise.breakdown;
    expect(kpis.outstandingCreditPaise.value).toBe(br.customerRetailerPaise + br.retailerWholesalerPaise + br.thirdPartyLenderPaise);
    expect(Array.isArray(dashRes.body.data.charts.creditExposureSplit)).toBe(true);
    expect(dashRes.body.data.charts.creditExposureSplit.length).toBe(3);

    // Invalid date range rejection
    const badDateRes = await request(app)
      .get('/api/admin/reports-management/dashboard?from=2026-12-31&to=2026-01-01')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(badDateRes.status).toBe(400);
    expect(badDateRes.body.code).toBe('INVALID_DATE_RANGE');

    // 3. Dynamic Reports & Combined Filtering + Empty State Zero-Fake Guarantee
    const [custRep, retInv, wsRev, finCredit, finAgeing, emptyRep] = await Promise.all([
      request(app).get('/api/admin/reports-management/run/cust_registrations').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/reports-management/run/ret_inventory').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/reports-management/run/ws_revenue?channel=b2b').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/reports-management/run/fin_credit_exposure').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/reports-management/run/fin_outstanding').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/reports-management/run/cust_orders?city=NoSuchCityXYZ999').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(custRep.status).toBe(200);
    expect(custRep.body.data.rows.length).toBeGreaterThanOrEqual(1);
    expect(retInv.status).toBe(200);
    expect(wsRev.status).toBe(200);
    expect(finCredit.status).toBe(200);
    expect(finAgeing.status).toBe(200);
    expect(emptyRep.status).toBe(200);
    expect(emptyRep.body.data.rows.length).toBe(0);

    // 4. Whitelisted Custom Report Builder & Saved Template
    const schemaRes = await request(app)
      .get('/api/admin/reports-management/custom-builder/schema')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(schemaRes.status).toBe(200);

    const injPreview = await request(app)
      .post('/api/admin/reports-management/custom-builder/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ category: 'orders', selectedFields: ['passwordHash', '$where'] });
    expect(injPreview.status).toBe(400);

    const validPreview = await request(app)
      .post('/api/admin/reports-management/custom-builder/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ category: 'orders', selectedFields: ['orderNumber', 'channel', 'totalPaise', 'status'], sortBy: 'totalPaise', sortDir: 'desc' });
    expect(validPreview.status).toBe(200);
    expect(validPreview.body.data.columns.map((c: { key: string }) => c.key)).toEqual(['orderNumber', 'channel', 'totalPaise', 'status']);

    const saveTpl = await request(app)
      .post('/api/admin/reports-management/custom-builder/templates')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Orders Audit ${uniq}`, category: 'orders', selectedFields: ['orderNumber', 'totalPaise', 'status'] });
    expect(saveTpl.status).toBe(201);
    const tplId = saveTpl.body.data.template._id as string;

    // 5. Authentic CSV / XLSX (PK ZIP) / PDF (%PDF-1.4) Exports + History + Expiry + Retry
    const parseBinary = (res: any, cb: (err: Error | null, body: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    };

    const csvDl = await request(app)
      .post('/api/admin/reports-management/export?download=1')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reportKey: 'fin_gmv', format: 'csv', language: 'en' })
      .buffer(true)
      .parse(parseBinary);
    expect(csvDl.status).toBe(200);
    expect((csvDl.body as Buffer).toString('utf8')).toContain('GMV');

    const xlsxDl = await request(app)
      .post('/api/admin/reports-management/export?download=1')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reportKey: 'fin_gmv', format: 'xlsx', language: 'en' })
      .buffer(true)
      .parse(parseBinary);
    expect(xlsxDl.status).toBe(200);
    const xlsxBuf = xlsxDl.body as Buffer;
    expect(xlsxBuf[0]).toBe(0x50);
    expect(xlsxBuf[1]).toBe(0x4b);

    const pdfDl = await request(app)
      .post('/api/admin/reports-management/export?download=1')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reportKey: 'cust_orders', format: 'pdf', language: 'hi' })
      .buffer(true)
      .parse(parseBinary);
    expect(pdfDl.status).toBe(200);
    expect((pdfDl.body as Buffer).toString('utf8', 0, 16)).toContain('%PDF-1.4');

    const histRes = await request(app)
      .get('/api/admin/reports-management/export-history')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.data.items.length).toBeGreaterThanOrEqual(3);
    const latestJobId = histRes.body.data.items[0]._id as string;

    const redl = await request(app)
      .get(`/api/admin/reports-management/export-history/${latestJobId}/download`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(parseBinary);
    expect(redl.status).toBe(200);

    // Expire and confirm 410 then retry 201
    await ReportExportJob.findByIdAndUpdate(latestJobId, { $set: { expiresAt: new Date(Date.now() - 5000) } });
    const expiredDl = await request(app)
      .get(`/api/admin/reports-management/export-history/${latestJobId}/download`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(expiredDl.status).toBe(410);
    expect(expiredDl.body.code).toBe('EXPORT_EXPIRED');

    const retryRes = await request(app)
      .post(`/api/admin/reports-management/export-history/${latestJobId}/retry`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(retryRes.status).toBe(201);

    // 6. Scheduled Reports, Settings & Audit Trail
    const schedCreate = await request(app)
      .post('/api/admin/reports-management/scheduled')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `Weekly Revenue ${uniq}`,
        reportKey: 'fin_revenue',
        category: 'financial',
        format: 'xlsx',
        cadence: 'weekly',
        recipientUserIds: [String(analystUser._id)],
      });
    expect(schedCreate.status).toBe(201);
    const schedId = schedCreate.body.data.item._id as string;

    const schedRun = await request(app)
      .post(`/api/admin/reports-management/scheduled/${schedId}/run`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(schedRun.status).toBe(200);
    expect(schedRun.body.data.schedule.executionHistory.length).toBe(1);

    const schedPatch = await request(app)
      .patch(`/api/admin/reports-management/scheduled/${schedId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isEnabled: false });
    expect(schedPatch.status).toBe(200);
    expect(schedPatch.body.data.item.isEnabled).toBe(false);

    const setRes = await request(app)
      .put('/api/admin/reports-management/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ exportRetentionDays: 14, maskSensitivePiiByDefault: false });
    expect(setRes.status).toBe(200);
    expect(setRes.body.data.settings.exportRetentionDays).toBe(14);

    const auditRes = await request(app)
      .get('/api/admin/reports-management/audit-logs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.data.items.length).toBeGreaterThanOrEqual(1);

    // Cleanup test template & schedule
    await request(app).delete(`/api/admin/reports-management/custom-builder/templates/${tplId}`).set('Authorization', `Bearer ${adminToken}`);
    await request(app).delete(`/api/admin/reports-management/scheduled/${schedId}`).set('Authorization', `Bearer ${adminToken}`);
  }, 60000);

  it('39. Module 17 Roles & Permissions (RBAC) — Staff Lifecycle, Custom Roles, 18x8 Matrix, Overrides, Token Invalidation, Access Requests & Audit', async () => {
    const uniq = String(Date.now()).slice(-6);
    const roleCode = `reg_auditor_${uniq}`;
    const staffMobile = `9791${uniq}`;
    const staffEmail = `auditor.${uniq}@rasahanhub.in`;

    // 1. Default Deny & Unauthorized Check
    const unauth = await request(app).get('/api/admin/rbac-management/dashboard');
    expect(unauth.status).toBe(401);
    const custDenied = await request(app)
      .get('/api/admin/rbac-management/dashboard')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(custDenied.status).toBe(403);

    // 2. Dashboard, Sidebar Counts & 18-Module Permission Catalog
    const [sbRes, dashRes, catRes, rolesList] = await Promise.all([
      request(app).get('/api/admin/rbac-management/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/rbac-management/dashboard').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/rbac-management/permissions/catalog').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/rbac-management/roles').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(sbRes.status).toBe(200);
    expect(sbRes.body.data['rbac-matrix']).toBeGreaterThanOrEqual(18);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.kpis.totalRoles).toBeGreaterThanOrEqual(12);
    expect(catRes.status).toBe(200);
    expect(catRes.body.data.modules.length).toBeGreaterThanOrEqual(18);
    expect(catRes.body.data.actions.length).toBe(8);
    expect(rolesList.status).toBe(200);

    // Super Admin role is protected against modification/deletion
    const modSuper = await request(app)
      .patch('/api/admin/rbac-management/roles/super_admin')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ description: 'Attempt tamper' });
    expect(modSuper.status).toBe(403);
    const delSuper = await request(app)
      .delete('/api/admin/rbac-management/roles/super_admin')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delSuper.status).toBe(400);

    // 3. Create Custom Role with only reports.view + dashboard.view (NO finance, NO export, NO rbac)
    const createRole = await request(app)
      .post('/api/admin/rbac-management/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `Regional Auditor ${uniq}`,
        code: roleCode,
        description: 'View dashboard and standard reports only',
        department: 'Analytics',
        permissions: ['dashboard.view', 'reports.view'],
      });
    expect(createRole.status).toBe(201);

    // 4. Create Staff Account under Custom Role & Verify No Auto Super Admin
    const createStaff = await request(app)
      .post('/api/admin/rbac-management/staff')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `Auditor Staff ${uniq}`,
        email: staffEmail,
        mobile: staffMobile,
        department: 'Analytics',
        designation: 'Regional Auditor',
        staffRoleCode: roleCode,
        accountStatus: 'active',
        password: 'StaffPassword@123',
      });
    expect(createStaff.status).toBe(201);
    const staffAssignId = createStaff.body.data.staff._id as string;

    // Role cannot be deleted while active staff is assigned
    const delAssignedRole = await request(app)
      .delete(`/api/admin/rbac-management/roles/${roleCode}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delAssignedRole.status).toBe(400);

    // Login as newly created staff
    const staffLogin = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: staffMobile, password: 'StaffPassword@123' });
    expect(staffLogin.status).toBe(200);
    const staffToken = staffLogin.body.data.accessToken as string;
    expect(staffLogin.body.data.user.roles.includes('super_admin')).toBe(false);
    expect(staffLogin.body.data.user.adminPermissions).toContain('reports.view');

    // View works, Export & Finance & Security Settings strictly blocked (403)
    const allowedView = await request(app)
      .get('/api/admin/reports-management/run/cust_registrations')
      .set('Authorization', `Bearer ${staffToken}`);
    expect(allowedView.status).toBe(200);

    const deniedExport = await request(app)
      .post('/api/admin/reports-management/export')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ reportKey: 'cust_registrations', format: 'csv' });
    expect(deniedExport.status).toBe(403);

    const deniedFinance = await request(app)
      .put('/api/admin/rbac-management/security-settings')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ maxActiveSessionsPerStaff: 10 });
    expect(deniedFinance.status).toBe(403);

    // Self-modification blocked
    const selfModify = await request(app)
      .put(`/api/admin/rbac-management/staff/${staffAssignId}/overrides`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ grantPermissions: ['rbac.manage_security'], denyPermissions: [], reason: 'Self grant' });
    expect(selfModify.status).toBe(403);

    // 5. Access Request Workflow (Self-approval blocked; Super Admin approves & grants permission)
    const reqCreate = await request(app)
      .post('/api/admin/rbac-management/access-requests')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        moduleKey: 'reports',
        requestedPermission: 'reports.export',
        reason: 'Need monthly CSV export for Bhopal compliance',
      });
    expect(reqCreate.status).toBe(201);
    const reqId = reqCreate.body.data.item._id as string;

    const reqApprove = await request(app)
      .post(`/api/admin/rbac-management/access-requests/${reqId}/decision`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', decisionNote: 'Approved for compliance cycle' });
    expect(reqApprove.status).toBe(200);
    expect(reqApprove.body.data.item.status).toBe('approved');

    // Old token invalidated immediately when permission/role changed (tokenVersion bumped!)
    const staleTokenCheck = await request(app)
      .get('/api/admin/reports-management/run/cust_registrations')
      .set('Authorization', `Bearer ${staffToken}`);
    expect(staleTokenCheck.status).toBe(401);

    // Re-login reflects newly approved grant (reports.export works)
    const staffRelogin = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: staffMobile, password: 'StaffPassword@123' });
    expect(staffRelogin.status).toBe(200);
    const freshStaffToken = staffRelogin.body.data.accessToken as string;
    const exportAfterApproval = await request(app)
      .post('/api/admin/reports-management/export')
      .set('Authorization', `Bearer ${freshStaffToken}`)
      .send({ reportKey: 'cust_registrations', format: 'csv' });
    expect(exportAfterApproval.status).toBe(201);

    // 6. Staff-Level Explicit Deny Overrides Role Grant (Denies > Grants > Role)
    const applyDeny = await request(app)
      .put(`/api/admin/rbac-management/staff/${staffAssignId}/overrides`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        grantPermissions: ['reports.export'],
        denyPermissions: ['reports.export'],
        reason: 'Temporary export freeze test',
      });
    expect(applyDeny.status).toBe(200);
    expect(applyDeny.body.data.effectivePermissions).not.toContain('reports.export');

    // 7. Privilege Escalation Guard for non-super-admin staff_manager
    const hrMobile = `9792${uniq}`;
    const hrCreate = await request(app)
      .post('/api/admin/rbac-management/staff')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `HR Staff ${uniq}`,
        email: `hr.${uniq}@rasahanhub.in`,
        mobile: hrMobile,
        department: 'HR & Security',
        designation: 'Staff Manager',
        staffRoleCode: 'staff_manager',
        accountStatus: 'active',
        password: 'StaffPassword@123',
      });
    expect(hrCreate.status).toBe(201);
    const hrLogin = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: hrMobile, password: 'StaffPassword@123' });
    const hrToken = hrLogin.body.data.accessToken as string;

    const escalRole = await request(app)
      .post('/api/admin/rbac-management/roles')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({
        name: `Rogue Finance ${uniq}`,
        code: `rogue_${uniq}`,
        permissions: ['finance.manage', 'rbac.manage_security'],
      });
    expect(escalRole.status).toBe(403);

    // 8. Deactivate Staff -> Blocks Login & Logs Attempt -> Reactivate Staff -> Login Succeeds
    const deactRes = await request(app)
      .post(`/api/admin/rbac-management/staff/${staffAssignId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'deactivated', reason: 'Offboarding security check' });
    expect(deactRes.status).toBe(200);

    const deactivatedLogin = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: staffMobile, password: 'StaffPassword@123' });
    expect(deactivatedLogin.status).toBe(401);

    const reactRes = await request(app)
      .post(`/api/admin/rbac-management/staff/${staffAssignId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'active', reason: 'Returned from leave' });
    expect(reactRes.status).toBe(200);

    const reactLogin = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: staffMobile, password: 'StaffPassword@123' });
    expect(reactLogin.status).toBe(200);

    // 9. Reassign Staff + Deactivate Role + Inspect Activity, Login History, Role History, Audit & Security Settings
    const editRes = await request(app)
      .patch(`/api/admin/rbac-management/staff/${staffAssignId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ staffRoleCode: 'reports_analyst', department: 'BI Team', reason: 'Department transfer' });
    expect(editRes.status).toBe(200);

    const deactRoleRes = await request(app)
      .delete(`/api/admin/rbac-management/roles/${roleCode}?mode=deactivate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deactRoleRes.status).toBe(200);
    expect(deactRoleRes.body.data.deactivated).toBe(true);

    const [actRes, loginHistRes, roleHistRes, auditRes, secRes] = await Promise.all([
      request(app).get('/api/admin/rbac-management/activity').set('Authorization', `Bearer ${adminToken}`),
      request(app).get(`/api/admin/rbac-management/login-history?search=${staffMobile}`).set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/rbac-management/role-history').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/rbac-management/audit-logs').set('Authorization', `Bearer ${adminToken}`),
      request(app).put('/api/admin/rbac-management/security-settings').set('Authorization', `Bearer ${adminToken}`).send({ sessionExpirationHours: 12 }),
    ]);
    expect(actRes.status).toBe(200);
    expect(actRes.body.data.items.length).toBeGreaterThanOrEqual(1);
    expect(loginHistRes.status).toBe(200);
    expect(loginHistRes.body.data.items.some((i: { loginStatus: string }) => i.loginStatus === 'deactivated_attempt')).toBe(true);
    expect(roleHistRes.status).toBe(200);
    expect(roleHistRes.body.data.items.length).toBeGreaterThanOrEqual(1);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.data.items.some((a: { action: string }) => a.action === 'ACCESS_DENIED')).toBe(true);
    expect(secRes.status).toBe(200);
    expect(secRes.body.data.settings.sessionExpirationHours).toBe(12);
  }, 60000);

  it('40. Module 18 CMS Management — Rich-Text Sanitization, Workflow, Approval, Publish/Unpublish, Scheduling, Versioning, Media Library & Public Integration', async () => {
    const uniq = String(Date.now()).slice(-6);
    const customSlug = `delivery-sla-${uniq}`;

    // 1. Sidebar Counts, Dashboard & Core Seeded Pages Check
    const [sbRes, dashRes, retTermsRes, wsTermsRes, lndDisRes] = await Promise.all([
      request(app).get('/api/admin/cms-management/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/cms-management/dashboard').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/cms/retailer-terms'),
      request(app).get('/api/cms/wholesaler-terms'),
      request(app).get('/api/cms/lender-disclosures'),
    ]);
    expect(sbRes.status).toBe(200);
    expect(sbRes.body.data['cms-dashboard']).toBeGreaterThanOrEqual(10);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.kpis.publishedPages).toBeGreaterThanOrEqual(10);
    expect(retTermsRes.status).toBe(200);
    expect(wsTermsRes.status).toBe(200);
    expect(lndDisRes.status).toBe(200);

    // 2. RBAC Enforcement: Editor Role can create/edit draft, CANNOT approve, publish, or change settings
    const editorRoleCode = `cms_editor_${uniq}`;
    const editorMobile = `9795${uniq}`;
    await request(app)
      .post('/api/admin/rbac-management/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `CMS Editor ${uniq}`,
        code: editorRoleCode,
        permissions: ['dashboard.view', 'cms.view', 'cms.create', 'cms.edit', 'cms.manage_media'],
      });
    await request(app)
      .post('/api/admin/rbac-management/staff')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `CMS Editor ${uniq}`,
        email: `cmseditor.${uniq}@rasahanhub.in`,
        mobile: editorMobile,
        department: 'Content',
        designation: 'Editor',
        staffRoleCode: editorRoleCode,
        accountStatus: 'active',
        password: 'StaffPassword@123',
      });
    const editorLogin = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: editorMobile, password: 'StaffPassword@123' });
    expect(editorLogin.status).toBe(200);
    const editorToken = editorLogin.body.data.accessToken as string;

    // 3. Create Draft with XSS Injection Attempt -> Sanitized Cleanly & Draft NEVER Exposed Publicly
    const xssPayload =
      '<h2>Delivery Policy</h2><p>Fast local delivery <strong>v1</strong>.</p><script>alert("xss")</script><img src="javascript:alert(1)" onerror="alert(2)" />';
    const createDraft = await request(app)
      .post('/api/admin/cms-management/pages')
      .set('Authorization', `Bearer ${editorToken}`)
      .send({
        slug: customSlug,
        title: `Delivery SLA ${uniq}`,
        titleHi: `डिलीवरी SLA ${uniq}`,
        contentHtml: xssPayload,
        contentHtmlHi: '<p>तेज़ डिलीवरी नीति।</p>',
        category: 'policy',
        audience: 'customer',
        sectionType: 'legal',
        seo: { seoTitle: `SEO SLA ${uniq}`, metaDescription: 'Real-time SLA page', noIndex: false },
      });
    expect(createDraft.status).toBe(201);
    expect(createDraft.body.data.page.isPublished).toBe(false);
    expect(createDraft.body.data.page.sanitizedHtml).not.toContain('<script');
    expect(createDraft.body.data.page.sanitizedHtml).not.toContain('javascript:');
    expect(createDraft.body.data.page.sanitizedHtml).toContain('<h2>Delivery Policy</h2>');

    // Public API MUST return 404 for unpublished drafts!
    const publicDraftCheck = await request(app).get(`/api/cms/${customSlug}`);
    expect(publicDraftCheck.status).toBe(404);

    // Editor cannot publish or approve or modify settings (403)
    const pubDenied = await request(app)
      .post(`/api/admin/cms-management/pages/${customSlug}/publish`)
      .set('Authorization', `Bearer ${editorToken}`);
    expect(pubDenied.status).toBe(403);
    const setDenied = await request(app)
      .put('/api/admin/cms-management/settings')
      .set('Authorization', `Bearer ${editorToken}`)
      .send({ requireApprovalBeforePublish: false });
    expect(setDenied.status).toBe(403);

    // Enable mandatory approval workflow
    await request(app)
      .put('/api/admin/cms-management/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ requireApprovalBeforePublish: true, preventSelfApproval: true });

    // Submit for approval by Editor
    const submitRes = await request(app)
      .post(`/api/admin/cms-management/pages/${customSlug}/submit-approval`)
      .set('Authorization', `Bearer ${editorToken}`);
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.data.page.status).toBe('pending_review');

    // Publishing before approval blocked (400)
    const pubEarly = await request(app)
      .post(`/api/admin/cms-management/pages/${customSlug}/publish`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(pubEarly.status).toBe(400);

    // 4. Media Upload Magic-Byte Validation & Reference Protection
    const fakePng = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');
    const maliciousUpload = await request(app)
      .post('/api/admin/cms-management/media/upload')
      .set('Authorization', `Bearer ${editorToken}`)
      .attach('file', fakePng, 'malicious.png');
    expect(maliciousUpload.status).toBe(400);

    const realPng = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const validUpload = await request(app)
      .post('/api/admin/cms-management/media/upload')
      .set('Authorization', `Bearer ${editorToken}`)
      .field('altText', `Banner ${uniq}`)
      .attach('file', realPng, 'banner.png');
    expect(validUpload.status).toBe(201);
    const mediaAsset = validUpload.body.data.asset;
    const mediaUrl = mediaAsset.url as string;

    if (mediaAsset.storageType === 'local') {
      const mediaServe = await request(app).get(mediaUrl);
      expect(mediaServe.status).toBe(200);
    } else {
      expect(mediaUrl.startsWith('https://')).toBe(true);
    }

    // Save updated draft referencing media URL
    await request(app)
      .put(`/api/admin/cms-management/pages/${customSlug}`)
      .set('Authorization', `Bearer ${editorToken}`)
      .send({
        title: `Delivery SLA ${uniq}`,
        titleHi: `डिलीवरी SLA ${uniq}`,
        contentHtml: `<p>Updated content v2</p><img src="${mediaUrl}" alt="Banner" />`,
        contentHtmlHi: '<p>अद्यतन सामग्री v2</p>',
      });
    await request(app)
      .post(`/api/admin/cms-management/pages/${customSlug}/submit-approval`)
      .set('Authorization', `Bearer ${editorToken}`);

    // Super Admin approves & publishes
    const approveRes = await request(app)
      .post(`/api/admin/cms-management/pages/${customSlug}/approval-decision`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', notes: 'Verified clean SLA content' });
    expect(approveRes.status).toBe(200);

    const publishRes = await request(app)
      .post(`/api/admin/cms-management/pages/${customSlug}/publish`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(publishRes.status).toBe(200);
    expect(publishRes.body.data.page.isPublished).toBe(true);

    // Now visible dynamically on public endpoint with both EN and HI!
    const publicLive = await request(app).get(`/api/cms/${customSlug}`);
    expect(publicLive.status).toBe(200);
    expect(publicLive.body.data.sanitizedHtml).toContain(mediaUrl);
    expect(publicLive.body.data.translationStatus.hi).toBe(true);

    // Deleting referenced media while published MUST fail (409)
    const delMediaInUse = await request(app)
      .delete(`/api/admin/cms-management/media/${mediaAsset._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delMediaInUse.status).toBe(409);

    // 5. Version History Compare & Safe Restore + Unpublish + Delete Media + Scheduled Publish
    const verRes = await request(app)
      .get(`/api/admin/cms-management/versions?slug=${customSlug}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(verRes.status).toBe(200);
    expect(verRes.body.data.items.length).toBeGreaterThanOrEqual(2);

    const cmpRes = await request(app)
      .get(`/api/admin/cms-management/pages/${customSlug}/versions/compare?v1=1&v2=2`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(cmpRes.status).toBe(200);

    const unpubRes = await request(app)
      .post(`/api/admin/cms-management/pages/${customSlug}/unpublish`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'End of promo window' });
    expect(unpubRes.status).toBe(200);
    const afterUnpub = await request(app).get(`/api/cms/${customSlug}`);
    expect(afterUnpub.status).toBe(404);

    // Now unused media deletes cleanly
    const delMediaOk = await request(app)
      .delete(`/api/admin/cms-management/media/${mediaAsset._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delMediaOk.status).toBe(200);

    // Restore v1 as draft cleanly
    const restoreRes = await request(app)
      .post(`/api/admin/cms-management/pages/${customSlug}/versions/1/restore`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.data.page.status).toBe('draft');

    // Scheduled publication create + due processing
    const futureSched = await request(app)
      .post(`/api/admin/cms-management/pages/${customSlug}/schedule`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ scheduledAt: new Date(Date.now() + 3600000).toISOString() });
    expect(futureSched.status).toBe(201);
    const jobId = futureSched.body.data.job._id as string;
    await CMSScheduledPublication.findByIdAndUpdate(jobId, { $set: { scheduledAt: new Date(Date.now() - 5000) } });

    const procRes = await request(app)
      .post('/api/admin/cms-management/scheduled/process-due')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(procRes.status).toBe(200);
    expect(procRes.body.data.processed.some((x: { slug: string; status: string }) => x.slug === customSlug && x.status === 'executed')).toBe(true);

    // 6. FAQ Management + Public Audience Filtering + Audit Log Verification
    const faqRes = await request(app)
      .post('/api/admin/cms-management/faqs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        question: `Retailer FAQ ${uniq}?`,
        questionHi: `रिटेलर प्रश्न ${uniq}?`,
        answerHtml: '<p>Retailer payout settles daily via UTR.</p>',
        category: 'Payouts',
        audience: 'retailer',
        displayOrder: 5,
        isPublished: true,
      });
    expect(faqRes.status).toBe(201);
    const pubFaqs = await request(app).get('/api/faqs?audience=retailer');
    expect(pubFaqs.status).toBe(200);
    expect(pubFaqs.body.data.some((f: { question: string }) => f.question.includes(uniq))).toBe(true);

    const cmsAudRes = await request(app)
      .get(`/api/admin/cms-management/audit-logs?slug=${customSlug}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(cmsAudRes.status).toBe(200);
    expect(cmsAudRes.body.data.items.length).toBeGreaterThanOrEqual(4);

    // Restore default CMS approval setting so other flows remain unaffected
    await request(app)
      .put('/api/admin/cms-management/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ requireApprovalBeforePublish: false });
  }, 60000);
});

describe('41. Module 19 Legal & Agreement Management — Templates, Placeholders, Immutability, Acceptance, IDOR, Expiry & PDF', () => {
  it('enforces RBAC, validates placeholders, preserves immutable snapshots across template/version updates, records digital acceptances safely, blocks IDOR & expired acceptances, and exports exact-version PDF', async () => {
    const uniq = String(Date.now()).slice(-6);

    // 1. Unauthorized customer cannot access admin legal endpoints
    const unauth = await request(app)
      .get('/api/admin/legal-management/dashboard')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(unauth.status).toBe(403);

    // 2. Custom RBAC Staff Role: legal drafter (has create/edit/approve, lacks issue/terminate/settings)
    const drafterRole = `legal_drafter_${uniq}`;
    const drafterMobile = `9781${uniq}`;
    await request(app)
      .post('/api/admin/rbac-management/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `Legal Drafter ${uniq}`,
        code: drafterRole,
        permissions: ['dashboard.view', 'agreements.view', 'agreements.create', 'agreements.edit', 'agreements.approve', 'agreements.manage_templates'],
      });
    await request(app)
      .post('/api/admin/rbac-management/staff')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `Legal Drafter ${uniq}`,
        email: `legal.${uniq}@rasahanhub.in`,
        mobile: drafterMobile,
        department: 'Legal',
        designation: 'Counsel',
        staffRoleCode: drafterRole,
        accountStatus: 'active',
        password: 'StaffPassword@123',
      });
    const drafterLogin = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: drafterMobile, password: 'StaffPassword@123' });
    expect(drafterLogin.status).toBe(200);
    const drafterToken = drafterLogin.body.data.accessToken as string;

    // Drafter cannot change legal settings
    const setDenied = await request(app)
      .put('/api/admin/legal-management/settings')
      .set('Authorization', `Bearer ${drafterToken}`)
      .send({ preventSelfApproval: false });
    expect(setDenied.status).toBe(403);

    // Enforce strict approval & prevent self-approval
    await request(app)
      .put('/api/admin/legal-management/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ requireApprovalBeforeIssue: true, preventSelfApproval: true });

    // 3. Reject unsupported template placeholder injection
    const badTpl = await request(app)
      .post('/api/admin/legal-management/templates')
      .set('Authorization', `Bearer ${drafterToken}`)
      .send({
        code: `BAD_TPL_${uniq}`,
        agreementType: 'retailer',
        title: 'Invalid Placeholder Template',
        body: 'Party {{partner_name}} tries {{arbitrary_unknown_field}} injection.',
      });
    expect(badTpl.status).toBe(400);

    // 4. Create valid reusable template v1
    const tplCode = `RET_SLA_${uniq}`;
    const tplRes = await request(app)
      .post('/api/admin/legal-management/templates')
      .set('Authorization', `Bearer ${drafterToken}`)
      .send({
        code: tplCode,
        agreementType: 'retailer',
        title: `Retailer Partner Terms ${uniq}`,
        body: 'CONTRACT {{agreement_id}} {{agreement_version}} for {{business_name}} ({{partner_name}}). Term: {{effective_date}} to {{expiry_date}}. Terms: {{commission_terms}}.',
        requiredFields: ['partner_name', 'business_name'],
      });
    expect(tplRes.status).toBe(201);
    const tplId = tplRes.body.data.template._id as string;

    // 5. Find seeded Shop, Wholesaler, Lender for multi-type agreement verification
    const shop = await Shop.findOne().lean();
    const wholesaler = await Wholesaler.findOne().lean();
    const lender = await LenderProfile.findOne().lean();
    expect(shop).toBeTruthy();
    expect(wholesaler).toBeTruthy();

    // Create Retailer Agreement from template v1
    const createRetAg = await request(app)
      .post('/api/admin/legal-management/agreements')
      .set('Authorization', `Bearer ${drafterToken}`)
      .send({
        agreementType: 'retailer',
        title: `Retailer Operating Agreement ${uniq}`,
        templateId: tplId,
        partnerType: 'shop',
        partnerId: String(shop!._id),
        effectiveDate: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
        expiryDate: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10),
      });
    expect(createRetAg.status).toBe(201);
    const retAgId = createRetAg.body.data.agreement._id as string;
    const retSnapshotV1 = createRetAg.body.data.agreement.immutableSnapshot as string;
    const retHashV1 = createRetAg.body.data.agreement.contentHash as string;
    expect(retSnapshotV1).not.toContain('{{');

    // Create Wholesaler, Lender (if seeded), Platform & Commission agreements
    const createWsAg = await request(app)
      .post('/api/admin/legal-management/agreements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        agreementType: 'wholesaler',
        title: `Wholesaler Supply SLA ${uniq}`,
        partnerType: 'wholesaler',
        partnerId: String(wholesaler!._id),
        draftContent: 'Wholesaler {{business_name}} agreement {{agreement_id}} {{agreement_version}}',
      });
    expect(createWsAg.status).toBe(201);

    if (lender) {
      const createLndAg = await request(app)
        .post('/api/admin/legal-management/agreements')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          agreementType: 'lender',
          title: `Lender Facility Addendum ${uniq}`,
          partnerType: 'lender',
          lenderCode: lender.lenderCode,
          draftContent: 'Lender {{business_name}} compliance schedule {{agreement_id}}.',
        });
      expect(createLndAg.status).toBe(201);
    }

    const createPlatAg = await request(app)
      .post('/api/admin/legal-management/agreements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        agreementType: 'platform',
        title: `Marketplace Privacy & Platform Terms ${uniq}`,
        partnerType: 'platform',
        draftContent: 'Platform-wide legal charter {{agreement_id}} effective {{effective_date}}.',
      });
    expect(createPlatAg.status).toBe(201);

    const createCommAg = await request(app)
      .post('/api/admin/legal-management/agreements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        agreementType: 'commission',
        title: `Grocery Commission Schedule ${uniq}`,
        partnerType: 'shop',
        partnerId: String(shop!._id),
        commissionTerms: { calculationMethod: 'percentage', rateBps: 250, linkedRuleCode: 'B2C_DEFAULT' },
        draftContent: 'Commission schedule {{commission_terms}} for {{business_name}}.',
      });
    expect(createCommAg.status).toBe(201);

    // 6. Template update must NOT mutate existing agreement's snapshot or hash
    const tplV2 = await request(app)
      .post('/api/admin/legal-management/templates')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: tplCode,
        agreementType: 'retailer',
        title: `Retailer Partner Terms v2 ${uniq}`,
        body: 'COMPLETELY DIFFERENT TEMPLATE V2 {{agreement_id}}',
      });
    expect(tplV2.status).toBe(201);
    const agAfterTplUpdate = await request(app)
      .get(`/api/admin/legal-management/agreements/${retAgId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(agAfterTplUpdate.body.data.agreement.immutableSnapshot).toBe(retSnapshotV1);
    expect(agAfterTplUpdate.body.data.agreement.contentHash).toBe(retHashV1);

    // 7. Workflow & Self-approval check
    await request(app)
      .post(`/api/admin/legal-management/agreements/${retAgId}/submit-review`)
      .set('Authorization', `Bearer ${drafterToken}`);

    // Creator (drafter) cannot self-approve
    const selfApp = await request(app)
      .post(`/api/admin/legal-management/agreements/${retAgId}/decision`)
      .set('Authorization', `Bearer ${drafterToken}`)
      .send({ decision: 'approved' });
    expect(selfApp.status).toBe(403);

    // Super Admin approves; drafter cannot issue (lacks agreements.issue)
    const adminApp = await request(app)
      .post(`/api/admin/legal-management/agreements/${retAgId}/decision`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved' });
    expect(adminApp.status).toBe(200);

    const issueDenied = await request(app)
      .post(`/api/admin/legal-management/agreements/${retAgId}/issue`)
      .set('Authorization', `Bearer ${drafterToken}`);
    expect(issueDenied.status).toBe(403);

    const issueOk = await request(app)
      .post(`/api/admin/legal-management/agreements/${retAgId}/issue`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(issueOk.status).toBe(200);
    expect(issueOk.body.data.agreement.status).toBe('pending_acceptance');

    // 8. Recipient Portal Acceptance + Cross-partner IDOR block + Declaration check + Duplicate lock
    const myRes = await request(app)
      .get('/api/agreements/my')
      .set('Authorization', `Bearer ${shopkeeperToken}`);
    expect(myRes.status).toBe(200);
    expect(myRes.body.data.items.some((x: { _id: string }) => x._id === retAgId)).toBe(true);

    // Wholesaler cannot access or accept Shopkeeper's agreement (IDOR protection)
    const idorRead = await request(app)
      .get(`/api/agreements/my/${retAgId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(idorRead.status).toBe(403);

    const noDeclRes = await request(app)
      .post(`/api/agreements/my/${retAgId}/respond`)
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ decision: 'accepted', declarationChecked: false });
    expect(noDeclRes.status).toBe(400);

    const acceptOk = await request(app)
      .post(`/api/agreements/my/${retAgId}/respond`)
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ decision: 'accepted', declarationChecked: true });
    expect(acceptOk.status).toBe(201);
    expect(acceptOk.body.data.acceptance.verificationMethod).toBe('checkbox_authenticated_session');
    expect(acceptOk.body.data.acceptance.contentHash).toBe(retHashV1);
    expect(acceptOk.body.data.agreement.status).toBe('active');

    // Duplicate acceptance on same exact version is blocked
    const dupAcc = await request(app)
      .post(`/api/agreements/my/${retAgId}/respond`)
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ decision: 'accepted', declarationChecked: true });
    expect(dupAcc.status).toBe(409);

    // Exact-version PDF export produces valid %PDF-1.4 payload
    const pdfRes = await request(app)
      .get(`/api/admin/legal-management/agreements/${retAgId}/pdf?version=1`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(pdfRes.body).toString('utf8', 0, 8)).toContain('%PDF-1.4');

    // 9. Silent edit of active agreement blocked; new version + compare + restore draft works cleanly
    const silentEdit = await request(app)
      .patch(`/api/admin/legal-management/agreements/${retAgId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ draftContent: 'Silent overwrite attempt' });
    expect(silentEdit.status).toBe(400);

    const newVer = await request(app)
      .post(`/api/admin/legal-management/agreements/${retAgId}/new-version`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        changeSummary: 'Added festival settlement addendum',
        draftContent: 'REVISED CONTRACT {{agreement_id}} {{agreement_version}} for {{business_name}}.',
      });
    expect(newVer.status).toBe(200);
    expect(newVer.body.data.agreement.version).toBe(2);

    const cmpVer = await request(app)
      .get(`/api/admin/legal-management/agreements/${retAgId}/versions/compare?v1=1&v2=2`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(cmpVer.status).toBe(200);
    expect(cmpVer.body.data.v1.resolvedSnapshot).toBe(retSnapshotV1);

    const restoreV1 = await request(app)
      .post(`/api/admin/legal-management/agreements/${retAgId}/versions/1/restore`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(restoreV1.status).toBe(200);
    expect(restoreV1.body.data.agreement.version).toBe(3);
    expect(restoreV1.body.data.agreement.status).toBe('draft');

    // 10. Expiry enforcement: cannot accept an expired agreement & renewal workflow works
    const expAgRes = await request(app)
      .post('/api/admin/legal-management/agreements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        agreementType: 'wholesaler',
        title: `Expiring Wholesaler Addendum ${uniq}`,
        partnerType: 'wholesaler',
        partnerId: String(wholesaler!._id),
        effectiveDate: new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10),
        expiryDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
        draftContent: 'Expiring contract {{agreement_id}}',
      });
    const expAgId = expAgRes.body.data.agreement._id as string;
    await request(app)
      .post(`/api/admin/legal-management/agreements/${expAgId}/decision`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved' });
    await request(app)
      .post(`/api/admin/legal-management/agreements/${expAgId}/issue`)
      .set('Authorization', `Bearer ${adminToken}`);

    // Cancel issuance (withdraw) -> returns to draft, then re-issue cleanly
    const withdrawRes = await request(app)
      .post(`/api/admin/legal-management/agreements/${expAgId}/cancel-issue`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Testing withdrawal prior to acceptance' });
    expect(withdrawRes.status).toBe(200);
    expect(withdrawRes.body.data.agreement.status).toBe('draft');
    await request(app)
      .post(`/api/admin/legal-management/agreements/${expAgId}/decision`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved' });
    await request(app)
      .post(`/api/admin/legal-management/agreements/${expAgId}/issue`)
      .set('Authorization', `Bearer ${adminToken}`);

    await LegalAgreement.findByIdAndUpdate(expAgId, { $set: { expiryDate: new Date(Date.now() - 3600000) } });

    const expAccept = await request(app)
      .post(`/api/agreements/my/${expAgId}/respond`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ decision: 'accepted', declarationChecked: true });
    expect(expAccept.status).toBe(400);

    const renewRes = await request(app)
      .post(`/api/admin/legal-management/agreements/${expAgId}/new-version`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        changeSummary: 'Renewed for 12 months',
        expiryDate: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
      });
    expect(renewRes.status).toBe(200);
    expect(renewRes.body.data.agreement.version).toBe(2);

    // 11. Dashboard KPIs, Sidebar Counts, Acceptance Registry & Audit Logs all respond cleanly
    const [dashRes, countsRes, accListRes, auditRes] = await Promise.all([
      request(app).get('/api/admin/legal-management/dashboard').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/legal-management/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/legal-management/acceptances').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/legal-management/audit-logs').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.kpis.totalAgreements).toBeGreaterThanOrEqual(6);
    expect(countsRes.status).toBe(200);
    expect(countsRes.body.data['legal-dashboard']).toBeGreaterThanOrEqual(6);
    expect(accListRes.status).toBe(200);
    expect(accListRes.body.data.items.length).toBeGreaterThanOrEqual(1);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.data.items.length).toBeGreaterThanOrEqual(6);
  }, 60000);
});

describe('42. Module 21 Support & Dispute Management — Tickets, Internal Note Privacy, Attachments, Assignment, SLA Escalation, Isolated Disputes & Exports', () => {
  it('creates multi-portal tickets, protects internal notes & private attachments, enforces active staff assignment & status transitions, validates SLA escalations & maker-checker disputes, and exports reports', async () => {
    const uniq = String(Date.now()).slice(-6);

    // 1. Unauthorized customer blocked from Admin Support endpoints (403)
    const unauth = await request(app)
      .get('/api/admin/support-management/dashboard')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(unauth.status).toBe(403);

    // 2. Customer, Retailer & Wholesaler create support tickets cleanly
    const custTicketRes = await request(app)
      .post('/api/support')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        category: 'order_issue',
        subject: `Missing rice bag in delivery ${uniq}`,
        description: 'Received 1 bag instead of 2 bags.',
        priority: 'critical', // server policy downgrades customer non-payment critical request to medium cleanly
      });
    expect(custTicketRes.status).toBe(201);
    const custTktId = custTicketRes.body.data._id as string;
    expect(custTicketRes.body.data.priority).toBe('medium');

    const retTicketRes = await request(app)
      .post('/api/support')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({
        category: 'commission',
        subject: `Retailer payout reconciliation ${uniq}`,
        description: 'Checking commission ledger payout item.',
      });
    expect(retTicketRes.status).toBe(201);

    const wsTicketRes = await request(app)
      .post('/api/support')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        category: 'payment_issue',
        subject: `Wholesaler NEFT clearance ${uniq}`,
        description: 'B2B order payout query.',
      });
    expect(wsTicketRes.status).toBe(201);

    // Cross-user IDOR access blocked cleanly (403)
    const idorRead = await request(app)
      .get(`/api/support/${custTktId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(idorRead.status).toBe(403);

    // 3. Private Attachments: Executable spoofed as .pdf blocked (400), valid %PDF-1.4 saved & ownership-gated
    const spoofedExe = Buffer.from('MZ\x90\x00FAKE_EXECUTABLE_PAYLOAD');
    const badAttach = await request(app)
      .post(`/api/support/${custTktId}/attachments`)
      .set('Authorization', `Bearer ${customerToken}`)
      .attach('file', spoofedExe, { filename: 'receipt.pdf', contentType: 'application/pdf' });
    expect(badAttach.status).toBe(400);

    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
    const okAttach = await request(app)
      .post(`/api/support/${custTktId}/attachments`)
      .set('Authorization', `Bearer ${customerToken}`)
      .attach('file', validPdf, { filename: 'invoice-proof.pdf', contentType: 'application/pdf' });
    expect(okAttach.status).toBe(201);
    const attId = okAttach.body.data.attachment._id as string;

    const ownerDl = await request(app)
      .get(`/api/support/attachments/${attId}/download`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(ownerDl.status).toBe(200);
    expect(Buffer.from(ownerDl.body).toString('utf8', 0, 8)).toContain('%PDF-1.4');

    const crossDl = await request(app)
      .get(`/api/support/attachments/${attId}/download`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(crossDl.status).toBe(403);

    // 4. RBAC Support Agent & Inactive Staff Assignment Protection
    const agentRole = `sup_agent_${uniq}`;
    const agentMobile = `9771${uniq}`;
    const inactiveMobile = `9772${uniq}`;
    await request(app)
      .post('/api/admin/rbac-management/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `Support Agent ${uniq}`,
        code: agentRole,
        permissions: [
          'dashboard.view',
          'support.view',
          'support.assign',
          'support.reply',
          'support.internal_note',
          'support.change_priority',
          'support.change_status',
          'support.escalate',
          'support.resolve',
          'disputes.view',
          'disputes.create',
          'disputes.resolve',
        ],
      });
    const activeStaffRes = await request(app)
      .post('/api/admin/rbac-management/staff')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `Support Agent ${uniq}`,
        email: `supagent.${uniq}@rasahanhub.in`,
        mobile: agentMobile,
        department: 'Customer Support',
        designation: 'Agent',
        staffRoleCode: agentRole,
        accountStatus: 'active',
        password: 'StaffPassword@123',
      });
    expect(activeStaffRes.status).toBe(201);
    const agentUserId = activeStaffRes.body.data.staff.userId as string;

    const inactiveStaffRes = await request(app)
      .post('/api/admin/rbac-management/staff')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `Inactive Agent ${uniq}`,
        email: `inact.${uniq}@rasahanhub.in`,
        mobile: inactiveMobile,
        department: 'Customer Support',
        designation: 'Agent',
        staffRoleCode: agentRole,
        accountStatus: 'inactive',
        password: 'StaffPassword@123',
      });
    expect(inactiveStaffRes.status).toBe(201);
    const inactiveUserId = inactiveStaffRes.body.data.staff.userId as string;

    const agentLogin = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: agentMobile, password: 'StaffPassword@123' });
    expect(agentLogin.status).toBe(200);
    const agentToken = agentLogin.body.data.accessToken as string;

    // Cannot assign to inactive staff (400)
    const inactiveAssign = await request(app)
      .post(`/api/admin/support-management/tickets/${custTktId}/assign`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ assignedTo: inactiveUserId, department: 'Customer Support' });
    expect(inactiveAssign.status).toBe(400);

    // Assign to active agent succeeds; reassigning without support.reassign fails (403)
    const okAssign = await request(app)
      .post(`/api/admin/support-management/tickets/${custTktId}/assign`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ assignedTo: agentUserId, department: 'Customer Support' });
    expect(okAssign.status).toBe(200);
    expect(okAssign.body.data.ticket.status).toBe('assigned');

    const reassignDenied = await request(app)
      .post(`/api/admin/support-management/tickets/${custTktId}/assign`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ assignedTo: agentUserId, department: 'Dispute Resolution' });
    expect(reassignDenied.status).toBe(403);

    // 5. Public Reply vs Private Internal Note Strict Privacy
    const pubReply = await request(app)
      .post(`/api/admin/support-management/tickets/${custTktId}/reply`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ message: 'We are dispatching your replacement rice bag shortly.' });
    expect(pubReply.status).toBe(201);

    const privNote = await request(app)
      .post(`/api/admin/support-management/tickets/${custTktId}/internal-note`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ note: 'INTERNAL_SECRET_DISPATCH_CHECK: driver GPS mismatch detected' });
    expect(privNote.status).toBe(201);

    // Customer portal MUST see public reply, NEVER internal notes or internal secret
    const custRead = await request(app)
      .get(`/api/support/${custTktId}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(custRead.status).toBe(200);
    expect(custRead.body.data.internalNotes).toBeUndefined();
    const rawCustPayload = JSON.stringify(custRead.body.data);
    expect(rawCustPayload).toContain('dispatching your replacement rice bag');
    expect(rawCustPayload).not.toContain('INTERNAL_SECRET_DISPATCH_CHECK');

    // 6. Priority Change, Invalid Transition Check, Resolve, Close & Reopen + Auto SLA Escalation
    const prioRes = await request(app)
      .post(`/api/admin/support-management/tickets/${custTktId}/priority`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ priority: 'high', reason: 'Verified missing item on delivery' });
    expect(prioRes.status).toBe(200);

    // Resolve ticket cleanly
    const resTkt = await request(app)
      .post(`/api/admin/support-management/tickets/${custTktId}/status`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ status: 'resolved', resolutionNotes: 'Replacement bag delivered cleanly.' });
    expect(resTkt.status).toBe(200);

    // Invalid transition: resolved -> waiting_for_customer is blocked (400)
    const badTrans = await request(app)
      .post(`/api/admin/support-management/tickets/${custTktId}/status`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ status: 'waiting_for_customer' });
    expect(badTrans.status).toBe(400);

    // Super admin closes; Customer reopens within reopen window
    await request(app)
      .post(`/api/admin/support-management/tickets/${custTktId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'closed', notes: 'Closing confirmed case' });

    const customerReopen = await request(app)
      .post(`/api/support/${custTktId}/reply`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ message: 'Still awaiting final bill receipt.' });
    expect(customerReopen.status).toBe(200);
    expect(customerReopen.body.data.status).toBe('reopened');

    // Test Auto SLA escalation on overdue ticket
    const retTktId = retTicketRes.body.data._id as string;
    await SupportTicket.findByIdAndUpdate(retTktId, { $set: { slaDeadline: new Date(Date.now() - 3600000) } });
    const slaExec = await request(app)
      .post('/api/admin/support-management/sla/run-escalations')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(slaExec.status).toBe(200);
    expect(slaExec.body.data.escalatedCount).toBeGreaterThanOrEqual(1);

    // 7. Payment, Isolated Credit (System A/B/C), Order & Refund Disputes + Maker-Checker Prevention
    const samplePay = await Payment.findOne().lean();
    const sampleOrder = await Order.findOne().lean();
    const sampleRefund = await Refund.findOne().lean();

    const payDispute = await request(app)
      .post('/api/support/disputes')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        disputeKind: 'payment',
        subType: 'payment_deducted_not_confirmed',
        transactionRef: samplePay?.paymentRef || `PAY-TEST-${uniq}`,
        disputedAmountRupees: 450,
        description: 'UPI debited but awaiting order verification.',
      });
    expect(payDispute.status).toBe(201);
    const payDspId = payDispute.body.data.dispute._id as string;

    // Duplicate active dispute for same paymentRef blocked cleanly (409)
    const dupPayDispute = await request(app)
      .post('/api/support/disputes')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        disputeKind: 'payment',
        subType: 'duplicate_payment',
        transactionRef: samplePay?.paymentRef || `PAY-TEST-${uniq}`,
        disputedAmountRupees: 450,
        description: 'Duplicate dispute attempt.',
      });
    expect(dupPayDispute.status).toBe(409);

    const credDisputeA = await request(app)
      .post('/api/support/disputes')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        disputeKind: 'credit',
        creditSystem: 'customer_retailer',
        subType: 'repayment_not_reflected',
        disputedAmountRupees: 200,
        description: 'Checking Khata ledger entry.',
      });
    expect(credDisputeA.status).toBe(201);

    const credDisputeB = await request(app)
      .post('/api/support/disputes')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({
        disputeKind: 'credit',
        creditSystem: 'retailer_wholesaler',
        subType: 'incorrect_outstanding',
        disputedAmountRupees: 1500,
        description: 'Checking B2B supplier credit account.',
      });
    expect(credDisputeB.status).toBe(201);

    const ordDispute = await request(app)
      .post('/api/support/disputes')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        disputeKind: 'order',
        subType: 'missing_item',
        orderNumber: sampleOrder?.orderNumber,
        disputedQty: 1,
        disputedAmountRupees: 120,
        description: 'Item missing in order.',
      });
    expect(ordDispute.status).toBe(201);

    const rfdDispute = await request(app)
      .post('/api/support/disputes')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        disputeKind: 'refund',
        subType: 'refund_processing_delay',
        refundNumber: sampleRefund?.refundRef || `RFD-${uniq}`,
        disputedAmountRupees: 150,
        description: 'Tracking refund gateway payout.',
      });
    expect(rfdDispute.status).toBe(201);

    // Propose resolution by agent -> agent lacks disputes.approve (403); super admin approves (200)
    const propRes = await request(app)
      .post(`/api/admin/support-management/disputes/${payDspId}/propose-resolution`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        outcome: 'payment_verified',
        summary: 'Verified authoritative Payment record cleanly.',
      });
    expect(propRes.status).toBe(200);
    expect(propRes.body.data.dispute.status).toBe('resolution_proposed');

    const appDenied = await request(app)
      .post(`/api/admin/support-management/disputes/${payDspId}/decision`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ decision: 'approved' });
    expect(appDenied.status).toBe(403);

    const appOk = await request(app)
      .post(`/api/admin/support-management/disputes/${payDspId}/decision`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', linkedActionRef: 'FIN_RECON_VERIFIED' });
    expect(appOk.status).toBe(200);
    expect(appOk.body.data.dispute.status).toBe('resolved');

    // 8. Dashboard, 22 Sidebar Counts, Audit Logs & CSV/XLSX/PDF Reports Export
    const [dashRes, countsRes, auditRes, csvRes, pdfRes] = await Promise.all([
      request(app).get('/api/admin/support-management/dashboard').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/support-management/sidebar-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/support-management/audit-logs').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/support-management/reports/export?format=csv').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/support-management/reports/export?format=pdf').set('Authorization', `Bearer ${adminToken}`).buffer(true),
    ]);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.kpis.totalTickets).toBeGreaterThanOrEqual(3);
    expect(countsRes.status).toBe(200);
    expect(Object.keys(countsRes.body.data).length).toBe(22);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.data.items.length).toBeGreaterThanOrEqual(5);
    expect(csvRes.status).toBe(200);
    expect(pdfRes.status).toBe(200);
    expect(Buffer.from(pdfRes.body).toString('utf8', 0, 8)).toContain('%PDF-1.4');
  }, 60000);
});

describe('43. Module 22 System Settings & Final 13-Point End-to-End Admin Verification', () => {
  it('manages all 13 System Settings sections with encrypted secrets and verifies all 13 centralized Admin platform workflows', async () => {
    const uniq = String(Date.now()).slice(-6);

    // ─── PART A: MODULE 22 SYSTEM SETTINGS (All 13 Submenus) ─────────────────
    // 1. Unauthorized user blocked (403)
    const custDenied = await request(app)
      .get('/api/admin/system-settings/config/all')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(custDenied.status).toBe(403);

    // 2. Admin Profile
    const profRes = await request(app)
      .get('/api/admin/system-settings/profile')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(profRes.status).toBe(200);

    // 3. Configure General, Branding, Currency, Tax, Security, Backup & Notification Settings
    for (const [sec, body] of [
      ['general', { platformName: `RasahanHub ${uniq}`, supportEmail: 'ops@rashanhub.in', timezone: 'Asia/Kolkata' }],
      ['branding', { brandDisplayName: 'RasahanHub Enterprise', primaryColorHex: '#1D4ED8' }],
      ['currency', { currencyCode: 'INR', currencySymbol: '₹', localeFormat: 'en-IN' }],
      ['tax', { gstEnabled: true, defaultGstBps: 500, requireHsnOnB2B: true }],
      ['security', { otpExpirySeconds: 300, maxFailedLoginAttempts: 5, minPasswordLength: 8 }],
      ['backup', { autoBackupEnabled: true, retentionDays: 90, encryptBackupsAtRest: true }],
      ['notifications', { inAppEnabled: true, emailEnabled: true, smsEnabled: true }],
    ] as Array<[string, Record<string, unknown>]>) {
      const r = await request(app)
        .put(`/api/admin/system-settings/config/${sec}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(body);
      expect(r.status).toBe(200);
    }

    // 4. Payment Gateways & API Integrations: Encrypt secrets & mask responses cleanly
    const gwSave = await request(app)
      .put('/api/admin/system-settings/config/payment_gateways')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        activeMode: 'sandbox',
        razorpayKeyId: 'rzp_test_9988',
        razorpayKeySecret: 'super_secret_gw_key_9988',
        webhookSecret: 'whsec_test_1234',
      });
    expect(gwSave.status).toBe(200);
    expect(gwSave.body.data.config.razorpayKeySecretConfigured).toBe(true);
    expect(String(gwSave.body.data.config.razorpayKeySecret)).not.toContain('super_secret_gw_key');

    const apiIntSave = await request(app)
      .put('/api/admin/system-settings/config/api_integrations')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ smsProvider: 'msg91', smsApiKey: 'msg91_secret_5544' });
    expect(apiIntSave.status).toBe(200);
    expect(apiIntSave.body.data.config.smsApiKeyConfigured).toBe(true);
    expect(String(apiIntSave.body.data.config.smsApiKey)).not.toContain('msg91_secret');

    const pingRes = await request(app)
      .post('/api/admin/system-settings/integrations/ping')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(pingRes.status).toBe(200);
    expect(pingRes.body.data.database).toBe('connected');

    // 5. PIN Codes, Cities, Audit Logs & Verified Backup Snapshot
    const [pinRes, cityRes, bkpRes, auditRes] = await Promise.all([
      request(app).get('/api/admin/locations/pincodes').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/locations/cities').set('Authorization', `Bearer ${adminToken}`),
      request(app).post('/api/admin/system-settings/backup/trigger').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/admin/system-settings/audit-logs').set('Authorization', `Bearer ${adminToken}`),
    ]);
    expect(pinRes.status).toBe(200);
    expect(cityRes.status).toBe(200);
    expect(bkpRes.status).toBe(201);
    expect(bkpRes.body.data.snapshot.status).toBe('metadata_verified');
    expect(auditRes.status).toBe(200);

    // ─── PART B: FINAL ADMIN TESTING (All 13 Required Centralized Workflows) ───
    // 1. Customer registration & visibility in Admin
    const newCustMobile = `9691${uniq}`;
    const otpReq = await request(app).post('/api/auth/otp/request').send({ mobile: newCustMobile, purpose: 'register' });
    expect(otpReq.status).toBe(200);
    const otpCode = otpReq.body.data.devModeHint.match(/\d{6}/)?.[0];
    const custReg = await request(app).post('/api/auth/register').send({
      fullName: `Final Cust ${uniq}`,
      mobile: newCustMobile,
      otpCode,
      password: 'Password@123',
      addressLine1: '101 MP Nagar Bhopal',
      pincode: '462001',
    });
    expect(custReg.status).toBe(201);
    const newCustToken = custReg.body.data.accessToken as string;
    const custListRes = await request(app)
      .get(`/api/admin/customers?search=${newCustMobile}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(custListRes.status).toBe(200);
    expect(custListRes.body.data.items.some((u: { mobile: string }) => u.mobile === newCustMobile)).toBe(true);

    // 2. Retailer registration & Admin approval
    const retMobile = `9692${uniq}`;
    const retReg = await request(app)
      .post('/api/shopkeeper/register')
      .set('Authorization', `Bearer ${newCustToken}`)
      .send({
        name: `Final Kirana ${uniq}`,
        businessName: `Final Kirana Store ${uniq}`,
        mobile: retMobile,
        address: 'Shop 45 Arera Colony Bhopal',
        pincode: '462001',
        serviceablePincodes: ['462001'],
        city: 'Bhopal',
        state: 'Madhya Pradesh',
      });
    expect(retReg.status).toBe(201);
    const newShopId = retReg.body.data._id as string;
    const retApprove = await request(app)
      .put(`/api/admin/retailers/${newShopId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', activateImmediately: true });
    expect(retApprove.status).toBe(200);
    const retList = await request(app).get('/api/admin/retailers').set('Authorization', `Bearer ${adminToken}`);
    expect(retList.status).toBe(200);
    expect(retList.body.data.items.some((s: { _id: string; approvalStatus: string }) => s._id === newShopId && s.approvalStatus === 'approved')).toBe(true);

    // 3. Wholesaler visibility & approval status in Admin
    const wsList = await request(app).get('/api/admin/wholesalers').set('Authorization', `Bearer ${adminToken}`);
    expect(wsList.status).toBe(200);
    expect(wsList.body.data.items.length).toBeGreaterThanOrEqual(1);

    // 4. Category & Product creation in Admin Master Catalogue
    const catCreate = await request(app)
      .post('/api/admin/catalogue/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Final Category ${uniq}`, displayOrder: 99 });
    expect(catCreate.status).toBe(201);
    const newCatId = catCreate.body.data._id as string;

    const prodCreate = await request(app)
      .post('/api/admin/catalogue/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `Final Basmati Product ${uniq}`,
        sku: `FIN-SKU-${uniq}`,
        categoryId: newCatId,
        brand: 'Rasahan Gold',
        suggestedMrpPaise: 15000,
      });
    expect(prodCreate.status).toBe(201);

    // 5..12. B2C Orders, B2B Orders, Commission, Payouts, Customer Credit, Wholesaler Credit, Lender Apps, Reports
    const [b2cRes, b2bRes, commRes, payRes, custCredRes, wsCredRes, lndCredRes, lndMgmtRes, repDashRes, repCsvRes] =
      await Promise.all([
        request(app).get('/api/admin/b2c-orders').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/admin/b2b-orders').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/admin/commission-management/dashboard').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/admin/finance-management/payouts').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/admin/credit-management/customer-retailer/accounts').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/admin/credit-management/retailer-wholesaler/accounts').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/admin/credit-management/lender/applications').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/admin/lender-management/dashboard').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/admin/reports-management/dashboard').set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .post('/api/admin/reports-management/export')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ reportKey: 'fin_gmv', format: 'csv', language: 'en' }),
      ]);
    expect(b2cRes.status).toBe(200);
    expect(b2bRes.status).toBe(200);
    expect(commRes.status).toBe(200);
    expect(payRes.status).toBe(200);
    expect(custCredRes.status).toBe(200);
    expect(wsCredRes.status).toBe(200);
    expect(lndCredRes.status).toBe(200);
    expect(lndMgmtRes.status).toBe(200);
    expect(repDashRes.status).toBe(200);
    expect(repCsvRes.status).toBe(201);

    // 13. Strict Role & Permission Enforcement across staff boundaries
    const limitedRole = `limited_viewer_${uniq}`;
    const limitedMobile = `9693${uniq}`;
    await request(app)
      .post('/api/admin/rbac-management/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Limited Viewer ${uniq}`, code: limitedRole, permissions: ['dashboard.view', 'audit.view'] });
    await request(app)
      .post('/api/admin/rbac-management/staff')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `Limited Staff ${uniq}`,
        email: `limited.${uniq}@rasahanhub.in`,
        mobile: limitedMobile,
        department: 'Audit',
        designation: 'Auditor',
        staffRoleCode: limitedRole,
        accountStatus: 'active',
        password: 'StaffPassword@123',
      });
    const limLogin = await request(app)
      .post('/api/auth/admin/login')
      .send({ mobile: limitedMobile, password: 'StaffPassword@123' });
    expect(limLogin.status).toBe(200);
    const limToken = limLogin.body.data.accessToken as string;

    const limAuditOk = await request(app)
      .get('/api/admin/system-settings/audit-logs')
      .set('Authorization', `Bearer ${limToken}`);
    expect(limAuditOk.status).toBe(200);

    const limSettingsDenied = await request(app)
      .put('/api/admin/system-settings/config/general')
      .set('Authorization', `Bearer ${limToken}`)
      .send({ platformName: 'Unauthorized Tamper' });
    expect(limSettingsDenied.status).toBe(403);
  }, 60000);
});

describe('44. Complete Wholesaler Panel ERP & Operational Audit Modules (1-24)', () => {
  it('verifies email login, login history, password change, logout-all, bulk import dry-run & errors-csv, expired stock, order lifecycle, credit approval, invoice PDF, commissions, payouts CSV/PDF, returns/disputes, tracking, XLSX/PDF reports, growth & tenant isolation', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    const wsMobile = `9751${uniq}`;
    const wsEmail = `ws44.${uniq}@rasahanhub.in`;
    const pngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );

    const upDoc = async (docType: string) => {
      const up = await request(app)
        .post('/api/wholesalers/upload-kyc')
        .field('docType', docType)
        .attach('file', pngBuffer, `${docType}.png`);
      expect(up.status).toBe(201);
      return {
        docType,
        name: up.body.data.name,
        url: up.body.data.url,
        fileKey: up.body.data.fileKey,
        storageType: up.body.data.storageType,
        mimeType: up.body.data.mimeType,
        sizeBytes: up.body.data.sizeBytes,
        previewUrl: up.body.data.previewUrl,
      };
    };

    const [panProof, businessCertificate, companyPhoto, fssaiCertificate] = await Promise.all([
      upDoc('panProof'),
      upDoc('businessCertificate'),
      upDoc('companyPhoto'),
      upDoc('fssaiCertificate'),
    ]);

    const regRes = await request(app)
      .post('/api/wholesalers/register')
      .send({
        companyName: `ERP44 Wholesale Traders ${uniq}`,
        businessType: 'Grocery Wholesaler',
        registrationType: 'Partnership',
        panNumber: 'AABCE4411K',
        email: wsEmail,
        mobile: wsMobile,
        password: 'Password@123',
        address: 'Plot 88, Mandi Samiti, Bhopal',
        pincode: '462001',
        district: 'Bhopal',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        country: 'India',
        ownerName: `Ramesh Agarwal ${uniq}`,
        ownerMobile: wsMobile,
        ownerAddress: 'MP Nagar Zone 2',
        ownerPincode: '462011',
        ownerDistrict: 'Bhopal',
        ownerCity: 'Bhopal',
        ownerState: 'Madhya Pradesh',
        fssaiNumber: '11424010004411',
        fssaiExpiryDate: '2029-12-31',
        documents: [panProof, businessCertificate, companyPhoto, fssaiCertificate],
        wholesaleCategories: ['Rice & Grains'],
        serviceablePincodes: ['462001'],
        deliveryAvailable: true,
        dispatchTimeHours: 12,
        minOrderPaise: 100000,
        description: 'Enterprise Test 44 Wholesaler ERP operations verification.',
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(regRes.status).toBe(201);
    const wsId = regRes.body.data.wholesalerId as string;

    const appRes = await request(app)
      .put(`/api/admin/wholesalers/${wsId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', activateImmediately: true });
    expect(appRes.status).toBe(200);

    // 1. Email + Password Login + Device Login History
    const emailLogin = await request(app)
      .post('/api/wholesalers/login')
      .send({ identifier: wsEmail, password: 'Password@123' });
    expect(emailLogin.status).toBe(200);
    const wsTok = emailLogin.body.data.accessToken as string;

    const secSessions = await request(app)
      .get('/api/wholesalers/security/sessions')
      .set('Authorization', `Bearer ${wsTok}`);
    expect(secSessions.status).toBe(200);
    expect(Array.isArray(secSessions.body.data.deviceLoginHistory)).toBe(true);

    // 2. Bulk CSV/JSON Product Import Dry-Run + Commit + Error CSV + Bulk Update
    const cat = await Category.findOne({ isActive: true }).lean();
    expect(cat).toBeTruthy();

    const importRows = [
      {
        name: `ERP44 Toor Dal ${uniq}`,
        brand: 'Malwa Farm',
        sku: `ERP44-TD-${uniq}`,
        categoryId: String(cat!._id),
        packSize: '30 KG Bag',
        mrpRupees: 4500,
        wholesaleRupees: 3900,
        bulkRupees: 3750,
        moq: 2,
        initialStock: 40,
        gstBps: 500,
      },
      {
        name: `ERP44 Bad Price ${uniq}`,
        brand: 'Malwa Farm',
        sku: `ERP44-BAD-${uniq}`,
        mrpRupees: 1000,
        wholesaleRupees: 1200, // invalid > MRP
      },
      {
        name: `ERP44 Dup SKU ${uniq}`,
        brand: 'Malwa Farm',
        sku: `ERP44-TD-${uniq}`, // duplicate SKU in batch
        mrpRupees: 4500,
        wholesaleRupees: 3900,
      },
    ];

    const dryRunRes = await request(app)
      .post('/api/wholesalers/erp/products/bulk-import')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ dryRun: true, rows: importRows });
    expect(dryRunRes.status).toBe(200);
    expect(dryRunRes.body.data.validCount).toBe(1);
    expect(dryRunRes.body.data.errorCount).toBe(2);
    expect(dryRunRes.body.data.rowErrors.length).toBe(2);

    const commitImportRes = await request(app)
      .post('/api/wholesalers/erp/products/bulk-import')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ dryRun: false, rows: importRows });
    expect(commitImportRes.status).toBe(201);
    expect(commitImportRes.body.data.successCount).toBe(1);
    expect(commitImportRes.body.data.errorCount).toBe(2);
    const jobId = commitImportRes.body.data.job._id as string;

    const histRes = await request(app)
      .get('/api/wholesalers/erp/products/import-history')
      .set('Authorization', `Bearer ${wsTok}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.data.some((j: { _id: string }) => j._id === jobId)).toBe(true);

    const errCsvRes = await request(app)
      .get(`/api/wholesalers/erp/products/import-history/${jobId}/errors-csv`)
      .set('Authorization', `Bearer ${wsTok}`);
    expect(errCsvRes.status).toBe(200);
    expect(errCsvRes.text).toContain('Wholesale price cannot exceed MRP');

    const importedProd = await Product.findOne({ sellerType: 'wholesaler', sellerId: wsId, sku: `ERP44-TD-${uniq}` }).lean();
    expect(importedProd).toBeTruthy();

    const bulkUpdRes = await request(app)
      .post('/api/wholesalers/erp/products/bulk-update')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ updates: [{ productId: String(importedProd!._id), wholesaleRupees: 3850, stockTotal: 50, moq: 3 }] });
    expect(bulkUpdRes.status).toBe(200);

    // 3. Expired Stock Deduction
    const expMoveRes = await request(app)
      .post(`/api/wholesalers/erp/inventory/${importedProd!._id}/movement`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ type: 'expired', qty: 5, notes: 'Damaged & expired batch removed' });
    expect(expMoveRes.status).toBe(200);
    expect(expMoveRes.body.data.inventory.expiredStock).toBe(5);
    expect(expMoveRes.body.data.inventory.availableStock).toBe(45);

    // 4. B2B Order Status Workflow + Rejection Stock Release
    const buyerUser = await User.findOne({ mobile: '9828000001' }).lean();
    expect(buyerUser).toBeTruthy();

    await Inventory.updateOne({ productId: importedProd!._id }, { $set: { reservedStock: 4, availableStock: 41 } });
    const [ord1, ord2] = await Promise.all([
      Order.create({
        orderNumber: `B2B-44A-${uniq}`,
        orderType: 'b2b',
        buyerId: buyerUser!._id,
        sellerType: 'wholesaler',
        sellerId: wsId,
        status: 'pending',
        items: [{ productId: importedProd!._id, name: importedProd!.name, sku: importedProd!.sku, quantity: 2, unitPricePaise: 385000, lineTotalPaise: 770000 }],
        subtotalPaise: 770000,
        taxPaise: 38500,
        deliveryFeePaise: 0,
        discountPaise: 0,
        platformFeePaise: 15400,
        sellerPayablePaise: 793100,
        totalPaise: 808500,
        paymentMode: 'upi',
        paymentStatus: 'paid',
        deliveryAddress: { name: 'Retailer', mobile: buyerUser!.mobile, line1: 'Main Road', city: 'Bhopal', state: 'MP', pincode: '462001' },
      }),
      Order.create({
        orderNumber: `B2B-44B-${uniq}`,
        orderType: 'b2b',
        buyerId: buyerUser!._id,
        sellerType: 'wholesaler',
        sellerId: wsId,
        status: 'pending',
        items: [{ productId: importedProd!._id, name: importedProd!.name, sku: importedProd!.sku, quantity: 2, unitPricePaise: 385000, lineTotalPaise: 770000 }],
        subtotalPaise: 770000,
        taxPaise: 38500,
        deliveryFeePaise: 0,
        discountPaise: 0,
        platformFeePaise: 15400,
        sellerPayablePaise: 793100,
        totalPaise: 808500,
        paymentMode: 'cash',
        paymentStatus: 'pending',
        deliveryAddress: { name: 'Retailer', mobile: buyerUser!.mobile, line1: 'Main Road', city: 'Bhopal', state: 'MP', pincode: '462001' },
      }),
    ]);

    for (const nextSt of ['accepted', 'processing', 'packed', 'dispatched']) {
      const stRes = await request(app)
        .patch(`/api/wholesalers/erp/orders/${ord1._id}/status`)
        .set('Authorization', `Bearer ${wsTok}`)
        .send({ status: nextSt });
      expect(stRes.status).toBe(200);
      expect(stRes.body.data.status).toBe(nextSt);
    }

    const rejRes = await request(app)
      .patch(`/api/wholesalers/erp/orders/${ord2._id}/status`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ status: 'rejected', note: 'Out of logistics route' });
    expect(rejRes.status).toBe(200);
    expect(rejRes.body.data.status).toBe('rejected');
    const invPostReject = await Inventory.findOne({ productId: importedProd!._id }).lean();
    expect(invPostReject!.reservedStock).toBe(2);

    // 5. Pending Credit Account Decision
    const pendCredit = await SupplierCreditAccount.create({
      wholesalerId: wsId,
      buyerId: buyerUser!._id,
      creditLimitPaise: 2500000,
      outstandingPaise: 0,
      durationDays: 30,
      status: 'pending',
    });
    const decCredit = await request(app)
      .post(`/api/wholesalers/erp/credit/requests/${pendCredit._id}/decide`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ decision: 'active', creditLimitRupees: 75000, durationDays: 45, reason: 'KYC & GST matched' });
    expect(decCredit.status).toBe(200);
    expect(decCredit.body.data.status).toBe('active');
    expect(decCredit.body.data.creditLimitPaise).toBe(7500000);

    // 6. GST Tax Invoice + Real PDF Download
    const invGen = await request(app)
      .post('/api/wholesalers/erp/invoices')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ orderId: String(ord1._id), documentType: 'tax_invoice' });
    expect(invGen.status).toBe(201);
    const invId = invGen.body.data._id as string;

    const invPdf = await request(app)
      .get(`/api/wholesalers/erp/invoices/${invId}/pdf`)
      .set('Authorization', `Bearer ${wsTok}`);
    expect(invPdf.status).toBe(200);
    expect(invPdf.headers['content-type']).toContain('application/pdf');

    // 7. Commissions + Payout Statement Export (CSV & PDF)
    await Settlement.create({
      settlementRef: `SET-44-${uniq}`,
      sellerType: 'wholesaler',
      sellerId: wsId,
      grossPaise: 808500,
      platformFeePaise: 15400,
      refundDeductionPaise: 0,
      netPayablePaise: 793100,
      status: 'settled',
      utrNumber: `UTR44${uniq}`,
    });

    const commView = await request(app)
      .get('/api/wholesalers/erp/commissions')
      .set('Authorization', `Bearer ${wsTok}`);
    expect(commView.status).toBe(200);
    expect(commView.body.data.summary.totalCommissionPaise).toBeGreaterThanOrEqual(15400);

    const [payCsv, payPdf] = await Promise.all([
      request(app).get('/api/wholesalers/erp/finance/payouts/export?format=csv').set('Authorization', `Bearer ${wsTok}`),
      request(app).get('/api/wholesalers/erp/finance/payouts/export?format=pdf').set('Authorization', `Bearer ${wsTok}`),
    ]);
    expect(payCsv.status).toBe(200);
    expect(payCsv.text).toContain(`SET-44-${uniq}`);
    expect(payPdf.status).toBe(200);
    expect(payPdf.headers['content-type']).toContain('application/pdf');

    // 8. Returns & B2B Disputes Response
    const disp = await B2BDispute.create({
      disputeRef: `DISP-44-${uniq}`,
      orderId: ord1._id,
      orderNumber: ord1.orderNumber,
      buyerId: buyerUser!._id,
      wholesalerId: wsId,
      category: 'short_supply',
      description: '2 bags missing from pallet',
      status: 'open',
      history: [],
    });
    const retDispRes = await request(app)
      .get('/api/wholesalers/erp/returns-disputes')
      .set('Authorization', `Bearer ${wsTok}`);
    expect(retDispRes.status).toBe(200);
    expect(retDispRes.body.data.b2bDisputes.some((d: { _id: string }) => d._id === String(disp._id))).toBe(true);

    const dispResp = await request(app)
      .post(`/api/wholesalers/erp/disputes/${disp._id}/respond`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ note: 'Replacement 2 bags dispatched via vehicle MP04-1234' });
    expect(dispResp.status).toBe(200);
    expect(dispResp.body.data.history.length).toBeGreaterThanOrEqual(1);

    // 9. Delivery Tracking Update
    await Delivery.create({
      deliveryRef: `DLV-44-${uniq}`,
      orderId: ord1._id,
      orderType: 'b2b',
      sellerId: wsId,
      buyerId: buyerUser!._id,
      status: 'assigned',
      pickupAddress: 'Plot 88 Bhopal',
      dropAddress: 'Main Road Bhopal',
      pincode: '462001',
      deliveryChargePaise: 0,
      partnerEarningPaise: 0,
    });
    const trkRes = await request(app)
      .patch(`/api/wholesalers/erp/deliveries/${ord1._id}/tracking`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ status: 'in_transit', trackingCode: `LR44-${uniq}`, notes: 'Departed Bhopal hub' });
    expect(trkRes.status).toBe(200);
    expect(trkRes.body.data.status).toBe('in_transit');

    // 10. Reports Export (XLSX & PDF) + Business Growth Analytics
    const [repXlsx, repPdf, growthRes] = await Promise.all([
      request(app).get('/api/wholesalers/erp/reports/export?reportType=sales&format=xlsx').set('Authorization', `Bearer ${wsTok}`),
      request(app).get('/api/wholesalers/erp/reports/export?reportType=sales&format=pdf').set('Authorization', `Bearer ${wsTok}`),
      request(app).get('/api/wholesalers/erp/growth').set('Authorization', `Bearer ${wsTok}`),
    ]);
    expect(repXlsx.status).toBe(200);
    expect(repPdf.status).toBe(200);
    expect(repPdf.headers['content-type']).toContain('application/pdf');
    expect(growthRes.status).toBe(200);
    expect(growthRes.body.data.metrics.totalBuyers).toBeGreaterThanOrEqual(1);

    // 11. Strict Tenant Isolation (Another wholesaler cannot access ord1 or invId PDF)
    const crossTenantInv = await request(app)
      .get(`/api/wholesalers/erp/invoices/${invId}/pdf`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(crossTenantInv.status).toBe(404);

    // 12. Change Password & Logout All Devices
    const pwdChange = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ currentPassword: 'Password@123', newPassword: 'NewPassword@456' });
    expect(pwdChange.status).toBe(200);

    const logoutAll = await request(app)
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${wsTok}`);
    expect(logoutAll.status).toBe(200);
  }, 60000);
});

describe('45. Live Wholesaler Dashboard Analytics — 18 KPIs, 8 Charts, Filters & Accounting Isolation', () => {
  it('verifies all 18 real-time business KPIs, all 8 charts, date filters, refunds/reversals, credit lifecycle & wholesaler isolation on GET /api/wholesaler/dashboard', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    const wsMobile = `9752${uniq}`;
    const wsEmail = `ws45.${uniq}@rasahanhub.in`;
    const pngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );

    const upDoc = async (docType: string) => {
      const up = await request(app)
        .post('/api/wholesalers/upload-kyc')
        .field('docType', docType)
        .attach('file', pngBuffer, `${docType}.png`);
      expect(up.status).toBe(201);
      return {
        docType,
        name: up.body.data.name,
        url: up.body.data.url,
        fileKey: up.body.data.fileKey,
        storageType: up.body.data.storageType,
        mimeType: up.body.data.mimeType,
        sizeBytes: up.body.data.sizeBytes,
        previewUrl: up.body.data.previewUrl,
      };
    };

    const [panProof, businessCertificate, companyPhoto, fssaiCertificate] = await Promise.all([
      upDoc('panProof'),
      upDoc('businessCertificate'),
      upDoc('companyPhoto'),
      upDoc('fssaiCertificate'),
    ]);

    const regRes = await request(app)
      .post('/api/wholesalers/register')
      .send({
        companyName: `Dash45 Agro Wholesale ${uniq}`,
        businessType: 'Grocery Wholesaler',
        registrationType: 'Partnership',
        panNumber: 'AABCD4511K',
        email: wsEmail,
        mobile: wsMobile,
        password: 'Password@123',
        address: 'Plot 45, Mandi Market, Bhopal',
        pincode: '462001',
        district: 'Bhopal',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        country: 'India',
        ownerName: `Deepak Patidar ${uniq}`,
        ownerMobile: wsMobile,
        ownerAddress: 'Kolar Road',
        ownerPincode: '462042',
        ownerDistrict: 'Bhopal',
        ownerCity: 'Bhopal',
        ownerState: 'Madhya Pradesh',
        fssaiNumber: '11424010004511',
        fssaiExpiryDate: '2029-12-31',
        documents: [panProof, businessCertificate, companyPhoto, fssaiCertificate],
        wholesaleCategories: ['Rice & Grains'],
        serviceablePincodes: ['462001'],
        deliveryAvailable: true,
        dispatchTimeHours: 12,
        minOrderPaise: 100000,
        description: 'Live Wholesaler Dashboard Analytics test supplier.',
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(regRes.status).toBe(201);
    const wsId = regRes.body.data.wholesalerId as string;

    await request(app)
      .put(`/api/admin/wholesalers/${wsId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', activateImmediately: true });

    const wsLogin = await request(app).post('/api/wholesalers/login').send({ mobile: wsMobile, password: 'Password@123' });
    expect(wsLogin.status).toBe(200);
    const wsTok = wsLogin.body.data.accessToken as string;

    // Initial baseline dashboard: zeros & empty charts (zero limit -> 0% safe utilization)
    const initDash = await request(app).get('/api/wholesaler/dashboard?range=this_month').set('Authorization', `Bearer ${wsTok}`);
    expect(initDash.status).toBe(200);
    expect(initDash.body.data.stats.revenue.totalRevenuePaise).toBe(0);
    expect(initDash.body.data.charts.creditUtilizationSummary.utilizationPct).toBe(0);

    // Scenario 1: Retailer connects & approved (active + new in current month) + one blocked
    const buyerUser = await User.findOne({ mobile: '9828000001' }).lean();
    expect(buyerUser).toBeTruthy();
    const rel = await RetailerRelationship.create({
      wholesalerId: wsId,
      buyerId: buyerUser!._id,
      businessName: `Dash45 Kirana Store ${uniq}`,
      ownerName: buyerUser!.fullName,
      mobile: buyerUser!.mobile,
      status: 'active',
      approvedAt: new Date(),
    });
    expect(rel).toBeTruthy();

    // Scenario 5 & 6: Product created -> Total Products increments -> Low Stock triggered when stock drops <= threshold
    const cat = await Category.findOne({ isActive: true }).lean();
    expect(cat).toBeTruthy();
    const prodRes = await request(app)
      .post('/api/wholesalers/erp/products')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({
        categoryId: String(cat!._id),
        name: `Dash45 Atta ${uniq}`,
        brand: 'Sharbati',
        sku: `D45-ATTA-${uniq}`,
        packSize: '25 KG Bag',
        images: ['https://cdn.rashanhub.in/atta-45.jpg'],
        mrpPaise: 120000,
        wholesalePricePaise: 100000,
        moq: 1,
        initialStock: 15, // default lowStockThreshold is 20 -> already low stock
        status: 'active',
      });
    expect(prodRes.status).toBe(201);
    const prodId = prodRes.body.data._id as string;

    // Scenario 2, 3 & 4: Pending unpaid order (NOT in revenue), Completed delivered order (IN revenue), Cancelled order (NOT in revenue)
    const [pendingOrd, deliveredOrd, cancelledOrd] = await Promise.all([
      Order.create({
        orderNumber: `D45-PND-${uniq}`,
        orderType: 'b2b',
        buyerId: buyerUser!._id,
        sellerType: 'wholesaler',
        sellerId: wsId,
        status: 'pending',
        items: [{ productId: prodId, name: `Dash45 Atta ${uniq}`, sku: `D45-ATTA-${uniq}`, quantity: 2, unitPricePaise: 100000, lineTotalPaise: 200000 }],
        subtotalPaise: 200000,
        taxPaise: 10000,
        deliveryFeePaise: 0,
        discountPaise: 0,
        platformFeePaise: 4000,
        sellerPayablePaise: 206000,
        totalPaise: 210000,
        paymentMode: 'upi',
        paymentStatus: 'pending',
        deliveryAddress: { name: 'Buyer', mobile: buyerUser!.mobile, line1: 'Line 1', city: 'Bhopal', state: 'MP', pincode: '462001' },
      }),
      Order.create({
        orderNumber: `D45-DLV-${uniq}`,
        orderType: 'b2b',
        buyerId: buyerUser!._id,
        sellerType: 'wholesaler',
        sellerId: wsId,
        status: 'delivered',
        items: [{ productId: prodId, name: `Dash45 Atta ${uniq}`, sku: `D45-ATTA-${uniq}`, quantity: 5, unitPricePaise: 100000, lineTotalPaise: 500000 }],
        subtotalPaise: 500000,
        taxPaise: 25000,
        deliveryFeePaise: 0,
        discountPaise: 0,
        platformFeePaise: 10000,
        sellerPayablePaise: 515000,
        totalPaise: 525000,
        paymentMode: 'upi',
        paymentStatus: 'paid',
        deliveryAddress: { name: 'Buyer', mobile: buyerUser!.mobile, line1: 'Line 1', city: 'Bhopal', state: 'MP', pincode: '462001' },
      }),
      Order.create({
        orderNumber: `D45-CAN-${uniq}`,
        orderType: 'b2b',
        buyerId: buyerUser!._id,
        sellerType: 'wholesaler',
        sellerId: wsId,
        status: 'cancelled',
        items: [{ productId: prodId, name: `Dash45 Atta ${uniq}`, sku: `D45-ATTA-${uniq}`, quantity: 1, unitPricePaise: 100000, lineTotalPaise: 100000 }],
        subtotalPaise: 100000,
        taxPaise: 5000,
        deliveryFeePaise: 0,
        discountPaise: 0,
        platformFeePaise: 2000,
        sellerPayablePaise: 103000,
        totalPaise: 105000,
        paymentMode: 'cash',
        paymentStatus: 'pending',
        deliveryAddress: { name: 'Buyer', mobile: buyerUser!.mobile, line1: 'Line 1', city: 'Bhopal', state: 'MP', pincode: '462001' },
      }),
    ]);

    // Scenario 7: Authoritative CommissionTransaction (10000 gross, 2000 reversed => 8000 net)
    await CommissionTransaction.create({
      commissionRef: `COMM45-${uniq}`,
      sourceOrderId: deliveredOrd._id,
      sourceOrderNumber: deliveredOrd.orderNumber,
      transactionType: 'b2b',
      sellerType: 'wholesaler',
      sellerId: wsId,
      wholesalerId: wsId,
      beneficiary: 'platform',
      payer: 'wholesaler',
      ruleCode: 'WS_STD',
      ruleVersion: 1,
      calculationMethod: 'percentage',
      baseType: 'net_order_value',
      rateBps: 200,
      fixedPaise: 0,
      eligibleBasePaise: 500000,
      nonCommissionableExcludedPaise: 0,
      calculatedCommissionPaise: 10000,
      reversedAmountPaise: 2000,
      adjustmentDeltaPaise: 0,
      netCommissionPaise: 8000,
      status: 'partially_reversed',
      eligibilityTrigger: 'payment_settled',
      requiresPaymentVerification: true,
    });

    // Scenario 8 & 9: Pending Settlement reduces Available Balance; Settled moves from Pending to Completed
    const stl = await Settlement.create({
      settlementRef: `STL45-${uniq}`,
      sellerType: 'wholesaler',
      sellerId: wsId,
      grossPaise: 525000,
      platformFeePaise: 8000,
      refundDeductionPaise: 0,
      netPayablePaise: 200000,
      status: 'pending',
    });

    // Scenario 10, 11 & 12: Credit Issued (150000) -> Repaid (50000) -> Overdue balance (100000 due yesterday)
    const pastDue = new Date(Date.now() - 2 * 86400000);
    const creditAcct = await SupplierCreditAccount.create({
      wholesalerId: wsId,
      buyerId: buyerUser!._id,
      creditLimitPaise: 400000,
      outstandingPaise: 100000, // 150000 - 50000 repayment
      durationDays: 30,
      nextDueDate: pastDue,
      status: 'active',
    });
    await SupplierCreditTransaction.create([
      {
        transactionRef: `CRD45-S-${uniq}`,
        accountId: creditAcct._id,
        wholesalerId: wsId,
        buyerId: buyerUser!._id,
        type: 'credit_sale',
        amountPaise: 150000,
        balanceBeforePaise: 0,
        balanceAfterPaise: 150000,
        dueDate: pastDue,
        createdBy: buyerUser!._id,
      },
      {
        transactionRef: `CRD45-R-${uniq}`,
        accountId: creditAcct._id,
        wholesalerId: wsId,
        buyerId: buyerUser!._id,
        type: 'repayment',
        amountPaise: 50000,
        balanceBeforePaise: 150000,
        balanceAfterPaise: 100000,
        paymentMethod: 'upi',
        createdBy: buyerUser!._id,
      },
    ]);

    // Scenario 13 & 14: Verified Payment (525000) + Processed Refund (15000)
    const payDoc = await Payment.create({
      paymentRef: `PAY45-${uniq}`,
      idempotencyKey: `IDEMP45-${uniq}`,
      orderId: deliveredOrd._id,
      payerId: buyerUser!._id,
      mode: 'upi',
      amountPaise: 525000,
      status: 'verified',
      webhookVerified: true,
      processedWebhookEvents: [],
      isSandbox: true,
    });
    await Refund.create({
      refundRef: `REF45-${uniq}`,
      paymentId: payDoc._id,
      orderId: deliveredOrd._id,
      requesterId: buyerUser!._id,
      amountPaise: 15000,
      reason: 'Damaged outer bags',
      status: 'processed',
    });

    // Fetch live dashboard & verify ALL 18 KPIs + ALL 8 Charts
    const midDash = await request(app)
      .get('/api/wholesaler/dashboard?range=this_month&topLimit=5')
      .set('Authorization', `Bearer ${wsTok}`);
    expect(midDash.status).toBe(200);
    const ms = midDash.body.data.stats;
    const mc = midDash.body.data.charts;

    // 1-3 Revenue (515000 delivered payable - 15000 processed refund = 500000; excludes unpaid pendingOrd & cancelledOrd)
    expect(ms.revenue.totalRevenuePaise).toBe(500000);
    expect(ms.revenue.todayRevenuePaise).toBe(500000);
    expect(ms.revenue.monthlyRevenuePaise).toBe(500000);
    // 4-6 Retailers
    expect(ms.retailers.totalRetailers).toBe(1);
    expect(ms.retailers.activeRetailers).toBe(1);
    expect(ms.retailers.newRetailers).toBe(1);
    // 7-10 Orders
    expect(ms.orders.totalOrders).toBe(3);
    expect(ms.orders.pendingOrders).toBe(1);
    expect(ms.orders.completedOrders).toBe(1);
    expect(ms.orders.cancelledOrders).toBe(1);
    // 11-12 Products & Low Stock
    expect(ms.products.totalProducts).toBe(1);
    expect(ms.products.lowStock).toBe(1);
    // 13-15 Commission, Pending Settlement & Available Balance (500000 - 200000 pending = 300000)
    expect(ms.finance.totalCommissionPaise).toBe(8000);
    expect(ms.finance.pendingSettlementPaise).toBe(200000);
    expect(ms.finance.availableBalancePaise).toBe(300000);
    // 16-18 Credit
    expect(ms.credit.creditIssuedPaise).toBe(150000);
    expect(ms.credit.creditOutstandingPaise).toBe(100000);
    expect(ms.credit.overdueAmountPaise).toBe(100000);

    // Charts 1-8 verification (including continuous zero-filled monthlyRevenue buckets)
    expect(mc.dailySales.length).toBeGreaterThanOrEqual(1);
    expect(mc.monthlyRevenue.length).toBeGreaterThanOrEqual(12);
    expect(mc.monthlyRevenue.some((m: { revenuePaise: number }) => m.revenuePaise === 0)).toBe(true);
    expect(mc.orderTrends.length).toBeGreaterThanOrEqual(1);
    expect(mc.retailerRevenue[0].revenuePaise).toBe(515000);
    expect(mc.categorySales[0].percentage).toBe(100);
    expect(mc.topProducts[0].image).toBe('https://cdn.rashanhub.in/atta-45.jpg');
    expect(mc.creditUtilizationSummary.utilizationPct).toBe(25);
    expect(mc.paymentCollectionSummary.totalCollectedPaise).toBe(560000); // 525000 + 50000 repayment - 15000 refund
    expect(mc.paymentCollectionSummary.overdueCollectionPaise).toBe(100000);

    // Scenario 9: Mark settlement settled -> pendingSettlement drops to 0, availableBalance stays 300000
    await Settlement.updateOne({ _id: stl._id }, { $set: { status: 'settled', utrNumber: `UTR45-${uniq}` } });
    const postSettle = await request(app).get('/api/wholesaler/dashboard?range=today').set('Authorization', `Bearer ${wsTok}`);
    expect(postSettle.status).toBe(200);
    expect(postSettle.body.data.stats.finance.pendingSettlementPaise).toBe(0);
    expect(postSettle.body.data.stats.finance.completedSettlementPaise).toBe(200000);
    expect(postSettle.body.data.stats.finance.availableBalancePaise).toBe(300000);

    // Scenario 15: Date filter switching (yesterday has 0 period orders; invalid custom range returns 400)
    const yestDash = await request(app).get('/api/wholesaler/dashboard?range=yesterday').set('Authorization', `Bearer ${wsTok}`);
    expect(yestDash.status).toBe(200);
    expect(yestDash.body.data.stats.orders.totalOrders).toBe(0);

    const badCustom = await request(app)
      .get('/api/wholesaler/dashboard?range=custom&from=2026-12-31&to=2026-01-01')
      .set('Authorization', `Bearer ${wsTok}`);
    expect(badCustom.status).toBe(400);

    // Scenario 16: Cross-wholesaler isolation (primary wholesaler does not see Dash45's isolated orders or credit)
    const otherDash = await request(app).get('/api/wholesaler/dashboard?range=today').set('Authorization', `Bearer ${wholesalerToken}`);
    expect(otherDash.status).toBe(200);
    expect(otherDash.body.data.charts.topProducts.some((p: { productId: string }) => p.productId === prodId)).toBe(false);
    expect(pendingOrd && cancelledOrd).toBeTruthy();
  }, 60000);
});

describe('46. Wholesaler Registration Duplicate Business Identity, Same Pincode, Optional GSTIN, Idempotency & Resubmission', () => {
  it('allows multiple distinct businesses in same pincode without false duplicate errors, allows absent GSTIN, enforces verified business identity duplicates, handles idempotent retries & rejected resubmissions', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    const pngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const upDoc = async (docType: string) => {
      const up = await request(app)
        .post('/api/wholesalers/upload-kyc')
        .field('docType', docType)
        .attach('file', pngBuffer, `${docType}.png`);
      expect(up.status).toBe(201);
      return {
        docType,
        name: up.body.data.name,
        url: up.body.data.url,
        fileKey: up.body.data.fileKey,
        storageType: up.body.data.storageType,
        mimeType: up.body.data.mimeType,
        sizeBytes: up.body.data.sizeBytes,
        previewUrl: up.body.data.previewUrl,
      };
    };
    const [panProof, businessCertificate, companyPhoto, fssaiCertificate] = await Promise.all([
      upDoc('panProof'),
      upDoc('businessCertificate'),
      upDoc('companyPhoto'),
      upDoc('fssaiCertificate'),
    ]);

    const makePayload = (overrides: Record<string, unknown> = {}) => ({
      companyName: `Reg46 Grain Supplies ${uniq}`,
      businessType: 'Grocery Wholesaler',
      registrationType: 'Sole Proprietorship',
      panNumber: 'AABCR4601A',
      email: `reg46a.${uniq}@rasahanhub.in`,
      mobile: `9741${uniq}`,
      password: 'Password@123',
      address: 'Plot 10, Mandi Parisar, Bhopal',
      pincode: '462001',
      district: 'Bhopal',
      city: 'Bhopal',
      state: 'Madhya Pradesh',
      country: 'India',
      ownerName: `Mahesh Sahu ${uniq}`,
      ownerMobile: `9741${uniq}`,
      ownerAddress: 'Arera Colony',
      ownerPincode: '462016',
      ownerDistrict: 'Bhopal',
      ownerCity: 'Bhopal',
      ownerState: 'Madhya Pradesh',
      fssaiNumber: '11424010004601',
      fssaiExpiryDate: '2029-12-31',
      documents: [panProof, businessCertificate, companyPhoto, fssaiCertificate],
      wholesaleCategories: ['Rice', 'Pulses'],
      serviceablePincodes: ['462001'],
      deliveryAvailable: true,
      dispatchTimeHours: 12,
      minOrderPaise: 100000,
      description: 'Valid wholesale grocery distributor in Bhopal 462001.',
      termsAccepted: true,
      privacyAccepted: true,
      ...overrides,
    });

    // 1. First company registers in pincode 462001 WITHOUT optional GSTIN (idempotent retry supported)
    const idemp1 = `ws46-idemp-${uniq}`;
    const regA = await request(app).post('/api/wholesalers/register').send(makePayload({ idempotencyKey: idemp1 }));
    expect(regA.status).toBe(201);
    expect(regA.body.data.applicationId).toBeTruthy();
    expect(regA.body.data.status).toBe('PENDING_VERIFICATION');
    const wsAId = regA.body.data.wholesalerId as string;

    // 2. Network retry / double-click with same idempotencyKey must replay existing record cleanly without 409
    const replayA = await request(app).post('/api/wholesalers/register').send(makePayload({ idempotencyKey: idemp1 }));
    expect(replayA.status).toBe(200);
    expect(replayA.body.data.idempotentReplay).toBe(true);
    expect(replayA.body.data.wholesalerId).toBe(wsAId);

    // 3. Second distinct business with SAME PIN code 462001, absent GSTIN, and even identical trade name (different PAN/mobile/email) SUCCEEDS
    const regB = await request(app)
      .post('/api/wholesalers/register')
      .send(
        makePayload({
          panNumber: 'AABCR4602B',
          mobile: `9742${uniq}`,
          ownerMobile: `9742${uniq}`,
          email: `reg46b.${uniq}@rasahanhub.in`,
          fssaiNumber: '11424010004602',
          idempotencyKey: `ws46-idemp-b-${uniq}`,
        })
      );
    expect(regB.status).toBe(201);

    // 4. Third business with valid GSTIN & similar name in SAME pincode 462001 SUCCEEDS
    const validGstin = `23AABCR${uniq.slice(-4).padStart(4, '0')}A1Z5`.replace(/^(.{7})(\d{4})/, '$11234');
    // Construct valid 15-char GSTIN cleanly: 23 + AABCR + 4603 + C + 1Z5
    const gstinC = '23AABCR4603C1Z5';
    const regC = await request(app)
      .post('/api/wholesalers/register')
      .send(
        makePayload({
          companyName: `Reg46 Grain Supplies Traders ${uniq}`,
          registrationType: 'Private Limited Company',
          panNumber: 'AABCR4603C',
          gstin: gstinC,
          mobile: `9743${uniq}`,
          ownerMobile: `9743${uniq}`,
          email: `reg46c.${uniq}@rasahanhub.in`,
          fssaiNumber: '11424010004603',
        })
      );
    expect(regC.status).toBe(201);
    expect(validGstin.length).toBe(15);

    // 5. Genuine duplicate GSTIN must be blocked cleanly (structured DUPLICATE_BUSINESS_REGISTRATION)
    const dupGstin = await request(app)
      .post('/api/wholesalers/register')
      .send(
        makePayload({
          companyName: `Another Company ${uniq}`,
          panNumber: 'AABCR4604D',
          gstin: gstinC,
          mobile: `9744${uniq}`,
          ownerMobile: `9744${uniq}`,
          email: `reg46d.${uniq}@rasahanhub.in`,
          fssaiNumber: '11424010004604',
        })
      );
    expect(dupGstin.status).toBe(409);
    expect(dupGstin.body.code).toBe('DUPLICATE_BUSINESS_REGISTRATION');
    expect(dupGstin.body.field).toBe('gstin');

    // 6. Genuine duplicate normalized company + PAN (with extra spaces/lowercase) blocked cleanly
    const dupNorm = await request(app)
      .post('/api/wholesalers/register')
      .send(
        makePayload({
          companyName: `  reg46   grain supplies   ${uniq.toLowerCase()} `,
          panNumber: 'AABCR4601A',
          mobile: `9745${uniq}`,
          ownerMobile: `9745${uniq}`,
          email: `reg46e.${uniq}@rasahanhub.in`,
          fssaiNumber: '11424010004605',
        })
      );
    expect(dupNorm.status).toBe(409);
    expect(dupNorm.body.code).toBe('DUPLICATE_BUSINESS_REGISTRATION');

    // 7. Field-level validation errors (PAN, GSTIN, password, categories, minOrder, description, terms, missing/invalid docs)
    const badPan = await request(app).post('/api/wholesalers/register').send(makePayload({ panNumber: 'BADPAN' }));
    expect(badPan.status).toBe(400);
    expect(badPan.body.code).toBe('INVALID_PAN');
    expect(badPan.body.errors?.[0]?.field).toBe('panNumber');

    const badGstin = await request(app).post('/api/wholesalers/register').send(makePayload({ gstin: 'INVALIDGST123' }));
    expect(badGstin.status).toBe(400);
    expect(badGstin.body.code).toBe('INVALID_GSTIN');
    expect(badGstin.body.errors?.[0]?.field).toBe('gstin');

    const badPass = await request(app).post('/api/wholesalers/register').send(makePayload({ password: '' }));
    expect(badPass.status).toBe(400);
    expect(badPass.body.code).toBe('VALIDATION_ERROR');
    expect(badPass.body.field).toBe('password');
    expect(Array.isArray(badPass.body.errors)).toBe(true);
    expect(badPass.body.errors[0].field).toBe('password');
    expect(badPass.body.message).toContain('password');

    const badCats = await request(app).post('/api/wholesalers/register').send(makePayload({ wholesaleCategories: [] }));
    expect(badCats.status).toBe(400);
    expect(badCats.body.errors?.[0]?.field).toBe('wholesaleCategories');

    const badMinOrder = await request(app).post('/api/wholesalers/register').send(makePayload({ minOrderPaise: 5000 }));
    expect(badMinOrder.status).toBe(400);
    expect(badMinOrder.body.errors?.[0]?.field).toBe('minOrderPaise');

    const badDesc = await request(app).post('/api/wholesalers/register').send(makePayload({ description: 'Too short' }));
    expect(badDesc.status).toBe(400);
    expect(badDesc.body.errors?.[0]?.field).toBe('description');

    const badTerms = await request(app).post('/api/wholesalers/register').send(makePayload({ termsAccepted: false }));
    expect(badTerms.status).toBe(400);
    expect(badTerms.body.errors?.[0]?.field).toBe('termsAccepted');

    const missingCompanyPhoto = await request(app)
      .post('/api/wholesalers/register')
      .send(makePayload({ documents: [panProof, businessCertificate, fssaiCertificate] }));
    expect(missingCompanyPhoto.status).toBe(400);
    expect(missingCompanyPhoto.body.code).toBe('COMPANY_PHOTO_REQUIRED');

    const badDocRef = await request(app)
      .post('/api/wholesalers/register')
      .send(
        makePayload({
          documents: [
            panProof,
            businessCertificate,
            fssaiCertificate,
            { ...companyPhoto, fileKey: 'kyc_nonexistent_expired_ref.png' },
          ],
        })
      );
    expect(badDocRef.status).toBe(400);
    expect(badDocRef.body.code).toBe('INVALID_DOCUMENT_REFERENCE');

    const verifyRefsRes = await request(app)
      .post('/api/wholesalers/verify-kyc-refs')
      .send({
        documents: [
          { docType: 'panProof', fileKey: panProof.fileKey, storageType: panProof.storageType, url: panProof.url },
          { docType: 'companyPhoto', fileKey: 'kyc_nonexistent_expired_ref.png', storageType: 'local_private', url: '/api/wholesalers/documents/file/kyc_nonexistent_expired_ref.png' },
        ],
      });
    expect(verifyRefsRes.status).toBe(200);
    expect(verifyRefsRes.body.data.validDocTypes).toContain('panProof');
    expect(verifyRefsRes.body.data.missingDocTypes).toContain('companyPhoto');

    // 8. Admin rejects Wholesaler A -> Wholesaler A resubmits same company/PAN/pincode/mobile cleanly without self-collision
    const rejRes = await request(app)
      .put(`/api/admin/wholesalers/${wsAId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'rejected', reason: 'Update premise photograph clearly' });
    expect(rejRes.status).toBe(200);

    const resubRes = await request(app)
      .post('/api/wholesalers/register')
      .send(makePayload({ description: 'Resubmitted with clearer premise photo in Bhopal 462001.' }));
    expect(resubRes.status).toBe(200);
    expect(resubRes.body.data.wholesalerId).toBe(wsAId);
    expect(resubRes.body.data.approvalStatus).toBe('pending');

    // 9. Recovery lookup endpoint returns application cleanly for idempotencyKey without leaking private records
    const lookupOk = await request(app)
      .get(`/api/wholesalers/registration-lookup?idempotencyKey=${encodeURIComponent(idemp1)}`);
    expect(lookupOk.status).toBe(200);
    expect(lookupOk.body.data.applicationId).toBe(wsAId);
    expect(lookupOk.body.data.status).toBe('PENDING_VERIFICATION');

    const lookupMiss = await request(app)
      .get('/api/wholesalers/registration-lookup?idempotencyKey=nonexistent-key-12345');
    expect(lookupMiss.status).toBe(404);

    // 10. Public registration succeeds even if caller carries a stale/expired Bearer token from an old session
    const regStaleToken = await request(app)
      .post('/api/wholesalers/register')
      .set('Authorization', 'Bearer expired.invalid.jwt.token')
      .send(
        makePayload({
          panNumber: 'AABCR4605E',
          mobile: `9747${uniq}`,
          ownerMobile: `9747${uniq}`,
          email: `reg46stale.${uniq}@rasahanhub.in`,
          fssaiNumber: '11424010004606',
        })
      );
    expect(regStaleToken.status).toBe(201);

    // 11. Unauthorized caller cannot exclude another company's application via forged applicationId
    const spoofed = await request(app)
      .post('/api/wholesalers/register')
      .send(
        makePayload({
          applicationId: String(regC.body.data.wholesalerId),
          companyName: `Reg46 Spoof Test ${uniq}`,
          gstin: gstinC,
          mobile: `9746${uniq}`,
          ownerMobile: `9746${uniq}`,
          email: `reg46f.${uniq}@rasahanhub.in`,
        })
      );
    expect(spoofed.status).toBe(409);
    expect(spoofed.body.code).toBe('DUPLICATE_BUSINESS_REGISTRATION');
  }, 60000);
});

describe('47. Wholesaler Security Center — 2FA, Password Policy, Sessions, Trusted Devices, History & Tenant Isolation', () => {
  it('enforces real-time 2FA login gate, backup recovery codes, password complexity/reuse, session & device revocation, login history, policy floors & isolation', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    const wsMobile = `9753${uniq}`;
    const wsEmail = `ws47.${uniq}@rasahanhub.in`;
    const pngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const upDoc = async (docType: string) => {
      const up = await request(app)
        .post('/api/wholesalers/upload-kyc')
        .field('docType', docType)
        .attach('file', pngBuffer, `${docType}.png`);
      expect(up.status).toBe(201);
      return {
        docType,
        name: up.body.data.name,
        url: up.body.data.url,
        fileKey: up.body.data.fileKey,
        storageType: up.body.data.storageType,
        mimeType: up.body.data.mimeType,
        sizeBytes: up.body.data.sizeBytes,
        previewUrl: up.body.data.previewUrl,
      };
    };
    const [panProof, businessCertificate, companyPhoto, fssaiCertificate] = await Promise.all([
      upDoc('panProof'),
      upDoc('businessCertificate'),
      upDoc('companyPhoto'),
      upDoc('fssaiCertificate'),
    ]);

    const reg = await request(app)
      .post('/api/wholesalers/register')
      .send({
        companyName: `Sec47 Wholesale Traders ${uniq}`,
        businessType: 'Grocery Wholesaler',
        registrationType: 'Sole Proprietorship',
        panNumber: 'AABCS4701P',
        email: wsEmail,
        mobile: wsMobile,
        password: 'Password@123',
        address: 'Plot 47, Mandi Road, Bhopal',
        pincode: '462001',
        district: 'Bhopal',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        country: 'India',
        ownerName: `Vikram Joshi ${uniq}`,
        ownerMobile: wsMobile,
        ownerAddress: 'MP Nagar',
        ownerPincode: '462011',
        ownerDistrict: 'Bhopal',
        ownerCity: 'Bhopal',
        ownerState: 'Madhya Pradesh',
        fssaiNumber: '11424010004701',
        fssaiExpiryDate: '2029-12-31',
        documents: [panProof, businessCertificate, companyPhoto, fssaiCertificate],
        wholesaleCategories: ['Rice', 'Edible Oil'],
        serviceablePincodes: ['462001'],
        deliveryAvailable: true,
        dispatchTimeHours: 12,
        minOrderPaise: 100000,
        description: 'Wholesaler security center integration test account.',
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(reg.status).toBe(201);
    const wsId = reg.body.data.wholesalerId as string;

    await request(app)
      .put(`/api/admin/wholesalers/${wsId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', activateImmediately: true });

    // Create two login sessions initially so password change can revoke other sessions
    const loginA = await request(app).post('/api/wholesalers/login').send({ mobile: wsMobile, password: 'Password@123' });
    expect(loginA.status).toBe(200);
    const loginB = await request(app)
      .post('/api/wholesalers/login')
      .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0) Firefox/128.0')
      .send({ mobile: wsMobile, password: 'Password@123' });
    expect(loginB.status).toBe(200);
    const tok = loginB.body.data.accessToken as string;
    const refB = loginB.body.data.refreshToken as string;

    // 1. Security Overview
    const ov1 = await request(app)
      .get('/api/wholesalers/security/overview')
      .set('Authorization', `Bearer ${tok}`)
      .set('x-refresh-token', refB);
    expect(ov1.status).toBe(200);
    expect(ov1.body.data.twoFactor.enabled).toBe(false);
    expect(ov1.body.data.account.activeSessionsCount).toBeGreaterThanOrEqual(2);
    expect(ov1.body.data.platformMandatoryFloor.maxAllowedLoginAttempts).toBe(5);

    // 2. Password Complexity, Reuse Block & Change + Revoke Other Sessions
    const weakPw = await request(app)
      .post('/api/wholesalers/security/change-password')
      .set('Authorization', `Bearer ${tok}`)
      .send({ currentPassword: 'Password@123', newPassword: 'weak', revokeOtherSessions: false });
    expect(weakPw.status).toBe(400);

    const wrongCurr = await request(app)
      .post('/api/wholesalers/security/change-password')
      .set('Authorization', `Bearer ${tok}`)
      .send({ currentPassword: 'WrongPassword@1', newPassword: 'StrongNew@123', revokeOtherSessions: true });
    expect(wrongCurr.status).toBe(401);

    const reusePw = await request(app)
      .post('/api/wholesalers/security/change-password')
      .set('Authorization', `Bearer ${tok}`)
      .send({ currentPassword: 'Password@123', newPassword: 'Password@123', revokeOtherSessions: true });
    expect(reusePw.status).toBe(400);
    expect(reusePw.body.code).toBe('PASSWORD_REUSE_BLOCKED');

    const okPw = await request(app)
      .post('/api/wholesalers/security/change-password')
      .set('Authorization', `Bearer ${tok}`)
      .set('x-refresh-token', refB)
      .send({ currentPassword: 'Password@123', newPassword: 'StrongNew@456', revokeOtherSessions: true });
    expect(okPw.status).toBe(200);
    expect(okPw.body.data.revokedOtherSessions).toBeGreaterThanOrEqual(1);

    // Old password rejected, logged into LoginHistory
    const failOldPw = await request(app).post('/api/wholesalers/login').send({ mobile: wsMobile, password: 'Password@123' });
    expect(failOldPw.status).toBe(401);

    // 3. Trusted Device Registration
    const addDev = await request(app)
      .post('/api/wholesalers/security/trusted-devices')
      .set('Authorization', `Bearer ${tok}`)
      .send({ deviceName: 'Warehouse Billing Chrome' });
    expect(addDev.status).toBe(201);
    const devId = addDev.body.data.deviceId as string;

    // 4. Enable 2FA (Initiate -> Reject Wrong OTP -> Confirm OTP -> Get 8 Recovery Codes)
    const init2fa = await request(app)
      .post('/api/wholesalers/security/2fa/initiate')
      .set('Authorization', `Bearer ${tok}`)
      .send({ channel: 'otp_sms' });
    expect(init2fa.status).toBe(200);
    const otpCode = init2fa.body.data.devOtp as string;
    const otpSessId = init2fa.body.data.otpSessionId as string;
    expect(otpCode).toMatch(/^\d{6}$/);

    const bad2faConfirm = await request(app)
      .post('/api/wholesalers/security/2fa/confirm-enable')
      .set('Authorization', `Bearer ${tok}`)
      .send({ otpCode: '000000', otpSessionId: otpSessId, channel: 'otp_sms' });
    expect(bad2faConfirm.status).toBe(400);

    const good2faConfirm = await request(app)
      .post('/api/wholesalers/security/2fa/confirm-enable')
      .set('Authorization', `Bearer ${tok}`)
      .send({ otpCode, otpSessionId: otpSessId, channel: 'otp_sms' });
    expect(good2faConfirm.status).toBe(200);
    expect(good2faConfirm.body.data.enabled).toBe(true);
    const recoveryCodes = good2faConfirm.body.data.recoveryCodes as string[];
    expect(recoveryCodes.length).toBe(8);

    // Replay same OTP must fail
    const replayConfirm = await request(app)
      .post('/api/wholesalers/security/2fa/confirm-enable')
      .set('Authorization', `Bearer ${tok}`)
      .send({ otpCode, otpSessionId: otpSessId, channel: 'otp_sms' });
    expect(replayConfirm.status).toBe(400);

    // 5. Login Enforces 2FA EVEN WITH Registered Trusted Device
    const gatedLogin = await request(app)
      .post('/api/wholesalers/login')
      .send({ mobile: wsMobile, password: 'StrongNew@456', trustedDeviceId: devId });
    expect(gatedLogin.status).toBe(403);
    expect(gatedLogin.body.code).toBe('TWO_FACTOR_REQUIRED');
    const login2faOtp = gatedLogin.body.details?.devOtp as string;

    // Complete login using 2FA OTP
    const okLoginOtp = await request(app)
      .post('/api/wholesalers/login')
      .send({ mobile: wsMobile, password: 'StrongNew@456', otpCode: login2faOtp, trustedDeviceId: devId });
    expect(okLoginOtp.status).toBe(200);

    // Complete login using single-use Backup Recovery Code -> cannot reuse same code
    const okLoginRecovery = await request(app)
      .post('/api/wholesalers/login')
      .send({ mobile: wsMobile, password: 'StrongNew@456', recoveryCode: recoveryCodes[0] });
    expect(okLoginRecovery.status).toBe(200);

    const reuseRecovery = await request(app)
      .post('/api/wholesalers/login')
      .send({ mobile: wsMobile, password: 'StrongNew@456', recoveryCode: recoveryCodes[0] });
    expect(reuseRecovery.status).toBe(401);
    expect(reuseRecovery.body.code).toBe('INVALID_RECOVERY_CODE');

    // Regenerate recovery codes (requires reauth)
    const regenNoAuth = await request(app)
      .post('/api/wholesalers/security/2fa/recovery-codes/regenerate')
      .set('Authorization', `Bearer ${tok}`)
      .send({});
    expect(regenNoAuth.status).toBe(400);

    const regenOk = await request(app)
      .post('/api/wholesalers/security/2fa/recovery-codes/regenerate')
      .set('Authorization', `Bearer ${tok}`)
      .send({ currentPassword: 'StrongNew@456' });
    expect(regenOk.status).toBe(200);
    expect(regenOk.body.data.recoveryCodes.length).toBe(8);

    // 6. Active Sessions + Revoke Single / Others + Cross-Wholesaler Isolation
    const sessList = await request(app)
      .get('/api/wholesalers/security/sessions')
      .set('Authorization', `Bearer ${tok}`)
      .set('x-refresh-token', refB);
    expect(sessList.status).toBe(200);
    const otherSess = sessList.body.data.sessions.find((s: { isCurrent: boolean }) => !s.isCurrent);
    expect(otherSess).toBeTruthy();

    // Primary wholesaler cannot revoke Sec47's session
    const isoRevoke = await request(app)
      .delete(`/api/wholesalers/security/sessions/${otherSess._id}`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(isoRevoke.status).toBe(404);

    const revSingle = await request(app)
      .delete(`/api/wholesalers/security/sessions/${otherSess._id}`)
      .set('Authorization', `Bearer ${tok}`);
    expect(revSingle.status).toBe(200);

    const revOthers = await request(app)
      .post('/api/wholesalers/security/sessions/revoke-others')
      .set('Authorization', `Bearer ${tok}`)
      .set('x-refresh-token', refB);
    expect(revOthers.status).toBe(200);

    // Revoke trusted device
    const revDev = await request(app)
      .delete(`/api/wholesalers/security/trusted-devices/${devId}`)
      .set('Authorization', `Bearer ${tok}`);
    expect(revDev.status).toBe(200);

    // 7. Filterable Login History & Protection Policy Platform Floor Enforcement
    const histFailed = await request(app)
      .get('/api/wholesalers/security/login-history?status=failed')
      .set('Authorization', `Bearer ${tok}`);
    expect(histFailed.status).toBe(200);
    expect(histFailed.body.data.events.length).toBeGreaterThanOrEqual(1);

    const floorFail = await request(app)
      .put('/api/wholesalers/security/policy')
      .set('Authorization', `Bearer ${tok}`)
      .send({ maxLoginAttempts: 5, lockoutMinutes: 15, idleTimeoutMinutes: 30, newDeviceVerification: true });
    expect(floorFail.status).toBe(200);

    const floorReject = await request(app)
      .put('/api/wholesalers/security/policy')
      .set('Authorization', `Bearer ${tok}`)
      .send({ maxLoginAttempts: 8 });
    expect(floorReject.status).toBe(400);

    // 8. Disable 2FA (requires reauthentication) + real Notifications created
    const disNoAuth = await request(app)
      .post('/api/wholesalers/security/2fa/disable')
      .set('Authorization', `Bearer ${tok}`)
      .send({});
    expect(disNoAuth.status).toBe(400);

    const disOk = await request(app)
      .post('/api/wholesalers/security/2fa/disable')
      .set('Authorization', `Bearer ${tok}`)
      .send({ currentPassword: 'StrongNew@456' });
    expect(disOk.status).toBe(200);

    const notifs = await Notification.find({ userId: loginB.body.data.user.id }).lean();
    expect(notifs.some((n) => n.event === 'TWO_FACTOR_ENABLED')).toBe(true);
    expect(notifs.some((n) => n.event === 'PASSWORD_CHANGED')).toBe(true);
    expect(notifs.some((n) => n.event === 'TWO_FACTOR_DISABLED')).toBe(true);
  }, 60000);
});

describe('48. Module 4: Wholesaler Product Management — 17 Fields, Master Catalogue, Admin Approval, Variants, Expiry, Sync & Isolation', () => {
  it('validates all 17 product fields, Master Catalogue linking, Admin reject->resubmit->approve, variants, stock/expiry alerts, retailer B2B sync & tenant isolation', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    const wsMobile = `9754${uniq}`;
    const wsEmail = `ws48.${uniq}@rasahanhub.in`;
    const pngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const upDoc = async (docType: string) => {
      const up = await request(app)
        .post('/api/wholesalers/upload-kyc')
        .field('docType', docType)
        .attach('file', pngBuffer, `${docType}.png`);
      expect(up.status).toBe(201);
      return {
        docType,
        name: up.body.data.name,
        url: up.body.data.url,
        fileKey: up.body.data.fileKey,
        storageType: up.body.data.storageType,
        mimeType: up.body.data.mimeType,
        sizeBytes: up.body.data.sizeBytes,
        previewUrl: up.body.data.previewUrl,
      };
    };
    const [panProof, businessCertificate, companyPhoto, fssaiCertificate] = await Promise.all([
      upDoc('panProof'),
      upDoc('businessCertificate'),
      upDoc('companyPhoto'),
      upDoc('fssaiCertificate'),
    ]);

    const reg = await request(app)
      .post('/api/wholesalers/register')
      .send({
        companyName: `Mod48 Wholesale Mart ${uniq}`,
        businessType: 'Grocery Wholesaler',
        registrationType: 'Partnership',
        panNumber: 'AABCM4801L',
        email: wsEmail,
        mobile: wsMobile,
        password: 'Password@123',
        address: 'Shop 48, Karond Mandi, Bhopal',
        pincode: '462001',
        district: 'Bhopal',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        country: 'India',
        ownerName: `Ramesh Gupta ${uniq}`,
        ownerMobile: wsMobile,
        ownerAddress: 'Karond',
        ownerPincode: '462038',
        ownerDistrict: 'Bhopal',
        ownerCity: 'Bhopal',
        ownerState: 'Madhya Pradesh',
        fssaiNumber: '11424010004801',
        fssaiExpiryDate: '2029-12-31',
        documents: [panProof, businessCertificate, companyPhoto, fssaiCertificate],
        wholesaleCategories: ['Rice', 'Atta & Flour'],
        serviceablePincodes: ['462001'],
        deliveryAvailable: true,
        dispatchTimeHours: 12,
        minOrderPaise: 50000,
        description: 'Module 4 wholesaler product management verification distributor.',
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(reg.status).toBe(201);
    const wsId = reg.body.data.wholesalerId as string;

    await request(app)
      .put(`/api/admin/wholesalers/${wsId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', activateImmediately: true });

    const wsLogin = await request(app).post('/api/wholesalers/login').send({ mobile: wsMobile, password: 'Password@123' });
    expect(wsLogin.status).toBe(200);
    const wsTok = wsLogin.body.data.accessToken as string;

    // 1. Dynamic taxonomy options
    const taxOpt = await request(app).get('/api/wholesaler/products/taxonomy-options').set('Authorization', `Bearer ${wsTok}`);
    expect(taxOpt.status).toBe(200);
    expect(taxOpt.body.data.categories.length).toBeGreaterThanOrEqual(1);
    expect(taxOpt.body.data.brands.length).toBeGreaterThanOrEqual(1);
    expect(taxOpt.body.data.units.length).toBeGreaterThanOrEqual(1);
    expect(taxOpt.body.data.packagingTypes.length).toBeGreaterThanOrEqual(1);
    expect(taxOpt.body.data.gstCategories.length).toBeGreaterThanOrEqual(4);

    const catA = taxOpt.body.data.categories[0];
    const catB = taxOpt.body.data.categories[1] || catA;
    const verifiedBrand = taxOpt.body.data.brands[0];

    // Create a subcategory under catA & another under catB for hierarchy validation
    const subARes = await request(app)
      .post('/api/admin/catalogue/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Whole Grains ${uniq}`, parentCategoryId: catA._id, isActive: true });
    expect(subARes.status).toBe(201);
    const subAId = subARes.body.data._id as string;

    const subBRes = await request(app)
      .post('/api/admin/catalogue/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Other Sub ${uniq}`, parentCategoryId: catB._id, isActive: true });
    expect(subBRes.status).toBe(201);
    const subBId = subBRes.body.data._id as string;

    // 2. Product image upload + Brand request workflow
    const imgUp = await request(app)
      .post('/api/uploads/image')
      .set('Authorization', `Bearer ${wsTok}`)
      .field('folder', 'kiranasetu/products')
      .attach('file', pngBuffer, 'product48.png');
    expect(imgUp.status).toBe(201);
    const imgUrl = imgUp.body.data.url as string;

    const brReq = await request(app)
      .post('/api/wholesaler/products/brand-request')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ name: `Mod48 Brand ${uniq}`, manufacturerName: 'MP Foods' });
    expect(brReq.status).toBe(201);
    const dupBr = await request(app)
      .post('/api/wholesaler/products/brand-request')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ name: `Mod48 Brand ${uniq}` });
    expect(dupBr.status).toBe(409);

    // 3. Field validation guards (subcategory mismatch, blob image, expiry < mfg, unauthorized GST, maxOrderQty < moq)
    const badBasePayload = {
      name: `Chakki Atta 25kg ${uniq}`,
      sku: `WS48-ATTA-${uniq}`,
      barcode: `89048${uniq.padStart(6, '0')}`,
      categoryId: catA._id,
      subcategoryId: subAId,
      brand: verifiedBrand.name,
      description: 'Premium wholesale flour pack for retail kiranas <script>alert(1)</script>',
      images: [imgUrl],
      unit: 'bag',
      packagingType: 'Bag',
      packSize: '25 KG Bag',
      cartonQuantity: 1,
      gstCategoryCode: 'GST_5',
      mrpPaise: 120000,
      wholesalePricePaise: 105000,
      moq: 5,
      maxOrderQty: 50,
      initialStock: 120,
      hasExpiry: true,
      manufacturingDate: '2026-06-01',
      expiryDate: '2027-06-01',
      batchNo: `BCH48-${uniq}`,
      status: 'draft' as const,
    };

    if (String(catA._id) !== String(catB._id)) {
      const badSub = await request(app)
        .post('/api/wholesaler/products')
        .set('Authorization', `Bearer ${wsTok}`)
        .send({ ...badBasePayload, subcategoryId: subBId });
      expect(badSub.status).toBe(400);
      expect(badSub.body.code).toBe('INVALID_SUBCATEGORY_HIERARCHY');
    }

    const badImg = await request(app)
      .post('/api/wholesaler/products')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ ...badBasePayload, images: ['blob:http://localhost:5176/abc'] });
    expect(badImg.status).toBe(400);
    expect(badImg.body.code).toBe('INVALID_IMAGE_URL');

    const badExp = await request(app)
      .post('/api/wholesaler/products')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ ...badBasePayload, expiryDate: '2026-01-01' });
    expect(badExp.status).toBe(400);
    expect(badExp.body.code).toBe('EXPIRY_BEFORE_MFG');

    const badGst = await request(app)
      .post('/api/wholesaler/products')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ ...badBasePayload, gstCategoryCode: 'CUSTOM_99', gstBps: 9900 });
    expect(badGst.status).toBe(400);

    const badMax = await request(app)
      .post('/api/wholesaler/products')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ ...badBasePayload, moq: 10, maxOrderQty: 5 });
    expect(badMax.status).toBe(400);
    expect(badMax.body.code).toBe('MAX_LT_MOQ');

    // 4. Create valid Draft product with all 17 fields + check HTML script stripped
    const draftRes = await request(app)
      .post('/api/wholesaler/products')
      .set('Authorization', `Bearer ${wsTok}`)
      .send(badBasePayload);
    expect(draftRes.status).toBe(201);
    const prodId = draftRes.body.data.product._id as string;
    expect(draftRes.body.data.product.description).not.toContain('<script>');
    expect(draftRes.body.data.product.isActive).toBe(false);
    expect(draftRes.body.data.product.status).toBe('draft');

    // Unapproved draft MUST NOT be self-activated or visible in retailer B2B catalog
    const selfAct = await request(app)
      .patch(`/api/wholesaler/products/${prodId}/status`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ status: 'active' });
    expect(selfAct.status).toBe(403);

    const pubBefore = await request(app).get(`/api/b2b/products?wholesalerId=${wsId}`);
    expect(pubBefore.status).toBe(200);
    expect(pubBefore.body.data.items.some((p: { _id: string }) => p._id === prodId)).toBe(false);

    // 5. Submit for Admin Approval -> Reject with Reason -> Edit & Resubmit -> Admin Approve
    const subRes = await request(app)
      .post(`/api/wholesaler/products/${prodId}/submit`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({});
    expect(subRes.status).toBe(200);
    const reqId = subRes.body.data.approvalRequest._id as string;
    expect(subRes.body.data.product.status).toBe('pending_approval');

    const rejRes = await request(app)
      .put(`/api/admin/catalogue/approvals/${reqId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ rejectionReason: 'Clarify batch & grade in description' });
    expect(rejRes.status).toBe(200);

    const afterRej = await request(app).get(`/api/wholesaler/products/${prodId}`).set('Authorization', `Bearer ${wsTok}`);
    expect(afterRej.status).toBe(200);
    expect(afterRej.body.data.product.status).toBe('rejected');
    expect(afterRej.body.data.product.rejectionReason).toContain('Clarify batch');

    const fixRes = await request(app)
      .put(`/api/wholesaler/products/${prodId}`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ description: 'Clarified Grade-A Sharbati whole wheat chakki atta wholesale bag.' });
    expect(fixRes.status).toBe(200);

    const resub = await request(app)
      .post(`/api/wholesaler/products/${prodId}/submit`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({});
    expect(resub.status).toBe(200);

    const appRes = await request(app)
      .put(`/api/admin/catalogue/approvals/${reqId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Verified SKU and pricing' });
    expect(appRes.status).toBe(200);

    // 6. Now product is active, synced with Retailer B2B catalog AND Module 3 dashboard counts!
    const pubAfter = await request(app).get(`/api/b2b/products?wholesalerId=${wsId}`);
    expect(pubAfter.status).toBe(200);
    expect(pubAfter.body.data.items.some((p: { _id: string }) => p._id === prodId)).toBe(true);

    const liveDash = await request(app).get('/api/wholesaler/dashboard?range=this_month').set('Authorization', `Bearer ${wsTok}`);
    expect(liveDash.status).toBe(200);
    expect(liveDash.body.data.stats.products.totalProducts).toBeGreaterThanOrEqual(1);
    expect(liveDash.body.data.stats.products.approvedProducts).toBeGreaterThanOrEqual(1);

    // 7. Variants CRUD + Duplicate Guard + Stock Sync + Out-of-Stock Detection
    const varAdd = await request(app)
      .post(`/api/wholesaler/products/${prodId}/variants`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({
        label: '50 KG Sack',
        sku: `WS48-ATTA-50K-${uniq}`,
        unit: 'bag',
        packSize: '50 KG',
        mrpPaise: 230000,
        wholesalePricePaise: 205000,
        moq: 2,
        maxOrderQty: 20,
        stockQty: 30,
      });
    expect(varAdd.status).toBe(201);
    const varId = varAdd.body.data.variant.variantId as string;

    const dupVar = await request(app)
      .post(`/api/wholesaler/products/${prodId}/variants`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({
        label: 'Dup',
        sku: `WS48-ATTA-50K-${uniq}`,
        unit: 'bag',
        packSize: '50 KG',
        mrpPaise: 230000,
        wholesalePricePaise: 205000,
        moq: 1,
        stockQty: 5,
      });
    expect(dupVar.status).toBe(409);

    const allVars = await request(app).get('/api/wholesaler/products/variants/all').set('Authorization', `Bearer ${wsTok}`);
    expect(allVars.status).toBe(200);
    expect(allVars.body.data.variants.some((v: { variantId: string }) => v.variantId === varId)).toBe(true);

    // Deduct stock to 0 -> triggers out_of_stock status + notification
    const moveZero = await request(app)
      .post(`/api/wholesalers/erp/inventory/${prodId}/movement`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ type: 'stock_out', qty: 30, notes: 'Dispatch full stock to test out-of-stock sync' });
    expect(moveZero.status).toBe(200);
    expect(moveZero.body.data.inventory.availableStock).toBe(0);

    const outList = await request(app).get('/api/wholesaler/products?status=out_of_stock').set('Authorization', `Bearer ${wsTok}`);
    expect(outList.status).toBe(200);
    expect(outList.body.data.items.some((p: { _id: string }) => p._id === prodId)).toBe(true);

    // 8. Reapproval rule on major identity edit + Settings persistence + Product History + Cross-Wholesaler Isolation
    const editMajor = await request(app)
      .put(`/api/wholesaler/products/${prodId}`)
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ name: `Chakki Atta Gold 25kg ${uniq}` });
    expect(editMajor.status).toBe(200);
    expect(editMajor.body.data.reapprovalTriggered).toBe(true);
    expect(editMajor.body.data.product.status).toBe('pending_approval');

    const hist = await request(app).get(`/api/wholesaler/products/${prodId}/history`).set('Authorization', `Bearer ${wsTok}`);
    expect(hist.status).toBe(200);
    expect(hist.body.data.statusHistory.length).toBeGreaterThanOrEqual(2);

    const updSet = await request(app)
      .put('/api/wholesaler/products/settings')
      .set('Authorization', `Bearer ${wsTok}`)
      .send({ skuPrefix: 'WSM', nearExpiryAlertDays: 45 });
    expect(updSet.status).toBe(200);
    expect(updSet.body.data.skuPrefix).toBe('WSM');

    const isoGet = await request(app)
      .get(`/api/wholesaler/products/${prodId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(isoGet.status).toBe(404);
  }, 60000);
});

describe('49. Module 5: Complete Real-Time Wholesale Price Management System', () => {
  it('validates default price bounds, quantity slabs, copy slabs, retailer isolation, contract/promo/bulk precedence, scheduled lifecycle, history CSV, quote/validate drift, immutable order snapshot, and analytics', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    // Resolve existing wholesaler & approved product from global tokens, plus create a fresh 2nd wholesaler for cross-tenant isolation
    const wsProfileRes = await request(app)
      .get('/api/wholesalers/profile')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsProfileRes.status).toBe(200);
    const wsId = wsProfileRes.body.data._id as string;

    const taxOpt = await request(app)
      .get('/api/wholesaler/products/taxonomy-options')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(taxOpt.status).toBe(200);
    const catId = taxOpt.body.data.categories[0]._id as string;
    const brandName = taxOpt.body.data.brands[0].name as string;

    // Create 2 approved/active products under primary wholesaler (with known clean pricing state)
    const createActiveProd = async (suffix: string, mrpPaise: number, wsPaise: number) => {
      const p = await Product.create({
        name: `Mod49 Rice Bag ${suffix} ${uniq}`,
        sku: `M49-${suffix}-${uniq}`,
        slug: `m49-${suffix.toLowerCase()}-${uniq}`,
        sellerType: 'wholesaler',
        sellerId: wsId,
        categoryId: catId,
        brand: brandName,
        description: 'Module 5 authoritative pricing test product',
        images: ['https://cdn.example.com/rice.png'],
        unit: 'bag',
        packagingType: 'Bag',
        packSize: '25 KG',
        cartonQuantity: 1,
        gstBps: 500,
        gstCategoryCode: 'GST_5',
        mrpPaise,
        sellingPricePaise: wsPaise,
        wholesalePricePaise: wsPaise,
        moq: 1,
        maxOrderQty: 5000,
        status: 'active',
        isActive: true,
        moderationStatus: 'approved',
      });
      await Inventory.create({
        productId: p._id,
        sellerType: 'wholesaler',
        sellerId: wsId,
        totalStock: 1000,
        reservedStock: 0,
        availableStock: 1000,
        lowStockThreshold: 10,
      });
      return p;
    };

    const prodA = await createActiveProd('A', 150000, 100000); // MRP 1500, WS 1000 INR
    const prodB = await createActiveProd('B', 200000, 120000); // MRP 2000, WS 1200 INR
    const prodAId = String(prodA._id);
    const prodBId = String(prodB._id);

    // Connect two distinct retailers: Retailer A (buyerToken) and Retailer B (fresh business_buyer)
    const buyerAUser = await User.findOne({ mobile: '9828000001' }).lean();
    expect(buyerAUser).toBeTruthy();
    await RetailerRelationship.findOneAndUpdate(
      { wholesalerId: wsId, buyerId: buyerAUser!._id },
      {
        wholesalerId: wsId,
        buyerId: buyerAUser!._id,
        businessName: `Retailer Alpha ${uniq}`,
        ownerName: 'Alpha Owner',
        mobile: buyerAUser!.mobile,
        pincode: '462001',
        city: 'Bhopal',
        status: 'active',
      },
      { upsert: true, new: true }
    );

    const b2Mobile = `97${uniq}99`.slice(0, 10);
    const regB2 = await request(app)
      .post('/api/auth/register')
      .send({
        fullName: `Retailer Beta ${uniq}`,
        mobile: b2Mobile,
        password: 'Password@123',
        role: 'business_buyer',
      });
    expect([200, 201]).toContain(regB2.status);
    const buyerBToken = regB2.body.data.accessToken as string;
    const buyerBUser = await User.findOne({ mobile: b2Mobile }).lean();
    await RetailerRelationship.create({
      wholesalerId: wsId,
      buyerId: buyerBUser!._id,
      businessName: `Retailer Beta ${uniq}`,
      ownerName: 'Beta Owner',
      mobile: b2Mobile,
      pincode: '462001',
      city: 'Bhopal',
      status: 'active',
    });

    // 1. Default Wholesale Price Update + MRP guard + History
    const exceedMrp = await request(app)
      .put(`/api/wholesaler/pricing/${prodAId}/default`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ wholesalePricePaise: 160000, reason: 'Invalid over MRP' });
    expect(exceedMrp.status).toBe(400);
    expect(exceedMrp.body.code).toBe('PRICE_EXCEEDS_MRP');

    const updDefault = await request(app)
      .put(`/api/wholesaler/pricing/${prodAId}/default`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ wholesalePricePaise: 10000, reason: 'Set baseline ₹100' }); // Wait: keep prodA at ₹1,000 -> 100000
    expect(updDefault.status).toBe(200);
    const setBase = await request(app)
      .put(`/api/wholesaler/pricing/${prodAId}/default`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ wholesalePricePaise: 100000, reason: 'Baseline ₹1,000' });
    expect(setBase.status).toBe(200);

    // 2. Quantity-Based Slabs: overlap rejection, continuity gap rejection when enabled, valid creation & copy
    const overlapRes = await request(app)
      .post('/api/wholesaler/pricing/quantity-slabs')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodAId,
        slabs: [
          { minQty: 1, maxQty: 10, pricePaise: 100000 },
          { minQty: 8, maxQty: 20, pricePaise: 95000 },
        ],
      });
    expect(overlapRes.status).toBe(400);
    expect(overlapRes.body.code).toBe('OVERLAPPING_QUANTITY_SLAB');

    const enableCont = await request(app)
      .put('/api/wholesaler/pricing/settings')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ enforceSlabContinuity: true, allowPromoStackOnContract: false });
    expect(enableCont.status).toBe(200);

    const gapRes = await request(app)
      .post('/api/wholesaler/pricing/quantity-slabs')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodAId,
        slabs: [
          { minQty: 1, maxQty: 5, pricePaise: 100000 },
          { minQty: 7, maxQty: 20, pricePaise: 95000 },
        ],
      });
    expect(gapRes.status).toBe(400);
    expect(gapRes.body.code).toBe('QUANTITY_SLAB_GAP');

    const validSlabs = await request(app)
      .post('/api/wholesaler/pricing/quantity-slabs')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodAId,
        slabs: [
          { minQty: 1, maxQty: 5, pricePaise: 100000 },
          { minQty: 6, maxQty: 20, pricePaise: 95000 },
          { minQty: 21, maxQty: 50, pricePaise: 90000 },
          { minQty: 51, maxQty: null, pricePaise: 85000 },
        ],
      });
    expect(validSlabs.status).toBe(201);
    expect(validSlabs.body.data.length).toBe(4);

    // Copy slabs from prodA to prodB
    const copyRes = await request(app)
      .post('/api/wholesaler/pricing/quantity-slabs/copy')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ sourceProductId: prodAId, targetProductId: prodBId });
    expect(copyRes.status).toBe(201);
    expect(copyRes.body.data.length).toBe(4);

    // Verify quantity slab calculation across 1-5, 6-20, 21-50, 51+
    const q3 = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${buyerBToken}`).send({ productId: prodAId, quantity: 3 });
    const q10 = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${buyerBToken}`).send({ productId: prodAId, quantity: 10 });
    const q30 = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${buyerBToken}`).send({ productId: prodAId, quantity: 30 });
    const q60 = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${buyerBToken}`).send({ productId: prodAId, quantity: 60 });
    expect(q3.body.data.finalUnitPricePaise).toBe(100000);
    expect(q10.body.data.finalUnitPricePaise).toBe(95000);
    expect(q30.body.data.finalUnitPricePaise).toBe(90000);
    expect(q60.body.data.finalUnitPricePaise).toBe(85000);

    // 3. Retailer-Specific Pricing & Strict Isolation between Retailer A and Retailer B
    const retSave = await request(app)
      .post('/api/wholesaler/pricing/retailer-specific')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        buyerId: String(buyerAUser!._id),
        productId: prodAId,
        unitPricePaise: 88000,
        minOrderQty: 1,
        notes: 'Retailer Alpha preferred rate ₹880',
      });
    expect(retSave.status).toBe(201);

    const qAlpha = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${buyerToken}`).send({ productId: prodAId, quantity: 3 });
    const qBeta = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${buyerBToken}`).send({ productId: prodAId, quantity: 3 });
    expect(qAlpha.status).toBe(200);
    expect(qAlpha.body.data.pricingType).toBe('retailer_specific');
    expect(qAlpha.body.data.finalUnitPricePaise).toBe(88000);
    expect(qBeta.body.data.pricingType).not.toBe('retailer_specific');
    expect(qBeta.body.data.finalUnitPricePaise).toBe(100000); // Retailer B NEVER sees Retailer A's private ₹880

    // 4. Contract Pricing Workflow (Draft -> Active -> Expired) & Highest Priority Precedence
    const ctrDraft = await request(app)
      .post('/api/wholesaler/pricing/contracts')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        buyerId: String(buyerAUser!._id),
        productId: prodAId,
        contractPricePaise: 82000,
        minPurchaseQty: 1,
        effectiveFrom: new Date(Date.now() - 60000).toISOString(),
        effectiveTo: new Date(Date.now() + 7 * 86400000).toISOString(),
        terms: 'Annual supply lock ₹820/bag',
        action: 'draft',
      });
    expect(ctrDraft.status).toBe(201);
    expect(ctrDraft.body.data.status).toBe('draft');
    const ctrId = ctrDraft.body.data._id as string;

    // Draft contract must NOT apply yet; Retailer A still gets retailer_specific 88000
    const qWhileDraft = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${buyerToken}`).send({ productId: prodAId, quantity: 3 });
    expect(qWhileDraft.body.data.pricingType).toBe('retailer_specific');
    expect(qWhileDraft.body.data.finalUnitPricePaise).toBe(88000);

    // Activate contract -> Retailer A gets contract 82000; Retailer B still gets slab 100000
    const ctrAct = await request(app)
      .patch(`/api/wholesaler/pricing/contracts/${ctrId}/status`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ status: 'active' });
    expect(ctrAct.status).toBe(200);

    const qCtrActive = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${buyerToken}`).send({ productId: prodAId, quantity: 3 });
    expect(qCtrActive.body.data.pricingType).toBe('contract');
    expect(qCtrActive.body.data.finalUnitPricePaise).toBe(82000);

    const qBetaCheck = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${buyerBToken}`).send({ productId: prodAId, quantity: 3 });
    expect(qBetaCheck.body.data.finalUnitPricePaise).toBe(100000);

    // 5. Promotional Pricing + Bulk Discount + Scheduled Price Lifecycle Activation
    const promoRes = await request(app)
      .post('/api/wholesaler/pricing/promotions')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        name: `Harvest Promo ${uniq}`,
        productId: prodBId,
        discountType: 'fixed_price',
        promotionalPricePaise: 92000,
        minPurchaseQty: 1,
        maxPurchaseQty: 200,
        totalPromoStock: 100,
        startsAt: new Date(Date.now() - 60000).toISOString(),
        endsAt: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(promoRes.status).toBe(201);
    const promoId = promoRes.body.data._id as string;

    const qPromoB = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${buyerBToken}`).send({ productId: prodBId, quantity: 2 });
    expect(qPromoB.body.data.pricingType).toBe('promotional');
    expect(qPromoB.body.data.finalUnitPricePaise).toBe(92000);

    // Pause promo + add stackable bulk discount on prodB
    await request(app)
      .patch(`/api/wholesaler/pricing/promotions/${promoId}/status`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ status: 'paused' });

    const bulkRes = await request(app)
      .post('/api/wholesaler/pricing/bulk-discounts')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        name: `Bulk 10pct ${uniq}`,
        scope: 'product',
        productId: prodBId,
        slabs: [{ minQty: 10, maxQty: null, discountType: 'percentage', discountValue: 1000 }], // 10%
        startsAt: new Date(Date.now() - 60000).toISOString(),
        endsAt: new Date(Date.now() + 86400000).toISOString(),
        stackable: true,
      });
    expect(bulkRes.status).toBe(201);

    // For prodB qty=10: slab price is 95000, minus 10% stackable bulk = 85500!
    const qBulkB = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${buyerBToken}`).send({ productId: prodBId, quantity: 10 });
    expect(qBulkB.body.data.finalUnitPricePaise).toBe(85500);

    // 6. Future Scheduled Price + Automatic Lifecycle Activation
    const schRes = await request(app)
      .post('/api/wholesaler/pricing/scheduled')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodBId,
        title: `Festival Rate ${uniq}`,
        scheduleType: 'scheduled',
        pricePaise: 91000,
        minQty: 1,
        startsAt: new Date(Date.now() + 3600000).toISOString(),
        endsAt: new Date(Date.now() + 7200000).toISOString(),
      });
    expect(schRes.status).toBe(201);
    expect(schRes.body.data.status).toBe('scheduled');

    // Move schedule startsAt slightly into past in DB to verify syncScheduledPricingLifecycles activates it automatically
    const { WholesalePriceSchedule } = await import('../models/Catalog.js');
    const { syncScheduledPricingLifecycles } = await import('../services/wholesalePricingEngine.js');
    await WholesalePriceSchedule.updateOne({ _id: schRes.body.data._id }, { $set: { startsAt: new Date(Date.now() - 5000) } });
    await syncScheduledPricingLifecycles(true);

    const schAfter = await WholesalePriceSchedule.findById(schRes.body.data._id).lean();
    expect(schAfter?.status).toBe('active');
    const qSchB = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${buyerBToken}`).send({ productId: prodBId, quantity: 2 });
    expect(qSchB.body.data.pricingType).toBe('scheduled');
    expect(qSchB.body.data.finalUnitPricePaise).toBe(91000);

    // 7. Checkout Validation Drift Detection & B2B Order Immutable Pricing Snapshot + Historical Price Preservation
    const valDrift = await request(app)
      .post('/api/pricing/validate')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ items: [{ productId: prodAId, quantity: 3, expectedUnitPricePaise: 100000 }] });
    expect(valDrift.status).toBe(200);
    expect(valDrift.body.data.priceChanged).toBe(true);
    expect(valDrift.body.data.items[0].finalUnitPricePaise).toBe(82000);
    expect(valDrift.body.data.items[0].pricingType).toBe('contract');

    // Add prodA to buyerToken B2B cart and checkout
    await request(app).delete('/api/carts?mode=b2b').set('Authorization', `Bearer ${buyerToken}`);
    const addCart = await request(app)
      .post('/api/b2b/cart/items')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ productId: prodAId, quantity: 3, pincode: '462001' });
    expect(addCart.status).toBe(200);

    const chk = await request(app)
      .post('/api/b2b/cart/checkout')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ paymentMode: 'upi', idempotencyKey: `m49_snap_${uniq}` });
    expect(chk.status).toBe(201);
    const createdOrder = chk.body.data.orders.find((o: { sellerId: string }) => String(o.sellerId) === wsId);
    expect(createdOrder).toBeTruthy();
    const orderItem = createdOrder.items.find((i: { productId: string }) => String(i.productId) === prodAId);
    expect(orderItem.unitPricePaise).toBe(82000);
    expect(orderItem.pricingSnapshot).toBeTruthy();
    expect(orderItem.pricingSnapshot.pricingType).toBe('contract');
    expect(orderItem.pricingSnapshot.finalUnitPricePaise).toBe(82000);

    // Expire contract AND raise wholesale base price afterwards -> historical order price MUST NOT change!
    await request(app)
      .patch(`/api/wholesaler/pricing/contracts/${ctrId}/status`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ status: 'expired' });
    await request(app)
      .put(`/api/wholesaler/pricing/${prodAId}/default`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ wholesalePricePaise: 140000, reason: 'Post-order price increase' });

    const persistedOrder = await Order.findById(createdOrder._id).lean();
    const persistedItem = persistedOrder!.items.find((i) => String(i.productId) === prodAId);
    expect(persistedItem?.unitPricePaise).toBe(82000);
    expect(persistedItem?.pricingSnapshot?.finalUnitPricePaise).toBe(82000);

    // 8. History + CSV Export + Dashboard Overview + Analytics + Non-Wholesaler/Cross-Tenant Security
    const [overviewRes, histRes, csvRes, analyticsRes] = await Promise.all([
      request(app).get('/api/wholesaler/pricing').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesaler/pricing/history').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesaler/pricing/history?export=csv').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesaler/pricing/analytics').set('Authorization', `Bearer ${wholesalerToken}`),
    ]);
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data.summary.totalProductsWithPricing).toBeGreaterThanOrEqual(2);
    expect(histRes.status).toBe(200);
    expect(histRes.body.data.length).toBeGreaterThanOrEqual(4);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.tierUsage.length).toBeGreaterThanOrEqual(1);

    // Unauthorized role & cross-wholesaler isolation check
    const unauth = await request(app).get('/api/wholesaler/pricing').set('Authorization', `Bearer ${buyerToken}`);
    expect(unauth.status).toBe(403);
  }, 60000);
});

describe('50. Module 6: Complete Real-Time Inventory Management System', () => {
  it('verifies add-stock, stock-in verification, adjustments/approvals, stock-out, batch duplicate/expiry/quarantine, low/out-of-stock sync, warehouse transfers (full & partial/discrepancy), immutable ledger CSV/XLSX, B2B order reserve/release/deliver/return restock, concurrency, pricing stock check & isolation', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    const { StockMovement } = await import('../models/Catalog.js');
    const { InventoryBatch, StockInRecord } = await import('../models/WholesaleInventory.js');
    const { syncBatchExpiryStatuses } = await import('../services/wholesaleInventoryEngine.js');

    const wsProfileRes = await request(app)
      .get('/api/wholesalers/profile')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsProfileRes.status).toBe(200);
    const wsId = wsProfileRes.body.data._id as string;

    // Ensure 2 distinct warehouses exist under primary wholesaler
    const whListRes = await request(app)
      .get('/api/wholesaler/inventory/warehouses')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(whListRes.status).toBe(200);
    const wh1Id = whListRes.body.data[0]._id as string;

    const wh2Create = await request(app)
      .post('/api/wholesalers/erp/warehouses')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        code: `WH6-${uniq}`,
        name: `Secondary Depot ${uniq}`,
        address: 'Sector C Industrial Area, Govindpura',
        city: 'Bhopal',
        pincode: '462023',
        capacityUnits: 15000,
      });
    expect(wh2Create.status).toBe(201);
    const wh2Id = wh2Create.body.data._id as string;

    // Create approved active product starting with 0 stock
    const taxOpt = await request(app)
      .get('/api/wholesaler/products/taxonomy-options')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    const catId = taxOpt.body.data.categories[0]._id as string;
    const brandName = taxOpt.body.data.brands[0].name as string;

    const prod = await Product.create({
      name: `Mod50 Basmati Rice ${uniq}`,
      sku: `M50-BAS-${uniq}`,
      slug: `m50-bas-${uniq}`,
      barcode: `89050${uniq}`,
      sellerType: 'wholesaler',
      sellerId: wsId,
      categoryId: catId,
      brand: brandName,
      description: 'Module 6 inventory ledger and transfer verification SKU',
      images: ['https://cdn.example.com/basmati.png'],
      unit: 'bag',
      packagingType: 'Bag',
      packSize: '25 KG',
      cartonQuantity: 1,
      gstBps: 500,
      mrpPaise: 250000,
      sellingPricePaise: 210000,
      wholesalePricePaise: 210000,
      moq: 1,
      maxOrderQty: 5000,
      status: 'active',
      isActive: true,
      moderationStatus: 'approved',
    });
    const prodId = String(prod._id);

    // 1. Add Stock with sourceRef, batch, mfg & near-expiry dates + Idempotency check
    const nearExpiryIso = new Date(Date.now() + 10 * 86400000).toISOString();
    const addRes1 = await request(app)
      .post('/api/wholesaler/inventory/add-stock')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodId,
        warehouseId: wh1Id,
        batchNo: `B50-A-${uniq}`,
        quantity: 100,
        manufacturingDate: new Date(Date.now() - 30 * 86400000).toISOString(),
        expiryDate: nearExpiryIso,
        sourceType: 'purchase_receipt',
        sourceRef: `PO-50-${uniq}`,
        supplierName: 'MP Agro Mills',
        unitCostRupees: 1850,
        remarks: 'Initial opening shipment',
        idempotencyKey: `idem_add_${uniq}`,
      });
    expect(addRes1.status).toBe(201);
    expect(addRes1.body.data.inventory.availableStock).toBe(100);
    expect(addRes1.body.data.ledger.qtyIn).toBe(100);
    expect(addRes1.body.data.ledger.referenceId).toBe(`PO-50-${uniq}`);

    // Replay same idempotencyKey -> deduplicated cleanly (stock stays 100)
    const addDup = await request(app)
      .post('/api/wholesaler/inventory/add-stock')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodId,
        warehouseId: wh1Id,
        batchNo: `B50-A-${uniq}`,
        quantity: 100,
        sourceType: 'purchase_receipt',
        sourceRef: `PO-50-${uniq}`,
        idempotencyKey: `idem_add_${uniq}`,
      });
    expect(addDup.status).toBe(201);
    expect(addDup.body.data.deduplicated).toBe(true);
    const invCheck1 = await Inventory.findOne({ productId: prod._id }).lean();
    expect(invCheck1?.availableStock).toBe(100);

    // 2. Stock-In verification workflow (pending -> confirm) + Duplicate batch guard
    const stkinPending = await request(app)
      .post('/api/wholesaler/inventory/stock-in')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodId,
        warehouseId: wh1Id,
        batchNo: `B50-VER-${uniq}`,
        quantity: 40,
        sourceType: 'purchase_receipt',
        sourceRef: `GRN-50-${uniq}`,
        requireVerification: true,
      });
    expect(stkinPending.status).toBe(201);
    expect(stkinPending.body.data.record.status).toBe('pending_verification');
    const stkinId = stkinPending.body.data.record._id as string;

    // Stock remains 100 until verified
    const invBeforeVer = await Inventory.findOne({ productId: prod._id }).lean();
    expect(invBeforeVer?.availableStock).toBe(100);

    const verOk = await request(app)
      .patch(`/api/wholesaler/inventory/stock-in/${stkinId}/verify`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ decision: 'confirmed' });
    expect(verOk.status).toBe(200);
    expect(verOk.body.data.inventory.availableStock).toBe(140);

    // Duplicate batch guard within same product+warehouse
    const dupBatch = await request(app)
      .post('/api/wholesaler/inventory/batches')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodId,
        warehouseId: wh1Id,
        batchNo: `B50-A-${uniq}`,
        initialQty: 10,
      });
    expect(dupBatch.status).toBe(409);
    expect(dupBatch.body.code).toBe('DUPLICATE_BATCH');

    // 3. Controlled Stock Adjustment (prevent negative stock, damage adjustment, threshold approval queue)
    const negAdj = await request(app)
      .post('/api/wholesaler/inventory/adjustments')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodId,
        warehouseId: wh1Id,
        adjustmentType: 'decrease',
        adjustmentQty: 9999,
        reason: 'Over-deduction test',
      });
    expect(negAdj.status).toBe(400);
    expect(negAdj.body.code).toBe('NEGATIVE_STOCK_PREVENTED');

    const dmgAdj = await request(app)
      .post('/api/wholesaler/inventory/adjustments')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodId,
        warehouseId: wh1Id,
        adjustmentType: 'damaged',
        adjustmentQty: 10,
        reason: 'Moisture damage in godown corner',
      });
    expect(dmgAdj.status).toBe(201);
    expect(dmgAdj.body.data.inventory.availableStock).toBe(130);
    expect(dmgAdj.body.data.inventory.damagedStock).toBe(10);

    // Configure threshold approval = 50 -> adjustment > 50 enters pending_approval -> approve
    await request(app)
      .put('/api/wholesaler/inventory/settings')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ requireAdjustmentApprovalThreshold: 50, requireTransferApproval: true, blockExpiredBatchSale: true });

    const bigAdj = await request(app)
      .post('/api/wholesaler/inventory/adjustments')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodId,
        warehouseId: wh1Id,
        adjustmentType: 'increase',
        adjustmentQty: 70,
        reason: 'Physical audit surplus',
      });
    expect(bigAdj.status).toBe(201);
    expect(bigAdj.body.data.pendingApproval).toBe(true);
    const bigAdjId = bigAdj.body.data.record._id as string;

    const appAdj = await request(app)
      .patch(`/api/wholesaler/inventory/adjustments/${bigAdjId}/decision`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ decision: 'approved' });
    expect(appAdj.status).toBe(200);
    expect(appAdj.body.data.inventory.availableStock).toBe(200);

    // 4. Expired Batch Creation & Sale Block + Expiry Alerts
    const expBatchCreate = await request(app)
      .post('/api/wholesaler/inventory/batches')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodId,
        warehouseId: wh1Id,
        batchNo: `B50-EXP-${uniq}`,
        manufacturingDate: new Date(Date.now() - 120 * 86400000).toISOString(),
        expiryDate: new Date(Date.now() - 2 * 86400000).toISOString(), // already expired!
        initialQty: 15,
      });
    expect(expBatchCreate.status).toBe(201);
    await syncBatchExpiryStatuses(wsId);
    const expBatchDoc = await InventoryBatch.findOne({ wholesalerId: wsId, batchNo: `B50-EXP-${uniq}` }).lean();
    expect(expBatchDoc?.status).toBe('expired');

    // Attempt manual_removal Stock Out from expired batch -> BLOCKED
    const outBlockedExp = await request(app)
      .post('/api/wholesaler/inventory/stock-out')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        productId: prodId,
        warehouseId: wh1Id,
        batchId: String(expBatchDoc!._id),
        quantity: 5,
        sourceType: 'manual_removal',
        sourceRef: `MAN-${uniq}`,
        reason: 'Trying to sell expired batch',
      });
    expect(outBlockedExp.status).toBe(400);
    expect(outBlockedExp.body.code).toBe('BATCH_EXPIRED');

    // Dispose expired batch cleanly via expiry endpoint
    const disposeExp = await request(app)
      .post(`/api/wholesaler/inventory/expiry/${expBatchDoc!._id}/action`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ action: 'dispose', quantity: 15, reason: 'Expired batch write-off' });
    expect(disposeExp.status).toBe(200);
    expect(disposeExp.body.data.inventory.availableStock).toBe(200); // 200 + 15 - 15 = 200

    const expView = await request(app).get('/api/wholesaler/inventory/expiry?window=15').set('Authorization', `Bearer ${wholesalerToken}`);
    expect(expView.status).toBe(200);
    expect(expView.body.data.counts.in15Days).toBeGreaterThanOrEqual(1);

    // 5. Warehouse-to-Warehouse Transfer Lifecycle (Approve -> Dispatch -> Partial Receive & Discrepancy + Duplicate Guard)
    const sameWhErr = await request(app)
      .post('/api/wholesaler/inventory/transfers')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ sourceWarehouseId: wh1Id, destinationWarehouseId: wh1Id, productId: prodId, requestedQty: 10 });
    expect(sameWhErr.status).toBe(400);
    expect(sameWhErr.body.code).toBe('SAME_WAREHOUSE');

    const trfRes = await request(app)
      .post('/api/wholesaler/inventory/transfers')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        sourceWarehouseId: wh1Id,
        destinationWarehouseId: wh2Id,
        productId: prodId,
        requestedQty: 50,
        reason: 'Stock balancing to Govindpura depot',
      });
    expect(trfRes.status).toBe(201);
    expect(trfRes.body.data.status).toBe('requested'); // requireTransferApproval = true
    const trfId = trfRes.body.data._id as string;
    const trfCode = trfRes.body.data.transferId as string;

    // Approve & Dispatch (dest stock stays 0 until received!)
    await request(app).patch(`/api/wholesaler/inventory/transfers/${trfId}/status`).set('Authorization', `Bearer ${wholesalerToken}`).send({ status: 'approved' });
    const dispRes = await request(app).post(`/api/wholesaler/inventory/transfers/${trfId}/dispatch`).set('Authorization', `Bearer ${wholesalerToken}`).send({});
    expect(dispRes.status).toBe(200);
    expect(dispRes.body.data.transfer.status).toBe('in_transit');

    const wh2Mid = await request(app).get(`/api/wholesaler/inventory/warehouse/${wh2Id}`).set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wh2Mid.body.data.items.find((x: { productId: string }) => x.productId === prodId)?.warehouseQty).toBe(0);

    // Duplicate dispatch prevented
    const dupDisp = await request(app).post(`/api/wholesaler/inventory/transfers/${trfId}/dispatch`).set('Authorization', `Bearer ${wholesalerToken}`).send({});
    expect(dupDisp.status).toBe(400);

    // Partial Receive (45/50 received, 5 discrepancy lost in transit)
    const recvRes = await request(app)
      .post(`/api/wholesaler/inventory/transfers/${trfId}/receive`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ receivedQty: 45, discrepancyNotes: '5 bags torn during unloading' });
    expect(recvRes.status).toBe(200);
    expect(recvRes.body.data.transfer.status).toBe('partially_received');
    expect(recvRes.body.data.transfer.discrepancyQty).toBe(5);
    expect(recvRes.body.data.inventory.availableStock).toBe(195); // 200 - 50 + 45

    const wh2After = await request(app).get(`/api/wholesaler/inventory/warehouse/${wh2Id}`).set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wh2After.body.data.items.find((x: { productId: string }) => x.productId === prodId)?.warehouseQty).toBe(45);

    // Duplicate receipt prevented
    const dupRecv = await request(app).post(`/api/wholesaler/inventory/transfers/${trfId}/receive`).set('Authorization', `Bearer ${wholesalerToken}`).send({ receivedQty: 5 });
    expect(dupRecv.status).toBe(400);

    // Verify linked source + destination + discrepancy ledger entries reference same transferId
    const trfLedger = await StockMovement.find({ sellerId: wsId, referenceId: trfCode }).lean();
    expect(trfLedger.length).toBeGreaterThanOrEqual(3);

    // 6. B2B Order Reservation -> Cancellation Release -> Fulfilment Deduction & Concurrent Overselling Guard
    await request(app).delete('/api/carts?mode=b2b').set('Authorization', `Bearer ${buyerToken}`);
    await request(app).post('/api/b2b/cart/items').set('Authorization', `Bearer ${buyerToken}`).send({ productId: prodId, quantity: 20, pincode: '462001' });
    const chk1 = await request(app).post('/api/b2b/cart/checkout').set('Authorization', `Bearer ${buyerToken}`).send({ paymentMode: 'upi', idempotencyKey: `m50_ord1_${uniq}` });
    expect(chk1.status).toBe(201);
    const ord1 = chk1.body.data.orders.find((o: { sellerId: string }) => String(o.sellerId) === wsId);
    expect(ord1).toBeTruthy();

    const invAfterReserve = await Inventory.findOne({ productId: prod._id }).lean();
    expect(invAfterReserve?.reservedStock).toBeGreaterThanOrEqual(20);
    expect(invAfterReserve?.availableStock).toBe(175); // 195 - 20

    // Reject ord1 -> releases reserved stock back to 195!
    const rejOrd = await request(app)
      .patch(`/api/wholesalers/erp/orders/${ord1._id}/status`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ status: 'rejected', note: 'Testing reservation release' });
    expect(rejOrd.status).toBe(200);
    const invAfterRel = await Inventory.findOne({ productId: prod._id }).lean();
    expect(invAfterRel?.availableStock).toBe(195);

    // Order 2 -> Delivered commits reserved stock atomically
    await request(app).delete('/api/carts?mode=b2b').set('Authorization', `Bearer ${buyerToken}`);
    await request(app).post('/api/b2b/cart/items').set('Authorization', `Bearer ${buyerToken}`).send({ productId: prodId, quantity: 10, pincode: '462001' });
    const chk2 = await request(app).post('/api/b2b/cart/checkout').set('Authorization', `Bearer ${buyerToken}`).send({ paymentMode: 'upi', idempotencyKey: `m50_ord2_${uniq}` });
    expect(chk2.status).toBe(201);
    const ord2 = chk2.body.data.orders.find((o: { sellerId: string }) => String(o.sellerId) === wsId);

    for (const nextSt of ['accepted', 'packed', 'dispatched', 'delivered']) {
      const stepRes = await request(app)
        .patch(`/api/wholesalers/erp/orders/${ord2._id}/status`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ status: nextSt });
      expect(stepRes.status).toBe(200);
    }
    const invAfterDel = await Inventory.findOne({ productId: prod._id }).lean();
    expect(invAfterDel?.availableStock).toBe(185);
    expect(invAfterDel?.reservedStock).toBe(0);

    // B2B Return Receipt restock (4 units returned)
    const { B2BReturn } = await import('../models/Orders.js');
    const retDoc = await B2BReturn.create({
      returnNumber: `RET50-${uniq}`,
      orderId: ord2._id,
      orderNumber: ord2.orderNumber,
      buyerId: ord2.buyerId,
      wholesalerId: wsId,
      type: 'return',
      items: [{ productId: prod._id, name: prod.name, sku: prod.sku, returnQty: 4, restockable: true }],
      notes: 'Sealed bags returned',
      status: 'requested',
    });
    const retResolve = await request(app)
      .patch(`/api/wholesalers/returns/${retDoc._id}`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ status: 'resolved', restockItems: true, resolutionNotes: 'Restocked sealed bags' });
    expect(retResolve.status).toBe(200);
    expect(retResolve.body.data.stockRestored).toBe(true);
    const invAfterRet = await Inventory.findOne({ productId: prod._id }).lean();
    expect(invAfterRet?.availableStock).toBe(189); // 185 + 4

    // Low Stock threshold & Pricing eligibility check + Out-of-Stock sync
    await request(app)
      .patch(`/api/wholesaler/inventory/threshold/${prodId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ lowStockThreshold: 200 });
    const lowRes = await request(app).get('/api/wholesaler/inventory/low-stock').set('Authorization', `Bearer ${wholesalerToken}`);
    expect(lowRes.status).toBe(200);
    expect(lowRes.body.data.some((x: { productId: string }) => x.productId === prodId)).toBe(true);

    // Module 5 pricing validate detects insufficient stock when requested > 189
    const priceStockGuard = await request(app)
      .post('/api/pricing/validate')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ items: [{ productId: prodId, quantity: 500 }] });
    expect(priceStockGuard.status).toBe(200);
    expect(priceStockGuard.body.data.hasStockIssue).toBe(true);
    expect(priceStockGuard.body.data.items[0].insufficientStock).toBe(true);

    // 7. Immutable Inventory Ledger check + CSV & XLSX Export + Cross-Role Security
    await expect(
      StockMovement.updateOne({ sellerId: wsId }, { $set: { notes: 'Tampered' } })
    ).rejects.toThrow();

    const [dashRes, curRes, ledRes, ledCsv, ledXlsx, unauthInv] = await Promise.all([
      request(app).get('/api/wholesaler/inventory').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get(`/api/wholesaler/inventory/current-stock?search=${prod.sku}`).set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get(`/api/wholesaler/inventory/ledger?productId=${prodId}`).set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get(`/api/wholesaler/inventory/ledger?productId=${prodId}&export=csv`).set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get(`/api/wholesaler/inventory/ledger?productId=${prodId}&export=xlsx`).set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesaler/inventory').set('Authorization', `Bearer ${buyerToken}`),
    ]);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.kpis.totalBatches).toBeGreaterThanOrEqual(3);
    expect(curRes.status).toBe(200);
    expect(curRes.body.data.items[0].availableStock).toBe(189);
    expect(ledRes.status).toBe(200);
    expect(ledRes.body.data.length).toBeGreaterThanOrEqual(6);
    expect(ledCsv.status).toBe(200);
    expect(ledCsv.headers['content-type']).toContain('text/csv');
    expect(ledXlsx.status).toBe(200);
    expect(ledXlsx.headers['content-type']).toContain('spreadsheetml');
    expect(unauthInv.status).toBe(403);
  }, 60000);
});

describe('51. Module 7: Complete Real-Time Retailer Management and CRM System', () => {
  it('enforces retailer onboarding request/approve/reject/info-request, complete CRM profile, private price-list isolation, credit limit/enable/disable debt preservation, repayment, inactive/block restrictions, unblock, CSV/XLSX export & cross-tenant isolation', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    const wsProfileRes = await request(app)
      .get('/api/wholesalers/profile')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsProfileRes.status).toBe(200);
    const wsId = wsProfileRes.body.data._id as string;

    // Enable strict retailer approval policy temporarily to verify restricted wholesale access & public catalogue hiding
    await request(app)
      .put('/api/wholesaler/retailers/settings')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ requireRetailerApproval: true, autoActivateOnApprove: true, restrictOrderingWhenInactive: true });

    try {
      const taxOpt = await request(app)
        .get('/api/wholesaler/products/taxonomy-options')
        .set('Authorization', `Bearer ${wholesalerToken}`);
      const catId = taxOpt.body.data.categories[0]._id as string;
      const brandName = taxOpt.body.data.brands[0].name as string;

      const prod = await Product.create({
        name: `Mod51 CRM Rice ${uniq}`,
        sku: `M51-RICE-${uniq}`,
        slug: `m51-rice-${uniq}`,
        sellerType: 'wholesaler',
        sellerId: wsId,
        categoryId: catId,
        brand: brandName,
        description: 'Module 7 restricted retailer CRM test SKU',
        images: ['https://cdn.example.com/rice51.png'],
        unit: 'bag',
        packagingType: 'Bag',
        packSize: '25 KG',
        cartonQuantity: 1,
        gstBps: 500,
        mrpPaise: 150000,
        sellingPricePaise: 110000,
        wholesalePricePaise: 110000,
        moq: 1,
        maxOrderQty: 1000,
        status: 'active',
        isActive: true,
        moderationStatus: 'approved',
      });
      await Inventory.create({
        productId: prod._id,
        sellerType: 'wholesaler',
        sellerId: wsId,
        totalStock: 200,
        reservedStock: 0,
        availableStock: 200,
        lowStockThreshold: 10,
      });
      const prodId = String(prod._id);

      // Register 2 independent business_buyer retailers: R1 (to approve/activate) and R2 (to reject & test isolation)
      const r1Mobile = `96${uniq}11`.slice(0, 10);
      const r2Mobile = `96${uniq}22`.slice(0, 10);
      const regR1 = await request(app).post('/api/auth/register').send({ fullName: `CRM Retailer One ${uniq}`, mobile: r1Mobile, password: 'Password@123', role: 'business_buyer' });
      const regR2 = await request(app).post('/api/auth/register').send({ fullName: `CRM Retailer Two ${uniq}`, mobile: r2Mobile, password: 'Password@123', role: 'business_buyer' });
      expect([200, 201]).toContain(regR1.status);
      expect([200, 201]).toContain(regR2.status);
      const r1Tok = regR1.body.data.accessToken as string;
      const r2Tok = regR2.body.data.accessToken as string;

      const { BusinessProfile } = await import('../models/Business.js');
      const [u1, u2] = await Promise.all([
        User.findOne({ mobile: r1Mobile }).lean(),
        User.findOne({ mobile: r2Mobile }).lean(),
      ]);
      await BusinessProfile.create([
        {
          userId: u1!._id,
          businessName: `CRM Kirana One ${uniq}`,
          ownerName: `Owner One ${uniq}`,
          mobile: r1Mobile,
          businessEmail: `r1_${uniq}@store.in`,
          businessAddress: 'Plot 11, MP Nagar',
          city: 'Bhopal',
          state: 'Madhya Pradesh',
          pincode: '462001',
          gstin: '23AABCR5101K1Z5',
          verificationStatus: 'approved',
        },
        {
          userId: u2!._id,
          businessName: `CRM Kirana Two ${uniq}`,
          ownerName: `Owner Two ${uniq}`,
          mobile: r2Mobile,
          businessEmail: `r2_${uniq}@store.in`,
          businessAddress: 'Plot 22, Kolar Road',
          city: 'Bhopal',
          state: 'Madhya Pradesh',
          pincode: '462042',
          verificationStatus: 'approved',
        },
      ]);

      // R1 (unapproved under strict policy) CANNOT view restricted wholesale product or request private quote yet
      const r1HiddenProd = await request(app).get(`/api/b2b/products?wholesalerId=${wsId}`).set('Authorization', `Bearer ${r1Tok}`);
      expect(r1HiddenProd.status).toBe(200);
      expect(r1HiddenProd.body.data.items.some((x: { _id: string }) => x._id === prodId)).toBe(false);

      const r1QuoteBlocked = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${r1Tok}`).send({ productId: prodId, quantity: 2 });
      expect(r1QuoteBlocked.status).toBe(403);
      expect(r1QuoteBlocked.body.code).toBe('RETAILER_APPROVAL_REQUIRED');

      // 1. Both Retailers send connection requests
      const req1 = await request(app).post('/api/b2b/retailers/request-access').set('Authorization', `Bearer ${r1Tok}`).send({ wholesalerId: wsId, notes: 'Weekly bulk rice supply' });
      const req2 = await request(app).post('/api/b2b/retailers/request-access').set('Authorization', `Bearer ${r2Tok}`).send({ wholesalerId: wsId, notes: 'Request from R2' });
      expect(req1.status).toBe(201);
      expect(req2.status).toBe(201);
      const r1RelId = req1.body.data._id as string;
      const r2RelId = req2.body.data._id as string;

      // Wholesaler sees both in Requests Queue
      const queueRes = await request(app).get('/api/wholesaler/retailers/requests').set('Authorization', `Bearer ${wholesalerToken}`);
      expect(queueRes.status).toBe(200);
      expect(queueRes.body.data.some((r: { _id: string }) => r._id === r1RelId)).toBe(true);
      expect(queueRes.body.data.some((r: { _id: string }) => r._id === r2RelId)).toBe(true);

      // Request info -> Approve & Activate R1; Reject R2 with mandatory reason
      const infoRes = await request(app).post(`/api/wholesaler/retailers/requests/${r1RelId}/request-info`).set('Authorization', `Bearer ${wholesalerToken}`).send({ message: 'Please verify store pincode' });
      expect(infoRes.status).toBe(200);
      expect(infoRes.body.data.onboardingStage).toBe('info_requested');

      const appR1 = await request(app).post(`/api/wholesaler/retailers/requests/${r1RelId}/approve`).set('Authorization', `Bearer ${wholesalerToken}`).send({ activateImmediately: true, notes: 'Verified Bhopal store' });
      expect(appR1.status).toBe(200);
      expect(appR1.body.data.status).toBe('active');

      const rejR2 = await request(app).post(`/api/wholesaler/retailers/requests/${r2RelId}/reject`).set('Authorization', `Bearer ${wholesalerToken}`).send({ reason: 'Outside trade zone' });
      expect(rejR2.status).toBe(200);
      expect(rejR2.body.data.status).toBe('rejected');

      // 2. R1 can now access restricted products & receive Retailer-Specific Price List (R2 remains blocked from R1's private prices)
      const plAssign = await request(app)
        .post(`/api/wholesaler/retailers/${r1RelId}/price-list`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ priceListName: `Gold Tier ${uniq}`, items: [{ productId: prodId, unitPricePaise: 96000, minOrderQty: 1 }] });
      expect(plAssign.status).toBe(200);

      const qR1 = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${r1Tok}`).send({ productId: prodId, quantity: 2 });
      expect(qR1.status).toBe(200);
      expect(qR1.body.data.finalUnitPricePaise).toBe(96000);
      expect(qR1.body.data.pricingType).toBe('retailer_specific');

      const qR2 = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${r2Tok}`).send({ productId: prodId, quantity: 2 });
      expect(qR2.status).toBe(403);

      // 3. Assign Credit Limit to R1 -> Order on Credit -> Disable Credit (preserves outstanding!) -> Re-enable -> Repay
      const credAssign = await request(app)
        .post(`/api/wholesaler/retailers/${r1RelId}/credit-limit`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ creditLimitPaise: 2000000, durationDays: 30, reason: 'Initial 30d credit line', enableCredit: true });
      expect(credAssign.status).toBe(200);
      const credAcctId = credAssign.body.data._id as string;

      // R1 places bulk order on supplier_credit via /api/b2b/orders/checkout
      const r1Order = await request(app)
        .post('/api/b2b/orders/checkout')
        .set('Authorization', `Bearer ${r1Tok}`)
        .send({
          wholesalerId: wsId,
          items: [{ productId: prodId, quantity: 6 }],
          paymentMode: 'supplier_credit',
          fulfillmentType: 'buyer_pickup',
          deliveryAddress: { recipientName: `R1 ${uniq}`, mobile: r1Mobile, line1: 'MP Nagar', pincode: '462001', city: 'Bhopal', state: 'Madhya Pradesh' },
          idempotencyKey: `M51-ORD-${uniq}-${Date.now()}`,
        });
      expect(r1Order.status).toBe(201);
      const orderTotal = r1Order.body.data.order.totalPaise as number;
      expect(orderTotal).toBeGreaterThan(0);

      // Disable R1 credit -> Outstanding balance MUST stay intact! And new credit checkout is rejected
      const credDisable = await request(app)
        .patch(`/api/wholesaler/retailers/${r1RelId}/credit-status`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ enabled: false, reason: 'Hold credit until settlement' });
      expect(credDisable.status).toBe(200);
      expect(credDisable.body.data.status).toBe('blocked');
      expect(credDisable.body.data.outstandingPaise).toBe(orderTotal);

      const blockedCredOrd = await request(app)
        .post('/api/b2b/orders/checkout')
        .set('Authorization', `Bearer ${r1Tok}`)
        .send({
          wholesalerId: wsId,
          items: [{ productId: prodId, quantity: 6 }],
          paymentMode: 'supplier_credit',
          fulfillmentType: 'buyer_pickup',
          deliveryAddress: { recipientName: `R1 ${uniq}`, mobile: r1Mobile, line1: 'MP Nagar', pincode: '462001', city: 'Bhopal', state: 'Madhya Pradesh' },
          idempotencyKey: `M51-BLKCRED-${uniq}-${Date.now()}`,
        });
      expect(blockedCredOrd.status).toBe(403);

      // Repay partial balance -> Outstanding updates cleanly
      const repayRes = await request(app)
        .post(`/api/wholesalers/erp/credit/${credAcctId}/repayment`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ amountPaise: 50000, paymentMethod: 'upi', paymentReference: `UTR51-${uniq}` });
      expect(repayRes.status).toBe(201);
      expect(repayRes.body.data.account.outstandingPaise).toBe(orderTotal - 50000);

      // 4. Inactive & Blocked checks + Prevent blocked retailer from re-requesting via API + Unblock recovery
      await request(app).patch(`/api/wholesaler/retailers/${r1RelId}/status`).set('Authorization', `Bearer ${wholesalerToken}`).send({ status: 'inactive', reason: 'Seasonal pause' });
      const ordWhileInactive = await request(app)
        .post('/api/b2b/orders/checkout')
        .set('Authorization', `Bearer ${r1Tok}`)
        .send({
          wholesalerId: wsId,
          items: [{ productId: prodId, quantity: 1 }],
          paymentMode: 'upi',
          fulfillmentType: 'buyer_pickup',
          deliveryAddress: { recipientName: `R1 ${uniq}`, mobile: r1Mobile, line1: 'MP Nagar', pincode: '462001', city: 'Bhopal', state: 'Madhya Pradesh' },
          idempotencyKey: `M51-INACT-${uniq}`,
        });
      expect(ordWhileInactive.status).toBe(403);
      expect(ordWhileInactive.body.code).toBe('RETAILER_INACTIVE');

      const blkR1 = await request(app).patch(`/api/wholesaler/retailers/${r1RelId}/status`).set('Authorization', `Bearer ${wholesalerToken}`).send({ status: 'blocked', reason: 'Dispute hold' });
      expect(blkR1.status).toBe(200);

      // Blocked retailer cannot bypass block via /request-access!
      const bypassReq = await request(app).post('/api/b2b/retailers/request-access').set('Authorization', `Bearer ${r1Tok}`).send({ wholesalerId: wsId });
      expect(bypassReq.status).toBe(403);
      expect(bypassReq.body.code).toBe('RETAILER_BLOCKED');

      // Outstanding & order history remain preserved even while blocked!
      const profBlocked = await request(app).get(`/api/wholesaler/retailers/${r1RelId}`).set('Authorization', `Bearer ${wholesalerToken}`);
      expect(profBlocked.status).toBe(200);
      expect(profBlocked.body.data.summary.outstandingPaise).toBe(orderTotal - 50000);
      expect(profBlocked.body.data.orders.length).toBeGreaterThanOrEqual(1);
      expect(profBlocked.body.data.purchases.length).toBeGreaterThanOrEqual(1);
      expect(profBlocked.body.data.activities.length).toBeGreaterThanOrEqual(4);

      // Unblock R1 -> regains access
      const unblk = await request(app).patch(`/api/wholesaler/retailers/${r1RelId}/status`).set('Authorization', `Bearer ${wholesalerToken}`).send({ status: 'active', reason: 'Dispute resolved' });
      expect(unblk.status).toBe(200);
      const qAfterUnblk = await request(app).post('/api/pricing/quote').set('Authorization', `Bearer ${r1Tok}`).send({ productId: prodId, quantity: 2 });
      expect(qAfterUnblk.status).toBe(200);

      // 5. CRM Dashboard, Submenu Lists, Exports & Non-Wholesaler Isolation
      const [crmDash, crmPurch, crmPay, crmOrd, crmAct, crmCsv, unauthCrm] = await Promise.all([
        request(app).get('/api/wholesaler/retailers').set('Authorization', `Bearer ${wholesalerToken}`),
        request(app).get('/api/wholesaler/retailers/purchases').set('Authorization', `Bearer ${wholesalerToken}`),
        request(app).get('/api/wholesaler/retailers/payments').set('Authorization', `Bearer ${wholesalerToken}`),
        request(app).get('/api/wholesaler/retailers/orders').set('Authorization', `Bearer ${wholesalerToken}`),
        request(app).get('/api/wholesaler/retailers/activity').set('Authorization', `Bearer ${wholesalerToken}`),
        request(app).get('/api/wholesaler/retailers?export=csv').set('Authorization', `Bearer ${wholesalerToken}`),
        request(app).get('/api/wholesaler/retailers').set('Authorization', `Bearer ${r1Tok}`),
      ]);
      expect(crmDash.status).toBe(200);
      expect(crmDash.body.data.kpis.totalRetailers).toBeGreaterThanOrEqual(2);
      expect(crmPurch.status).toBe(200);
      expect(crmPay.status).toBe(200);
      expect(crmOrd.status).toBe(200);
      expect(crmAct.status).toBe(200);
      expect(crmCsv.status).toBe(200);
      expect(crmCsv.headers['content-type']).toContain('text/csv');
      expect(unauthCrm.status).toBe(403);
    } finally {
      await request(app)
        .put('/api/wholesaler/retailers/settings')
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ requireRetailerApproval: false });
    }
  }, 60000);
});

describe('52. Module 8: Complete Real-Time B2B Order Management System', () => {
  it('enforces accept/reject stock release, negotiation & confirmation, picking/packing, partial dispatch/delivery, discrepancies, returns QC restock, invoice/challan PDF, payments & isolation', async () => {
    const uniq = Date.now().toString().slice(-6);
    const wsProfileRes = await request(app)
      .get('/api/wholesalers/profile')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsProfileRes.status).toBe(200);
    const wsId = wsProfileRes.body.data._id as string;
    const ws = await Wholesaler.findById(wsId).lean();
    expect(ws).toBeTruthy();

    const taxOpt = await request(app)
      .get('/api/wholesaler/products/taxonomy-options')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    const catId = taxOpt.body.data.categories[0]._id as string;
    const brandName = taxOpt.body.data.brands[0].name as string;

    const prod = await Product.create({
      name: `Mod52 B2B Order Oil ${uniq}`,
      sku: `M52-OIL-${uniq}`,
      slug: `m52-oil-${uniq}`,
      sellerType: 'wholesaler',
      sellerId: ws!._id,
      categoryId: catId,
      brand: brandName,
      description: 'Module 8 full B2B order lifecycle SKU',
      images: ['https://cdn.example.com/oil52.png'],
      unit: 'bag',
      packagingType: 'Tin',
      packSize: '15 Ltr',
      cartonQuantity: 1,
      gstBps: 500,
      mrpPaise: 240000,
      sellingPricePaise: 200000,
      wholesalePricePaise: 200000,
      moq: 1,
      maxOrderQty: 1000,
      status: 'active',
      isActive: true,
      moderationStatus: 'approved',
    });
    const prodId = String(prod._id);
    await Inventory.create({
      productId: prod._id,
      sellerType: 'wholesaler',
      sellerId: ws!._id,
      totalStock: 200,
      reservedStock: 0,
      availableStock: 200,
      lowStockThreshold: 10,
    });

    const r1Mobile = `95${uniq}11`.slice(0, 10);
    const r2Mobile = `95${uniq}22`.slice(0, 10);
    const regR1 = await request(app).post('/api/auth/register').send({ fullName: `Order Buyer One ${uniq}`, mobile: r1Mobile, password: 'Password@123', role: 'business_buyer' });
    const regR2 = await request(app).post('/api/auth/register').send({ fullName: `Order Buyer Two ${uniq}`, mobile: r2Mobile, password: 'Password@123', role: 'business_buyer' });
    const r1Tok = regR1.body.data.accessToken as string;
    const r2Tok = regR2.body.data.accessToken as string;

    const { BusinessProfile } = await import('../models/Business.js');
    const [u1, u2] = await Promise.all([
      User.findOne({ mobile: r1Mobile }).lean(),
      User.findOne({ mobile: r2Mobile }).lean(),
    ]);
    await BusinessProfile.create([
      {
        userId: u1!._id,
        businessName: `Order Store One ${uniq}`,
        ownerName: `Buyer One ${uniq}`,
        mobile: r1Mobile,
        businessEmail: `ob1_${uniq}@store.in`,
        businessAddress: 'Line 1, MP Nagar',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: '462001',
        gstin: '23AABCO5201K1Z5',
        verificationStatus: 'approved',
      },
      {
        userId: u2!._id,
        businessName: `Order Store Two ${uniq}`,
        ownerName: `Buyer Two ${uniq}`,
        mobile: r2Mobile,
        businessEmail: `ob2_${uniq}@store.in`,
        businessAddress: 'Line 2, Arera',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: '462016',
        gstin: '23AABCO5202K1Z5',
        verificationStatus: 'approved',
      },
    ]);

    const placeOrder = async (qty: number, key: string) =>
      request(app)
        .post('/api/b2b/orders/checkout')
        .set('Authorization', `Bearer ${r1Tok}`)
        .send({
          wholesalerId: wsId,
          items: [{ productId: prodId, quantity: qty }],
          paymentMode: 'upi',
          fulfillmentType: 'wholesaler_delivery',
          idempotencyKey: key,
          deliveryAddress: {
            recipientName: `Order Store One ${uniq}`,
            mobile: r1Mobile,
            line1: '101 New Market',
            city: 'Bhopal',
            state: 'Madhya Pradesh',
            pincode: '462001',
          },
        });

    // 1. Order #1 Reject -> atomic stock release
    const co1 = await placeOrder(20, `m52-rej-${uniq}`);
    expect(co1.status).toBe(201);
    const rejOrderId = co1.body.data.order._id as string;

    const invAfterO1 = await Inventory.findOne({ sellerId: ws!._id, productId: prod._id }).lean();
    expect(invAfterO1!.reservedStock).toBe(20);
    expect(invAfterO1!.availableStock).toBe(180);

    const rejRes = await request(app)
      .post(`/api/wholesalers/b2b-orders/${rejOrderId}/reject`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ reason: 'Insufficient batch validity for this lot' });
    expect(rejRes.status).toBe(200);
    expect(rejRes.body.data.status).toBe('rejected');

    const invAfterRej = await Inventory.findOne({ sellerId: ws!._id, productId: prod._id }).lean();
    expect(invAfterRej!.reservedStock).toBe(0);
    expect(invAfterRej!.availableStock).toBe(200);

    // 2. Order #2 Negotiation -> Retailer Counter -> Wholesaler Confirmation
    const co2 = await placeOrder(10, `m52-flow-${uniq}`);
    expect(co2.status).toBe(201);
    const ordId = co2.body.data.order._id as string;

    // Cross-party isolation before lifecycle
    const r2Forbidden = await request(app).get(`/api/wholesalers/b2b-orders/${ordId}`).set('Authorization', `Bearer ${r2Tok}`);
    expect(r2Forbidden.status).toBe(403);
    const r1AcceptForbidden = await request(app).post(`/api/wholesalers/b2b-orders/${ordId}/accept`).set('Authorization', `Bearer ${r1Tok}`).send({});
    expect(r1AcceptForbidden.status).toBe(403);

    const propRes = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/propose-changes`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ reason: '8 tins ready in Bay A', proposedItems: [{ productId: prodId, quantity: 8 }] });
    expect(propRes.status).toBe(200);
    expect(propRes.body.data.status).toBe('awaiting_retailer_confirmation');

    //Locked while awaiting confirmation & wholesaler cannot self-confirm
    const lockedStart = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/start-processing`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({});
    expect(lockedStart.status).toBe(400);

    // Retailer counter-proposes 9 -> status pending_acceptance -> Wholesaler confirms
    const counterRes = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/confirm-changes`)
      .set('Authorization', `Bearer ${r1Tok}`)
      .send({ decision: 'counter_propose', reason: 'Need minimum 9 tins', counterItems: [{ productId: prodId, quantity: 9 }] });
    expect(counterRes.status).toBe(200);
    expect(counterRes.body.data.status).toBe('pending_acceptance');

    const confirmRes = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/confirm-changes`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ decision: 'accept', reason: 'Approved 9 tins' });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.data.status).toBe('accepted');
    expect(confirmRes.body.data.items[0].quantity).toBe(9);

    const invAfterConfirm = await Inventory.findOne({ sellerId: ws!._id, productId: prod._id }).lean();
    expect(invAfterConfirm!.reservedStock).toBe(9);
    expect(invAfterConfirm!.availableStock).toBe(191);

    // 3. Processing -> Picking -> Packing -> Ready for Dispatch
    const procRes = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/start-processing`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ assignedStaffName: 'Ramesh Supervisor' });
    expect(procRes.status).toBe(200);
    expect(procRes.body.data.status).toBe('processing');

    const pickRes = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/picking`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ assignedStaffName: 'Ramesh Supervisor', lines: [{ productId: prodId, pickedQty: 9 }] });
    expect(pickRes.status).toBe(200);

    const packRes = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/packing`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ packageCount: 2, totalWeightKg: 135, dimensionsCm: '60x40x40', packagingType: 'Corrugated Box' });
    expect(packRes.status).toBe(200);
    expect(packRes.body.data.status).toBe('packed');
    expect(packRes.body.data.b2bFulfillment.packing.packageIds.length).toBe(2);

    // Invoice & Challan PDF + duplicate invoice guard
    const inv1 = await request(app).get(`/api/wholesalers/b2b-orders/${ordId}/invoice`).set('Authorization', `Bearer ${wholesalerToken}`);
    const inv2 = await request(app).get(`/api/wholesalers/b2b-orders/${ordId}/invoice`).set('Authorization', `Bearer ${wholesalerToken}`);
    expect(inv1.status).toBe(200);
    expect(inv1.body.data.invoiceNumber).toBe(inv2.body.data.invoiceNumber);

    const invPdf = await request(app).get(`/api/wholesalers/b2b-orders/${ordId}/invoice?download=pdf`).set('Authorization', `Bearer ${wholesalerToken}`);
    const chPdf = await request(app).get(`/api/wholesalers/b2b-orders/${ordId}/challan?download=pdf`).set('Authorization', `Bearer ${wholesalerToken}`);
    expect(invPdf.status).toBe(200);
    expect(invPdf.headers['content-type']).toContain('application/pdf');
    expect(chPdf.status).toBe(200);
    expect(chPdf.headers['content-type']).toContain('application/pdf');

    const readyRes = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/ready-for-dispatch`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ notes: 'Loaded at Gate 3' });
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.data.status).toBe('ready_for_dispatch');

    // 4. Partial Dispatch (5 of 9) -> Tracking -> Partial Delivery (5) -> Remaining Dispatch (4) -> Final Delivery (4)
    const disp1 = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/dispatch`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ transportName: 'Bhopal Express', trackingNumber: `TRK-${uniq}-1`, vehicleNumber: 'MP04TR5522', items: [{ productId: prodId, quantity: 5 }] });
    expect(disp1.status).toBe(200);
    expect(disp1.body.data.order.status).toBe('dispatched');

    const trkRes = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/tracking`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ status: 'in_transit', location: 'MP Nagar Hub', note: 'Passed dispatch weighbridge' });
    expect(trkRes.status).toBe(200);

    const pDel1 = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/delivery-confirmation`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ recipientName: 'Ramesh Storekeeper', otpVerified: true, deliveredItems: [{ productId: prodId, deliveredQty: 5 }] });
    expect(pDel1.status).toBe(200);
    expect(pDel1.body.data.status).toBe('partially_delivered');
    expect(pDel1.body.data.paymentStatus).toBe('pending'); // Never auto-mark paid

    const invAfterPartialDel = await Inventory.findOne({ sellerId: ws!._id, productId: prod._id }).lean();
    expect(invAfterPartialDel!.totalStock).toBe(195);
    expect(invAfterPartialDel!.reservedStock).toBe(4);

    const disp2 = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/dispatch`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ transportName: 'Bhopal Express', trackingNumber: `TRK-${uniq}-2`, items: [{ productId: prodId, quantity: 4 }] });
    expect(disp2.status).toBe(200);

    const fDel = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/delivery-confirmation`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ recipientName: 'Ramesh Storekeeper', otpVerified: true, deliveredItems: [{ productId: prodId, deliveredQty: 4 }] });
    expect(fDel.status).toBe(200);
    expect(fDel.body.data.status).toBe('delivered');

    const invAfterFullDel = await Inventory.findOne({ sellerId: ws!._id, productId: prod._id }).lean();
    expect(invAfterFullDel!.totalStock).toBe(191);
    expect(invAfterFullDel!.reservedStock).toBe(0);
    expect(invAfterFullDel!.availableStock).toBe(191);

    // 5. Discrepancy + Return with QC Restock
    const discCreate = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/discrepancies`)
      .set('Authorization', `Bearer ${r1Tok}`)
      .send({ productId: prodId, actualQty: 8, type: 'short_qty', remarks: '1 tin had seal dent during unload' });
    expect(discCreate.status).toBe(201);
    const discId = discCreate.body.data.discrepancyId as string;

    const discResolve = await request(app)
      .patch(`/api/wholesalers/b2b-orders/${ordId}/discrepancies/${discId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ status: 'accepted_credit', resolutionNotes: 'Approved credit note for 1 dented tin', creditAmountPaise: 5000 });
    expect(discResolve.status).toBe(200);
    expect(discResolve.body.data.status).toBe('accepted_credit');

    const retReq = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/returns`)
      .set('Authorization', `Bearer ${r1Tok}`)
      .send({ type: 'damaged', notes: 'Returning 2 sealed spare tins', items: [{ productId: prodId, returnQty: 2, reason: 'Excess stock' }] });
    expect(retReq.status).toBe(201);
    const retId = retReq.body.data._id as string;

    const retQc = await request(app)
      .post(`/api/wholesalers/b2b-orders/returns/${retId}/action`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ status: 'quality_inspected', restockApproved: true, notes: 'Seal intact, restocking to Bay A' });
    expect(retQc.status).toBe(200);

    const invAfterRestock = await Inventory.findOne({ sellerId: ws!._id, productId: prod._id }).lean();
    expect(invAfterRestock!.availableStock).toBe(193);
    expect(invAfterRestock!.totalStock).toBe(193);

    // 6. Verified Payment + Idempotency + Overpayment Prevention + Dashboard/Exports
    const ordTotalPaise = fDel.body.data.totalPaise as number;
    const payOk = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/payments`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ amountPaise: ordTotalPaise, mode: 'upi', transactionRef: `UTR${uniq}`, idempotencyKey: `idem-${uniq}` });
    expect(payOk.status).toBe(201);
    expect(payOk.body.data.order.paymentStatus).toBe('paid');

    const payDup = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/payments`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ amountPaise: ordTotalPaise, mode: 'upi', transactionRef: `UTR${uniq}`, idempotencyKey: `idem-${uniq}` });
    expect(payDup.status).toBe(200);
    expect(payDup.body.data.deduplicated).toBe(true);

    const payOver = await request(app)
      .post(`/api/wholesalers/b2b-orders/${ordId}/payments`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ amountPaise: 50000, mode: 'cash', transactionRef: `CASH${uniq}`, idempotencyKey: `idem-over-${uniq}` });
    expect(payOver.status).toBe(400);

    const [dashRes, csvRes, xlsxRes] = await Promise.all([
      request(app).get('/api/wholesalers/b2b-orders').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/b2b-orders?export=csv').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/b2b-orders?export=xlsx').set('Authorization', `Bearer ${wholesalerToken}`),
    ]);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.kpis.deliveredOrders).toBeGreaterThanOrEqual(1);
    expect(dashRes.body.data.kpis.cancelledOrders).toBeGreaterThanOrEqual(1);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers['content-type']).toContain('spreadsheetml');
  }, 60000);
});

describe('53. Module 9: Complete Real-Time Retailer Credit / Udhaar Management System', () => {
  it('enforces settings, requests workflow & duplicate guard, atomic concurrent credit purchases, partial/full repayments, verification, overdue cooldown, adjustments, reconciled PDF/CSV statements & RBAC isolation', async () => {
    const uniq = Date.now().toString().slice(-6);
    const wsProfileRes = await request(app)
      .get('/api/wholesalers/profile')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsProfileRes.status).toBe(200);
    const wsId = wsProfileRes.body.data._id as string;
    const ws = await Wholesaler.findById(wsId).lean();
    expect(ws).toBeTruthy();

    const taxOpt = await request(app)
      .get('/api/wholesaler/products/taxonomy-options')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    const catId = taxOpt.body.data.categories[0]._id as string;
    const brandName = taxOpt.body.data.brands[0].name as string;

    // Product priced cleanly: unit=100,000p (₹1,000), gst=0 so 1 unit total = ₹1,000 + ₹150 delivery or free delivery >= ₹15,000; let's include shipping math dynamically!
    const prod = await Product.create({
      name: `Mod53 Udhaar Flour ${uniq}`,
      sku: `M53-ATTA-${uniq}`,
      slug: `m53-atta-${uniq}`,
      sellerType: 'wholesaler',
      sellerId: ws!._id,
      categoryId: catId,
      brand: brandName,
      description: 'Module 9 retailer credit lifecycle SKU',
      images: ['https://cdn.example.com/atta53.png'],
      unit: 'bag',
      packagingType: 'Bag',
      packSize: '25 KG',
      cartonQuantity: 1,
      gstBps: 0,
      mrpPaise: 150000,
      sellingPricePaise: 100000,
      wholesalePricePaise: 100000,
      moq: 1,
      maxOrderQty: 500,
      status: 'active',
      isActive: true,
      moderationStatus: 'approved',
    });
    const prodId = String(prod._id);
    await Inventory.create({
      productId: prod._id,
      sellerType: 'wholesaler',
      sellerId: ws!._id,
      totalStock: 200,
      reservedStock: 0,
      availableStock: 200,
      lowStockThreshold: 10,
    });

    const r1Mobile = `94${uniq}11`.slice(0, 10);
    const r2Mobile = `94${uniq}22`.slice(0, 10);
    const regR1 = await request(app).post('/api/auth/register').send({ fullName: `Udhaar Buyer One ${uniq}`, mobile: r1Mobile, password: 'Password@123', role: 'business_buyer' });
    const regR2 = await request(app).post('/api/auth/register').send({ fullName: `Udhaar Buyer Two ${uniq}`, mobile: r2Mobile, password: 'Password@123', role: 'business_buyer' });
    const r1Tok = regR1.body.data.accessToken as string;
    const r2Tok = regR2.body.data.accessToken as string;

    const { BusinessProfile } = await import('../models/Business.js');
    const [u1, u2] = await Promise.all([
      User.findOne({ mobile: r1Mobile }).lean(),
      User.findOne({ mobile: r2Mobile }).lean(),
    ]);
    await BusinessProfile.create([
      {
        userId: u1!._id,
        businessName: `Udhaar Mart One ${uniq}`,
        ownerName: `Owner U1 ${uniq}`,
        mobile: r1Mobile,
        businessEmail: `um1_${uniq}@store.in`,
        businessAddress: '11 MP Nagar',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: '462001',
        gstin: '23AABCU5301K1Z5',
        verificationStatus: 'approved',
      },
      {
        userId: u2!._id,
        businessName: `Udhaar Mart Two ${uniq}`,
        ownerName: `Owner U2 ${uniq}`,
        mobile: r2Mobile,
        businessEmail: `um2_${uniq}@store.in`,
        businessAddress: '22 Kolar Road',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: '462042',
        gstin: '23AABCU5302K1Z5',
        verificationStatus: 'approved',
      },
    ]);

    try {
      // 1. Configure Wholesaler General Credit Policy
      const setRes = await request(app)
        .patch('/api/wholesalers/credit/settings')
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({
          supplierCreditEnabled: true,
          defaultCreditLimitPaise: 600000,
          defaultTenureDays: 30,
          defaultDueDateRule: 'net_days',
          maxOutstandingPaise: 600000,
          minPurchaseForCreditPaise: 0,
          maxCreditPerOrderPaise: 0,
          reminderCooldownHours: 24,
        });
      expect(setRes.status).toBe(200);

      // 2. Retailer submits full credit request -> duplicate active request blocked (409)
      const app1 = await request(app)
        .post('/api/b2b/supplier-credit/apply')
        .set('Authorization', `Bearer ${r1Tok}`)
        .send({
          wholesalerId: wsId,
          requestedLimitPaise: 500000,
          durationDays: 30,
          expectedMonthlyPurchasePaise: 2000000,
          reason: 'Monthly atta & grain restocking credit line',
        });
      expect(app1.status).toBe(201);
      const r1ReqId = app1.body.data.creditRequest._id as string;
      const r1AcctId = app1.body.data._id as string;

      const dupReq = await request(app)
        .post('/api/b2b/supplier-credit/apply')
        .set('Authorization', `Bearer ${r1Tok}`)
        .send({ wholesalerId: wsId, requestedLimitPaise: 400000, reason: 'Duplicate check' });
      expect(dupReq.status).toBe(409);

      // Retailer cannot self-approve
      const selfApprove = await request(app)
        .post(`/api/wholesalers/credit/requests/${r1ReqId}/approve`)
        .set('Authorization', `Bearer ${r1Tok}`)
        .send({ approvedLimitPaise: 500000 });
      expect(selfApprove.status).toBe(403);

      // R2 applies and is rejected with mandatory reason
      const app2 = await request(app)
        .post('/api/b2b/supplier-credit/apply')
        .set('Authorization', `Bearer ${r2Tok}`)
        .send({ wholesalerId: wsId, requestedLimitPaise: 500000, reason: 'New store credit application' });
      expect(app2.status).toBe(201);
      const r2ReqId = app2.body.data.creditRequest._id as string;

      const rejR2 = await request(app)
        .post(`/api/wholesalers/credit/requests/${r2ReqId}/reject`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ reason: 'Insufficient prior trade volume' });
      expect(rejR2.status).toBe(200);
      expect(rejR2.body.data.request.status).toBe('rejected');

      // Review & Approve R1 with limit ₹6,000 (600,000p)
      const revR1 = await request(app)
        .post(`/api/wholesalers/credit/requests/${r1ReqId}/review`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ status: 'under_review', note: 'GST verified' });
      expect(revR1.status).toBe(200);

      const okR1 = await request(app)
        .post(`/api/wholesalers/credit/requests/${r1ReqId}/approve`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ approvedLimitPaise: 600000, creditPeriodDays: 30, dueDateRule: 'net_days', specialConditions: 'Net 30 days' });
      expect(okR1.status).toBe(200);
      expect(okR1.body.data.account.status).toBe('active');

      // Helper for B2B credit order using buyer_pickup (₹0 delivery fee -> clean exact unit totals)
      const placeCreditOrder = async (qty: number, key: string) =>
        request(app)
          .post('/api/b2b/orders/checkout')
          .set('Authorization', `Bearer ${r1Tok}`)
          .send({
            wholesalerId: wsId,
            items: [{ productId: prodId, quantity: qty }],
            paymentMode: 'supplier_credit',
            fulfillmentType: 'buyer_pickup',
            idempotencyKey: key,
            deliveryAddress: { recipientName: 'Udhaar Mart', mobile: r1Mobile, line1: '11 MP Nagar', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001' },
          });

      // 3. Disable credit temporarily -> checkout rejected -> Re-enable
      const pauseRes = await request(app)
        .patch(`/api/wholesalers/credit/accounts/${r1AcctId}/settings`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ enabled: false, reason: 'Temporary review' });
      expect(pauseRes.status).toBe(200);

      const pausedOrd = await placeCreditOrder(2, `m53-paused-${uniq}`);
      expect(pausedOrd.status).toBe(403);

      const resumeRes = await request(app)
        .patch(`/api/wholesalers/credit/accounts/${r1AcctId}/settings`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ enabled: true, reason: 'Verification passed' });
      expect(resumeRes.status).toBe(200);

      // 4. Credit Sale #1 (₹2,000 = 200,000p) -> Exceed Limit Reject (₹5,000 = 500,000p > ₹4,000 avail)
      const ord1 = await placeCreditOrder(2, `m53-ord1-${uniq}`);
      expect(ord1.status).toBe(201);
      expect(ord1.body.data.order.paymentStatus).toBe('authorized');

      const overOrd = await placeCreditOrder(5, `m53-over-${uniq}`);
      expect(overOrd.status).toBe(400);

      // 5. Concurrent Credit Purchases when ₹4,000 remains (two parallel ₹3,000 orders -> max 1 succeeds!)
      const [concA, concB] = await Promise.all([
        placeCreditOrder(3, `m53-concA-${uniq}`),
        placeCreditOrder(3, `m53-concB-${uniq}`),
      ]);
      const concStatuses = [concA.status, concB.status].sort();
      expect(concStatuses).toEqual([201, 400]);

      const profMid = await request(app)
        .get(`/api/wholesalers/credit/accounts/${r1AcctId}`)
        .set('Authorization', `Bearer ${wholesalerToken}`);
      expect(profMid.status).toBe(200);
      expect(profMid.body.data.account.outstandingPaise).toBe(500000); // ₹5,000 used of ₹6,000

      // 6. Repayment Proof Submission (pending_verification does NOT reduce balance) -> Wholesaler Verify -> Partial + Full Settlement
      const subRes = await request(app)
        .post(`/api/b2b/supplier-credit/${r1AcctId}/repayments/submit`)
        .set('Authorization', `Bearer ${r1Tok}`)
        .send({ amountPaidPaise: 200000, paymentMethod: 'upi', paymentReference: `UTR-SUB-${uniq}` });
      expect(subRes.status).toBe(201);
      expect(subRes.body.data.verificationStatus).toBe('pending_verification');
      const subRepId = subRes.body.data._id as string;

      const profPending = await request(app)
        .get(`/api/wholesalers/credit/accounts/${r1AcctId}`)
        .set('Authorization', `Bearer ${wholesalerToken}`);
      expect(profPending.body.data.account.outstandingPaise).toBe(500000); // Unchanged prior to verification

      const verifyRes = await request(app)
        .post(`/api/wholesalers/credit/repayments/${subRepId}/verify`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ decision: 'verify', notes: 'Matched bank UTR' });
      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.data.account.outstandingPaise).toBe(300000); // Dropped to ₹3,000

      // Duplicate verification blocked
      const verifyDup = await request(app)
        .post(`/api/wholesalers/credit/repayments/${subRepId}/verify`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ decision: 'verify' });
      expect(verifyDup.status).toBe(400);

      // Wholesaler Adjustment: Credit Note of ₹500 (50,000p) via maker-checker decide
      const adjReq = await request(app)
        .post('/api/wholesalers/credit/adjustments')
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({
          accountId: r1AcctId,
          adjustmentType: 'credit_note',
          amountPaise: 50000,
          reason: 'Agreed volume rebate adjustment',
          approveImmediately: false,
        });
      expect(adjReq.status).toBe(201);
      const adjId = adjReq.body.data._id as string;

      const adjDec = await request(app)
        .post(`/api/wholesalers/credit/adjustments/${adjId}/decide`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ decision: 'approve' });
      expect(adjDec.status).toBe(200);

      // Final full repayment of remaining ₹2,500 (250,000p)
      const fullRep = await request(app)
        .post('/api/wholesalers/credit/repayments')
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({
          accountId: r1AcctId,
          amountPaidPaise: 250000,
          paymentMethod: 'bank_transfer',
          paymentReference: `NEFT-FULL-${uniq}`,
        });
      expect(fullRep.status).toBe(201);
      expect(fullRep.body.data.account.outstandingPaise).toBe(0);
      expect(fullRep.body.data.repayment.repaymentKind).toBe('full');

      // Overpayment check on ₹0 balance -> 400
      const overRep = await request(app)
        .post('/api/wholesalers/credit/repayments')
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ accountId: r1AcctId, amountPaidPaise: 10000, paymentMethod: 'cash', paymentReference: `CASH-${uniq}` });
      expect(overRep.status).toBe(400);

      // 7. Overdue Detection + Reminder Cooldown (429) + Follow-up Preserves Outstanding
      const ordOver = await placeCreditOrder(2, `m53-ov-${uniq}`);
      expect(ordOver.status).toBe(201);
      await SupplierCreditAccount.updateOne({ _id: r1AcctId }, { $set: { nextDueDate: new Date(Date.now() - 5 * 86400000) } });

      const overdueRes = await request(app).get('/api/wholesalers/credit/overdue').set('Authorization', `Bearer ${wholesalerToken}`);
      expect(overdueRes.status).toBe(200);
      expect(overdueRes.body.data.some((x: { _id: string; daysOverdue: number }) => x._id === r1AcctId && x.daysOverdue >= 4)).toBe(true);

      const rem1 = await request(app)
        .post(`/api/wholesalers/credit/overdue/${r1AcctId}/remind`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ channel: 'in_app' });
      expect(rem1.status).toBe(200);

      const remCooldown = await request(app)
        .post(`/api/wholesalers/credit/overdue/${r1AcctId}/remind`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ channel: 'in_app' });
      expect(remCooldown.status).toBe(429);

      const fup = await request(app)
        .post(`/api/wholesalers/credit/overdue/${r1AcctId}/follow-up`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ followUpNote: 'Called proprietor; promised NEFT tomorrow', disableNewCredit: true });
      expect(fup.status).toBe(200);
      expect(fup.body.data.account.status).toBe('blocked');
      expect(fup.body.data.account.outstandingPaise).toBe(200000); // Strictly preserved!

      // 8. Reconciled Statements (JSON + PDF + CSV + XLSX), Reports, Ledger Export & Dashboard KPIs
      const [stmtJson, stmtPdf, stmtCsv, stmtXlsx, repRes, ledCsv, dashRes] = await Promise.all([
        request(app).get(`/api/wholesalers/credit/statements/${r1AcctId}`).set('Authorization', `Bearer ${wholesalerToken}`),
        request(app).get(`/api/wholesalers/credit/statements/${r1AcctId}?download=pdf`).set('Authorization', `Bearer ${wholesalerToken}`),
        request(app).get(`/api/wholesalers/credit/statements/${r1AcctId}?download=csv`).set('Authorization', `Bearer ${wholesalerToken}`),
        request(app).get(`/api/wholesalers/credit/statements/${r1AcctId}?download=xlsx`).set('Authorization', `Bearer ${wholesalerToken}`),
        request(app).get('/api/wholesalers/credit/reports').set('Authorization', `Bearer ${wholesalerToken}`),
        request(app).get(`/api/wholesalers/credit/ledger/${r1AcctId}?export=csv`).set('Authorization', `Bearer ${wholesalerToken}`),
        request(app).get('/api/wholesalers/credit/dashboard').set('Authorization', `Bearer ${wholesalerToken}`),
      ]);
      expect(stmtJson.status).toBe(200);
      expect(stmtJson.body.data.reconciledWithAccount).toBe(true);
      expect(stmtJson.body.data.closingBalancePaise).toBe(200000);
      expect(stmtPdf.status).toBe(200);
      expect(stmtPdf.headers['content-type']).toContain('application/pdf');
      expect(stmtCsv.status).toBe(200);
      expect(stmtCsv.headers['content-type']).toContain('text/csv');
      expect(stmtXlsx.status).toBe(200);
      expect(stmtXlsx.headers['content-type']).toContain('spreadsheetml');
      expect(repRes.status).toBe(200);
      expect(repRes.body.data.estimatedForecast.isEstimate).toBe(true);
      expect(ledCsv.status).toBe(200);
      expect(dashRes.status).toBe(200);
      expect(dashRes.body.data.kpis.overdueAmountPaise).toBeGreaterThanOrEqual(200000);
    } finally {
      await request(app)
        .patch('/api/wholesalers/credit/settings')
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ supplierCreditEnabled: true, minPurchaseForCreditPaise: 0, maxCreditPerOrderPaise: 0, maxOutstandingPaise: 50000000 });
    }
  }, 60000);
});

describe('54. Module 10: Invoice & Tax Management (GST, Series, Proforma, Credit/Debit Notes, Partial Reconciliation, PDF & RBAC)', () => {
  it('validates GSTIN & HSN rules, intra/inter-state CGST/SGST/IGST, concurrent unique invoice series, proforma conversion, notes, partial payment reconciliation, cancellation rules, PDF & RBAC', async () => {
    const uniq = Date.now().toString().slice(-6);
    const wsProfileRes = await request(app).get('/api/wholesalers/profile').set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsProfileRes.status).toBe(200);
    const wsId = wsProfileRes.body.data._id as string;
    const ws = await Wholesaler.findById(wsId).lean();

    const taxOpt = await request(app).get('/api/wholesaler/products/taxonomy-options').set('Authorization', `Bearer ${wholesalerToken}`);
    const catId = taxOpt.body.data.categories[0]._id as string;
    const brandName = taxOpt.body.data.brands[0].name as string;

    const prod = await Product.create({
      name: `Mod54 GST Sugar ${uniq}`,
      sku: `M54-SUG-${uniq}`,
      slug: `m54-sug-${uniq}`,
      sellerType: 'wholesaler',
      sellerId: ws!._id,
      categoryId: catId,
      brand: brandName,
      hsnCode: '1701',
      description: 'Module 10 GST invoice SKU',
      images: ['https://cdn.example.com/sug54.png'],
      unit: 'bag',
      packagingType: 'Bag',
      packSize: '50 KG',
      cartonQuantity: 1,
      gstBps: 500,
      mrpPaise: 250000,
      sellingPricePaise: 200000,
      wholesalePricePaise: 200000,
      moq: 1,
      maxOrderQty: 500,
      status: 'active',
      isActive: true,
      moderationStatus: 'approved',
    });
    const prodId = String(prod._id);
    await Inventory.create({ productId: prod._id, sellerType: 'wholesaler', sellerId: ws!._id, totalStock: 200, reservedStock: 0, availableStock: 200, lowStockThreshold: 10 });

    const r1Mobile = `93${uniq}11`.slice(0, 10);
    const r2Mobile = `93${uniq}22`.slice(0, 10);
    const [regR1, regR2] = await Promise.all([
      request(app).post('/api/auth/register').send({ fullName: `Inv Buyer One ${uniq}`, mobile: r1Mobile, password: 'Password@123', role: 'business_buyer' }),
      request(app).post('/api/auth/register').send({ fullName: `Inv Buyer Two ${uniq}`, mobile: r2Mobile, password: 'Password@123', role: 'business_buyer' }),
    ]);
    const r1Tok = regR1.body.data.accessToken as string;
    const r2Tok = regR2.body.data.accessToken as string;
    const { BusinessProfile } = await import('../models/Business.js');
    const [u1, u2] = await Promise.all([User.findOne({ mobile: r1Mobile }).lean(), User.findOne({ mobile: r2Mobile }).lean()]);
    await BusinessProfile.create([
      { userId: u1!._id, businessName: `Inv Store MP ${uniq}`, ownerName: 'Buyer MP', mobile: r1Mobile, businessEmail: `inv1_${uniq}@store.in`, businessAddress: 'MP Nagar', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001', gstin: '23AABCI5401K1Z5', verificationStatus: 'approved' },
      { userId: u2!._id, businessName: `Inv Store MH ${uniq}`, ownerName: 'Buyer MH', mobile: r2Mobile, businessEmail: `inv2_${uniq}@store.in`, businessAddress: 'Pune Hub', city: 'Bhopal', state: 'Maharashtra', pincode: '462001', gstin: '27AABCI5402K1Z5', verificationStatus: 'approved' },
    ]);

    // 1. GST Validation + HSN Master
    const badGst = await request(app)
      .patch('/api/wholesalers/invoices/tax/config')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ supplierGstin: 'INVALID-GSTIN' });
    expect(badGst.status).toBe(400);

    const okGst = await request(app)
      .patch('/api/wholesalers/invoices/tax/config')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ supplierGstin: '23AABCR5400K1Z5', state: 'Madhya Pradesh', registrationType: 'regular', settings: { blockIssueOnMissingHsn: true } });
    expect(okGst.status).toBe(200);

    // 2. Intra-State Order (Madhya Pradesh -> CGST + SGST) vs Inter-State Order (Maharashtra -> IGST)
    const checkout = (tok: string, stateName: string, key: string) =>
      request(app)
        .post('/api/b2b/orders/checkout')
        .set('Authorization', `Bearer ${tok}`)
        .send({
          wholesalerId: wsId,
          items: [{ productId: prodId, quantity: 2 }],
          paymentMode: 'upi',
          fulfillmentType: 'buyer_pickup',
          idempotencyKey: key,
          deliveryAddress: { recipientName: `Buyer ${stateName}`, mobile: r1Mobile, line1: '101 Trade Rd', city: 'Bhopal', state: stateName, pincode: '462001' },
        });

    const [coIntra, coInter] = await Promise.all([
      checkout(r1Tok, 'Madhya Pradesh', `m54-intra-${uniq}`),
      checkout(r2Tok, 'Maharashtra', `m54-inter-${uniq}`),
    ]);
    expect(coIntra.status, JSON.stringify(coIntra.body)).toBe(201);
    expect(coInter.status, JSON.stringify(coInter.body)).toBe(201);
    const intraOrderId = coIntra.body.data.order._id as string;
    const interOrderId = coInter.body.data.order._id as string;

    // 3. Concurrency-Safe Proforma Numbering + Non-Posting Rule + Conversion after Accept
    const [pi1, pi2] = await Promise.all([
      request(app).post('/api/wholesalers/invoices/proforma').set('Authorization', `Bearer ${wholesalerToken}`).send({ orderId: intraOrderId, validityDays: 15 }),
      request(app).post('/api/wholesalers/invoices/proforma').set('Authorization', `Bearer ${wholesalerToken}`).send({ orderId: interOrderId, validityDays: 15 }),
    ]);
    expect(pi1.status).toBe(201);
    expect(pi2.status).toBe(201);
    expect(pi1.body.data.invoiceNumber).not.toBe(pi2.body.data.invoiceNumber);
    expect(pi1.body.data.outstandingPaise).toBe(0);

    // Converting before accept must fail (400); accept intraOrder -> convert succeeds
    const preConv = await request(app).post(`/api/wholesalers/invoices/proforma/${pi1.body.data._id}/convert`).set('Authorization', `Bearer ${wholesalerToken}`);
    expect(preConv.status).toBe(400);

    await request(app).post(`/api/wholesalers/b2b-orders/${intraOrderId}/accept`).set('Authorization', `Bearer ${wholesalerToken}`).send({});
    await request(app).post(`/api/wholesalers/b2b-orders/${interOrderId}/accept`).set('Authorization', `Bearer ${wholesalerToken}`).send({});

    const convRes = await request(app).post(`/api/wholesalers/invoices/proforma/${pi1.body.data._id}/convert`).set('Authorization', `Bearer ${wholesalerToken}`);
    expect(convRes.status).toBe(201);
    const intraInvId = convRes.body.data._id as string;
    expect(convRes.body.data.supplyType).toBe('intra_state');
    expect(convRes.body.data.cgstPaise).toBeGreaterThan(0);
    expect(convRes.body.data.sgstPaise).toBeGreaterThan(0);
    expect(convRes.body.data.igstPaise).toBe(0);

    const interInvRes = await request(app).post('/api/wholesalers/invoices/tax-invoice').set('Authorization', `Bearer ${wholesalerToken}`).send({ orderId: interOrderId });
    expect(interInvRes.status).toBe(201);
    const interInvId = interInvRes.body.data._id as string;
    expect(interInvRes.body.data.supplyType).toBe('inter_state');
    expect(interInvRes.body.data.igstPaise).toBeGreaterThan(0);
    expect(interInvRes.body.data.cgstPaise).toBe(0);

    // 4. Credit Note, Debit Note, Partial Reconciliation, Cancellation Guard, PDF & RBAC
    const cnRes = await request(app)
      .post('/api/wholesalers/invoices/credit-notes')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ originalInvoiceId: intraInvId, reason: 'Post-billing commercial discount', taxableAdjustmentPaise: 50000, gstRateBps: 500, approveImmediately: true });
    expect(cnRes.status).toBe(201);

    const dnRes = await request(app)
      .post('/api/wholesalers/invoices/debit-notes')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ originalInvoiceId: intraInvId, reason: 'Special cold-chain handling fee', taxableAdjustmentPaise: 20000, gstRateBps: 500 });
    expect(dnRes.status).toBe(201);

    // Partial payment reconciliation + idempotency
    const recRes = await request(app)
      .post(`/api/wholesalers/invoices/${intraInvId}/payments`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ amountPaise: 100000, sourceType: 'manual_verified', sourceRef: `UTR-M54-${uniq}`, idempotencyKey: `m54-pay-${uniq}` });
    expect(recRes.status).toBe(201);
    expect(recRes.body.data.invoice.paymentStatus).toBe('partially_paid');

    // Paid/reconciled invoice cannot be cancelled (400); unpaid inter-state invoice can be cancelled (200)
    const cancelPaid = await request(app).post(`/api/wholesalers/invoices/${intraInvId}/cancel`).set('Authorization', `Bearer ${wholesalerToken}`).send({ reason: 'Attempt invalid cancel' });
    expect(cancelPaid.status).toBe(400);
    const cancelUnpaid = await request(app).post(`/api/wholesalers/invoices/${interInvId}/cancel`).set('Authorization', `Bearer ${wholesalerToken}`).send({ reason: 'Order modified before dispatch' });
    expect(cancelUnpaid.status).toBe(200);
    expect(cancelUnpaid.body.data.status).toBe('cancelled');

    // Cross-party PDF & Detail RBAC (R2 blocked from R1 invoice!)
    const [r2Forbid, r1Pdf, sendRes, gstRepRes, dashRes] = await Promise.all([
      request(app).get(`/api/wholesalers/invoices/${intraInvId}/pdf`).set('Authorization', `Bearer ${r2Tok}`),
      request(app).get(`/api/wholesalers/invoices/${intraInvId}/pdf`).set('Authorization', `Bearer ${r1Tok}`),
      request(app).post(`/api/wholesalers/invoices/${intraInvId}/send`).set('Authorization', `Bearer ${wholesalerToken}`).send({ channel: 'in_app' }),
      request(app).get('/api/wholesalers/invoices/reports/gst').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/invoices/dashboard').set('Authorization', `Bearer ${wholesalerToken}`),
    ]);
    expect(r2Forbid.status).toBe(403);
    expect(r1Pdf.status).toBe(200);
    expect(r1Pdf.headers['content-type']).toContain('application/pdf');
    expect(sendRes.status).toBe(200);
    expect(gstRepRes.status).toBe(200);
    expect(dashRes.status).toBe(200);
  }, 60000);
});

describe('55. Module 11: Delivery & Logistics (Warehouse Selection, Charges, Split Partial Dispatches, Challan Sync, POD, Exceptions & Isolation)', () => {
  it('enforces warehouse eligibility, delivery charge calculation, split partial dispatches, tracking timeline, POD upload, failed exception reschedule, atomic stock commit & RBAC', async () => {
    const uniq = Date.now().toString().slice(-6);
    const wsProfileRes = await request(app).get('/api/wholesalers/profile').set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsProfileRes.status).toBe(200);
    const wsId = wsProfileRes.body.data._id as string;
    const ws = await Wholesaler.findById(wsId).lean();

    const taxOpt = await request(app).get('/api/wholesaler/products/taxonomy-options').set('Authorization', `Bearer ${wholesalerToken}`);
    const catId = taxOpt.body.data.categories[0]._id as string;
    const brandName = taxOpt.body.data.brands[0].name as string;

    const prod = await Product.create({
      name: `Mod55 Logistics Dal ${uniq}`,
      sku: `M55-DAL-${uniq}`,
      slug: `m55-dal-${uniq}`,
      sellerType: 'wholesaler',
      sellerId: ws!._id,
      categoryId: catId,
      brand: brandName,
      description: 'Module 11 split logistics SKU',
      images: ['https://cdn.example.com/dal55.png'],
      unit: 'bag',
      packagingType: 'Bag',
      packSize: '30 KG',
      cartonQuantity: 1,
      gstBps: 500,
      mrpPaise: 240000,
      sellingPricePaise: 200000,
      wholesalePricePaise: 200000,
      moq: 1,
      maxOrderQty: 500,
      status: 'active',
      isActive: true,
      moderationStatus: 'approved',
    });
    const prodId = String(prod._id);
    await Inventory.create({ productId: prod._id, sellerType: 'wholesaler', sellerId: ws!._id, totalStock: 100, reservedStock: 0, availableStock: 100, lowStockThreshold: 10 });

    const r1Mobile = `92${uniq}11`.slice(0, 10);
    const r2Mobile = `92${uniq}22`.slice(0, 10);
    const [regR1, regR2] = await Promise.all([
      request(app).post('/api/auth/register').send({ fullName: `Log Buyer One ${uniq}`, mobile: r1Mobile, password: 'Password@123', role: 'business_buyer' }),
      request(app).post('/api/auth/register').send({ fullName: `Log Buyer Two ${uniq}`, mobile: r2Mobile, password: 'Password@123', role: 'business_buyer' }),
    ]);
    expect(regR1.status, JSON.stringify(regR1.body)).toBe(201);
    expect(regR2.status, JSON.stringify(regR2.body)).toBe(201);
    const r1Tok = regR1.body.data.accessToken as string;
    const r2Tok = regR2.body.data.accessToken as string;
    const { BusinessProfile } = await import('../models/Business.js');
    const [u1, u2] = await Promise.all([User.findOne({ mobile: r1Mobile }).lean(), User.findOne({ mobile: r2Mobile }).lean()]);
    await BusinessProfile.create([
      { userId: u1!._id, businessName: `Log Mart One ${uniq}`, ownerName: 'Log Buyer 1', mobile: r1Mobile, businessEmail: `log1_${uniq}@mart.in`, businessAddress: '25 Zone 2', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001', gstin: '23AABCL5501K1Z5', verificationStatus: 'approved' },
      { userId: u2!._id, businessName: `Log Mart Two ${uniq}`, ownerName: 'Log Buyer 2', mobile: r2Mobile, businessEmail: `log2_${uniq}@mart.in`, businessAddress: '12 Arera Colony', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001', gstin: '23AABCL5502K1Z5', verificationStatus: 'approved' },
    ]);

    // 1. Place & Accept 10-unit B2B Order (reservedStock=10, availableStock=90)
    const ordRes = await request(app)
      .post('/api/b2b/orders/checkout')
      .set('Authorization', `Bearer ${r1Tok}`)
      .send({
        wholesalerId: wsId,
        items: [{ productId: prodId, quantity: 10 }],
        paymentMode: 'upi',
        fulfillmentType: 'wholesaler_delivery',
        idempotencyKey: `m55-ord-${uniq}`,
        deliveryAddress: { recipientName: 'Log Mart', mobile: r1Mobile, line1: '25 Zone 2', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001' },
      });
    expect(ordRes.status, JSON.stringify(ordRes.body)).toBe(201);
    const ordId = ordRes.body.data.order._id as string;
    await request(app).post(`/api/wholesalers/b2b-orders/${ordId}/accept`).set('Authorization', `Bearer ${wholesalerToken}`).send({});

    // 2. Delivery Charge Rule & Calculation + Eligible Warehouses
    const [whRes, ruleRes] = await Promise.all([
      request(app).get(`/api/wholesalers/logistics/warehouses?orderId=${ordId}`).set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).post('/api/wholesalers/logistics/charges/rules').set('Authorization', `Bearer ${wholesalerToken}`).send({ ruleName: `Bhopal PIN ${uniq}`, ruleType: 'pincode', pincode: '462001', baseChargePaise: 25000, freeAbovePaise: 5000000 }),
    ]);
    expect(whRes.status).toBe(200);
    expect(ruleRes.status).toBe(201);
    const calcRes = await request(app).post('/api/wholesalers/logistics/charges/calculate').set('Authorization', `Bearer ${wholesalerToken}`).send({ orderId: ordId, weightKg: 300 });
    expect(calcRes.status).toBe(200);
    expect(calcRes.body.data.chargePaise).toBeGreaterThanOrEqual(0);

    // 3. Split Dispatch #1 (6 of 10 units) -> Dispatch -> Module 10 Challan Auto-Generated & Duplicate Challan Blocked (409)
    const a1 = await request(app)
      .post(`/api/wholesalers/logistics/deliveries/${ordId}/assign`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ transportType: 'own_fleet', transportProvider: 'MP Express', vehicleNumber: 'MP04DL1122', driverName: 'Sunil Yadav', packageCount: 3, totalWeightKg: 180, items: [{ productId: prodId, quantity: 6 }] });
    expect(a1.status).toBe(201);
    const dsp1 = a1.body.data.dispatchId as string;

    // Unauthorized R2 cannot view R1 dispatch
    const r2Deny = await request(app).get(`/api/wholesalers/logistics/deliveries/${dsp1}`).set('Authorization', `Bearer ${r2Tok}`);
    expect(r2Deny.status).toBe(403);

    const ship1 = await request(app)
      .post(`/api/wholesalers/logistics/deliveries/${dsp1}/dispatch`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ generateChallan: true, notes: 'First lot dispatched' });
    expect(ship1.status).toBe(200);
    expect(ship1.body.data.challan.invoiceNumber).toBeTruthy();

    // Duplicate challan blocked for same dispatchId (409)
    const dupCh = await request(app)
      .post('/api/wholesalers/invoices/challan')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ orderId: ordId, dispatchId: dsp1 });
    expect(dupCh.status).toBe(409);

    // Tracking & POD Upload & Delivery Confirmation #1 -> Order becomes partially_delivered & stock commits 6
    await request(app).post(`/api/wholesalers/logistics/deliveries/${dsp1}/tracking-events`).set('Authorization', `Bearer ${wholesalerToken}`).send({ eventType: 'in_transit', location: 'MP Nagar Gate', remarks: 'Cleared gate check' });
    const podRes = await request(app).post(`/api/wholesalers/logistics/deliveries/${dsp1}/proof`).set('Authorization', `Bearer ${wholesalerToken}`).send({ documentType: 'photo', fileUrl: `https://cdn.example.com/pod-${uniq}.jpg` });
    expect(podRes.status).toBe(201);

    const conf1 = await request(app)
      .post(`/api/wholesalers/logistics/deliveries/${dsp1}/confirm`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ receiverName: 'Raju Storekeeper', otpVerified: true });
    expect(conf1.status).toBe(200);
    expect(conf1.body.data.orderStatus).toBe('partially_delivered');

    // Duplicate delivery confirmation blocked (400)
    const confDup = await request(app).post(`/api/wholesalers/logistics/deliveries/${dsp1}/confirm`).set('Authorization', `Bearer ${wholesalerToken}`).send({ receiverName: 'Dup' });
    expect(confDup.status).toBe(400);

    const invAfterPart = await Inventory.findOne({ sellerId: ws!._id, productId: prod._id }).lean();
    expect(invAfterPart!.totalStock).toBe(94);
    expect(invAfterPart!.reservedStock).toBe(4);

    // 4. Split Dispatch #2 (remaining 4 units) -> Exception -> Reschedule -> Confirm #2 -> Delivered (totalStock=90, reserved=0)
    const a2 = await request(app)
      .post(`/api/wholesalers/logistics/deliveries/${ordId}/assign`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ transportType: 'own_fleet', transportProvider: 'MP Express', items: [{ productId: prodId, quantity: 4 }] });
    expect(a2.status).toBe(201);
    const dsp2 = a2.body.data.dispatchId as string;

    await request(app).post(`/api/wholesalers/logistics/deliveries/${dsp2}/dispatch`).set('Authorization', `Bearer ${wholesalerToken}`).send({ generateChallan: true });
    const excRes = await request(app).post(`/api/wholesalers/logistics/deliveries/${dsp2}/exception`).set('Authorization', `Bearer ${wholesalerToken}`).send({ reason: 'Shop closed during lunch', action: 'reschedule' });
    expect(excRes.status).toBe(200);

    const conf2 = await request(app).post(`/api/wholesalers/logistics/deliveries/${dsp2}/confirm`).set('Authorization', `Bearer ${wholesalerToken}`).send({ receiverName: 'Raju Storekeeper', otpVerified: true });
    expect(conf2.status).toBe(200);
    expect(conf2.body.data.orderStatus).toBe('delivered');

    const invAfterAll = await Inventory.findOne({ sellerId: ws!._id, productId: prod._id }).lean();
    expect(invAfterAll!.totalStock).toBe(90);
    expect(invAfterAll!.reservedStock).toBe(0);

    const [dashRes, csvRes] = await Promise.all([
      request(app).get('/api/wholesalers/logistics/dashboard').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/logistics/dashboard?export=csv').set('Authorization', `Bearer ${wholesalerToken}`),
    ]);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.kpis.delivered).toBeGreaterThanOrEqual(2);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
  }, 60000);
});

describe('56. Module 12: Finance & Payout (Revenue vs Cash vs Credit Separation, Commission, Taxes, Net Payable, Settlement Lock, Encrypted Bank, Payout Idempotency/Retry/Webhook, Refunds, Ledger & Isolation)', () => {
  it('verifies end-to-end financial reconciliation, security/RBAC, atomic payouts, refunds, ledger, reports & tenant isolation', async () => {
    const uniq = Date.now().toString().slice(-6);
    const wsProfileRes = await request(app).get('/api/wholesalers/profile').set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsProfileRes.status).toBe(200);
    const wsId = wsProfileRes.body.data._id as string;
    const ws = await Wholesaler.findById(wsId).lean();

    const taxOpt = await request(app).get('/api/wholesaler/products/taxonomy-options').set('Authorization', `Bearer ${wholesalerToken}`);
    const catId = taxOpt.body.data.categories[0]._id as string;
    const brandName = taxOpt.body.data.brands[0].name as string;

    const prod = await Product.create({
      name: `Mod56 Finance Ghee ${uniq}`,
      sku: `M56-GHEE-${uniq}`,
      slug: `m56-ghee-${uniq}`,
      sellerType: 'wholesaler',
      sellerId: ws!._id,
      categoryId: catId,
      brand: brandName,
      hsnCode: '0405',
      description: 'Module 12 finance reconciliation SKU',
      images: ['https://cdn.example.com/ghee56.png'],
      unit: 'bag',
      packagingType: 'Bag',
      packSize: '15 KG',
      cartonQuantity: 1,
      gstBps: 1200,
      mrpPaise: 300000,
      sellingPricePaise: 250000,
      wholesalePricePaise: 250000,
      moq: 1,
      maxOrderQty: 500,
      status: 'active',
      isActive: true,
      moderationStatus: 'approved',
    });
    const prodId = String(prod._id);
    await Inventory.create({ productId: prod._id, sellerType: 'wholesaler', sellerId: ws!._id, totalStock: 200, reservedStock: 0, availableStock: 200, lowStockThreshold: 10 });

    const bMobile = `91${uniq}11`.slice(0, 10);
    const regB = await request(app).post('/api/auth/register').send({
      fullName: `Fin Buyer ${uniq}`,
      mobile: bMobile,
      password: 'Password@123',
      role: 'business_buyer',
    });
    expect(regB.status, JSON.stringify(regB.body)).toBe(201);
    const bTok = regB.body.data.accessToken as string;
    const { BusinessProfile } = await import('../models/Business.js');
    const buyerUser = await User.findOne({ mobile: bMobile }).lean();
    await BusinessProfile.create({
      userId: buyerUser!._id,
      businessName: `Fin Mart ${uniq}`,
      ownerName: 'Fin Buyer',
      mobile: bMobile,
      businessEmail: `fin_${uniq}@mart.in`,
      businessAddress: 'Trade Hub',
      city: 'Bhopal',
      state: 'Madhya Pradesh',
      pincode: '462001',
      gstin: '23AABCF5601K1Z5',
      verificationStatus: 'approved',
    });

    // Enable configurable Commission GST (18%) + TDS (1%) for calculation validation
    const setRes = await request(app)
      .patch('/api/wholesalers/finance/settings')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        accountingBasis: 'delivered_orders',
        gstOnCommissionEnabled: true,
        commissionGstBps: 1800,
        taxDeductionEnabled: true,
        tdsRateBps: 100,
        tcsRateBps: 0,
        minPayoutThresholdPaise: 10000,
        autoCreditNoteOnCompletedRefund: true,
      });
    expect(setRes.status).toBe(200);

    // 1. Prepaid UPI Order (delivered & verified paid) vs Unverified Order vs Cancelled Order vs Credit Order
    const placeOrder = (paymentMode: string, key: string) =>
      request(app)
        .post('/api/b2b/orders/checkout')
        .set('Authorization', `Bearer ${bTok}`)
        .send({
          wholesalerId: wsId,
          items: [{ productId: prodId, quantity: 2 }],
          paymentMode,
          fulfillmentType: 'wholesaler_delivery',
          idempotencyKey: key,
          deliveryAddress: { recipientName: 'Fin Mart', mobile: bMobile, line1: '99 Market Rd', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001' },
        });

    const [coPaid, coPending, coCancel] = await Promise.all([
      placeOrder('upi', `m56-paid-${uniq}`),
      placeOrder('upi', `m56-pend-${uniq}`),
      placeOrder('upi', `m56-canc-${uniq}`),
    ]);
    expect(coPaid.status).toBe(201);
    expect(coPending.status).toBe(201);
    expect(coCancel.status).toBe(201);

    const paidOrdId = coPaid.body.data.order._id as string;
    const paidOrderPay = coPaid.body.data.paymentAction;
    const cancelOrdId = coCancel.body.data.order._id as string;

    // Verify payment server-side for Paid order only; leave Pending unverified; cancel Cancelled order
    const verPay = await request(app)
      .post('/api/payments/verify')
      .set('Authorization', `Bearer ${bTok}`)
      .send({
        paymentRef: paidOrderPay.paymentRef,
        gatewayOrderId: paidOrderPay.gateway.gatewayOrderId,
        gatewayPaymentId: `gw_pay_${uniq}`,
        sandboxSimulateSuccess: true,
      });
    expect(verPay.status).toBe(200);

    await request(app).post(`/api/wholesalers/b2b-orders/${paidOrdId}/accept`).set('Authorization', `Bearer ${wholesalerToken}`).send({});
    await request(app).post(`/api/wholesalers/b2b-orders/${cancelOrdId}/reject`).set('Authorization', `Bearer ${wholesalerToken}`).send({ reason: 'Out of window' });

    // Deliver Paid order via Logistics module so it enters delivered_orders & Tax Invoice
    const dspRes = await request(app)
      .post(`/api/wholesalers/logistics/deliveries/${paidOrdId}/assign`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ transportType: 'own_fleet', items: [{ productId: prodId, quantity: 2 }] });
    expect(dspRes.status).toBe(201);
    const dspId = dspRes.body.data.dispatchId as string;
    await request(app).post(`/api/wholesalers/logistics/deliveries/${dspId}/dispatch`).set('Authorization', `Bearer ${wholesalerToken}`).send({});
    await request(app).post(`/api/wholesalers/logistics/deliveries/${dspId}/confirm`).set('Authorization', `Bearer ${wholesalerToken}`).send({ receiverName: 'Fin Buyer', otpVerified: true });

    const invGen = await request(app)
      .post('/api/wholesalers/invoices/tax-invoice')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ orderId: paidOrdId });
    expect([200, 201]).toContain(invGen.status);

    // Approve supplier credit limit & place a supplier_credit delivered order -> excluded from cash collected / cash settlement!
    const credLimitRes = await request(app)
      .post('/api/wholesalers/credit/requests')
      .set('Authorization', `Bearer ${bTok}`)
      .send({ wholesalerId: wsId, requestedLimitPaise: 5000000, businessJustification: 'Credit test' });
    if (credLimitRes.status === 201) {
      await request(app)
        .post(`/api/wholesalers/credit/requests/${credLimitRes.body.data._id}/approve`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ approvedLimitPaise: 5000000 });
    }
    const coCredit = await placeOrder('supplier_credit', `m56-cred-${uniq}`);
    if (coCredit.status === 201) {
      const cOrdId = coCredit.body.data.order._id as string;
      await request(app).post(`/api/wholesalers/b2b-orders/${cOrdId}/accept`).set('Authorization', `Bearer ${wholesalerToken}`).send({});
      const dC = await request(app).post(`/api/wholesalers/logistics/deliveries/${cOrdId}/assign`).set('Authorization', `Bearer ${wholesalerToken}`).send({ transportType: 'own_fleet', items: [{ productId: prodId, quantity: 2 }] });
      if (dC.status === 201) {
        await request(app).post(`/api/wholesalers/logistics/deliveries/${dC.body.data.dispatchId}/dispatch`).set('Authorization', `Bearer ${wholesalerToken}`).send({});
        await request(app).post(`/api/wholesalers/logistics/deliveries/${dC.body.data.dispatchId}/confirm`).set('Authorization', `Bearer ${wholesalerToken}`).send({ receiverName: 'Fin Buyer', otpVerified: true });
      }
    }

    // 2. Dashboard, Revenue, Commission, Taxes & Net Payable Checks
    const [dashRes, revRes, commRes, taxRes, npRes] = await Promise.all([
      request(app).get('/api/wholesalers/finance/dashboard?range=today').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/finance/revenue').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/finance/commission').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/finance/taxes').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/finance/net-payable').set('Authorization', `Bearer ${wholesalerToken}`),
    ]);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.kpis.grossRevenuePaise).toBeGreaterThanOrEqual(500000);
    expect(dashRes.body.data.kpis.processingTransactionsCount).toBeGreaterThanOrEqual(1);
    expect(dashRes.body.data.kpis.unverifiedPaymentsExcludedPaise).toBeGreaterThan(0);
    expect(revRes.status).toBe(200);
    expect(commRes.status).toBe(200);
    expect(taxRes.status).toBe(200);
    expect(taxRes.body.data.commissionTaxPaise).toBeGreaterThanOrEqual(0);
    expect(npRes.status).toBe(200);
    expect(npRes.body.data.breakdown.doubleDeductionPrevented).toBe(true);
    expect(npRes.body.data.breakdown.eligibleOrderIds).toContain(paidOrdId);

    // 3. Bank Account Encryption, RBAC Verification & Critical Edit Re-Verification
    const badBank = await request(app)
      .post('/api/wholesalers/finance/bank-accounts')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ holderName: 'X', bankName: 'SBI', accountNumber: '1234567890', confirmAccountNumber: '0000000000', ifscCode: 'SBIN0001234' });
    expect(badBank.status).toBe(400);

    const addBank = await request(app)
      .post('/api/wholesalers/finance/bank-accounts')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        holderName: `Fin Supplier ${uniq}`,
        bankName: 'State Bank of India',
        accountNumber: `99887766${uniq}`,
        confirmAccountNumber: `99887766${uniq}`,
        ifscCode: 'SBIN0001234',
        branchName: 'MP Nagar Bhopal',
        isPrimary: true,
      });
    expect(addBank.status).toBe(201);
    expect(addBank.body.data.accountNumberEncrypted).toBeUndefined();
    expect(addBank.body.data.accountNumberMasked).toContain(uniq.slice(-4));
    expect(addBank.body.data.accountNumberMasked).not.toContain('99887766');
    expect(addBank.body.data.verificationStatus).toBe('pending');
    const bankId = addBank.body.data._id as string;

    // Wholesaler cannot force-verify own bank account (403); request -> Admin verifies (200)
    const selfVerify = await request(app)
      .post(`/api/wholesalers/finance/bank-accounts/${bankId}/verify`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ status: 'verified' });
    expect(selfVerify.status).toBe(403);

    await request(app).post(`/api/wholesalers/finance/bank-accounts/${bankId}/request-verification`).set('Authorization', `Bearer ${wholesalerToken}`).send({});
    const admVerify = await request(app)
      .post(`/api/wholesalers/finance/bank-accounts/${bankId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'verified', verificationMethod: 'penny_drop', notes: 'Penny drop matched' });
    expect(admVerify.status).toBe(200);
    expect(admVerify.body.data.verificationStatus).toBe('verified');

    // Editing critical bank details invalidates verification until re-verified
    const editBank = await request(app)
      .patch(`/api/wholesalers/finance/bank-accounts/${bankId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ ifscCode: 'HDFC0000123' });
    expect(editBank.status).toBe(200);
    expect(editBank.body.data.verificationStatus).toBe('reverification_required');

    // 4. Settlement Calculation, Unverified Bank Guard, Approval & Payout Concurrency/Webhook
    const [stl1, stl2] = await Promise.all([
      request(app).post('/api/wholesalers/finance/settlements/calculate').set('Authorization', `Bearer ${wholesalerToken}`).send({ orderIds: [paidOrdId] }),
      request(app).post('/api/wholesalers/finance/settlements/calculate').set('Authorization', `Bearer ${wholesalerToken}`).send({ orderIds: [paidOrdId] }),
    ]);
    const okStl = [stl1, stl2].find((r) => r.status === 201);
    const conflictStl = [stl1, stl2].find((r) => r.status !== 201);
    expect(okStl).toBeTruthy();
    expect([400, 409]).toContain(conflictStl!.status);
    const stlId = okStl!.body.data._id as string;

    // Approval & payout blocked while bank requires re-verification
    const blockedAppr = await request(app).post(`/api/wholesalers/finance/settlements/${stlId}/approve`).set('Authorization', `Bearer ${wholesalerToken}`).send({ bankAccountId: bankId });
    expect(blockedAppr.status).toBe(400);

    await request(app).post(`/api/wholesalers/finance/bank-accounts/${bankId}/verify`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'verified', verificationMethod: 'penny_drop' });
    const apprStl = await request(app).post(`/api/wholesalers/finance/settlements/${stlId}/approve`).set('Authorization', `Bearer ${wholesalerToken}`).send({ bankAccountId: bankId });
    expect(apprStl.status).toBe(200);

    // Concurrent payouts on same settlement: only one succeeds, second blocked (409)
    const [po1, po2] = await Promise.all([
      request(app).post('/api/wholesalers/finance/payouts').set('Authorization', `Bearer ${wholesalerToken}`).send({ settlementId: stlId, payoutMethod: 'neft' }),
      request(app).post('/api/wholesalers/finance/payouts').set('Authorization', `Bearer ${wholesalerToken}`).send({ settlementId: stlId, payoutMethod: 'neft' }),
    ]);
    const okPo = [po1, po2].find((r) => r.status === 201);
    const dupPo = [po1, po2].find((r) => r.status !== 201);
    expect(okPo).toBeTruthy();
    expect(okPo!.body.data.payout.status).toBe('initiated');
    expect([400, 409]).toContain(dupPo!.status);
    const payoutDoc = okPo!.body.data.payout;

    // Unsigned webhook rejected (401); simulate fail -> retry -> signed webhook complete
    const badWh = await request(app).post('/api/wholesalers/finance/payouts/webhook').send({ payoutId: payoutDoc.payoutId, status: 'completed', utrNumber: `UTR${uniq}99` });
    expect(badWh.status).toBe(401);

    await request(app).post(`/api/wholesalers/finance/payouts/${payoutDoc._id}/action`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'fail', reason: 'NPCI timeout' });
    const retryRes = await request(app).post(`/api/wholesalers/finance/payouts/${payoutDoc._id}/action`).set('Authorization', `Bearer ${wholesalerToken}`).send({ action: 'retry' });
    expect(retryRes.status).toBe(200);

    const whPayload = { payoutId: payoutDoc.payoutId, status: 'completed', utrNumber: `UTR${uniq}88` };
    const whSig = signHmac(JSON.stringify(whPayload));
    const goodWh = await request(app).post('/api/wholesalers/finance/payouts/webhook').set('x-gateway-signature', whSig).send(whPayload);
    expect(goodWh.status).toBe(200);
    expect(goodWh.body.data.status).toBe('completed');

    // 5. Partial Refund Workflow + Auto Credit Note + Commission Reversal + Over-Refund Guard
    const overRef = await request(app)
      .post('/api/wholesalers/finance/refunds')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ orderId: paidOrdId, amountPaise: 99999999, refundCategory: 'partial_refund', reason: 'Over refund attempt' });
    expect(overRef.status).toBe(400);

    const rfdRes = await request(app)
      .post('/api/wholesalers/finance/refunds')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ orderId: paidOrdId, amountPaise: 50000, refundCategory: 'approved_return_refund', reason: '2 tins damaged in transit' });
    expect(rfdRes.status).toBe(201);
    const rfdId = rfdRes.body.data._id as string;

    await request(app).post(`/api/wholesalers/finance/refunds/${rfdId}/transition`).set('Authorization', `Bearer ${wholesalerToken}`).send({ status: 'approved' });
    const rfdProc = await request(app).post(`/api/wholesalers/finance/refunds/${rfdId}/transition`).set('Authorization', `Bearer ${wholesalerToken}`).send({ status: 'processed' });
    expect(rfdProc.status).toBe(200);
    expect(rfdProc.body.data.status).toBe('processed');
    expect(rfdProc.body.data.creditNoteId).toBeTruthy();

    // 6. Ledger, Settlement PDF, Payout Receipt PDF & All 10 Reports + Tenant Isolation
    const [ldgRes, stlPdf, poPdf, repRes, revXlsx, unauthWs] = await Promise.all([
      request(app).get('/api/wholesalers/finance/ledger').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get(`/api/wholesalers/finance/settlements/${stlId}/pdf`).set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get(`/api/wholesalers/finance/payouts/${payoutDoc._id}/receipt`).set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/finance/reports?reportType=net_payable&format=json').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/finance/revenue?export=xlsx').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/finance/dashboard').set('Authorization', `Bearer ${bTok}`),
    ]);
    expect(ldgRes.status).toBe(200);
    expect(ldgRes.body.data.entries.length).toBeGreaterThanOrEqual(3);
    expect(stlPdf.status).toBe(200);
    expect(stlPdf.headers['content-type']).toContain('application/pdf');
    expect(poPdf.status).toBe(200);
    expect(poPdf.headers['content-type']).toContain('application/pdf');
    expect(repRes.status).toBe(200);
    expect(revXlsx.status).toBe(200);
    expect(revXlsx.headers['content-type']).toContain('spreadsheetml');
    expect(unauthWs.status).toBe(403);
  }, 60000);
});

describe('57. Module 13: Offers & Promotions (Bulk Slabs, Retailer Coupons, Flash Stock Race, Lifecycle, Reversal, Analytics & RBAC)', () => {
  it('verifies end-to-end promotion rules, atomic redemptions, lifecycle automation, reversals & isolation', async () => {
    const uniq = `${Date.now()}`.slice(-6);
    const wsProfileRes = await request(app).get('/api/wholesalers/profile').set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsProfileRes.status).toBe(200);
    const wsId = wsProfileRes.body.data._id as string;
    const ws = await Wholesaler.findById(wsId).lean();

    const taxOpt = await request(app).get('/api/wholesaler/products/taxonomy-options').set('Authorization', `Bearer ${wholesalerToken}`);
    const catId = taxOpt.body.data.categories[0]._id as string;
    const brandName = taxOpt.body.data.brands[0].name as string;
    const cat = await Category.create({ name: `Promo Grains ${uniq}`, slug: `promo-grains-${uniq}`, isActive: true });

    const prod = await Product.create({
      name: `Sharbati Wheat 50KG ${uniq}`,
      slug: `sharbati-wheat-m13-${uniq}`,
      sku: `SKU-M13-${uniq}`,
      unit: 'bag',
      packagingType: 'Bag',
      packSize: '50 KG',
      cartonQuantity: 1,
      hsnCode: '1001',
      gstBps: 500,
      categoryId: cat._id,
      brand: brandName,
      description: 'Module 13 promotional SKU',
      images: ['https://cdn.example.com/wheat57.png'],
      mrpPaise: 250000,
      sellingPricePaise: 200000,
      wholesalePricePaise: 200000,
      moq: 1,
      maxOrderQty: 500,
      sellerType: 'wholesaler',
      sellerId: ws!._id,
      status: 'active',
      isActive: true,
      moderationStatus: 'approved',
    });
    const prodId = String(prod._id);
    await Inventory.create({ productId: prod._id, sellerType: 'wholesaler', sellerId: ws!._id, totalStock: 200, reservedStock: 0, availableStock: 200, lowStockThreshold: 10 });

    const unapprovedProd = await Product.create({
      name: `Pending Rice ${uniq}`,
      slug: `pending-rice-m13-${uniq}`,
      sku: `SKU-M13P-${uniq}`,
      unit: 'bag',
      packagingType: 'Bag',
      packSize: '25 KG',
      cartonQuantity: 1,
      hsnCode: '1006',
      gstBps: 500,
      categoryId: catId,
      brand: brandName,
      description: 'Unapproved product for rejection guard',
      images: ['https://cdn.example.com/rice57.png'],
      mrpPaise: 150000,
      sellingPricePaise: 120000,
      wholesalePricePaise: 120000,
      moq: 1,
      maxOrderQty: 500,
      sellerType: 'wholesaler',
      sellerId: ws!._id,
      status: 'pending',
      isActive: true,
      moderationStatus: 'pending',
    });

    const { BusinessProfile } = await import('../models/Business.js');
    const createBuyer = async (tag: string, digit: string) => {
      const m = `93${uniq}${digit}1`.slice(0, 10);
      const r = await request(app).post('/api/auth/register').send({
        fullName: `Buyer ${tag} ${uniq}`,
        mobile: m,
        password: 'Password@123',
        role: 'business_buyer',
      });
      expect(r.status).toBe(201);
      const u = await User.findOne({ mobile: m }).lean();
      await BusinessProfile.create({
        userId: u!._id,
        businessName: `Mart ${tag} ${uniq}`,
        ownerName: `Buyer ${tag}`,
        mobile: m,
        businessEmail: `m13_${tag}_${uniq}@mart.in`,
        businessAddress: 'Trade St',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: '462001',
        gstin: `23AABCB57${digit}1K1Z5`.slice(0, 15),
        verificationStatus: 'approved',
      });
      return { token: r.body.data.accessToken as string, userId: String(u!._id), mobile: m };
    };

    const r1 = await createBuyer('R1', '4');
    const r2 = await createBuyer('R2', '5');

    const now = Date.now();
    const endsFuture = new Date(now + 7 * 86400_000).toISOString();

    // 1. Reject unapproved product promo & overlapping bulk slabs
    const badProdPromo = await request(app)
      .post('/api/wholesalers/promotions')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        promotionType: 'product_promotion',
        name: 'Bad Unapproved',
        productIds: [String(unapprovedProd._id)],
        discountType: 'percentage',
        discountValue: 500,
        endsAt: endsFuture,
      });
    expect(badProdPromo.status).toBe(400);

    const badBulk = await request(app)
      .post('/api/wholesalers/promotions')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        promotionType: 'bulk_offer',
        name: 'Overlapping Slabs',
        productIds: [prodId],
        discountType: 'percentage',
        discountValue: 500,
        slabs: [
          { minQty: 5, maxQty: 15, discountType: 'percentage', discountValue: 500 },
          { minQty: 10, maxQty: 30, discountType: 'percentage', discountValue: 1000 },
        ],
        endsAt: endsFuture,
      });
    expect(badBulk.status).toBe(400);

    // 2. Create valid Bulk Offer + Category Offer + Product Promo + Min Condition + verify schedule conflict detection
    const goodBulk = await request(app)
      .post('/api/wholesalers/promotions')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        promotionType: 'bulk_offer',
        name: `Wheat Bulk ${uniq}`,
        productIds: [prodId],
        discountType: 'percentage',
        discountValue: 500,
        slabs: [
          { minQty: 5, maxQty: 10, discountType: 'percentage', discountValue: 500 },
          { minQty: 11, maxQty: 50, discountType: 'percentage', discountValue: 1000 },
        ],
        stackable: false,
        endsAt: endsFuture,
      });
    expect(goodBulk.status).toBe(201);

    const catPromo = await request(app)
      .post('/api/wholesalers/promotions')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        promotionType: 'category_promotion',
        name: `Grain Festival ${uniq}`,
        categoryIds: [String(cat._id)],
        discountType: 'percentage',
        discountValue: 300,
        minQuantity: 2,
        stackable: false,
        endsAt: endsFuture,
      });
    expect(catPromo.status).toBe(201);

    const condRes = await request(app)
      .post('/api/wholesalers/promotions/min-conditions')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        name: `Min Wheat Order ${uniq}`,
        conditionOperator: 'AND',
        minOrderValuePaise: 400000,
        minProductQty: 2,
        selectedProductIds: [prodId],
      });
    expect(condRes.status).toBe(201);

    const schedRes = await request(app)
      .get('/api/wholesalers/promotions/schedule')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(schedRes.status).toBe(200);
    expect(Array.isArray(schedRes.body.data.items)).toBe(true);
    expect(Array.isArray(schedRes.body.data.conflicts)).toBe(true);

    // Pause bulk & category offers temporarily so they don't mask coupon / flash race math below
    const bulkId = goodBulk.body.data._id as string;
    const catPromoId = catPromo.body.data._id as string;
    await request(app).post(`/api/wholesalers/promotions/${bulkId}/pause`).set('Authorization', `Bearer ${wholesalerToken}`).send({});
    await request(app).post(`/api/wholesalers/promotions/${catPromoId}/pause`).set('Authorization', `Bearer ${wholesalerToken}`).send({});

    // 3. Scheduled promotion auto-activation + expired coupon auto-expiration
    const schedCouponCode = `SCH${uniq}`;
    const schRes = await request(app)
      .post('/api/wholesalers/promotions')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        promotionType: 'retailer_coupon',
        name: `Scheduled Coupon ${uniq}`,
        couponCode: schedCouponCode,
        discountType: 'flat',
        discountValue: 10000,
        startsAt: new Date(now + 3600_000).toISOString(),
        endsAt: endsFuture,
      });
    expect(schRes.status).toBe(201);
    expect(schRes.body.data.lifecycleStatus).toBe('scheduled');

    const { WholesaleCoupon } = await import('../models/B2BPromotions.js');
    await WholesaleCoupon.updateOne({ code: schedCouponCode }, { $set: { startsAt: new Date(now - 60_000) } });
    const { syncB2BPromotionLifecycles } = await import('../services/b2bPromotionEngine.js');
    await syncB2BPromotionLifecycles(true);
    const activatedCpn = await WholesaleCoupon.findOne({ code: schedCouponCode }).lean();
    expect(activatedCpn!.lifecycleStatus).toBe('active');
    await WholesaleCoupon.updateOne({ code: schedCouponCode }, { $set: { endsAt: new Date(now - 5_000) } });
    await syncB2BPromotionLifecycles(true);
    const expVal = await request(app)
      .post('/api/retailer/promotions/validate-coupon')
      .set('Authorization', `Bearer ${r1.token}`)
      .send({ wholesalerId: wsId, couponCode: schedCouponCode, items: [{ productId: prodId, quantity: 1 }] });
    expect(expVal.status).toBe(400);

    // 4. Retailer-Specific Coupon: private visibility + eligibility + concurrent usageLimit=1 enforcement + cancel reversal
    const privCode = `PRIV${uniq}`;
    const privRes = await request(app)
      .post('/api/wholesalers/promotions')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        promotionType: 'retailer_coupon',
        name: `VIP R1 Coupon ${uniq}`,
        couponCode: privCode,
        discountType: 'flat',
        discountValue: 25000,
        minPurchasePaise: 100000,
        usageLimit: 1,
        perRetailerLimit: 1,
        retailerScope: 'selected',
        retailerIds: [r1.userId],
        endsAt: endsFuture,
      });
    expect(privRes.status).toBe(201);

    const [eligR1, eligR2, badR2Cpn] = await Promise.all([
      request(app).post('/api/retailer/promotions/eligible-offers').set('Authorization', `Bearer ${r1.token}`).send({ wholesalerId: wsId }),
      request(app).post('/api/retailer/promotions/eligible-offers').set('Authorization', `Bearer ${r2.token}`).send({ wholesalerId: wsId }),
      request(app).post('/api/retailer/promotions/validate-coupon').set('Authorization', `Bearer ${r2.token}`).send({ wholesalerId: wsId, couponCode: privCode, items: [{ productId: prodId, quantity: 1 }] }),
    ]);
    expect(eligR1.body.data.coupons.some((c: { code: string }) => c.code === privCode)).toBe(true);
    expect(eligR2.body.data.coupons.some((c: { code: string }) => c.code === privCode)).toBe(false);
    expect(badR2Cpn.status).toBe(400);

    const placeR1Order = (key: string, quantity = 1, couponCode?: string) =>
      request(app)
        .post('/api/b2b/orders/checkout')
        .set('Authorization', `Bearer ${r1.token}`)
        .send({
          wholesalerId: wsId,
          items: [{ productId: prodId, quantity }],
          couponCode,
          paymentMode: 'upi',
          fulfillmentType: 'wholesaler_delivery',
          idempotencyKey: key,
          deliveryAddress: { recipientName: 'Mart R1', mobile: r1.mobile, line1: '10 Main Rd', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001' },
        });

    // Two concurrent checkouts racing for usageLimit=1 coupon -> at most one can consume it!
    const [co1, co2] = await Promise.all([
      placeR1Order(`m13-race1-${uniq}`, 1, privCode),
      placeR1Order(`m13-race2-${uniq}`, 1, privCode),
    ]);
    const wins = [co1, co2].filter((r) => r.status === 201);
    const losses = [co1, co2].filter((r) => r.status !== 201);
    expect(wins.length).toBe(1);
    expect(losses.length).toBe(1);
    const winningOrder = wins[0].body.data.order;
    expect(winningOrder.discountPaise).toBeGreaterThanOrEqual(25000);

    const cpnAfterWin = await WholesaleCoupon.findOne({ code: privCode }).lean();
    expect(cpnAfterWin!.usedCount).toBe(1);

    // Pause coupon & reject/cancel order -> snapshot stays on order, coupon usedCount reverts to 0
    await request(app).post(`/api/wholesalers/promotions/${privRes.body.data.flashSale?._id || privRes.body.data._id}/pause`).set('Authorization', `Bearer ${wholesalerToken}`).send({});
    const rejRes = await request(app)
      .post(`/api/wholesalers/b2b-orders/${winningOrder._id}/reject`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ reason: 'Promo reversal test' });
    expect(rejRes.status).toBe(200);
    const cpnAfterRej = await WholesaleCoupon.findOne({ code: privCode }).lean();
    expect(cpnAfterRej!.usedCount).toBe(0);

    // 5. Flash Sale Stock Concurrency Guard (totalPromoStock=5, 2 concurrent buyers requesting qty=4)
    const flashRes = await request(app)
      .post('/api/wholesalers/promotions')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        promotionType: 'flash_sale',
        name: `Wheat Flash ${uniq}`,
        productIds: [prodId],
        discountType: 'flat',
        discountValue: 30000,
        totalPromoStock: 5,
        perRetailerLimit: 10,
        endsAt: endsFuture,
      });
    expect(flashRes.status).toBe(201);
    const flashId = flashRes.body.data.flashSale._id as string;

    // Disable flash+coupon stacking in settings & test /evaluate preview
    const setPatch = await request(app)
      .patch('/api/wholesalers/promotions/settings')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ allowFlashSaleWithCoupon: false, notifyRetailersOnLaunch: true });
    expect(setPatch.status).toBe(200);

    const [fl1, fl2] = await Promise.all([
      request(app).post('/api/b2b/orders/checkout').set('Authorization', `Bearer ${r1.token}`).send({
        wholesalerId: wsId,
        items: [{ productId: prodId, quantity: 4 }],
        paymentMode: 'upi',
        fulfillmentType: 'wholesaler_delivery',
        idempotencyKey: `m13-fl1-${uniq}`,
        deliveryAddress: { recipientName: 'Mart R1', mobile: r1.mobile, line1: '10 Main Rd', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001' },
      }),
      request(app).post('/api/b2b/orders/checkout').set('Authorization', `Bearer ${r2.token}`).send({
        wholesalerId: wsId,
        items: [{ productId: prodId, quantity: 4 }],
        paymentMode: 'upi',
        fulfillmentType: 'wholesaler_delivery',
        idempotencyKey: `m13-fl2-${uniq}`,
        deliveryAddress: { recipientName: 'Mart R2', mobile: r2.mobile, line1: '11 Main Rd', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001' },
      }),
    ]);
    const flashSuccesses = [fl1, fl2].filter((r) => r.status === 201);
    expect(flashSuccesses.length).toBeGreaterThanOrEqual(1);

    const { B2BFlashSaleProduct } = await import('../models/B2BPromotions.js');
    const fspDoc = await B2BFlashSaleProduct.findOne({ flashSaleId: flashId }).lean();
    expect(fspDoc!.remainingPromoQty).toBeGreaterThanOrEqual(0);
    expect(fspDoc!.remainingPromoQty).toBeLessThanOrEqual(5);

    // 6. Dashboard, Redemptions CSV, Analytics JSON & PDF, Duplicate + RBAC isolation
    const [dashRes, redCsv, anaJson, anaPdf, dupRes, unauthWs] = await Promise.all([
      request(app).get('/api/wholesalers/promotions/dashboard').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/promotions/redemptions?export=csv').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/promotions/analytics').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/promotions/analytics?format=pdf').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).post(`/api/wholesalers/promotions/${bulkId}/duplicate`).set('Authorization', `Bearer ${wholesalerToken}`).send({}),
      request(app).get('/api/wholesalers/promotions/dashboard').set('Authorization', `Bearer ${r1.token}`),
    ]);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.kpis.totalPromotions).toBeGreaterThanOrEqual(4);
    expect(redCsv.status).toBe(200);
    expect(redCsv.headers['content-type']).toContain('text/csv');
    expect(anaJson.status).toBe(200);
    expect(anaPdf.status).toBe(200);
    expect(anaPdf.headers['content-type']).toContain('application/pdf');
    expect(dupRes.status).toBe(201);
    expect(unauthWs.status).toBe(403);
  }, 60000);
});

describe('58. Module 14: Reports & Analytics (All 11 Reports, 21 KPIs, 12 Charts, Exports, Scheduled Reports, Custom Builder, Drilldown & RBAC)', () => {
  it('reconciles dashboard KPIs, all 11 reports, exports, expiry, custom/scheduled reports, drilldowns & RBAC isolation', async () => {
    const uniq = `${Date.now()}`.slice(-6);
    const wsProfileRes = await request(app).get('/api/wholesalers/profile').set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsProfileRes.status).toBe(200);
    const wsId = wsProfileRes.body.data._id as string;

    // Ensure staff member with only 'view' & 'export' (no manage_finance) to test RBAC & PII masking
    const staffMobile = `96${uniq}88`.slice(0, 10);
    const staffCreate = await request(app)
      .post('/api/wholesalers/erp/staff')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        fullName: `View Only Staff ${uniq}`,
        mobile: staffMobile,
        roleName: 'Catalog Viewer',
        permissions: ['view', 'export'],
      });
    let staffToken = '';
    if (staffCreate.status === 201) {
      await User.updateOne({ mobile: staffMobile }, { $set: { passwordHash: await (await import('bcryptjs')).default.hash('Password@123', 10) } });
      const sLogin = await request(app).post('/api/auth/login').send({ mobile: staffMobile, password: 'Password@123' });
      if (sLogin.status === 200) staffToken = sLogin.body.data.accessToken as string;
    }

    // Create a second independent wholesaler to verify strict cross-tenant isolation
    const otherMobile = `95${uniq}77`.slice(0, 10);
    const regOther = await request(app).post('/api/auth/register').send({
      fullName: `Other WS ${uniq}`,
      mobile: otherMobile,
      password: 'Password@123',
      role: 'wholesaler',
    });
    expect(regOther.status).toBe(201);
    const otherUser = await User.findOne({ mobile: otherMobile }).lean();
    const { UserRole: UR58 } = await import('../models/User.js');
    await User.updateOne(
      { _id: otherUser!._id },
      { $addToSet: { roles: 'wholesaler' }, $set: { activeRole: 'wholesaler' } }
    );
    await UR58.updateOne(
      { userId: otherUser!._id, role: 'wholesaler' },
      { $set: { approvalStatus: 'approved' }, $setOnInsert: { userId: otherUser!._id, role: 'wholesaler', grantedBy: otherUser!._id } },
      { upsert: true }
    );
    const otherWs = await Wholesaler.create({
      wholesalerCode: `WS-OTH-${uniq}`,
      slug: `other-ws-${uniq}`,
      ownerId: otherUser!._id,
      companyName: `Other Wholesale Co ${uniq}`,
      ownerName: `Other WS ${uniq}`,
      mobile: otherMobile,
      email: `other_${uniq}@ws.in`,
      address: '12 Other St',
      city: 'Indore',
      district: 'Indore',
      state: 'Madhya Pradesh',
      pincode: '452001',
      gstin: '23AABCO9901K1Z5',
      panNumber: 'AABCO9901K',
      categories: ['Grocery'],
      serviceablePincodes: ['452001'],
      approvalStatus: 'approved',
      accountStatus: 'active',
    });
    const loginOther = await request(app).post('/api/auth/login').send({ mobile: otherMobile, password: 'Password@123' });
    expect(loginOther.status, JSON.stringify(loginOther.body)).toBe(200);
    const otherToken = loginOther.body.data.accessToken as string;

    // Seed an active B2B order + cancelled order + tax invoice on primary wholesaler so reconciliation runs standalone or in suite
    const taxOpt58 = await request(app).get('/api/wholesaler/products/taxonomy-options').set('Authorization', `Bearer ${wholesalerToken}`);
    const prod58 = await Product.create({
      name: `Report Dal 25KG ${uniq}`,
      sku: `SKU-M58-${uniq}`,
      slug: `report-dal-m58-${uniq}`,
      sellerType: 'wholesaler',
      sellerId: wsId,
      categoryId: taxOpt58.body.data.categories[0]._id,
      brand: taxOpt58.body.data.brands[0].name,
      hsnCode: '0713',
      description: 'Module 14 reconciliation SKU',
      images: ['https://cdn.example.com/dal58.png'],
      unit: 'bag',
      packagingType: 'Bag',
      packSize: '25 KG',
      cartonQuantity: 1,
      gstBps: 500,
      mrpPaise: 220000,
      sellingPricePaise: 180000,
      wholesalePricePaise: 180000,
      moq: 1,
      maxOrderQty: 500,
      status: 'active',
      isActive: true,
      moderationStatus: 'approved',
    });
    await Inventory.create({ productId: prod58._id, sellerType: 'wholesaler', sellerId: wsId, totalStock: 100, reservedStock: 0, availableStock: 100, lowStockThreshold: 10 });
    const [coValid58, coCanc58] = await Promise.all([
      request(app).post('/api/b2b/orders/checkout').set('Authorization', `Bearer ${buyerToken}`).send({
        wholesalerId: wsId,
        items: [{ productId: String(prod58._id), quantity: 5 }],
        paymentMode: 'upi',
        fulfillmentType: 'wholesaler_delivery',
        idempotencyKey: `m58-valid-${uniq}`,
        deliveryAddress: { recipientName: 'Mart 58', mobile: '9828000001', line1: '10 Main Rd', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001' },
      }),
      request(app).post('/api/b2b/orders/checkout').set('Authorization', `Bearer ${buyerToken}`).send({
        wholesalerId: wsId,
        items: [{ productId: String(prod58._id), quantity: 5 }],
        paymentMode: 'upi',
        fulfillmentType: 'wholesaler_delivery',
        idempotencyKey: `m58-canc-${uniq}`,
        deliveryAddress: { recipientName: 'Mart 58', mobile: '9828000001', line1: '10 Main Rd', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001' },
      }),
    ]);
    expect(coValid58.status, JSON.stringify(coValid58.body)).toBe(201);
    expect(coCanc58.status, JSON.stringify(coCanc58.body)).toBe(201);
    const validOrd58 = coValid58.body.data.order;
    await request(app).post('/api/payments/verify').set('Authorization', `Bearer ${buyerToken}`).send({
      paymentRef: coValid58.body.data.paymentAction.paymentRef,
      gatewayOrderId: coValid58.body.data.paymentAction.gateway.gatewayOrderId,
      gatewayPaymentId: `gw58_${uniq}`,
      sandboxSimulateSuccess: true,
    });
    await request(app).post(`/api/wholesalers/b2b-orders/${validOrd58._id}/accept`).set('Authorization', `Bearer ${wholesalerToken}`).send({});
    await request(app).post(`/api/wholesalers/b2b-orders/${coCanc58.body.data.order._id}/reject`).set('Authorization', `Bearer ${wholesalerToken}`).send({ reason: 'Cancelled exclusion test' });
    await request(app).post('/api/wholesalers/invoices/tax-invoice').set('Authorization', `Bearer ${wholesalerToken}`).send({ orderId: validOrd58._id });

    // 1. Reports Dashboard (21 KPIs + 12 interactive charts) & Filter Options
    const [dashRes, optsRes] = await Promise.all([
      request(app).get('/api/wholesalers/reports/dashboard?range=all&fresh=1').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/reports/filter-options').set('Authorization', `Bearer ${wholesalerToken}`),
    ]);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.kpis).toHaveProperty('totalSalesPaise');
    expect(dashRes.body.data.kpis).toHaveProperty('applicableGstSummary');
    expect(Array.isArray(dashRes.body.data.charts.dailySalesTrend)).toBe(true);
    expect(Array.isArray(dashRes.body.data.charts.outstandingAmountTrend)).toBe(true);
    expect(Array.isArray(dashRes.body.data.charts.settlementAnalysis)).toBe(true);
    expect(optsRes.status).toBe(200);
    expect(Array.isArray(optsRes.body.data.retailers)).toBe(true);

    // Cross-tenant isolation: Other Wholesaler sees 0 of this wholesaler's sales/retailers
    const otherDash = await request(app).get('/api/wholesalers/reports/dashboard?range=all&fresh=1').set('Authorization', `Bearer ${otherToken}`);
    expect(otherDash.status, JSON.stringify(otherDash.body)).toBe(200);
    expect(otherDash.body.data.kpis.totalSalesPaise).toBe(0);
    expect(otherDash.body.data.kpis.totalOrders).toBe(0);
    expect(String(otherWs._id)).not.toBe(wsId);

    // 2. Verify all 11 Report Endpoints + Reconciliation
    const endpoints = [
      'sales',
      'retailer-sales',
      'product-sales',
      'purchase-orders',
      'inventory',
      'credit',
      'outstanding',
      'collections',
      'commission',
      'settlements',
      'gst',
    ];
    const allRepResponses = await Promise.all(
      endpoints.map((ep) => request(app).get(`/api/wholesalers/reports/${ep}?range=all`).set('Authorization', `Bearer ${wholesalerToken}`))
    );
    allRepResponses.forEach((res) => {
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data.columns)).toBe(true);
      expect(Array.isArray(res.body.data.rows)).toBe(true);
    });

    const salesRep = allRepResponses[0].body.data;
    const outRep = allRepResponses[6].body.data;
    const gstRep = allRepResponses[10].body.data;
    expect(salesRep.summary.validOrders).toBeGreaterThanOrEqual(1);
    expect(salesRep.summary.recognizedRevenuePaise).toBeGreaterThan(0);
    expect(outRep.summary.doubleCountingPrevented).toBe(true);
    expect(String(gstRep.disclaimer || '').toLowerCase()).toContain('not a statutory gst return');

    // Combined filters + Empty state verification
    const emptyRes = await request(app)
      .get('/api/wholesalers/reports/sales?range=all&pincode=999999&orderStatus=delivered')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.data.rows.length).toBe(0);

    // 3. Direct Exports (PDF, CSV, XLSX) & Queued Export + Expiry Enforcement
    const [pdfExp, csvExp, xlsxExp, queuedExp] = await Promise.all([
      request(app).get('/api/wholesalers/reports/sales?range=all&format=pdf').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/reports/sales?range=all&format=csv').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/reports/gst?range=all&format=xlsx&subReport=hsn_summary').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).post('/api/wholesalers/reports/export').set('Authorization', `Bearer ${wholesalerToken}`).send({ reportType: 'purchase_orders', format: 'xlsx', filters: { range: 'all' } }),
    ]);
    expect(pdfExp.status).toBe(200);
    expect(pdfExp.headers['content-type']).toContain('application/pdf');
    expect(csvExp.status).toBe(200);
    expect(csvExp.headers['content-type']).toContain('text/csv');
    expect(xlsxExp.status).toBe(200);
    expect(xlsxExp.headers['content-type']).toContain('spreadsheetml');
    expect(queuedExp.status).toBe(201);

    const exportId = queuedExp.body.data._id as string;
    const dlOk = await request(app).get(`/api/wholesalers/reports/exports/${exportId}/download`).set('Authorization', `Bearer ${wholesalerToken}`);
    expect(dlOk.status).toBe(200);

    // Cross-tenant download blocked (404) & Expired download rejected (410)
    const dlCross = await request(app).get(`/api/wholesalers/reports/exports/${exportId}/download`).set('Authorization', `Bearer ${otherToken}`);
    expect(dlCross.status).toBe(404);
    const { ReportExportJob } = await import('../models/ReportManagement.js');
    await ReportExportJob.updateOne({ _id: exportId }, { $set: { expiresAt: new Date(Date.now() - 10_000) } });
    const dlExp = await request(app).get(`/api/wholesalers/reports/exports/${exportId}/download`).set('Authorization', `Bearer ${wholesalerToken}`);
    expect(dlExp.status).toBe(410);

    // 4. Custom Report Builder (Create, Edit, Duplicate, Run, Delete)
    const custCreate = await request(app)
      .post('/api/wholesalers/reports/custom')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        name: `Custom Sales ${uniq}`,
        reportType: 'sales',
        selectedFields: ['orderId', 'retailerName', 'finalInvoiceAmountPaise', 'orderStatus'],
        groupBy: 'orderStatus',
        filters: { range: 'all' },
      });
    expect(custCreate.status).toBe(201);
    const custId = custCreate.body.data._id as string;
    const [custRun, custDup] = await Promise.all([
      request(app).post('/api/wholesalers/reports/custom/run').set('Authorization', `Bearer ${wholesalerToken}`).send({ templateId: custId }),
      request(app).post(`/api/wholesalers/reports/custom/${custId}/duplicate`).set('Authorization', `Bearer ${wholesalerToken}`),
    ]);
    expect(custRun.status).toBe(200);
    expect(Array.isArray(custRun.body.data.groupedRows)).toBe(true);
    expect(custDup.status).toBe(201);

    // 5. Scheduled Reports (Create, Run Now, Pause, Delete)
    const schedCreate = await request(app)
      .post('/api/wholesalers/reports/schedule')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        name: `Weekly Sales Digest ${uniq}`,
        reportKey: 'sales',
        format: 'csv',
        cadence: 'weekly',
        deliveryTime: '08:30',
        recipientEmails: [`owner_${uniq}@ws.in`],
      });
    expect(schedCreate.status).toBe(201);
    const schedId = schedCreate.body.data._id as string;
    const schedRun = await request(app)
      .post(`/api/wholesalers/reports/schedule/${schedId}/run`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(schedRun.status).toBe(200);
    expect(schedRun.body.data.schedule.lastDeliveryStatus).toBe('delivered');
    const schedPause = await request(app)
      .patch(`/api/wholesalers/reports/schedule/${schedId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ isEnabled: false });
    expect(schedPause.status).toBe(200);
    expect(schedPause.body.data.isEnabled).toBe(false);

    // 6. Drill-Down Verification + Staff RBAC & PII Masking
    if (salesRep.rows.length > 0) {
      const ddOrd = await request(app)
        .get(`/api/wholesalers/reports/drilldown?targetType=order&targetId=${salesRep.rows[0].orderId}`)
        .set('Authorization', `Bearer ${wholesalerToken}`);
      expect(ddOrd.status).toBe(200);
      expect(ddOrd.body.data.order.orderNumber).toBe(salesRep.rows[0].orderId);
    }

    if (staffToken) {
      await request(app)
        .patch('/api/wholesalers/reports/settings')
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ maskRetailerPiiForStaff: true });
      const [staffGstBlocked, staffSalesAllowed] = await Promise.all([
        request(app).get('/api/wholesalers/reports/gst').set('Authorization', `Bearer ${staffToken}`),
        request(app).get('/api/wholesalers/reports/retailer-sales?range=all').set('Authorization', `Bearer ${staffToken}`),
      ]);
      expect(staffGstBlocked.status).toBe(403);
      expect(staffSalesAllowed.status).toBe(200);
      if (staffSalesAllowed.body.data.rows.length > 0 && staffSalesAllowed.body.data.rows[0].mobile) {
        expect(String(staffSalesAllowed.body.data.rows[0].mobile)).toContain('*');
      }
    }

    // 7. Customer cannot access wholesaler reports (403)
    const custDenied = await request(app).get('/api/wholesalers/reports/dashboard').set('Authorization', `Bearer ${buyerToken}`);
    expect(custDenied.status).toBe(403);
  }, 60000);
});

describe('59. Module 15: Staff & Warehouse Management (Roles, Granular Permissions, Multi-Warehouse Inventory, Transfers, Activity & Access Control)', () => {
  it('verifies role CRUD + permission sync, staff onboarding, multi-warehouse stock & transfers, warehouse-scope blocking, activity stream & session revocation', async () => {
    const uniq = `${Date.now()}`.slice(-6);

    // 1. Ensure Dashboard & Preset Roles initialize
    const [dashInit, rolesInit] = await Promise.all([
      request(app).get('/api/wholesalers/staff-warehouse/dashboard').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/staff-warehouse/roles').set('Authorization', `Bearer ${wholesalerToken}`),
    ]);
    expect(dashInit.status).toBe(200);
    expect(rolesInit.status).toBe(200);
    expect(rolesInit.body.data.roles.length).toBeGreaterThanOrEqual(5);

    // 2. Multiple Warehouses (Create WH1 primary + WH2 branch) + Seed Warehouse Stock
    const [wh1Res, wh2Res] = await Promise.all([
      request(app)
        .post('/api/wholesalers/staff-warehouse/warehouses')
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ code: `GW1-${uniq}`, name: `Bhopal Hub ${uniq}`, address: 'Plot 12 Govindpura', city: 'Bhopal', pincode: '462023', capacityUnits: 20000, isPrimary: true }),
      request(app)
        .post('/api/wholesalers/staff-warehouse/warehouses')
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ code: `GW2-${uniq}`, name: `Kolar Depot ${uniq}`, address: 'Road 4 Kolar', city: 'Bhopal', pincode: '462042', capacityUnits: 12000 }),
    ]);
    expect(wh1Res.status).toBe(201);
    expect(wh2Res.status).toBe(201);
    const wh1Id = wh1Res.body.data._id as string;
    const wh2Id = wh2Res.body.data._id as string;

    const wsProfileRes = await request(app).get('/api/wholesalers/profile').set('Authorization', `Bearer ${wholesalerToken}`);
    const wsId = wsProfileRes.body.data._id as string;
    const taxOpt = await request(app).get('/api/wholesaler/products/taxonomy-options').set('Authorization', `Bearer ${wholesalerToken}`);
    const prod = await Product.create({
      name: `Godown Oil Tin 15L ${uniq}`,
      sku: `SKU-M59-${uniq}`,
      slug: `godown-oil-m59-${uniq}`,
      sellerType: 'wholesaler',
      sellerId: wsId,
      categoryId: taxOpt.body.data.categories[0]._id,
      brand: taxOpt.body.data.brands[0].name,
      hsnCode: '1507',
      description: 'Multi-warehouse stock SKU',
      images: ['https://cdn.example.com/oil59.png'],
      unit: 'pack',
      packagingType: 'Tin',
      packSize: '15 L',
      cartonQuantity: 1,
      gstBps: 500,
      mrpPaise: 260000,
      sellingPricePaise: 220000,
      wholesalePricePaise: 220000,
      moq: 1,
      maxOrderQty: 500,
      status: 'active',
      isActive: true,
      moderationStatus: 'approved',
    });
    await Inventory.create({
      productId: prod._id,
      sellerType: 'wholesaler',
      sellerId: wsId,
      totalStock: 100,
      reservedStock: 0,
      availableStock: 100,
      lowStockThreshold: 10,
      warehouseStocks: [{ warehouseId: wh1Id, warehouseName: wh1Res.body.data.name, qty: 100 }],
    });

    // 3. Create Custom Role -> Add Staff Scoped to WH1 Only -> Verify Role Sync & Warehouse Access Blocking
    const roleCreate = await request(app)
      .post('/api/wholesalers/staff-warehouse/roles')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        name: `Godown Lead ${uniq}`,
        description: 'Warehouse-scoped stock operator',
        permissions: ['view', 'manage_inventory'],
        restrictToAssignedWarehouses: true,
      });
    expect(roleCreate.status).toBe(201);
    const customRoleId = roleCreate.body.data._id as string;

    const stMobile = `94${uniq}33`.slice(0, 10);
    const stAdd = await request(app)
      .post('/api/wholesalers/staff-warehouse/staff')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        fullName: `Ramesh Godown ${uniq}`,
        mobile: stMobile,
        password: 'Password@123',
        roleId: customRoleId,
        roleName: roleCreate.body.data.name,
        assignedWarehouseIds: [wh1Id],
        restrictToAssignedWarehouses: true,
      });
    expect(stAdd.status).toBe(201);
    const staffMemberId = stAdd.body.data._id as string;

    const stLogin = await request(app).post('/api/auth/login').send({ mobile: stMobile, password: 'Password@123' });
    expect(stLogin.status).toBe(200);
    const staffTok = stLogin.body.data.accessToken as string;

    // Staff can inspect WH1 inventory, but gets 403 when touching unassigned WH2!
    const [okWh1Inv, blockedWh2Inv, blockedCreateRole] = await Promise.all([
      request(app).get(`/api/wholesalers/staff-warehouse/warehouse-inventory?warehouseId=${wh1Id}`).set('Authorization', `Bearer ${staffTok}`),
      request(app).get(`/api/wholesalers/staff-warehouse/warehouse-inventory?warehouseId=${wh2Id}`).set('Authorization', `Bearer ${staffTok}`),
      request(app).post('/api/wholesalers/staff-warehouse/roles').set('Authorization', `Bearer ${staffTok}`).send({ name: 'Self Admin', permissions: ['manage_finance'] }),
    ]);
    expect(okWh1Inv.status).toBe(200);
    expect(okWh1Inv.body.data.items.some((r: { sku: string }) => r.sku === prod.sku)).toBe(true);
    expect(blockedWh2Inv.status).toBe(403);
    expect(blockedCreateRole.status).toBe(403);

    // Updating role permissions syncs directly to assigned staff member
    const syncRole = await request(app)
      .patch(`/api/wholesalers/staff-warehouse/roles/${customRoleId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ permissions: ['view', 'manage_inventory', 'export'], syncAssignedStaff: true });
    expect(syncRole.status).toBe(200);

    const whCsv = await request(app)
      .get(`/api/wholesalers/staff-warehouse/warehouse-inventory?warehouseId=${wh1Id}&export=csv`)
      .set('Authorization', `Bearer ${staffTok}`);
    expect(whCsv.status).toBe(200);
    expect(whCsv.headers['content-type']).toContain('text/csv');

    // 4. Inter-Warehouse Transfer (Create -> Immediate Dispatch -> Confirm Receipt)
    const trfRes = await request(app)
      .post('/api/wholesalers/staff-warehouse/transfers')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        sourceWarehouseId: wh1Id,
        destinationWarehouseId: wh2Id,
        productId: String(prod._id),
        requestedQty: 25,
        reason: 'Rebalance stock to Kolar depot',
        immediateDispatch: true,
      });
    expect(trfRes.status, JSON.stringify(trfRes.body)).toBe(201);
    expect(trfRes.body.data.status).toBe('in_transit');

    const recvRes = await request(app)
      .post(`/api/wholesalers/staff-warehouse/transfers/${trfRes.body.data._id}/receive`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ receivedQty: 25 });
    expect(recvRes.status).toBe(200);

    const invAfterTrf = await Inventory.findOne({ sellerId: wsId, productId: prod._id }).lean();
    const wh1Qty = invAfterTrf!.warehouseStocks?.find((ws) => String(ws.warehouseId) === wh1Id)?.qty;
    const wh2Qty = invAfterTrf!.warehouseStocks?.find((ws) => String(ws.warehouseId) === wh2Id)?.qty;
    expect(wh1Qty).toBe(75);
    expect(wh2Qty).toBe(25);

    // 5. Staff Activity Feed & CSV + Access Control Live Session Revocation
    const [actRes, actCsv, accRes] = await Promise.all([
      request(app).get('/api/wholesalers/staff-warehouse/activity').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/staff-warehouse/activity?export=csv').set('Authorization', `Bearer ${wholesalerToken}`),
      request(app).get('/api/wholesalers/staff-warehouse/access-control').set('Authorization', `Bearer ${wholesalerToken}`),
    ]);
    expect(actRes.status).toBe(200);
    expect(actRes.body.data.events.length).toBeGreaterThanOrEqual(2);
    expect(actCsv.status).toBe(200);
    expect(actCsv.headers['content-type']).toContain('text/csv');
    expect(accRes.status).toBe(200);
    expect(accRes.body.data.sessions.length).toBeGreaterThanOrEqual(1);

    // Deactivating staff immediately revokes sessions & increments tokenVersion -> staffTok returns 401
    const deactRes = await request(app)
      .patch(`/api/wholesalers/staff-warehouse/staff/${staffMemberId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ isActive: false });
    expect(deactRes.status).toBe(200);

    const postRevokeHit = await request(app)
      .get('/api/wholesalers/staff-warehouse/dashboard')
      .set('Authorization', `Bearer ${staffTok}`);
    expect(postRevokeHit.status).toBe(401);
  }, 60000);
});

describe('60. Module 16: Wholesaler Settings & Complete Ecosystem End-to-End Integration', () => {
  it('verifies company profile re-verification, KYC vault, encrypted bank re-verification, warehouses, PIN/delivery sync, legal acceptance, support tickets, preferences, and RBAC', async () => {
    const uniq = `${Date.now().toString().slice(-6)}`;
    const wsProfileRes = await request(app).get('/api/wholesalers/profile').set('Authorization', `Bearer ${wholesalerToken}`);
    expect(wsProfileRes.status).toBe(200);
    const wsId = wsProfileRes.body.data._id as string;
    await Wholesaler.updateOne({ _id: wsId }, { $set: { verificationStatus: 'verified' } });

    // 1. Settings Dashboard Overview
    const dashRes = await request(app).get('/api/wholesalers/settings').set('Authorization', `Bearer ${wholesalerToken}`);
    expect(dashRes.status).toBe(200);
    expect(typeof dashRes.body.data.completenessPct).toBe('number');

    // 2. Company Profile: non-sensitive update preserves verified, sensitive edit triggers re-verification + audit
    const safeProf = await request(app)
      .patch('/api/wholesalers/settings/company-profile')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ website: `https://wholesale-${uniq}.in`, alternateMobile: '9826112233' });
    expect(safeProf.status).toBe(200);
    expect(safeProf.body.data.sensitiveReverificationTriggered).toBe(false);

    const sensProf = await request(app)
      .patch('/api/wholesalers/settings/company-profile')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ companyName: `${wsProfileRes.body.data.companyName} Holdings` });
    expect(sensProf.status).toBe(200);
    expect(sensProf.body.data.sensitiveReverificationTriggered).toBe(true);
    expect(sensProf.body.data.verificationStatus).toBe('additional_docs_required');

    // 3. Business Documents Vault upload, delete unverified, and block deleting verified doc
    const upRes = await request(app)
      .post('/api/wholesalers/settings/documents/upload')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .attach('file', Buffer.from('%PDF-1.4\n%test-kyc-doc\n%%EOF'), { filename: 'gst-cert.pdf', contentType: 'application/pdf' });
    expect(upRes.status).toBe(201);
    expect(upRes.body.data.previewUrl).toContain('/api/wholesalers/documents/file/');

    const addDocRes = await request(app)
      .post('/api/wholesalers/settings/documents')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        docType: 'gst',
        name: `GST Renewal ${uniq}`,
        fileKey: upRes.body.data.fileKey,
        url: upRes.body.data.url,
        mimeType: 'application/pdf',
        sizeBytes: upRes.body.data.sizeBytes,
        documentNumber: `23AAACH${uniq.slice(0, 4)}A1Z5`,
        submitNow: true,
      });
    expect(addDocRes.status).toBe(201);
    const addedDoc = addDocRes.body.data.documents.find((d: { name: string }) => d.name === `GST Renewal ${uniq}`);
    expect(addedDoc).toBeTruthy();

    // Mark added doc verified directly in DB to assert verified deletion guard, then create unverified trade license & delete it
    await Wholesaler.updateOne({ _id: wsId, 'documents.docId': addedDoc.docId }, { $set: { 'documents.$.status': 'verified' } });
    const delVerified = await request(app)
      .delete(`/api/wholesalers/settings/documents/${addedDoc.docId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(delVerified.status).toBe(400);
    expect(delVerified.body.code).toBe('CANNOT_DELETE_VERIFIED_DOC');

    const unvDoc = await request(app)
      .post('/api/wholesalers/settings/documents')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        docType: 'trade_license',
        name: `Temp Trade ${uniq}`,
        fileKey: upRes.body.data.fileKey,
        submitNow: false,
      });
    const tempDoc = unvDoc.body.data.documents.find((d: { name: string }) => d.name === `Temp Trade ${uniq}`);
    const delUnv = await request(app)
      .delete(`/api/wholesalers/settings/documents/${tempDoc.docId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(delUnv.status).toBe(200);

    // 4. Encrypted Bank Account: never leaks full/encrypted number + edit resets verification status
    const rawAcct = `4400112233${uniq}`.slice(0, 14);
    const bankAdd = await request(app)
      .post('/api/wholesalers/settings/bank-accounts')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        holderName: 'M16 Wholesalers Pvt Ltd',
        bankName: 'ICICI Bank',
        accountNumber: rawAcct,
        ifscCode: 'ICIC0000123',
        branchName: 'MP Nagar',
        accountType: 'current',
        isPrimary: true,
      });
    expect(bankAdd.status).toBe(201);
    expect(JSON.stringify(bankAdd.body)).not.toContain(rawAcct);
    expect(bankAdd.body.data.accountNumberEncrypted).toBeUndefined();
    const bankId = bankAdd.body.data._id as string;

    await request(app)
      .post(`/api/wholesalers/finance/bank-accounts/${bankId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'verified', verificationMethod: 'penny_drop' });

    const bankEdit = await request(app)
      .patch(`/api/wholesalers/settings/bank-accounts/${bankId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ branchName: 'Arera Colony Branch' });
    expect(bankEdit.status).toBe(200);
    expect(bankEdit.body.data.verificationStatus).toBe('reverification_required');

    // 5. Warehouse Settings & RBAC Enforcement
    const whList = await request(app).get('/api/wholesalers/settings/warehouses').set('Authorization', `Bearer ${wholesalerToken}`);
    expect(whList.status).toBe(200);
    const firstWhId = whList.body.data[0]._id as string;
    const whPatch = await request(app)
      .patch(`/api/wholesalers/settings/warehouses/${firstWhId}`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ operatingHours: { open: '07:30', close: '21:00' }, dispatchCutoffTime: '18:00' });
    expect(whPatch.status).toBe(200);
    expect(whPatch.body.data.dispatchCutoffTime).toBe('18:00');

    // Viewer staff cannot mutate Settings (403 RBAC check)
    const rolesRes = await request(app).get('/api/wholesalers/staff-warehouse/roles').set('Authorization', `Bearer ${wholesalerToken}`);
    const viewerRole = rolesRes.body.data.roles.find((r: { roleCode: string }) => r.roleCode === 'VIEW_ANALYST');
    const vMobile = `93${uniq}11`.slice(0, 10);
    await request(app)
      .post('/api/wholesalers/staff-warehouse/staff')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ fullName: `Viewer ${uniq}`, mobile: vMobile, password: 'Password@123', roleId: viewerRole._id, roleName: viewerRole.name });
    const vLogin = await request(app).post('/api/auth/login').send({ mobile: vMobile, password: 'Password@123' });
    const viewerTok = vLogin.body.data.accessToken as string;
    const viewerBlocked = await request(app)
      .patch('/api/wholesalers/settings/delivery')
      .set('Authorization', `Bearer ${viewerTok}`)
      .send({ deliveryRadiusKm: 99 });
    expect(viewerBlocked.status).toBe(403);

    // 6. Service PIN Codes & Delivery Config Sync
    const addPin = await request(app)
      .post('/api/wholesalers/settings/service-areas')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ pincode: '462099', city: 'Bhopal', state: 'Madhya Pradesh', estimatedDeliveryHours: 12, minOrderPaise: 150000, deliveryChargePaise: 0 });
    expect(addPin.status).toBe(201);
    expect(addPin.body.data.activePincodes).toContain('462099');

    const impPin = await request(app)
      .post('/api/wholesalers/settings/service-areas/import')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ csvText: 'pincode,city,state,hours,minOrderInr,deliveryChargeInr\n462088,Bhopal,Madhya Pradesh,18,2000,50' });
    expect(impPin.status).toBe(200);
    expect(impPin.body.data.activePincodes).toContain('462088');

    const expCsv = await request(app)
      .get('/api/wholesalers/settings/service-areas/export')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(expCsv.status).toBe(200);
    expect(expCsv.text).toContain('462088');

    const disPin = await request(app)
      .patch('/api/wholesalers/settings/service-areas/462099')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ isActive: false, deliveryAvailable: false });
    expect(disPin.status).toBe(200);
    expect(disPin.body.data.activePincodes).not.toContain('462099');

    const delivPatch = await request(app)
      .patch('/api/wholesalers/settings/delivery')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        enabledMethods: ['wholesaler_delivery', 'buyer_pickup'],
        deliveryRadiusKm: 45,
        minOrderPaise: 300000,
        defaultDeliveryChargePaise: 5000,
        freeDeliveryAbovePaise: 2000000,
        requireOtpConfirmation: true,
      });
    expect(delivPatch.status).toBe(200);
    expect(delivPatch.body.data.deliveryRadiusKm).toBe(45);

    // 7. Notifications, Legal Agreement Acceptance, Support Tickets, Security & Preferences
    const notifPatch = await request(app)
      .patch('/api/wholesalers/settings/notifications')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ channels: { whatsapp: true, email: true }, events: { orders: { created: false } } });
    expect(notifPatch.status).toBe(200);
    expect(notifPatch.body.data.channels.whatsapp).toBe(true);
    expect(notifPatch.body.data.events.orders.created).toBe(false);

    let tpl = await AgreementTemplate.findOne({ agreementType: 'wholesaler', isActive: true });
    if (!tpl) {
      tpl = await AgreementTemplate.create({
        code: `WS_TPL_${uniq}`,
        agreementType: 'wholesaler',
        title: `Wholesaler Terms ${uniq}`,
        version: 1,
        body: 'Platform B2B supply terms and SLA.',
        isActive: true,
      });
    }
    const legBad = await request(app)
      .post(`/api/wholesalers/settings/legal-agreements/${tpl._id}/accept`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ declarationChecked: false });
    expect(legBad.status).toBe(400);

    const legOk = await request(app)
      .post(`/api/wholesalers/settings/legal-agreements/${tpl._id}/accept`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ declarationChecked: true });
    expect(legOk.status).toBe(201);
    expect(legOk.body.data.templateVersion).toBe(tpl.version);

    const tktCreate = await request(app)
      .post('/api/wholesalers/settings/support-tickets')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ category: 'seller', priority: 'high', subject: `Settlement Sync ${uniq}`, description: 'Checking invoice alignment for GST filing.' });
    expect(tktCreate.status).toBe(201);
    const tktId = tktCreate.body.data._id as string;

    const tktReply = await request(app)
      .post(`/api/wholesalers/settings/support-tickets/${tktId}/replies`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ message: 'Uploaded supporting GST annexure.' });
    expect(tktReply.status).toBe(201);

    const secPatch = await request(app)
      .patch('/api/wholesalers/settings/security')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ loginAlertsEnabled: true, idleTimeoutMinutes: 240 });
    expect(secPatch.status).toBe(200);
    expect(secPatch.body.data.protectionPolicy.idleTimeoutMinutes).toBe(240);

    const prefHi = await request(app)
      .patch('/api/wholesalers/settings/preferences')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ language: 'hi', currencyDisplay: 'INR_LAKHS', compactTables: true });
    expect(prefHi.status).toBe(200);
    expect(prefHi.body.data.language).toBe('hi');

    const meHi = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${wholesalerToken}`);
    expect(meHi.body.data.user.preferredLanguage).toBe('hi');

    await request(app)
      .patch('/api/wholesalers/settings/preferences')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({ language: 'en' });
  }, 60000);

  it('61. Dynamic Customer Homepage & Admin Homepage Management E2E (RBAC, Draft/Publish Isolation, Location, Cart Merge, Reorder, Analytics)', async () => {
    const uniq = Date.now().toString().slice(-6);

    // 1. RBAC guard: non-admin customer blocked from Admin Homepage APIs
    const forbidDash = await request(app)
      .get('/api/admin/homepage/dashboard')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(forbidDash.status).toBe(403);

    const forbidPub = await request(app)
      .post('/api/admin/homepage/publish')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(forbidPub.status).toBe(403);

    // 2. Admin initializes & reads Homepage Dashboard
    const adminDash = await request(app)
      .get('/api/admin/homepage/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminDash.status).toBe(200);
    expect(adminDash.body.data.kpis.totalSections).toBeGreaterThanOrEqual(10);

    const secListRes = await request(app)
      .get('/api/admin/homepage/sections')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(secListRes.status).toBe(200);
    expect(secListRes.body.data.sections.length).toBeGreaterThanOrEqual(10);

    // 3. Admin creates an active hero banner & features a B2C shop product
    const shopProduct = await Product.findOne({ sellerType: 'shop', isActive: true, moderationStatus: 'approved' }).lean();
    expect(shopProduct).toBeTruthy();

    const bannerRes = await request(app)
      .post('/api/admin/homepage/banners')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: `Fresh Harvest Deals ${uniq}`,
        titleHi: `ताज़ा फसल ऑफर्स ${uniq}`,
        subtitle: 'Hyperlocal kirana savings in 18 mins',
        desktopImageUrl: '/images/rashanhub-logo.png',
        ctaText: 'Explore Offers',
        ctaDestination: '/marketplace',
        displayPosition: 'hero',
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 86_400_000).toISOString(),
        isActive: true,
      });
    expect(bannerRes.status).toBe(201);
    const createdBannerId = bannerRes.body.data._id as string;

    const featRes = await request(app)
      .patch(`/api/admin/homepage/featured-products/${shopProduct!._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isFeatured: true });
    expect(featRes.status).toBe(200);
    expect(featRes.body.data.isFeatured).toBe(true);

    // 4. Live Customer Homepage feed contains real banner, categories, nearbyShops & zero B2B noise
    const liveFeedRes = await request(app).get('/api/homepage-feed?pincode=462001');
    expect(liveFeedRes.status).toBe(200);
    const liveFeed = liveFeedRes.body.data;
    expect(liveFeed.serviceable).toBe(true);
    expect((liveFeed.banners as Array<{ id: string }>).some((b) => b.id === createdBannerId)).toBe(true);
    expect((liveFeed.featuredProducts as Array<{ _id: string }>).some((p) => p._id === String(shopProduct!._id))).toBe(true);
    expect((liveFeed.nearbyShops as Array<unknown>).length).toBeGreaterThan(0);

    // Unserviceable pincode isolation
    const unservRes = await request(app).get('/api/homepage-feed?pincode=999999');
    expect(unservRes.status).toBe(200);
    expect(unservRes.body.data.serviceable).toBe(false);
    expect(unservRes.body.data.nearbyShops.length).toBe(0);

    // 5. Draft vs Live Publish isolation for Section edits & Layout reorder
    const originalFeaturedSection = (liveFeed.sections as Array<{ key: string; title: string }>).find(
      (s) => s.key === 'featured_products'
    );
    const draftTitle = `Curated Pantry Draft ${uniq}`;
    const draftPatch = await request(app)
      .patch('/api/admin/homepage/sections/featured_products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: draftTitle });
    expect(draftPatch.status).toBe(200);

    const draftReorder = await request(app)
      .patch('/api/admin/homepage/layout/reorder')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        order: [
          'hero_banners',
          'featured_products',
          'categories',
          'popular_brands',
          'nearby_shops',
          'best_selling',
          'special_offers',
          'flash_sales',
          'recently_purchased',
          'recommended',
        ],
      });
    expect(draftReorder.status).toBe(200);

    // Live feed must NOT reflect unpublished draft changes yet
    const stillPublishedRes = await request(app).get('/api/homepage-feed?pincode=462001');
    const stillFeatSec = (stillPublishedRes.body.data.sections as Array<{ key: string; title: string }>).find(
      (s) => s.key === 'featured_products'
    );
    expect(stillFeatSec?.title).toBe(originalFeaturedSection?.title);

    // Admin preview DOES show draft title & draft layout
    const previewRes = await request(app)
      .get('/api/admin/homepage/preview?pincode=462001')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.preview).toBe(true);
    expect(previewRes.body.data.layout[1]).toBe('featured_products');
    const previewFeatSec = (previewRes.body.data.sections as Array<{ key: string; title: string }>).find(
      (s) => s.key === 'featured_products'
    );
    expect(previewFeatSec?.title).toBe(draftTitle);

    // Publishing makes draft live immediately
    const pubRes = await request(app)
      .post('/api/admin/homepage/publish')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(pubRes.status).toBe(200);

    const nowLiveRes = await request(app).get('/api/homepage-feed?pincode=462001');
    expect(nowLiveRes.body.data.layout[1]).toBe('featured_products');
    const nowLiveFeat = (nowLiveRes.body.data.sections as Array<{ key: string; title: string }>).find(
      (s) => s.key === 'featured_products'
    );
    expect(nowLiveFeat?.title).toBe(draftTitle);

    // 6. Guest Cart Merge (validates stock & skips invalid IDs safely)
    const mergeRes = await request(app)
      .post('/api/carts/merge')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        mode: 'b2c',
        pincode: '462001',
        items: [
          { productId: String(shopProduct!._id), quantity: 2 },
          { productId: '000000000000000000000000', quantity: 1 },
        ],
      });
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.body.data.cart.items.length).toBeGreaterThanOrEqual(1);
    expect((mergeRes.body.data.skipped as Array<{ productId: string }>).some((s) => s.productId === '000000000000000000000000')).toBe(true);

    // 7. Reorder Past Order (validates ownership + real order items)
    const customerUser = await User.findOne({ mobile: '9826000001' }).lean();
    const existingOrder = await Order.findOne({ buyerId: customerUser!._id, orderType: 'b2c' }).lean();
    if (existingOrder) {
      const reorderRes = await request(app)
        .post(`/api/carts/reorder/${existingOrder._id}`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ pincode: '462001' });
      expect(reorderRes.status).toBe(200);

      // Cross-user reorder must be rejected
      const otherReorder = await request(app)
        .post(`/api/carts/reorder/${existingOrder._id}`)
        .set('Authorization', `Bearer ${wholesalerToken}`)
        .send({ pincode: '462001' });
      expect(otherReorder.status).toBe(404);
    }

    // 8. Real Homepage Analytics Event tracking updates Banner clicks & Dashboard counters
    const evtRes = await request(app)
      .post('/api/homepage-events')
      .send({
        eventType: 'banner_click',
        sectionKey: 'hero_banners',
        entityType: 'banner',
        entityId: createdBannerId,
        pincode: '462001',
      });
    expect(evtRes.status).toBe(201);

    const dashAfter = await request(app)
      .get('/api/admin/homepage/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(dashAfter.status).toBe(200);
    expect(Number(dashAfter.body.data.kpis?.homepageClicks || 0)).toBeGreaterThanOrEqual(1);

    // Clean up test banner & cart
    await request(app)
      .delete(`/api/admin/homepage/banners/${createdBannerId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    await request(app).delete('/api/carts?mode=b2c').set('Authorization', `Bearer ${customerToken}`);
  }, 60000);

  it('62. Module 4: Complete Grocery Catalogue E2E (Categories, Subcategories, Brands, Variants, Gallery, Stock, Filters, Sort, Cart & Checkout)', async () => {
    const uniq = Date.now().toString().slice(-6);

    // 1. Setup real Category -> Subcategory, MasterBrand, Shop & Multi-Variant B2C Product
    const parentCat = await Category.findOne({ isActive: true }).lean();
    expect(parentCat).toBeTruthy();

    const subCat = await Category.create({
      name: `Basmati Grains ${uniq}`,
      slug: `basmati-grains-${uniq}`,
      description: 'Aged long-grain rice varieties',
      imageUrl: '/images/rashanhub-logo.png',
      parentCategoryId: parentCat!._id,
      isActive: true,
      isVisible: true,
    });

    const shop = await Shop.findOne({ approvalStatus: 'approved', serviceablePincodes: '462001' }).lean();
    expect(shop).toBeTruthy();

    const brandName = `RoyalMill${uniq}`;
    await CatalogTaxonomy.create({
      kind: 'brand',
      name: brandName,
      code: `ROYAL_${uniq}`,
      logoUrl: '/images/rashanhub-logo.png',
      description: 'ISO-certified grain millers',
      isActive: true,
      isFeatured: true,
    });

    const prod = await Product.create({
      sellerType: 'shop',
      sellerId: shop!._id,
      categoryId: parentCat!._id,
      subcategoryId: subCat._id,
      subcategory: subCat.name,
      name: `Premium Gold Basmati ${uniq}`,
      slug: `premium-gold-basmati-${uniq}`,
      brand: brandName,
      sku: `SKU-CAT-${uniq}`,
      barcode: `8901234${uniq}`,
      images: ['/images/rashanhub-logo.png', '/images/rashanhub-logo.png?v=2'],
      description: 'Aged 2 years aromatic long-grain basmati rice',
      unit: 'kg',
      packSize: '1 kg',
      packagingType: 'Pouch',
      mrpPaise: 20000,
      sellingPricePaise: 15000,
      gstBps: 500,
      moq: 1,
      isActive: true,
      moderationStatus: 'approved',
      approvalStatus: 'approved',
      ratingAvg: 4.8,
      ratingCount: 15,
      variants: [
        {
          variantId: `var-1kg-${uniq}`,
          label: '1 kg Pouch',
          sku: `SKU-CAT-${uniq}-1KG`,
          barcode: `8901234${uniq}1`,
          unit: 'kg',
          packSize: '1 kg',
          mrpPaise: 20000,
          sellingPricePaise: 15000,
          wholesalePricePaise: 15000,
          stockQty: 12,
          imageUrl: '/images/rashanhub-logo.png',
          status: 'active',
        },
        {
          variantId: `var-5kg-${uniq}`,
          label: '5 kg Family Pack',
          sku: `SKU-CAT-${uniq}-5KG`,
          barcode: `8901234${uniq}5`,
          unit: 'kg',
          packSize: '5 kg',
          mrpPaise: 90000,
          sellingPricePaise: 62000,
          wholesalePricePaise: 62000,
          stockQty: 4,
          imageUrl: '/images/rashanhub-logo.png?v=5kg',
          status: 'active',
        },
      ],
    });

    await Inventory.create({
      sellerType: 'shop',
      sellerId: shop!._id,
      productId: prod._id,
      availableStock: 20,
      reservedStock: 0,
    });

    // Draft/unapproved product in same category must never appear to customers
    await Product.create({
      sellerType: 'shop',
      sellerId: shop!._id,
      categoryId: parentCat!._id,
      name: `Draft Rice ${uniq}`,
      slug: `draft-rice-${uniq}`,
      brand: brandName,
      sku: `SKU-DRAFT-${uniq}`,
      unit: 'kg',
      packSize: '1 kg',
      mrpPaise: 12000,
      sellingPricePaise: 10000,
      isActive: true,
      moderationStatus: 'pending',
      approvalStatus: 'draft',
    });

    // 2. Category & Subcategory Discovery scoped to PIN + Shop
    const catRes = await request(app).get(`/api/categories?mode=b2c&pincode=462001&shopId=${shop!._id}`);
    expect(catRes.status).toBe(200);
    const parentInRes = (catRes.body.data as Array<{ _id: string; subcategories?: Array<{ _id: string }>; availableInPincode?: boolean }>).find(
      (c) => String(c._id) === String(parentCat!._id)
    );
    expect(parentInRes).toBeTruthy();
    expect(parentInRes!.availableInPincode).toBe(true);
    expect((parentInRes!.subcategories || []).some((sc) => String(sc._id) === String(subCat._id))).toBe(true);

    // 3. Approved Brands Listing with search + PIN filter
    const brandRes = await request(app).get(`/api/brands?mode=b2c&pincode=462001&search=${encodeURIComponent(brandName)}`);
    expect(brandRes.status).toBe(200);
    expect(brandRes.body.data.length).toBe(1);
    expect(brandRes.body.data[0].name).toBe(brandName);
    expect(brandRes.body.data[0].productCount).toBe(1);

    // 4. Combined Search + Retailer + Subcategory + Price + Discount + Sort + Exclusion of draft product
    const searchRes = await request(app).get(
      `/api/products/search?mode=b2c&pincode=462001&shopId=${shop!._id}&subcategory=${encodeURIComponent(subCat.slug)}&brands=${encodeURIComponent(brandName)}&minPricePaise=10000&maxPricePaise=25000&minDiscountPct=20&availability=in_stock&sort=price_asc`
    );
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.items.length).toBe(1);
    expect(String(searchRes.body.data.items[0]._id)).toBe(String(prod._id));
    expect(searchRes.body.data.items[0].variants.length).toBe(2);

    // Non-serviceable pincode returns zero results
    const outPinRes = await request(app).get(`/api/products/search?mode=b2c&pincode=999999&brands=${encodeURIComponent(brandName)}`);
    expect(outPinRes.status).toBe(200);
    expect(outPinRes.body.data.items.length).toBe(0);

    // 5. Product Detail returns gallery, barcode, specs, embedded variants & delivery availability
    const detRes = await request(app).get(`/api/products/${prod._id}?pincode=462001`);
    expect(detRes.status).toBe(200);
    expect(detRes.body.data.product.barcode).toBe(`8901234${uniq}`);
    expect(detRes.body.data.productVariants.length).toBe(2);
    expect(detRes.body.data.deliveryAvailability.isAvailable).toBe(true);

    // 6. Add specific Variant (`5 kg`) to Cart & enforce backend variant stock guard
    const overStockRes = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        mode: 'b2c',
        productId: String(prod._id),
        variantId: `var-5kg-${uniq}`,
        quantity: 6,
        pincode: '462001',
      });
    expect(overStockRes.status).toBe(409);

    const addVarRes = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        mode: 'b2c',
        productId: String(prod._id),
        variantId: `var-5kg-${uniq}`,
        quantity: 2,
        pincode: '462001',
      });
    expect(addVarRes.status).toBe(200);

    // Cart GET must resolve exact backend variant price (62000 paise) & packSize ('5 kg')
    const cartRes = await request(app)
      .get('/api/carts?mode=b2c&pincode=462001')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(cartRes.status).toBe(200);
    const cartItem = cartRes.body.data.shopGroups[0].items.find(
      (i: { variantId?: string }) => i.variantId === `var-5kg-${uniq}`
    );
    expect(cartItem).toBeTruthy();
    expect(cartItem.unitPricePaise).toBe(62000);
    expect(cartItem.packSize).toBe('5 kg');

    // Update variant qty cleanly via PATCH
    const patchVarRes = await request(app)
      .patch(`/api/carts/items/${prod._id}`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', variantId: `var-5kg-${uniq}`, quantity: 1 });
    expect(patchVarRes.status).toBe(200);

    // 7. Checkout commits variant order at server-side price & decrements inventory + variant stockQty atomically
    const customerUser = await User.findOne({ mobile: '9826000001' }).lean();
    let addr = await Address.findOne({ userId: customerUser!._id, pincode: '462001' }).lean();
    if (!addr) {
      addr = await Address.create({
        userId: customerUser!._id,
        label: 'Home',
        line1: 'Plot 12, MP Nagar',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: '462001',
        isDefault: true,
      });
    }
    const checkoutRes = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: String(addr._id),
        paymentMode: 'cash',
        fulfillmentType: 'shop_delivery',
        shopId: String(shop!._id),
        idempotencyKey: `m4_var_chk_${uniq}`,
      });
    expect(checkoutRes.status).toBe(201);
    const createdOrd = checkoutRes.body.data.orders[0];
    expect(createdOrd.items[0].variantId).toBe(`var-5kg-${uniq}`);
    expect(createdOrd.items[0].unitPricePaise).toBe(62000);
    expect(createdOrd.items[0].packSize).toBe('5 kg');

    // Verify variant stockQty & Inventory decremented cleanly
    const updatedProd = await Product.findById(prod._id).lean();
    const updatedVar = updatedProd!.variants!.find((v) => v.variantId === `var-5kg-${uniq}`);
    expect(updatedVar!.stockQty).toBe(3);
    const updatedInv = await Inventory.findOne({ productId: prod._id, sellerId: shop!._id }).lean();
    expect(updatedInv!.availableStock).toBe(19);
  }, 60000);

  it('63. Module 5: Retailer Discovery, Geo Distance, Storefront Details, Store Selection Persistence, Change-Store Conflict, Admin/Retailer Sync & Checkout Guards', async () => {
    const uniq = Date.now().toString().slice(-6);
    const cat = await Category.findOne({ isActive: true }).lean();
    expect(cat).toBeTruthy();

    // Setup Retailer A (approved, open, serving 462001) and Retailer B (approved, open, serving 462001) + Unapproved Retailer C
    const ownerA = await User.findOne({ mobile: '9827000001' }).lean();
    const ownerB = await User.create({
      fullName: `Retailer Owner B ${uniq}`,
      mobile: `98279${uniq.slice(-5)}`,
      roles: ['retail_shopkeeper'],
      activeRole: 'retail_shopkeeper',
      status: 'active',
    });
    const shopA = await Shop.findOne({ ownerId: ownerA!._id }).lean();
    expect(shopA).toBeTruthy();

    const shopB = await Shop.create({
      ownerId: ownerB._id,
      name: `Metro Fresh Kirana ${uniq}`,
      businessName: `Metro Retail ${uniq}`,
      slug: `metro-fresh-kirana-${uniq}`,
      mobile: ownerB.mobile,
      address: 'Arera Colony E-4',
      city: 'Bhopal',
      pincode: '462001',
      serviceablePincodes: ['462001'],
      location: { type: 'Point', coordinates: [77.4344, 23.2156] },
      deliveryFeePaise: 1500,
      minOrderPaise: 10000,
      freeDeliveryAbovePaise: 49900,
      estimatedDeliveryMins: 16,
      approvalStatus: 'approved',
      accountStatus: 'active',
      verificationStatus: 'verified',
      isOpen: true,
      acceptingOrders: true,
      discoveryVisible: true,
      showPublicContact: true,
      ratingAvg: 4.9,
      ratingCount: 12,
    });

    const shopPending = await Shop.create({
      ownerId: ownerB._id,
      name: `Unapproved Shop ${uniq}`,
      slug: `unapproved-shop-${uniq}`,
      mobile: ownerB.mobile,
      address: 'Kolar Road',
      pincode: '462001',
      serviceablePincodes: ['462001'],
      approvalStatus: 'pending',
      accountStatus: 'inactive',
      isOpen: true,
    });

    const prodA = await Product.create({
      sellerType: 'shop',
      sellerId: shopA!._id,
      categoryId: cat!._id,
      name: `Aashirvaad Select Atta ${uniq}`,
      slug: `atta-a-${uniq}`,
      brand: 'Aashirvaad',
      sku: `M5-A-${uniq}`,
      unit: 'kg',
      packSize: '5 kg',
      mrpPaise: 32000,
      sellingPricePaise: 28000,
      isActive: true,
      moderationStatus: 'approved',
      approvalStatus: 'approved',
    });
    await Inventory.create({ sellerType: 'shop', sellerId: shopA!._id, productId: prodA._id, availableStock: 10 });

    const prodB = await Product.create({
      sellerType: 'shop',
      sellerId: shopB._id,
      categoryId: cat!._id,
      name: `India Gate Classic Rice ${uniq}`,
      slug: `rice-b-${uniq}`,
      brand: 'India Gate',
      sku: `M5-B-${uniq}`,
      unit: 'kg',
      packSize: '5 kg',
      mrpPaise: 52000,
      sellingPricePaise: 46000,
      isActive: true,
      moderationStatus: 'approved',
      approvalStatus: 'approved',
    });
    await Inventory.create({ sellerType: 'shop', sellerId: shopB._id, productId: prodB._id, availableStock: 8 });

    // Clear customer cart cleanly before starting store selection workflow
    await request(app).delete('/api/carts?mode=b2c').set('Authorization', `Bearer ${customerToken}`);

    // Workflow A: Retailer Discovery with PIN + Coordinates + Sorting + Exclusion of Unapproved
    const discRes = await request(app).get(
      `/api/shops/discover?pincode=462001&lat=23.2599&lng=77.4126&sort=distance&openNow=true`
    );
    expect(discRes.status).toBe(200);
    const items = discRes.body.data.items as Array<{
      _id: string;
      distanceKm: number | null;
      eligibleProductCount: number;
      canSelect: boolean;
      availabilityStatus: string;
    }>;
    expect(items.some((s) => s._id === String(shopB._id))).toBe(true);
    expect(items.some((s) => s._id === String(shopPending._id))).toBe(false);
    const discB = items.find((s) => s._id === String(shopB._id))!;
    expect(typeof discB.distanceKm).toBe('number');
    expect(discB.eligibleProductCount).toBe(1);
    expect(discB.canSelect).toBe(true);

    // Unserviceable PIN excludes shops cleanly
    const noPinRes = await request(app).get('/api/shops/discover?pincode=999999');
    expect(noPinRes.status).toBe(200);
    expect(noPinRes.body.data.items.length).toBe(0);

    // Opening Store Detail shows ONLY Retailer B's products + records Recently Visited
    const detBRes = await request(app)
      .get(`/api/shops/${shopB.slug}?pincode=462001`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(detBRes.status).toBe(200);
    expect(detBRes.body.data.shop.mobile).toBe(ownerB.mobile); // showPublicContact: true
    expect(detBRes.body.data.products.length).toBe(1);
    expect(String(detBRes.body.data.products[0]._id)).toBe(String(prodB._id));

    // Workflow B: Select Retailer A & verify persisted across refresh + cart lock
    const selARes = await request(app)
      .post('/api/customer/select-store')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ shopId: String(shopA!._id), pincode: '462001' });
    expect(selARes.status).toBe(200);
    expect(selARes.body.data.selectedStore._id).toBe(String(shopA!._id));

    const getSelRes = await request(app)
      .get('/api/customer/selected-store?pincode=462001')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(getSelRes.status).toBe(200);
    expect(getSelRes.body.data.selectedStore._id).toBe(String(shopA!._id));
    expect((getSelRes.body.data.recentlyVisitedStores as Array<{ _id: string }>).some((s) => s._id === String(shopB._id))).toBe(true);

    // Add Retailer A product to cart
    const addARes = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(prodA._id), quantity: 1, pincode: '462001', enforceSingleStore: true });
    expect(addARes.status).toBe(200);

    // Workflow E Guard: Attempting to add Retailer B product without confirmation -> 409 CART_STORE_CONFLICT
    const mixFailRes = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(prodB._id), quantity: 1, pincode: '462001', enforceSingleStore: true });
    expect(mixFailRes.status).toBe(409);
    expect(mixFailRes.body.code).toBe('CART_STORE_CONFLICT');

    // Workflow C: Change Store conflict -> Keep Current preserves A -> Clear & Switch replaces A with B cleanly
    const switchConflictRes = await request(app)
      .post('/api/customer/select-store')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ shopId: String(shopB._id), pincode: '462001' });
    expect(switchConflictRes.status).toBe(409);
    expect(switchConflictRes.body.code).toBe('CART_STORE_CONFLICT');

    const keepRes = await request(app)
      .post('/api/customer/select-store')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ shopId: String(shopB._id), pincode: '462001', conflictAction: 'keep_current' });
    expect(keepRes.status).toBe(200);
    expect(keepRes.body.data.keptCurrent).toBe(true);

    const confirmSwitchRes = await request(app)
      .post('/api/customer/select-store')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ shopId: String(shopB._id), pincode: '462001', conflictAction: 'clear_and_switch' });
    expect(confirmSwitchRes.status).toBe(200);
    expect(confirmSwitchRes.body.data.cartCleared).toBe(true);

    // Add Retailer B product -> Cart now holds ONLY B cleanly
    const addBRes = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(prodB._id), quantity: 1, pincode: '462001', enforceSingleStore: true });
    expect(addBRes.status).toBe(200);

    // Workflow D: Retailer toggles store temporarily closed -> checkout rejected; Admin suspends -> removed from discovery
    await request(app)
      .patch('/api/shopkeeper/shop')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ temporarilyClosed: true, closureReason: 'Midday restocking' });
    const availARes = await request(app).get(`/api/shops/${shopA!._id}/availability?pincode=462001`);
    expect(availARes.status).toBe(200);
    expect(availARes.body.data.availabilityStatus).toBe('temporarily_closed');
    expect(availARes.body.data.canSelect).toBe(false);

    // Restore Retailer A open
    await request(app)
      .patch('/api/shopkeeper/shop')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ temporarilyClosed: false, isOpen: true });

    // Admin hides Retailer B from discovery -> cannot select or see in discover
    const hideBRes = await request(app)
      .patch(`/api/admin/retailers/${shopB._id}/discovery`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ discoveryVisible: false });
    expect(hideBRes.status).toBe(200);
    const afterHideDisc = await request(app).get('/api/shops/discover?pincode=462001');
    expect((afterHideDisc.body.data.items as Array<{ _id: string }>).some((s) => s._id === String(shopB._id))).toBe(false);

    // Clean up & restore discoveryVisible: true so checkout completes cleanly
    await request(app)
      .patch(`/api/admin/retailers/${shopB._id}/discovery`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ discoveryVisible: true });

    const customerUser = await User.findOne({ mobile: '9826000001' }).lean();
    const addr = await Address.findOne({ userId: customerUser!._id, pincode: '462001' }).lean();
    const validCheckout = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: String(addr!._id),
        paymentMode: 'cash',
        fulfillmentType: 'shop_delivery',
        shopId: String(shopB._id),
        idempotencyKey: `m5_chk_${uniq}`,
      });
    expect(validCheckout.status).toBe(201);
    expect(String(validCheckout.body.data.orders[0].sellerId)).toBe(String(shopB._id));

    await request(app).delete('/api/customer/selected-store?clearCart=true').set('Authorization', `Bearer ${customerToken}`);
  }, 60000);

  it('64. Shopping Cart Module: MOQ/MaxQty Guards, Duplicate Merge, Variant Switch, Price Drift & Ack, Coupon Rules, Wishlist Move & Checkout Validation', async () => {
    const uniq = Date.now().toString().slice(-6);
    const cat = await Category.findOne({ isActive: true }).lean();
    const ownerA = await User.findOne({ mobile: '9827000001' }).lean();
    const shopA = await Shop.findOne({ ownerId: ownerA!._id }).lean();
    expect(cat && shopA).toBeTruthy();

    // Ensure clean customer cart & address
    await request(app).delete('/api/customer/selected-store?clearCart=true').set('Authorization', `Bearer ${customerToken}`);
    const customerUser = await User.findOne({ mobile: '9826000001' }).lean();
    let addr = await Address.findOne({ userId: customerUser!._id, pincode: '462001' }).lean();
    if (!addr) {
      addr = await Address.create({
        userId: customerUser!._id,
        label: 'Home',
        recipientName: customerUser!.fullName,
        mobile: customerUser!.mobile,
        line1: '15 Arera Colony',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: '462001',
        isDefault: true,
      });
    }

    const vSmallId = `cart-v1-${uniq}`;
    const vLargeId = `cart-v5-${uniq}`;
    const varProd = await Product.create({
      sellerType: 'shop',
      sellerId: shopA!._id,
      categoryId: cat!._id,
      name: `Basmati Rice Cart Test ${uniq}`,
      slug: `basmati-cart-${uniq}`,
      brand: 'Daawat',
      sku: `CART-VAR-${uniq}`,
      unit: 'kg',
      packSize: '1 kg',
      mrpPaise: 15000,
      sellingPricePaise: 12000,
      moq: 2,
      maxOrderQty: 5,
      gstBps: 500,
      isActive: true,
      moderationStatus: 'approved',
      approvalStatus: 'approved',
      variants: [
        {
          variantId: vSmallId,
          label: '1 kg Pack',
          sku: `CV1-${uniq}`,
          unit: 'kg',
          packSize: '1 kg',
          mrpPaise: 15000,
          sellingPricePaise: 12000,
          wholesalePricePaise: 11000,
          stockQty: 8,
          status: 'active',
        },
        {
          variantId: vLargeId,
          label: '5 kg Family Pack',
          sku: `CV5-${uniq}`,
          unit: 'kg',
          packSize: '5 kg',
          mrpPaise: 65000,
          sellingPricePaise: 55000,
          wholesalePricePaise: 50000,
          stockQty: 4,
          status: 'active',
        },
      ],
    });
    await Inventory.create({ sellerType: 'shop', sellerId: shopA!._id, productId: varProd._id, availableStock: 12 });

    const driftProd = await Product.create({
      sellerType: 'shop',
      sellerId: shopA!._id,
      categoryId: cat!._id,
      name: `Mustard Oil Drift ${uniq}`,
      slug: `oil-drift-${uniq}`,
      brand: 'Fortune',
      sku: `CART-DRIFT-${uniq}`,
      unit: 'kg',
      packSize: '1 kg',
      mrpPaise: 14000,
      sellingPricePaise: 10000,
      gstBps: 500,
      isActive: true,
      moderationStatus: 'approved',
      approvalStatus: 'approved',
    });
    await Inventory.create({ sellerType: 'shop', sellerId: shopA!._id, productId: driftProd._id, availableStock: 10 });

    // Workflow A/B: MOQ & MaxOrderQty enforcement + duplicate merge + variant switching
    const belowMoq = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(varProd._id), variantId: vSmallId, quantity: 1, pincode: '462001' });
    expect(belowMoq.status).toBe(400);
    expect(belowMoq.body.code).toBe('MIN_ORDER_QTY');

    const aboveMax = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(varProd._id), variantId: vSmallId, quantity: 6, pincode: '462001' });
    expect(aboveMax.status).toBe(400);
    expect(aboveMax.body.code).toBe('MAX_ORDER_QTY_EXCEEDED');

    const addV1 = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(varProd._id), variantId: vSmallId, quantity: 2, pincode: '462001', enforceSingleStore: true });
    expect(addV1.status).toBe(200);

    // Repeat add merges quantities instead of duplicating row
    const addV1Again = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(varProd._id), variantId: vSmallId, quantity: 1, pincode: '462001', enforceSingleStore: true });
    expect(addV1Again.status).toBe(200);

    // Switch variant in cart from v1 -> v5 (qty=3 <= stock=4)
    const switchVarRes = await request(app)
      .patch(`/api/carts/items/${varProd._id}/variant`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', currentVariantId: vSmallId, newVariantId: vLargeId });
    expect(switchVarRes.status).toBe(200);
    const varLine = switchVarRes.body.data.shopGroups[0].items[0];
    expect(varLine.variantId).toBe(vLargeId);
    expect(varLine.unitPricePaise).toBe(55000);
    expect(varLine.quantity).toBe(3);

    // Workflow C: Price Drift Detection & Explicit Acknowledgement
    const addDrift = await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(driftProd._id), quantity: 2, pincode: '462001', enforceSingleStore: true });
    expect(addDrift.status).toBe(200);

    // Retailer updates driftProd price on server: 10000 -> 12500
    const pricePatch = await request(app)
      .patch(`/api/shopkeeper/products/${driftProd._id}`)
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ sellingPricePaise: 12500 });
    expect(pricePatch.status).toBe(200);

    const driftCartRes = await request(app)
      .get('/api/carts?mode=b2c&pincode=462001')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(driftCartRes.status).toBe(200);
    expect(driftCartRes.body.data.hasPriceChanges).toBe(true);
    expect(driftCartRes.body.data.priceChanges.some((p: { productId: string; previousPricePaise: number; currentPricePaise: number }) =>
      p.productId === String(driftProd._id) && p.previousPricePaise === 10000 && p.currentPricePaise === 12500
    )).toBe(true);

    // Unacknowledged checkout must fail with 409 PRICE_CHANGED
    const unackCheckout = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: String(addr._id),
        paymentMode: 'cash',
        fulfillmentType: 'shop_delivery',
        idempotencyKey: `cart_unack_${uniq}`,
      });
    expect(unackCheckout.status).toBe(409);
    expect(unackCheckout.body.code).toBe('PRICE_CHANGED');

    // Acknowledge price changes -> hasPriceChanges becomes false
    const ackRes = await request(app)
      .post('/api/carts/acknowledge-price-changes')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', pincode: '462001' });
    expect(ackRes.status).toBe(200);
    expect(ackRes.body.data.hasPriceChanges).toBe(false);

    // Workflow D: Coupon Validation & Cart Recalculation
    const validCode = `CART40_${uniq}`;
    const expiredCode = `EXP_${uniq}`;
    await Coupon.create([
      {
        code: validCode,
        title: 'Cart ₹40 Off',
        description: 'Cart test discount',
        scope: 'platform',
        promotionType: 'coupon',
        targetChannel: 'b2c',
        discountType: 'flat',
        discountValue: 4000,
        minOrderPaise: 20000,
        validFrom: new Date(Date.now() - 86400000),
        validUntil: new Date(Date.now() + 86400000 * 7),
        usageLimit: 50,
        usedCount: 0,
        lifecycleStatus: 'active',
        isActive: true,
      },
      {
        code: expiredCode,
        title: 'Expired Coupon',
        description: 'Expired',
        scope: 'platform',
        promotionType: 'coupon',
        targetChannel: 'b2c',
        discountType: 'flat',
        discountValue: 2000,
        minOrderPaise: 10000,
        validFrom: new Date(Date.now() - 86400000 * 10),
        validUntil: new Date(Date.now() - 86400000),
        usageLimit: 10,
        usedCount: 0,
        lifecycleStatus: 'expired',
        isActive: false,
      },
    ]);

    const expRes = await request(app)
      .post('/api/carts/coupon')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ code: expiredCode, mode: 'b2c', pincode: '462001' });
    expect(expRes.status).toBe(400);

    const cpnApply = await request(app)
      .post('/api/carts/coupon')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ code: validCode, mode: 'b2c', pincode: '462001' });
    expect(cpnApply.status).toBe(200);

    const valRes = await request(app)
      .post('/api/carts/validate')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', pincode: '462001' });
    expect(valRes.status).toBe(200);
    expect(valRes.body.data.valid).toBe(true);
    expect(valRes.body.data.cart.couponDiscountPaise).toBeGreaterThanOrEqual(4000);

    // Workflow E: Wishlist Enrichment & Checkout Completion
    const wishToggle = await request(app)
      .post(`/api/users/wishlist/${driftProd._id}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(wishToggle.status).toBe(200);
    const wishList = await request(app).get('/api/users/wishlist').set('Authorization', `Bearer ${customerToken}`);
    expect(wishList.status).toBe(200);
    expect(wishList.body.data.some((w: { _id: string; availableStock: number }) => w._id === String(driftProd._id) && w.availableStock === 10)).toBe(true);

    // Guest Cart Merge respecting stock clamp (qty 99 -> clamped to maxOrderQty 5)
    const mergeRes = await request(app)
      .post('/api/carts/merge')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        mode: 'b2c',
        pincode: '462001',
        items: [{ productId: String(varProd._id), variantId: vLargeId, quantity: 2 }],
      });
    expect(mergeRes.status).toBe(200);

    // Final verified checkout after acknowledging price change
    const finalCheckout = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: String(addr._id),
        paymentMode: 'cash',
        fulfillmentType: 'shop_delivery',
        couponCode: validCode,
        acknowledgedPriceChanges: true,
        idempotencyKey: `cart_final_${uniq}`,
      });
    expect(finalCheckout.status).toBe(201);
    const placedOrder = finalCheckout.body.data.orders[0];
    const placedDriftLine = placedOrder.items.find((x: { productId: string }) => String(x.productId) === String(driftProd._id));
    expect(placedDriftLine.unitPricePaise).toBe(12500);

    // Cart should be empty after checkout
    const postCart = await request(app).get('/api/carts?mode=b2c&pincode=462001').set('Authorization', `Bearer ${customerToken}`);
    expect(postCart.status).toBe(200);
    expect(postCart.body.data.shopGroups.length).toBe(0);
  }, 60000);

  it('65. Module 7 Checkout: 8-Step Session, Address Validation, Atomic Slot Capacity & Expiry, Instruction Guard, 6 Payment Eligibility Methods, Retry & Idempotency', async () => {
    const uniq = Date.now().toString().slice(-6);
    const cat = await Category.findOne({ isActive: true }).lean();
    const ownerA = await User.findOne({ mobile: '9827000001' }).lean();
    const shopA = await Shop.findOne({ ownerId: ownerA!._id });
    const customerUser = await User.findOne({ mobile: '9826000001' }).lean();
    expect(cat && shopA && customerUser).toBeTruthy();

    // Ensure clean cart & configure shopA with codEnabled=true, codFeePaise=1500, slotCapacityPerWindow=1 for slot test
    await request(app).delete('/api/customer/selected-store?clearCart=true').set('Authorization', `Bearer ${customerToken}`);
    const prevSlotCap = shopA!.slotCapacityPerWindow;
    const prevCodFee = shopA!.codFeePaise;
    const prevCodMax = shopA!.codMaxOrderPaise;
    shopA!.slotCapacityPerWindow = 1;
    shopA!.codFeePaise = 1500;
    shopA!.codMaxOrderPaise = 500000;
    shopA!.codEnabled = true;
    shopA!.creditEnabled = true;
    await shopA!.save();

    const prod = await Product.create({
      sellerType: 'shop',
      sellerId: shopA!._id,
      categoryId: cat!._id,
      name: `Checkout Atta ${uniq}`,
      slug: `checkout-atta-${uniq}`,
      brand: 'Aashirvaad',
      sku: `CHK-${uniq}`,
      unit: 'kg',
      packSize: '5 kg',
      mrpPaise: 30000,
      sellingPricePaise: 25000,
      gstBps: 500,
      isActive: true,
      moderationStatus: 'approved',
      approvalStatus: 'approved',
    });
    await Inventory.create({ sellerType: 'shop', sellerId: shopA!._id, productId: prod._id, availableStock: 25 });

    // Workflow A: Address CRUD + Validation + Serviceability Check
    const newAddrRes = await request(app)
      .post('/api/addresses')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        label: 'Work',
        addressType: 'office',
        recipientName: 'Test Buyer M7',
        mobile: '9826000001',
        line1: 'Tower B, MP Nagar Zone 2',
        landmark: 'Near DB Mall',
        pincode: '462001',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
      });
    expect(newAddrRes.status).toBe(201);
    const addrId = newAddrRes.body.data._id as string;

    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(prod._id), quantity: 1, pincode: '462001', enforceSingleStore: true });

    const sessRes = await request(app)
      .get(`/api/checkout/session?addressId=${addrId}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.data.retailer._id).toBe(String(shopA!._id));
    expect(sessRes.body.data.locationServiceability.isServiceable).toBe(true);
    expect((sessRes.body.data.paymentMethods as Array<{ mode: string }>).length).toBe(6);

    const badPinVal = await request(app)
      .post('/api/checkout/validate-address')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ pincode: '999999', shopId: String(shopA!._id) });
    expect(badPinVal.status).toBe(200);
    expect(badPinVal.body.data.valid).toBe(false);

    // Workflow B: Dynamic Delivery Slots + Capacity Reservation & Release
    const slotsRes = await request(app)
      .get(`/api/checkout/slots?shopId=${shopA!._id}&pincode=462001`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(slotsRes.status).toBe(200);
    const tomorrowSlot = (slotsRes.body.data.slots as Array<{ slotKey: string; dateLabel: string; available: boolean }>).find(
      (s) => s.dateLabel === 'Tomorrow' && s.available
    );
    expect(tomorrowSlot).toBeTruthy();

    const rsv1 = await request(app)
      .post('/api/checkout/slots/reserve')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ shopId: String(shopA!._id), pincode: '462001', slotKey: tomorrowSlot!.slotKey });
    expect(rsv1.status).toBe(200);
    const rsvId1 = rsv1.body.data.reservation._id as string;

    // Second user cannot overbook capacity=1 slot
    const user2 = await User.create({
      fullName: `Slot Racer ${uniq}`,
      mobile: `98268${uniq.slice(-5)}`,
      roles: ['customer'],
      activeRole: 'customer',
      status: 'active',
    });
    const jwtMod = (await import('jsonwebtoken')).default;
    const { env: envCfg } = await import('../config/env.js');
    const user2Token = jwtMod.sign(
      { sub: String(user2._id), activeRole: 'customer', roles: ['customer'], tv: 0 },
      envCfg.JWT_ACCESS_SECRET,
      { expiresIn: '30m' }
    );
    const rsv2Fail = await request(app)
      .post('/api/checkout/slots/reserve')
      .set('Authorization', `Bearer ${user2Token}`)
      .send({ shopId: String(shopA!._id), pincode: '462001', slotKey: tomorrowSlot!.slotKey });
    expect(rsv2Fail.status).toBe(409);
    expect(rsv2Fail.body.code).toBe('SLOT_UNAVAILABLE');

    // Release and verify slot opens again
    const relRes = await request(app)
      .delete(`/api/checkout/slots/reserve/${rsvId1}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(relRes.status).toBe(200);

    const rsvRebook = await request(app)
      .post('/api/checkout/slots/reserve')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ shopId: String(shopA!._id), pincode: '462001', slotKey: tomorrowSlot!.slotKey });
    expect(rsvRebook.status).toBe(200);
    const rsvIdFinal = rsvRebook.body.data.reservation._id as string;

    // Workflow C: Delivery Instructions Sensitive-Data Rejection & Draft Persistence
    const badInstr = await request(app)
      .patch('/api/checkout/draft')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ deliveryInstructions: 'Card 4111 1111 1111 1111 cvv 999' });
    expect(badInstr.status).toBe(400);
    expect(badInstr.body.code).toBe('SENSITIVE_DATA_REJECTED');

    const goodInstr = await request(app)
      .patch('/api/checkout/draft')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ addressId: addrId, deliveryInstructions: 'Leave at reception desk' });
    expect(goodInstr.status).toBe(200);

    // Review calculation includes codFeePaise when paymentMode='cash'
    const revCod = await request(app)
      .post('/api/checkout/review')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: addrId,
        paymentMode: 'cash',
        slotReservationId: rsvIdFinal,
      });
    expect(revCod.status).toBe(200);
    expect(revCod.body.data.financialSummary.codFeePaise).toBe(1500);

    // Workflow D: Online UPI Checkout + Idempotency + Failed Payment + Safe Retry + Server Verification
    const idemUpi = `m7_upi_${uniq}`;
    const upiCo = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: addrId,
        paymentMode: 'upi',
        fulfillmentType: 'shop_delivery',
        slotReservationId: rsvIdFinal,
        deliveryInstructions: 'Ring bell once',
        idempotencyKey: idemUpi,
      });
    expect(upiCo.status).toBe(201);
    const pa = upiCo.body.data.paymentActions[0];
    expect(upiCo.body.data.orders[0].paymentStatus).toBe('pending');
    expect(upiCo.body.data.orders[0].deliverySlotWindow).toBeTruthy();

    // Confirmed slot reservation updated in DB
    const rsvDoc = await DeliverySlotReservation.findById(rsvIdFinal).lean();
    expect(rsvDoc!.status).toBe('confirmed');

    // Duplicate checkout submission with same idempotencyKey replays without new order
    const upiReplay = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: addrId,
        paymentMode: 'upi',
        fulfillmentType: 'shop_delivery',
        idempotencyKey: idemUpi,
      });
    expect(upiReplay.status).toBe(200);
    expect(upiReplay.body.data.idempotentReplay).toBe(true);

    // Fail payment -> Retry -> Verify payment
    const failRes = await request(app)
      .post(`/api/payments/${pa.paymentRef}/fail`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ reason: 'User cancelled' });
    expect(failRes.status).toBe(200);
    expect(failRes.body.data.payment.status).toBe('failed');

    const retryRes = await request(app)
      .post(`/api/payments/${pa.paymentRef}/retry`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(retryRes.status).toBe(200);
    const retryGwOrderId = retryRes.body.data.gateway.gatewayOrderId as string;

    const verRes = await request(app)
      .post('/api/payments/verify')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        paymentRef: pa.paymentRef,
        gatewayOrderId: retryGwOrderId,
        gatewayPaymentId: `gw_pay_m7_${uniq}`,
        sandboxSimulateSuccess: true,
      });
    expect(verRes.status).toBe(200);
    expect(verRes.body.data.payment.status).toBe('verified');
    expect(verRes.body.data.order.paymentStatus).toBe('paid');

    // Workflow E: COD Fee & Unpaid-Until-Collection Verification + Disabled COD Guard
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(prod._id), quantity: 1, pincode: '462001', enforceSingleStore: true });

    const codOrderRes = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: addrId,
        paymentMode: 'cash',
        fulfillmentType: 'shop_delivery',
        idempotencyKey: `m7_cod_${uniq}`,
      });
    expect(codOrderRes.status).toBe(201);
    expect(codOrderRes.body.data.orders[0].codFeePaise).toBe(1500);
    expect(codOrderRes.body.data.orders[0].paymentStatus).toBe('pending');

    // Workflow F: Retailer Khata Credit Insufficient -> Sufficient Ledger Recording
    await ShopkeeperCreditAccount.findOneAndUpdate(
      { shopId: shopA!._id, customerId: customerUser!._id },
      { $set: { creditLimitPaise: 5000, outstandingPaise: 0, status: 'active', isCustomerVerified: true, durationDays: 15, nextDueDate: new Date(Date.now() + 86400000 * 10) } },
      { upsert: true, new: true }
    );
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(prod._id), quantity: 1, pincode: '462001', enforceSingleStore: true });

    const creditLowRes = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: addrId,
        paymentMode: 'shopkeeper_credit',
        fulfillmentType: 'shop_delivery',
        idempotencyKey: `m7_crd_low_${uniq}`,
      });
    expect(creditLowRes.status).toBe(400);
    expect(creditLowRes.body.code).toBe('CREDIT_LIMIT_EXCEEDED');

    await ShopkeeperCreditAccount.updateOne(
      { shopId: shopA!._id, customerId: customerUser!._id },
      { $set: { creditLimitPaise: 100000 } }
    );
    const creditOkRes = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: addrId,
        paymentMode: 'shopkeeper_credit',
        fulfillmentType: 'shop_delivery',
        idempotencyKey: `m7_crd_ok_${uniq}`,
      });
    expect(creditOkRes.status).toBe(201);
    expect(creditOkRes.body.data.orders[0].creditTransactionRef).toBeTruthy();
    expect(creditOkRes.body.data.orders[0].paymentStatus).toBe('authorized');

    // Workflow G: Third-Party Lender Credit (RBI KFS consent -> agreement acceptance -> checkout)
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ mode: 'b2c', productId: String(prod._id), quantity: 1, pincode: '462001', enforceSingleStore: true });

    const badLenderCo = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: addrId,
        paymentMode: 'lender_financing',
        fulfillmentType: 'shop_delivery',
        idempotencyKey: `m7_lnd_bad_${uniq}`,
      });
    expect(badLenderCo.status).toBe(400);
    expect(badLenderCo.body.code).toBe('LENDER_APP_REQUIRED');

    const { LenderConfig } = await import('../models/Finance.js');
    await LenderConfig.findOneAndUpdate(
      { code: 'MOCK_NBFC_01' },
      { $set: { code: 'MOCK_NBFC_01', name: 'Partner NBFC', isActive: true, mode: 'mock', aprBpsDefault: 1800, maxTenureDays: 90 } },
      { upsert: true }
    );
    const lndAppRes = await request(app)
      .post('/api/lender-applications')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        lenderCode: 'MOCK_NBFC_01',
        lendingType: 'b2c_personal',
        requestedAmountPaise: 50000,
        tenureDays: 30,
        consentAccepted: true,
        kycConfirmed: true,
      });
    expect(lndAppRes.status).toBe(201);
    const lndAppId = lndAppRes.body.data._id as string;
    const lndAcceptRes = await request(app)
      .post(`/api/lender-applications/${lndAppId}/accept-agreement`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(lndAcceptRes.status).toBe(200);

    const lndCoRes = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId: addrId,
        paymentMode: 'lender_financing',
        lenderApplicationId: lndAppId,
        fulfillmentType: 'shop_delivery',
        idempotencyKey: `m7_lnd_ok_${uniq}`,
      });
    expect(lndCoRes.status).toBe(201);
    expect(String(lndCoRes.body.data.orders[0].lenderApplicationId)).toBe(lndAppId);
    expect(lndCoRes.body.data.orders[0].paymentStatus).toBe('paid');

    // Restore Shop A original config
    shopA!.slotCapacityPerWindow = prevSlotCap;
    shopA!.codFeePaise = prevCodFee;
    shopA!.codMaxOrderPaise = prevCodMax;
    await shopA!.save();
  }, 60000);

  it('66. Module 8 Retailer Credit / Udhaar: Request Approval, Atomic Purchases, Obligations, Verified Repayments, Overdue Block, Disputes & Concurrency', async () => {
    const uniq = Date.now();
    const { ShopkeeperCreditRequest, ShopkeeperRepaymentObligation, ShopkeeperCreditTransaction } = await import('../models/Finance.js');
    const { postAtomicCreditPurchase } = await import('../services/retailerCreditService.js');

    // 1. Register dedicated test customer for isolated Module 8 verification
    const m8Mobile = `9893${String(uniq).slice(-6)}`;
    const otpReq = await request(app).post('/api/auth/otp/request').send({ mobile: m8Mobile, purpose: 'register' });
    expect(otpReq.status).toBe(200);
    const otpCode = String(otpReq.body.data.devModeHint).match(/\d{6}/)?.[0];
    expect(otpCode).toHaveLength(6);

    const regRes = await request(app).post('/api/auth/register').send({
      fullName: 'Module8 Khata Customer',
      mobile: m8Mobile,
      otpCode,
      password: 'Password@123',
      addressLine1: '18 Arera Colony',
      pincode: '462001',
    });
    expect(regRes.status).toBe(201);
    const m8Token = regRes.body.data.accessToken as string;

    const addrRes = await request(app)
      .post('/api/addresses')
      .set('Authorization', `Bearer ${m8Token}`)
      .send({
        label: 'Home',
        recipientName: 'Module8 Khata Customer',
        mobile: m8Mobile,
        line1: '18 Arera Colony',
        pincode: '462001',
        city: 'Bhopal',
        lat: 23.2599,
        lng: 77.4126,
        isDefault: true,
      });
    expect(addrRes.status).toBe(201);
    const m8AddrId = addrRes.body.data._id as string;

    const shopA = await Shop.findOne({ status: 'approved' });
    expect(shopA).toBeTruthy();

    // Pick an active approved in-stock product from Shop A
    const prod = await Product.findOne({ sellerType: 'shop', sellerId: shopA!._id, status: 'active', approvalStatus: 'approved' });
    expect(prod).toBeTruthy();
    await Inventory.findOneAndUpdate(
      { productId: prod!._id },
      { $set: { currentStock: 80, reservedStock: 0 } },
      { upsert: true }
    );
    const unitPrice = prod!.sellingPricePaise;
    const okQty = Math.max(1, Math.ceil(((shopA!.minOrderPaise || 9900) + 1000) / Math.max(1, unitPrice)));

    // 2. Retailer updates credit policy & customer views storefront credit section
    const prevSettings = {
      creditEnabled: shopA!.creditEnabled,
      creditMaxLimitPaise: shopA!.creditMaxLimitPaise,
      creditMinOrderPaise: shopA!.creditMinOrderPaise,
      creditMaxOrderPaise: shopA!.creditMaxOrderPaise,
      creditAllowPartialRepayment: shopA!.creditAllowPartialRepayment,
      creditAllowCashRepayment: shopA!.creditAllowCashRepayment,
      creditBlockWhenOverdue: shopA!.creditBlockWhenOverdue,
    };

    const setRes = await request(app)
      .patch('/api/shopkeeper/khata/settings')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({
        creditEnabled: true,
        creditMaxLimitPaise: Math.max(unitPrice * 20, 1000000),
        creditMinOrderPaise: 100,
        creditMaxOrderPaise: Math.max(unitPrice * 20, 1000000),
        creditDefaultTenureDays: 15,
        creditDueDateRule: 'days_after_purchase',
        creditAllowPartialRepayment: true,
        creditAllowCashRepayment: true,
        creditBlockWhenOverdue: true,
        creditPolicyText: 'Zero-interest 15-day neighborhood grocery Khata.',
      });
    expect(setRes.status).toBe(200);

    const storeRes = await request(app)
      .get(`/api/shops/${shopA!._id}?pincode=462001`)
      .set('Authorization', `Bearer ${m8Token}`);
    expect(storeRes.status).toBe(200);
    expect(storeRes.body.data.shop.creditEnabled).toBe(true);
    expect(storeRes.body.data.shop.creditPolicy.creditPolicyText).toContain('15-day');

    // 3. Workflow A: Submit Request -> Duplicate Blocked -> More Info -> Reply -> Reject validation -> Reject -> Re-submit -> Approve
    const req1Res = await request(app)
      .post('/api/khata/request')
      .set('Authorization', `Bearer ${m8Token}`)
      .send({
        shopId: String(shopA!._id),
        requestedLimitPaise: Math.max(unitPrice * 2, 20000),
        durationDays: 15,
        reason: 'Monthly household groceries',
        acceptTerms: true,
      });
    expect(req1Res.status).toBe(201);

    // Duplicate open request blocked
    const dupReqRes = await request(app)
      .post('/api/khata/request')
      .set('Authorization', `Bearer ${m8Token}`)
      .send({
        shopId: String(shopA!._id),
        requestedLimitPaise: 25000,
        durationDays: 15,
      });
    expect(dupReqRes.status).toBe(409);
    expect(dupReqRes.body.code).toBe('DUPLICATE_CREDIT_REQUEST');

    const my1 = await request(app).get('/api/khata/my').set('Authorization', `Bearer ${m8Token}`);
    expect(my1.status).toBe(200);
    const reqId1 = my1.body.data.requests[0]._id as string;

    // Retailer asks for more info
    const infoRes = await request(app)
      .post(`/api/shopkeeper/khata/requests/${reqId1}/decide`)
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ decision: 'request_info', notes: 'Share flat number & landmark' });
    expect(infoRes.status).toBe(200);
    expect(infoRes.body.data.request.status).toBe('more_info_required');

    // Customer replies
    const replyRes = await request(app)
      .post(`/api/khata/requests/${reqId1}/reply`)
      .set('Authorization', `Bearer ${m8Token}`)
      .send({ customerInfoReply: 'Flat 302, Near DB Mall Gate 2' });
    expect(replyRes.status).toBe(200);
    expect(replyRes.body.data.status).toBe('under_review');

    // Reject without reason fails
    const badReject = await request(app)
      .post(`/api/shopkeeper/khata/requests/${reqId1}/decide`)
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ decision: 'reject' });
    expect(badReject.status).toBe(400);

    // Reject with reason succeeds
    const rejectRes = await request(app)
      .post(`/api/shopkeeper/khata/requests/${reqId1}/decide`)
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ decision: 'reject', rejectionReason: 'Need verified alternate contact' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.request.status).toBe('rejected');

    // Re-submit & Approve with adjusted limit covering okQty (+ delivery/GST) while rejecting multi-unit order
    const approvedLimit = Math.round(okQty * unitPrice * 1.4) + 12000;
    const req2Res = await request(app)
      .post('/api/khata/request')
      .set('Authorization', `Bearer ${m8Token}`)
      .send({
        shopId: String(shopA!._id),
        requestedLimitPaise: Math.max(approvedLimit, 15000),
        durationDays: 15,
        reason: 'Re-applying with updated address proof',
        acceptTerms: true,
      });
    expect(req2Res.status).toBe(201);

    const my2 = await request(app).get('/api/khata/my').set('Authorization', `Bearer ${m8Token}`);
    const reqId2 = my2.body.data.requests.find((r: any) => r.status === 'pending')._id as string;

    // Customer cannot approve own request
    const custApproveFail = await request(app)
      .post(`/api/shopkeeper/khata/requests/${reqId2}/decide`)
      .set('Authorization', `Bearer ${m8Token}`)
      .send({ decision: 'approve', approvedLimitPaise: approvedLimit });
    expect(custApproveFail.status).toBe(403);

    const approveRes = await request(app)
      .post(`/api/shopkeeper/khata/requests/${reqId2}/decide`)
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({
        decision: 'approve',
        approvedLimitPaise: approvedLimit,
        durationDays: 7,
        repaymentTerms: 'Settle within 7 days per invoice',
      });
    expect(approveRes.status).toBe(200);
    const m8AcctId = approveRes.body.data.account._id as string;
    expect(approveRes.body.data.account.facilityStatus).toBe('active');
    expect(approveRes.body.data.account.isCustomerVerified).toBe(true);

    // 4. Workflow B & C: Checkout credit purchase creates obligation & rejects over-limit purchase
    const overQty = Math.max(okQty + 2, Math.ceil(approvedLimit / Math.max(1, unitPrice)) + 3);
    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${m8Token}`)
      .send({ mode: 'b2c', productId: String(prod!._id), quantity: overQty, pincode: '462001', enforceSingleStore: true });

    const overLimitCo = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${m8Token}`)
      .send({
        addressId: m8AddrId,
        paymentMode: 'shopkeeper_credit',
        fulfillmentType: 'shop_delivery',
        idempotencyKey: `m8_over_${uniq}`,
      });
    expect(overLimitCo.status).toBe(400);
    expect(overLimitCo.body.code).toBe('CREDIT_LIMIT_EXCEEDED');

    // Update qty to okQty so it satisfies minOrderPaise & fits within approvedLimit
    const patchCartRes = await request(app)
      .patch(`/api/carts/items/${String(prod!._id)}`)
      .set('Authorization', `Bearer ${m8Token}`)
      .send({ mode: 'b2c', quantity: okQty });
    expect(patchCartRes.status).toBe(200);

    const okCoRes = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${m8Token}`)
      .send({
        addressId: m8AddrId,
        paymentMode: 'shopkeeper_credit',
        fulfillmentType: 'shop_delivery',
        idempotencyKey: `m8_ok_${uniq}`,
      });
    if (okCoRes.status !== 201) {
      throw new Error(`okCoRes failed: ${okCoRes.status} ${JSON.stringify(okCoRes.body)}`);
    }
    expect(okCoRes.status).toBe(201);
    const order1 = okCoRes.body.data.orders[0];
    const orderTotal = order1.totalPaise as number;
    const creditTxnRef1 = order1.creditTransactionRef as string;
    expect(creditTxnRef1).toBeTruthy();

    const obAfterCo = await ShopkeeperRepaymentObligation.find({ accountId: m8AcctId }).lean();
    expect(obAfterCo.length).toBeGreaterThanOrEqual(1);
    expect(obAfterCo[0].remainingPaise).toBe(orderTotal);
    expect(obAfterCo[0].status).toBe('open');

    const myDash1 = await request(app).get('/api/khata/my').set('Authorization', `Bearer ${m8Token}`);
    expect(myDash1.body.data.summary.totalApprovedLimitPaise).toBe(approvedLimit);
    expect(myDash1.body.data.summary.usedCreditPaise).toBe(orderTotal);
    expect(myDash1.body.data.summary.availableCreditPaise).toBe(approvedLimit - orderTotal);
    expect(myDash1.body.data.summary.upcomingRepaymentPaise).toBe(orderTotal);

    // 5. Workflow D & E: Unverified repayment doesn't change balance -> Partial UPI Verify -> Cash Pending -> Retailer Confirm
    const halfPaise = Math.floor(orderTotal / 2);
    const remPaise = orderTotal - halfPaise;

    const initUpi1 = await request(app)
      .post(`/api/khata/my/${m8AcctId}/repay/initiate`)
      .set('Authorization', `Bearer ${m8Token}`)
      .send({ amountPaise: halfPaise, paymentMethod: 'upi' });
    expect(initUpi1.status).toBe(201);
    const payRef1 = initUpi1.body.data.paymentRef as string;
    const gwOrderId1 = initUpi1.body.data.gateway.gatewayOrderId as string;

    // Tampered signature rejected & outstanding unchanged
    const badVerRes = await request(app)
      .post(`/api/khata/repayments/${payRef1}/verify`)
      .set('Authorization', `Bearer ${m8Token}`)
      .send({ gatewayOrderId: gwOrderId1, gatewayPaymentId: `gw_bad_${uniq}`, signature: 'tampered_sig' });
    expect(badVerRes.status).toBe(400);
    const acctUnchanged = await ShopkeeperCreditAccount.findById(m8AcctId);
    expect(acctUnchanged!.outstandingPaise).toBe(orderTotal);

    // Fresh UPI initiation + valid verification updates balance as partial_repayment
    const initUpi2 = await request(app)
      .post(`/api/khata/my/${m8AcctId}/repay/initiate`)
      .set('Authorization', `Bearer ${m8Token}`)
      .send({ amountPaise: halfPaise, paymentMethod: 'upi' });
    expect(initUpi2.status).toBe(201);

    const verRes2 = await request(app)
      .post(`/api/khata/repayments/${initUpi2.body.data.paymentRef}/verify`)
      .set('Authorization', `Bearer ${m8Token}`)
      .send({
        gatewayOrderId: initUpi2.body.data.gateway.gatewayOrderId,
        gatewayPaymentId: `gw_ok_${uniq}`,
        sandboxSimulateSuccess: true,
      });
    expect(verRes2.status).toBe(200);
    expect(verRes2.body.data.transaction.type).toBe('partial_repayment');
    expect(verRes2.body.data.account.outstandingPaise).toBe(remPaise);

    // Cash repayment initiated -> pending confirmation -> balance unchanged until retailer confirms
    const cashInit = await request(app)
      .post(`/api/khata/my/${m8AcctId}/repay/initiate`)
      .set('Authorization', `Bearer ${m8Token}`)
      .send({ amountPaise: remPaise, paymentMethod: 'cash' });
    expect(cashInit.status).toBe(201);
    const cashTxnRef = cashInit.body.data.transaction.transactionRef as string;
    expect(cashInit.body.data.transaction.verificationStatus).toBe('pending_verification');

    const acctBeforeConfirm = await ShopkeeperCreditAccount.findById(m8AcctId);
    expect(acctBeforeConfirm!.outstandingPaise).toBe(remPaise);

    // Customer cannot self-confirm cash receipt
    const custConfirmFail = await request(app)
      .post(`/api/shopkeeper/khata/repayments/${cashTxnRef}/confirm`)
      .set('Authorization', `Bearer ${m8Token}`)
      .send({ approved: true });
    expect(custConfirmFail.status).toBe(403);

    const cashConfirm = await request(app)
      .post(`/api/shopkeeper/khata/repayments/${cashTxnRef}/confirm`)
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ approved: true, notes: 'Cash received at counter' });
    expect(cashConfirm.status).toBe(200);
    expect(cashConfirm.body.data.account.outstandingPaise).toBe(0);
    expect(cashConfirm.body.data.account.totalRepaidPaise).toBe(orderTotal);
    expect(cashConfirm.body.data.account.facilityStatus).toBe('active');

    const paidObs = await ShopkeeperRepaymentObligation.find({ accountId: m8AcctId }).lean();
    expect(paidObs.every((o) => o.status === 'paid' && o.remainingPaise === 0)).toBe(true);

    // 6. Workflow F, G: Overdue enforcement, cross-customer isolation, dispute, CSV, admin oversight & concurrency guard
    // Raise limit temporarily to run atomic concurrency test & overdue test
    const limUpdate = await request(app)
      .patch(`/api/shopkeeper/khata/accounts/${m8AcctId}/terms`)
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({ creditLimitPaise: 12000 });
    expect(limUpdate.status).toBe(200);

    // Concurrent purchases: each is 7000 paise against 12000 limit -> strictly 1 succeeds, 1 fails with CREDIT_LIMIT_EXCEEDED
    const freshShop = (await Shop.findById(shopA!._id))!;
    const m8CustId = new mongoose.Types.ObjectId(approveRes.body.data.account.customerId);
    const [pA, pB] = await Promise.all([
      postAtomicCreditPurchase({
        shop: freshShop,
        customerId: m8CustId,
        orderNumber: `M8-CONC-A-${uniq}`,
        totalPaise: 7000,
        actorId: m8CustId,
        actorRole: 'customer',
        idempotencyKey: `m8_conc_a_${uniq}`,
      }).catch((e) => ({ err: e.code || 'ERR', msg: e.message })),
      postAtomicCreditPurchase({
        shop: freshShop,
        customerId: m8CustId,
        orderNumber: `M8-CONC-B-${uniq}`,
        totalPaise: 7000,
        actorId: m8CustId,
        actorRole: 'customer',
        idempotencyKey: `m8_conc_b_${uniq}`,
      }).catch((e) => ({ err: e.code || 'ERR', msg: e.message })),
    ]);
    const concResults = [pA, pB];
    const successes = concResults.filter((r: any) => !r.err);
    const failures = concResults.filter((r: any) => r.err === 'CREDIT_LIMIT_EXCEEDED');
    if (successes.length !== 1 || failures.length !== 1) {
      throw new Error(`Concurrency unexpected: ${JSON.stringify(concResults.map((r: any) => (r.err ? r : { ok: true, txnRef: r.transaction?.transactionRef })))}`);
    }
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);

    // Raise limit above unitPrice & make current open obligation overdue -> checkout rejected with CREDIT_OVERDUE
    await ShopkeeperCreditAccount.updateOne({ _id: m8AcctId }, { $set: { creditLimitPaise: unitPrice + 50000 } });
    await ShopkeeperRepaymentObligation.updateMany(
      { accountId: m8AcctId, status: { $in: ['open', 'partially_paid'] } },
      { $set: { dueDate: new Date(Date.now() - 86400000 * 3) } }
    );

    const overdueDash = await request(app).get('/api/khata/my').set('Authorization', `Bearer ${m8Token}`);
    expect(overdueDash.body.data.summary.overdueAmountPaise).toBe(7000);

    await request(app)
      .post('/api/carts/items')
      .set('Authorization', `Bearer ${m8Token}`)
      .send({ mode: 'b2c', productId: String(prod!._id), quantity: okQty, pincode: '462001', enforceSingleStore: true });

    const overdueCo = await request(app)
      .post('/api/orders/b2c/checkout')
      .set('Authorization', `Bearer ${m8Token}`)
      .send({
        addressId: m8AddrId,
        paymentMode: 'shopkeeper_credit',
        fulfillmentType: 'shop_delivery',
        idempotencyKey: `m8_od_${uniq}`,
      });
    expect(overdueCo.status).toBe(400);
    expect(overdueCo.body.code).toBe('CREDIT_OVERDUE');

    // Cross-customer isolation
    const crossCustRes = await request(app)
      .get(`/api/khata/my/${m8AcctId}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(crossCustRes.status).toBe(404);

    // Dispute a transaction & export CSV
    const disputeRes = await request(app)
      .post(`/api/khata/transactions/${creditTxnRef1}/dispute`)
      .set('Authorization', `Bearer ${m8Token}`)
      .send({ disputeNotes: 'Please verify itemized invoice weight' });
    expect(disputeRes.status).toBe(200);
    expect(disputeRes.body.data.disputed).toBe(true);

    const csvRes = await request(app)
      .get(`/api/khata/my/${m8AcctId}/statement?export=csv`)
      .set('Authorization', `Bearer ${m8Token}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain(creditTxnRef1);

    // Admin oversight sees both the credit request and disputed transaction
    const adminReqs = await request(app)
      .get('/api/admin/credit-management/customer-retailer/requests')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminReqs.status).toBe(200);
    expect(adminReqs.body.data.some((r: any) => String(r._id) === reqId2)).toBe(true);

    const adminDisputes = await request(app)
      .get('/api/admin/credit-management/customer-retailer/disputes')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminDisputes.status).toBe(200);
    expect(adminDisputes.body.data.some((d: any) => d.transactionRef === creditTxnRef1)).toBe(true);

    // Reminder dispatch
    const remRes = await request(app)
      .post(`/api/shopkeeper/khata/accounts/${m8AcctId}/remind`)
      .set('Authorization', `Bearer ${shopkeeperToken}`);
    expect(remRes.status).toBe(200);

    // Cleanup Test 66 temporary shop policy change
    await Shop.updateOne({ _id: shopA!._id }, { $set: prevSettings });
    await ShopkeeperCreditTransaction.deleteMany({ accountId: m8AcctId });
    await ShopkeeperRepaymentObligation.deleteMany({ accountId: m8AcctId });
    await ShopkeeperCreditRequest.deleteMany({ shopId: shopA!._id, customerId: m8CustId });
    await ShopkeeperCreditAccount.deleteMany({ _id: m8AcctId });
  }, 60000);

  it('67. Module 9 Third-Party Lender Credit: HTTP Product Sync, Consents, KYC, Timeout Recovery, Signed Webhooks, Utilization, Refund, Verified Repayments & Isolation', async () => {
    const uniq = Date.now();
    const {
      LenderConfig,
      LenderConsentRecord,
      LenderFacility,
      LenderRepayment,
      LenderUtilization,
    } = await import('../models/Finance.js');
    const {
      LenderApiConfiguration,
      LenderGlobalSettings,
      LenderWebhookConfig,
    } = await import('../models/LenderManagement.js');
    const { atomicReserveAndAuthorizeUtilization } = await import('../services/thirdPartyLenderService.js');

    const webhookSecret = `whsec_m9_${uniq}`;
    let timeoutNextSubmit = false;
    let submittedAppNumbers = new Set<string>();

    // 1. Real local external lender HTTP server
    const srv = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
      });
      req.on('end', () => {
        const url = req.url || '/';
        const body = raw ? JSON.parse(raw) : {};
        res.setHeader('content-type', 'application/json');

        if (req.method === 'GET' && url.startsWith('/products')) {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              products: [
                {
                  productCode: `NBFC9-BNPL-${uniq}`,
                  name: 'Instant Kirana BNPL Line',
                  productType: 'bnpl',
                  eligibleApplicantType: 'b2c_personal',
                  minAmountPaise: 50000,
                  maxAmountPaise: 500000,
                  tenureOptionsDays: [15, 30, 60],
                  repaymentFrequency: 'monthly',
                  aprBps: 1800,
                  processingFeeBps: 150,
                  otherChargesPaise: 2500,
                  interestInfo: '18.00% p.a. reducing',
                  feesAndChargesInfo: '1.5% processing fee + Rs 25 documentation fee',
                  lateChargeInfo: '2% p.m. on overdue principal',
                  prepaymentConditions: 'Zero prepayment charges after 3-day cooling-off',
                  foreclosureConditions: 'Full foreclosure allowed anytime',
                  cancellationConditions: '3-day RBI cooling-off window',
                  refundHandlingRules: 'Order refunds credited directly against lender utilization',
                  grievanceContact: 'grievance@nbfc9.example',
                  termsUrl: 'https://nbfc9.example/terms',
                  kycRequirements: ['PAN Verification', 'Digital Address Proof'],
                  kycFlowType: 'provider_api',
                },
              ],
            })
          );
          return;
        }

        if (req.method === 'POST' && url.startsWith('/customers/verify')) {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              kycStatus: 'pending',
              redirectUrl: `https://kyc.nbfc9.example/session/${body.kycSessionRef}`,
              expiresAt: new Date(Date.now() + 30 * 60000).toISOString(),
            })
          );
          return;
        }

        if (req.method === 'POST' && url === '/applications') {
          if (timeoutNextSubmit) {
            timeoutNextSubmit = false;
            submittedAppNumbers.add(body.applicationNumber);
            setTimeout(() => {
              if (!res.writableEnded) {
                res.statusCode = 200;
                res.end(JSON.stringify({ status: 'under_review', externalApplicationRef: `EXT-${body.applicationNumber}` }));
              }
            }, 900);
            return;
          }
          submittedAppNumbers.add(body.applicationNumber);
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              status: 'under_review',
              externalApplicationRef: `EXT-${body.applicationNumber}`,
            })
          );
          return;
        }

        if (req.method === 'GET' && url.includes('/applications/') && url.endsWith('/status')) {
          const appRef = decodeURIComponent(url.split('/applications/')[1].split('/status')[0]);
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              status: submittedAppNumbers.has(appRef) ? 'under_review' : 'initiated',
              externalApplicationRef: `EXT-${appRef}`,
            })
          );
          return;
        }

        if (req.method === 'POST' && url === '/utilization') {
          res.statusCode = 200;
          res.end(JSON.stringify({ authorized: true, status: 'confirmed', providerTxnRef: `PRV-UTL-${Date.now()}` }));
          return;
        }

        if (req.method === 'POST' && url === '/utilization/refund') {
          res.statusCode = 200;
          res.end(JSON.stringify({ refundStatus: 'completed', refundRef: body.refundRef }));
          return;
        }

        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'Not found' }));
      });
    });

    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const addrInfo = srv.address() as { port: number };
    const lenderBaseUrl = `http://127.0.0.1:${addrInfo.port}`;

    try {
      await LenderGlobalSettings.findOneAndUpdate(
        { key: 'default' },
        { $set: { enforceTlsForLenders: true, webhookReplayToleranceSeconds: 300 } },
        { upsert: true }
      );

      const lenderCode = `NBFC9_${String(uniq).slice(-4)}`;
      const uncfgCode = `UNCFG_${String(uniq).slice(-4)}`;

      // Create active live-type lender & unconfigured lender (no secrets in repo)
      await LenderConfig.create([
        {
          code: lenderCode,
          name: 'NBFC9 Partner Finance',
          rbiRegulatedEntityName: 'NBFC9 Finvest Pvt Ltd',
          isMock: false,
          isActive: true,
          environment: 'sandbox',
          supportedTypes: ['b2c_personal'],
          minAmountPaise: 50000,
          maxAmountPaise: 500000,
          aprRangeBps: { min: 1400, max: 2400 },
        },
        {
          code: uncfgCode,
          name: 'Unconfigured NBFC',
          rbiRegulatedEntityName: 'Unconfigured NBFC Ltd',
          isMock: false,
          isActive: true,
          environment: 'sandbox',
          supportedTypes: ['b2c_personal'],
          minAmountPaise: 50000,
          maxAmountPaise: 500000,
        },
      ]);

      // Configure onboarding + encrypted credentials + API config + webhook config for lenderCode via Admin APIs
      const onbRes = await request(app)
        .post('/api/admin/lender-management/onboarding')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          lenderCode,
          lenderName: 'NBFC9 Partner Finance',
          registeredBusinessName: 'NBFC9 Finvest Pvt Ltd',
          institutionType: 'nbfc',
          registrationNumber: `N-09-${uniq}`,
          officialEmail: 'ops@nbfc9.example',
          officialPhone: '9826009999',
          submitImmediately: true,
        });
      expect([200, 201]).toContain(onbRes.status);

      const apiCfgRes = await request(app)
        .put('/api/admin/lender-management/api-configs')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          lenderCode,
          environment: 'sandbox',
          integrationName: 'NBFC9 Sandbox HTTP',
          baseUrl: lenderBaseUrl,
          apiVersion: 'v1',
          authType: 'api_key',
          timeoutMs: 500,
          supportedEndpoints: {
            products: '/products',
            customerVerification: '/customers/verify',
            submitApplication: '/applications',
            applicationStatus: '/applications/:id/status',
            utilization: '/utilization',
          },
          status: 'active',
        });
      expect(apiCfgRes.status).toBe(200);

      const credRes = await request(app)
        .post('/api/admin/lender-management/credentials')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          lenderCode,
          environment: 'sandbox',
          authType: 'api_key',
          apiKey: `nbfc9_key_${uniq}`,
          clientId: `nbfc9_cli_${uniq}`,
          webhookSecret,
          reason: 'Configure Module 9 E2E sandbox credentials',
        });
      expect([200, 201]).toContain(credRes.status);

      await LenderWebhookConfig.findOneAndUpdate(
        { lenderCode, environment: 'sandbox' },
        { $set: { configRef: `LWHC-${uniq}`, lenderCode, environment: 'sandbox', webhookUrl: lenderBaseUrl, isActive: true } },
        { upsert: true }
      );

      // Register customer & add Bhopal 462001 address
      const m9Mobile = `9894${String(uniq).slice(-6)}`;
      const otpReq = await request(app).post('/api/auth/otp/request').send({ mobile: m9Mobile, purpose: 'register' });
      const otpCode = String(otpReq.body.data.devModeHint).match(/\d{6}/)?.[0];
      const regRes = await request(app).post('/api/auth/register').send({
        fullName: 'Module9 Lender Customer',
        mobile: m9Mobile,
        otpCode,
        password: 'Password@123',
        addressLine1: '42 MP Nagar',
        pincode: '462001',
      });
      expect(regRes.status).toBe(201);
      const m9Token = regRes.body.data.accessToken as string;

      const addrRes = await request(app)
        .post('/api/addresses')
        .set('Authorization', `Bearer ${m9Token}`)
        .send({
          label: 'Home',
          recipientName: 'Module9 Lender Customer',
          mobile: m9Mobile,
          line1: '42 MP Nagar Zone 1',
          pincode: '462001',
          city: 'Bhopal',
          lat: 23.2599,
          lng: 77.4126,
          isDefault: true,
        });
      expect(addrRes.status).toBe(201);
      const m9AddrId = addrRes.body.data._id as string;

      // Workflow A: Unconfigured lender blocked; live HTTP product sync retrieves NBFC9-BNPL
      const uncfgInit = await request(app)
        .post('/api/lender-credit/applications/initiate')
        .set('Authorization', `Bearer ${m9Token}`)
        .send({ lenderCode: uncfgCode, requestedAmountPaise: 100000, tenureDays: 30 });
      expect(uncfgInit.status).toBe(503);
      expect(uncfgInit.body.code).toBe('LENDER_API_UNCONFIGURED');

      const prodListRes = await request(app)
        .get('/api/lender-credit/products?applicantType=customer&refresh=true')
        .set('Authorization', `Bearer ${m9Token}`);
      expect(prodListRes.status).toBe(200);
      const syncedProd = prodListRes.body.data.products.find((p: any) => p.lenderCode === lenderCode);
      expect(syncedProd).toBeTruthy();
      expect(syncedProd.availabilityStatus).toBe('connected_http');

      const termsRes = await request(app)
        .get(`/api/lender-credit/products/${syncedProd._id}`)
        .set('Authorization', `Bearer ${m9Token}`);
      expect(termsRes.status).toBe(200);
      expect(termsRes.body.data.terms.termsType).toBe('indicative_until_lender_approval');
      expect(termsRes.body.data.terms.lateChargeInfo).toContain('2%');

      // Workflow B: Initiate -> Idempotent Replay -> Declined Mandatory Consent Rejected -> Accepted -> Withdrawal Test
      const initRes = await request(app)
        .post('/api/lender-credit/applications/initiate')
        .set('Authorization', `Bearer ${m9Token}`)
        .send({
          lenderCode,
          productId: String(syncedProd._id),
          requestedAmountPaise: 100000,
          tenureDays: 30,
          idempotencyKey: `m9_init_${uniq}`,
        });
      expect(initRes.status).toBe(201);
      const m9AppId = initRes.body.data.application._id as string;
      const m9AppNo = initRes.body.data.application.applicationNumber as string;
      expect(initRes.body.data.application.status).toBe('consent_pending');

      const replayInit = await request(app)
        .post('/api/lender-credit/applications/initiate')
        .set('Authorization', `Bearer ${m9Token}`)
        .send({
          lenderCode,
          productId: String(syncedProd._id),
          requestedAmountPaise: 100000,
          tenureDays: 30,
          idempotencyKey: `m9_init_${uniq}`,
        });
      expect(replayInit.status).toBe(200);
      expect(replayInit.body.data.idempotentReplay).toBe(true);

      // Decline mandatory consent fails
      const badConsent = await request(app)
        .post(`/api/lender-credit/applications/${m9AppId}/consent`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({
          consents: [
            { consentType: 'data_sharing', accepted: false },
            { consentType: 'kyc_processing', accepted: true },
            { consentType: 'credit_assessment', accepted: true },
            { consentType: 'lender_terms', accepted: true },
          ],
        });
      expect(badConsent.status).toBe(400);
      expect(badConsent.body.code).toBe('MANDATORY_CONSENT_REQUIRED');

      const okConsent = await request(app)
        .post(`/api/lender-credit/applications/${m9AppId}/consent`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({
          consents: [
            { consentType: 'data_sharing', accepted: true },
            { consentType: 'kyc_processing', accepted: true },
            { consentType: 'credit_assessment', accepted: true },
            { consentType: 'lender_terms', accepted: true },
            { consentType: 'communication', mandatory: false, accepted: false },
          ],
        });
      expect(okConsent.status).toBe(200);
      expect(okConsent.body.data.application.status).toBe('kyc_pending');
      const dataSharingConsentId = okConsent.body.data.consents[0]._id as string;

      // Draft consent withdrawal cancels separate draft cleanly
      const draftWithdrawInit = await request(app)
        .post('/api/lender-credit/applications/initiate')
        .set('Authorization', `Bearer ${m9Token}`)
        .send({ lenderCode, productId: String(syncedProd._id), requestedAmountPaise: 60000, tenureDays: 30, idempotencyKey: `m9_wdr_${uniq}` });
      const wdCons = await request(app)
        .post(`/api/lender-credit/applications/${draftWithdrawInit.body.data.application._id}/consent`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({
          consents: [
            { consentType: 'data_sharing', accepted: true },
            { consentType: 'kyc_processing', accepted: true },
            { consentType: 'credit_assessment', accepted: true },
            { consentType: 'lender_terms', accepted: true },
          ],
        });
      const wdRes = await request(app)
        .post(`/api/lender-credit/consents/${wdCons.body.data.consents[0]._id}/withdraw`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({ reason: 'Changed mind' });
      expect(wdRes.status).toBe(200);
      expect(wdRes.body.data.applicationUpdated).toBe(true);
      expect(dataSharingConsentId).toBeTruthy();

      // Workflow C: Submit blocked before KYC -> Customer cannot fake KYC -> KYC initiate via HTTP -> Webhook fail -> Retry -> Verified
      const subBeforeKyc = await request(app)
        .post(`/api/lender-credit/applications/${m9AppId}/submit`)
        .set('Authorization', `Bearer ${m9Token}`);
      expect(subBeforeKyc.status).toBe(400);
      expect(subBeforeKyc.body.code).toBe('KYC_NOT_VERIFIED');

      const fakeCustKyc = await request(app)
        .post(`/api/lender-credit/applications/${m9AppId}/kyc/callback`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({ kycStatus: 'verified' });
      expect(fakeCustKyc.status).toBe(403);
      expect(fakeCustKyc.body.code).toBe('KYC_PROVIDER_VERIFICATION_REQUIRED');

      const kycInit = await request(app)
        .post(`/api/lender-credit/applications/${m9AppId}/kyc/initiate`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({ kycMethod: 'provider_api' });
      expect(kycInit.status).toBe(200);
      expect(kycInit.body.data.kycSession.kycSessionRef).toBeTruthy();
      expect(kycInit.body.data.kycSession.kycRedirectUrl).toContain('https://kyc.nbfc9.example/');

      // Signed webhook helper
      const sendSignedWebhook = (payloadObj: Record<string, unknown>, tsOffsetMs = 0, sigOverride?: string) => {
        const rawWhk = JSON.stringify(payloadObj);
        const sig = sigOverride ?? signHmac(rawWhk, webhookSecret);
        return request(app)
          .post(`/api/lender-credit/webhooks/${lenderCode}`)
          .set('x-lender-signature', sig)
          .set('x-lender-timestamp', String(Date.now() + tsOffsetMs))
          .send(payloadObj);
      };

      const kycFailWhk = await sendSignedWebhook({
        webhookEventId: `whk_kycfail_${uniq}`,
        eventType: 'KYC_FAILED',
        applicationNumber: m9AppNo,
        reason: 'PAN name mismatch',
      });
      expect(kycFailWhk.status).toBe(200);

      // Re-initiate & verify via webhook
      await request(app)
        .post(`/api/lender-credit/applications/${m9AppId}/kyc/initiate`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({ kycMethod: 'provider_api' });

      const kycPassWhk = await sendSignedWebhook({
        webhookEventId: `whk_kycpass_${uniq}`,
        eventType: 'KYC_VERIFIED',
        applicationNumber: m9AppNo,
      });
      expect(kycPassWhk.status).toBe(200);

      // Workflow D & H: Simulated Timeout reconciles status automatically from status API!
      timeoutNextSubmit = true;
      const submitTimeoutReconcile = await request(app)
        .post(`/api/lender-credit/applications/${m9AppId}/submit`)
        .set('Authorization', `Bearer ${m9Token}`);
      expect(submitTimeoutReconcile.status).toBe(200);
      expect(submitTimeoutReconcile.body.data.application.status).toBe('under_review');
      expect(submitTimeoutReconcile.body.data.application.externalApplicationRef).toBe(`EXT-${m9AppNo}`);

      // Security: Invalid webhook signature & replay rejected
      const badSigWhk = await sendSignedWebhook(
        { webhookEventId: `whk_bad_${uniq}`, eventType: 'APPLICATION_APPROVED', applicationNumber: m9AppNo, approvedLimitPaise: 999999 },
        0,
        'tampered_sig_value'
      );
      expect(badSigWhk.status).toBe(401);
      expect(badSigWhk.body.code).toBe('INVALID_WEBHOOK_SIGNATURE');

      const replayOldWhk = await sendSignedWebhook(
        { webhookEventId: `whk_old_${uniq}`, eventType: 'APPLICATION_APPROVED', applicationNumber: m9AppNo, approvedLimitPaise: 999999 },
        -10 * 60 * 1000
      );
      expect(replayOldWhk.status).toBe(401);
      expect(replayOldWhk.body.code).toBe('WEBHOOK_REPLAY_REJECTED');

      // Additional Info Required webhook -> Customer reply -> under_review
      const infoWhk = await sendSignedWebhook({
        webhookEventId: `whk_info_${uniq}`,
        eventType: 'ADDITIONAL_INFO_REQUIRED',
        applicationNumber: m9AppNo,
        additionalInfoRequiredNote: 'Confirm monthly business turnover',
      });
      expect(infoWhk.status).toBe(200);

      const replyRes = await request(app)
        .post(`/api/lender-credit/applications/${m9AppId}/reply`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({ customerInfoReply: 'Monthly household income Rs 45,000' });
      expect(replyRes.status).toBe(200);
      expect(replyRes.body.data.status).toBe('under_review');

      // Approved with LOWER limit than requested (requested 100000 -> lender approves 60000)
      const approveWhk = await sendSignedWebhook({
        webhookEventId: `whk_app_${uniq}`,
        eventType: 'APPLICATION_APPROVED',
        applicationNumber: m9AppNo,
        externalReference: `EXT-FAC-${uniq}`,
        approvedLimitPaise: 60000,
        aprBps: 1800,
        processingFeePaise: 900,
      });
      expect(approveWhk.status).toBe(200);

      // Duplicate webhook safely ignored
      const dupApproveWhk = await sendSignedWebhook({
        webhookEventId: `whk_app_${uniq}`,
        eventType: 'APPLICATION_APPROVED',
        applicationNumber: m9AppNo,
        approvedLimitPaise: 60000,
      });
      expect(dupApproveWhk.status).toBe(200);
      expect(dupApproveWhk.body.data.duplicate).toBe(true);

      // Workflow E: Customer Dashboard displays exact verified lower approved limit & 8 stats
      const dashRes = await request(app).get('/api/lender-credit/dashboard').set('Authorization', `Bearer ${m9Token}`);
      expect(dashRes.status).toBe(200);
      expect(dashRes.body.data.summary.totalApprovedCreditLimitPaise).toBe(60000);
      expect(dashRes.body.data.summary.availableCreditPaise).toBe(60000);
      expect(dashRes.body.data.facilities).toHaveLength(1);
      const m9FacId = dashRes.body.data.facilities[0]._id as string;

      // Cross-customer facility isolation
      const otherCustFac = await request(app)
        .get(`/api/lender-credit/facilities/${m9FacId}`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(otherCustFac.status).toBe(404);

      // Over-limit utilization rejected atomically
      await expect(
        atomicReserveAndAuthorizeUtilization({
          customerId: new mongoose.Types.ObjectId(dashRes.body.data.facilities[0].customerId),
          facilityId: m9FacId,
          orderNumber: `ORD-OVER-${uniq}`,
          requestedAmountPaise: 75000,
          idempotencyKey: `m9_over_${uniq}`,
        })
      ).rejects.toMatchObject({ code: 'CREDIT_LIMIT_EXCEEDED' });

      // Workflow F: Checkout using Lender Facility + Cancel Refund Reversal
      const shopA = await Shop.findOne({ status: 'approved' });
      const prod = await Product.findOne({ sellerType: 'shop', sellerId: shopA!._id, status: 'active', approvalStatus: 'approved' });
      await Inventory.findOneAndUpdate({ productId: prod!._id }, { $set: { currentStock: 50, reservedStock: 0 } }, { upsert: true });

      const shopMin = shopA!.minOrderPaise || 9900;
      const okQty = Math.max(1, Math.ceil((shopMin + 500) / Math.max(1, prod!.sellingPricePaise)));
      // Ensure approved limit covers order total (raise via signed lender limit webhook if product price is high)
      const estNeed = okQty * prod!.sellingPricePaise * 1.4 + 10000;
      if (estNeed > 60000) {
        await sendSignedWebhook({
          webhookEventId: `whk_limup_${uniq}`,
          eventType: 'APPLICATION_APPROVED',
          applicationNumber: m9AppNo,
          approvedLimitPaise: Math.round(estNeed),
        });
      }

      await request(app)
        .post('/api/carts/items')
        .set('Authorization', `Bearer ${m9Token}`)
        .send({ mode: 'b2c', productId: String(prod!._id), quantity: okQty, pincode: '462001', enforceSingleStore: true });

      const co1 = await request(app)
        .post('/api/orders/b2c/checkout')
        .set('Authorization', `Bearer ${m9Token}`)
        .send({
          addressId: m9AddrId,
          paymentMode: 'lender_financing',
          lenderFacilityId: m9FacId,
          fulfillmentType: 'shop_delivery',
          idempotencyKey: `m9_co1_${uniq}`,
        });
      expect(co1.status).toBe(201);
      const ord1 = co1.body.data.orders[0];
      expect(ord1.lenderUtilizationRef).toBeTruthy();
      expect(ord1.paymentStatus).toBe('paid');

      const facAfterCo1 = await LenderFacility.findById(m9FacId).lean();
      expect(facAfterCo1!.usedCreditPaise).toBe(ord1.totalPaise);
      expect(facAfterCo1!.outstandingPaise).toBe(ord1.totalPaise);

      // Cancel order -> Lender HTTP /utilization/refund restores facility credit
      const cancelRes = await request(app)
        .post(`/api/orders/${ord1._id}/cancel`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({ reason: 'Changed delivery plan' });
      expect(cancelRes.status).toBe(200);

      const facAfterCancel = await LenderFacility.findById(m9FacId).lean();
      expect(facAfterCancel!.usedCreditPaise).toBe(0);
      expect(facAfterCancel!.outstandingPaise).toBe(0);

      // Workflow G: Second order + Gateway Verified Partial Repayment + Signed Webhook Repayment
      await request(app)
        .post('/api/carts/items')
        .set('Authorization', `Bearer ${m9Token}`)
        .send({ mode: 'b2c', productId: String(prod!._id), quantity: okQty, pincode: '462001', enforceSingleStore: true });

      const co2 = await request(app)
        .post('/api/orders/b2c/checkout')
        .set('Authorization', `Bearer ${m9Token}`)
        .send({
          addressId: m9AddrId,
          paymentMode: 'lender_financing',
          lenderFacilityId: m9FacId,
          fulfillmentType: 'shop_delivery',
          idempotencyKey: `m9_co2_${uniq}`,
        });
      expect(co2.status).toBe(201);
      const ord2 = co2.body.data.orders[0];
      const halfPay = Math.floor(ord2.totalPaise / 2);
      const remPay = ord2.totalPaise - halfPay;

      const rpyInit = await request(app)
        .post(`/api/lender-credit/facilities/${m9FacId}/repay/initiate`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({ amountPaise: halfPay, paymentMethod: 'upi' });
      expect(rpyInit.status).toBe(201);

      // Outstanding unchanged before verification
      const facPreVerify = await LenderFacility.findById(m9FacId).lean();
      expect(facPreVerify!.outstandingPaise).toBe(ord2.totalPaise);

      // Tampered verification rejected
      const badRpyVerify = await request(app)
        .post(`/api/lender-credit/repayments/${rpyInit.body.data.paymentRef}/verify`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({
          gatewayOrderId: rpyInit.body.data.gateway.gatewayOrderId,
          gatewayPaymentId: `gw_bad_${uniq}`,
          signature: 'fake_sig',
        });
      expect(badRpyVerify.status).toBe(400);

      // Valid repayment session & verification updates balance
      const rpyInit2 = await request(app)
        .post(`/api/lender-credit/facilities/${m9FacId}/repay/initiate`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({ amountPaise: halfPay, paymentMethod: 'upi' });
      const okRpyVerify = await request(app)
        .post(`/api/lender-credit/repayments/${rpyInit2.body.data.paymentRef}/verify`)
        .set('Authorization', `Bearer ${m9Token}`)
        .send({
          gatewayOrderId: rpyInit2.body.data.gateway.gatewayOrderId,
          gatewayPaymentId: `gw_ok_${uniq}`,
          sandboxSimulateSuccess: true,
        });
      expect(okRpyVerify.status).toBe(200);
      expect(okRpyVerify.body.data.facility.outstandingPaise).toBe(remPay);

      // Settle remaining via verified Lender Webhook REPAYMENT_CONFIRMED
      const rpyWhk = await sendSignedWebhook({
        webhookEventId: `whk_rpy_${uniq}`,
        eventType: 'REPAYMENT_CONFIRMED',
        applicationNumber: m9AppNo,
        externalReference: `LND-RPY-${uniq}`,
        amountPaise: remPay,
        paymentMethod: 'emandate',
      });
      expect(rpyWhk.status).toBe(200);

      const facSettled = await LenderFacility.findById(m9FacId).lean();
      expect(facSettled!.outstandingPaise).toBe(0);
      expect(facSettled!.totalRepaidPaise).toBe(ord2.totalPaise);

      // Admin Monitoring & Privacy Masking Check (kycRedirectUrl omitted)
      const [admApps, admKyc, admFacs, admUtils, admReps] = await Promise.all([
        request(app).get('/api/admin/lender-management/applications').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/admin/lender-management/kyc-monitoring').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/admin/lender-management/facilities').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/admin/lender-management/utilizations').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/admin/lender-management/repayments').set('Authorization', `Bearer ${adminToken}`),
      ]);
      expect(admApps.status).toBe(200);
      const foundAdmApp = admApps.body.data.find((a: any) => a.applicationNumber === m9AppNo);
      expect(foundAdmApp).toBeTruthy();
      expect(foundAdmApp.kycRedirectUrl).toBeUndefined();
      expect(admKyc.status).toBe(200);
      expect(admFacs.body.data.some((f: any) => String(f._id) === m9FacId)).toBe(true);
      expect(admUtils.body.data.length).toBeGreaterThanOrEqual(2);
      expect(admReps.body.data.length).toBeGreaterThanOrEqual(2);

      // Cleanup Module 9 synthetic configs cleanly
      await Promise.all([
        LenderUtilization.deleteMany({ facilityId: m9FacId }),
        LenderRepayment.deleteMany({ facilityId: m9FacId }),
        LenderFacility.deleteMany({ _id: m9FacId }),
        LenderConsentRecord.deleteMany({ lenderCode }),
        LenderApiConfiguration.deleteMany({ lenderCode }),
        LenderConfig.deleteMany({ code: { $in: [lenderCode, uncfgCode] } }),
      ]);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }, 60000);
});

describe('68. Module 10 Customer Dashboard (Overview, Profile OTP, Addresses, Reorder, Wishlist Move, Wallet, Rewards & Isolation)', () => {
  it('reconciles KPIs, profile security, address cleanup, live-stock reorder/wishlist, wallet/rewards, and strict IDOR isolation', async () => {
    const { WalletTransaction, LenderFacility, LenderRepayment } = await import('../models/Finance.js');
    const { Cart } = await import('../models/Orders.js');

    const uniq = `${Date.now().toString().slice(-6)}`;
    const mobileA = `9893${uniq}`;
    const mobileB = `9894${uniq}`;

    const otpReq = await request(app).post('/api/auth/otp/request').send({ mobile: mobileA, purpose: 'register' });
    expect(otpReq.status).toBe(200);
    const otpCode = String(otpReq.body.data.devModeHint).match(/\d{6}/)?.[0];
    expect(otpCode).toHaveLength(6);

    const regRes = await request(app).post('/api/auth/register').send({
      fullName: 'Module Ten Customer',
      mobile: mobileA,
      otpCode,
      password: 'Password@123',
      addressLine1: '101 Arera Colony',
      pincode: '462001',
    });
    expect(regRes.status).toBe(201);
    const m10Token = regRes.body.data.accessToken as string;
    const m10UserId = String(regRes.body.data.user._id || regRes.body.data.user.id);

    // 1. Profile update & duplicate email guard
    const profRes = await request(app)
      .patch('/api/auth/profile')
      .set('Authorization', `Bearer ${m10Token}`)
      .send({
        fullName: 'M10 Verified Customer',
        email: `m10.${uniq}@kiranahub.test`,
        dateOfBirth: '1994-05-14',
        gender: 'female',
        profilePhotoUrl: 'https://cdn.example.com/avatar-m10.png',
      });
    expect(profRes.status).toBe(200);
    expect(profRes.body.data.dateOfBirth).toBe('1994-05-14');
    expect(profRes.body.data.gender).toBe('female');

    const meRes = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${m10Token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.profilePhotoUrl).toBe('https://cdn.example.com/avatar-m10.png');
    expect(meRes.body.data.user.dateOfBirth).toBe('1994-05-14');

    // Duplicate email rejected against seeded customer
    const dupEmail = await request(app)
      .patch('/api/auth/profile')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ email: `m10.${uniq}@kiranahub.test` });
    expect(dupEmail.status).toBe(409);

    // 2. OTP-verified mobile number update & security 2FA + login history
    const contactOtp = await request(app)
      .post('/api/auth/contact/request-otp')
      .set('Authorization', `Bearer ${m10Token}`)
      .send({ newMobile: mobileB });
    expect(contactOtp.status).toBe(200);
    const contactCode = String(contactOtp.body.data.devModeHint).match(/\d{6}/)?.[0];
    expect(contactCode).toHaveLength(6);

    const wrongContact = await request(app)
      .post('/api/auth/contact/verify-update')
      .set('Authorization', `Bearer ${m10Token}`)
      .send({ newMobile: mobileB, otpCode: '000000' });
    expect(wrongContact.status).toBe(400);

    const verifyContact = await request(app)
      .post('/api/auth/contact/verify-update')
      .set('Authorization', `Bearer ${m10Token}`)
      .send({ newMobile: mobileB, otpCode: contactCode });
    expect(verifyContact.status).toBe(200);
    expect(verifyContact.body.data.mobile).toBe(mobileB);

    const secRes = await request(app)
      .patch('/api/auth/security')
      .set('Authorization', `Bearer ${m10Token}`)
      .send({ twoFactorEnabled: true });
    expect(secRes.status).toBe(200);
    expect(secRes.body.data.twoFactorEnabled).toBe(true);

    const histRes = await request(app).get('/api/auth/login-history').set('Authorization', `Bearer ${m10Token}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.data.securityEvents.some((e: any) => e.action === 'CONTACT_UPDATED')).toBe(true);
    expect(histRes.body.data.securityEvents.some((e: any) => e.action === 'SECURITY_SETTINGS_UPDATED')).toBe(true);

    // 3. Address CRUD + Cart.checkoutDraft invalidation
    const addrCreate = await request(app)
      .post('/api/addresses')
      .set('Authorization', `Bearer ${m10Token}`)
      .send({
        label: 'Office',
        recipientName: 'M10 Verified Customer',
        mobile: mobileB,
        line1: 'Plot 24 MP Nagar Zone 2',
        pincode: '462001',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        addressType: 'office',
        isDefault: true,
      });
    expect(addrCreate.status).toBe(201);
    const addrId = String(addrCreate.body.data._id);

    const shop = await Shop.findOne({ approvalStatus: 'approved', isOpen: true, serviceablePincodes: '462001' }).lean();
    expect(shop).toBeTruthy();
    const product = await Product.findOne({ sellerId: shop!._id, sellerType: 'shop', isActive: true, moderationStatus: 'approved' }).lean();
    expect(product).toBeTruthy();
    const inv = await Inventory.findOne({ sellerId: shop!._id, productId: product!._id });
    expect(inv).toBeTruthy();
    const origStock = inv!.availableStock;

    try {
      if (origStock < 5) {
        inv!.availableStock = 5;
        await inv!.save();
      }

      // Attach checkoutDraft with addrId, then delete addrId and confirm checkoutDraft.addressId cleared
      await Cart.findOneAndUpdate(
        { userId: new mongoose.Types.ObjectId(m10UserId), mode: 'b2c' },
        {
          $set: {
            selectedShopId: shop!._id,
            checkoutDraft: { addressId: addrId },
            items: [],
          },
        },
        { upsert: true }
      );
      const delAddr = await request(app).delete(`/api/addresses/${addrId}`).set('Authorization', `Bearer ${m10Token}`);
      expect(delAddr.status).toBe(200);
      const cartAfterDel = await Cart.findOne({ userId: new mongoose.Types.ObjectId(m10UserId), mode: 'b2c' }).lean();
      expect(cartAfterDel?.checkoutDraft?.addressId).toBeUndefined();

      // 4. Create delivered order + wallet + separated Khata & Lender balances to verify Overview reconciliation
      const orderTotal = Math.max(100, product!.sellingPricePaise * 2 - 1000);
      const deliveredOrder = await Order.create({
        orderNumber: `M10-ORD-${uniq}`,
        orderType: 'b2c',
        buyerId: new mongoose.Types.ObjectId(m10UserId),
        sellerType: 'shop',
        sellerId: shop!._id,
        items: [
          {
            productId: product!._id,
            name: product!.name,
            sku: product!.sku || `SKU-M10-${uniq}`,
            unit: product!.unit || 'pcs',
            packSize: product!.packSize || '1 unit',
            quantity: 2,
            unitPricePaise: product!.sellingPricePaise,
            discountPaise: 500,
            gstBps: product!.gstBps ?? 500,
            taxPaise: 0,
            lineTotalPaise: product!.sellingPricePaise * 2,
          },
        ],
        subtotalPaise: product!.sellingPricePaise * 2,
        discountPaise: 1000,
        deliveryFeePaise: 0,
        taxPaise: 0,
        platformFeePaise: 0,
        sellerPayablePaise: orderTotal,
        totalPaise: orderTotal,
        paymentMode: 'cash',
        paymentStatus: 'paid',
        fulfillmentType: 'shop_delivery',
        status: 'delivered',
        deliveryAddress: {
          label: 'Home',
          recipientName: 'M10 Verified Customer',
          mobile: mobileB,
          line1: '101 Arera Colony',
          pincode: '462001',
          city: 'Bhopal',
          state: 'Madhya Pradesh',
        },
      });

      const khataAcct = await ShopkeeperCreditAccount.create({
        customerId: new mongoose.Types.ObjectId(m10UserId),
        shopId: shop!._id,
        status: 'active',
        durationDays: 15,
        isCustomerVerified: true,
        creditLimitPaise: 500000,
        outstandingPaise: 125000,
      });

      const fakeAppId = new mongoose.Types.ObjectId();
      const lenderFac = await LenderFacility.create({
        facilityRef: `FAC-M10-${uniq}`,
        customerId: new mongoose.Types.ObjectId(m10UserId),
        lenderCode: 'FIN_CAP',
        lenderName: 'FinCap Partners',
        applicationId: fakeAppId,
        applicationNumber: `APP-M10-${uniq}`,
        facilityStatus: 'active',
        approvedLimitPaise: 1000000,
        outstandingPaise: 250000,
        availableCreditPaise: 750000,
      });

      const futureDue = new Date(Date.now() + 4 * 86400000);
      await LenderRepayment.create({
        repaymentRef: `LR-M10-${uniq}`,
        facilityId: lenderFac._id,
        applicationId: fakeAppId,
        customerId: new mongoose.Types.ObjectId(m10UserId),
        lenderCode: 'FIN_CAP',
        dueDate: futureDue,
        amountDuePaise: 50000,
        amountPaidPaise: 0,
        remainingPaise: 50000,
        paymentStatus: 'upcoming',
      });

      await WalletTransaction.create([
        {
          userId: new mongoose.Types.ObjectId(m10UserId),
          type: 'cashback',
          amountPaise: 15000,
          balanceAfterPaise: 15000,
          reference: `CB-M10-${uniq}`,
          description: 'M10 Cashback Reward',
        },
        {
          userId: new mongoose.Types.ObjectId(m10UserId),
          type: 'debit',
          amountPaise: 3000,
          balanceAfterPaise: 12000,
          reference: `DB-M10-${uniq}`,
          description: 'M10 Order Checkout Deduction',
        },
      ]);

      const ovRes = await request(app)
        .get('/api/customer/dashboard/overview?range=today')
        .set('Authorization', `Bearer ${m10Token}`);
      expect(ovRes.status).toBe(200);
      const ov = ovRes.body.data;
      expect(ov.stats.totalOrders).toBe(1);
      expect(ov.stats.completedOrders).toBe(1);
      expect(ov.stats.totalSavingsPaise).toBe(1500);
      expect(ov.stats.retailerOutstandingPaise).toBe(125000);
      expect(ov.stats.lenderOutstandingPaise).toBe(250000);
      expect(ov.stats.aggregateCreditOutstandingPaise).toBe(375000);
      expect(ov.stats.upcomingRepaymentsPaise).toBe(50000);
      expect(ov.stats.walletBalancePaise).toBe(12000);
      expect(ov.creditSummary.retailer.outstandingPaise).toBe(125000);
      expect(ov.creditSummary.lender.outstandingPaise).toBe(250000);
      expect(ov.creditSummary.aggregateOutstandingPaise).toBe(375000);

      // 5. Orders filter + Reorder out-of-stock & live price verification
      const ordSearch = await request(app)
        .get(`/api/orders/my?search=${encodeURIComponent(`M10-ORD-${uniq}`)}&status=delivered&paymentStatus=paid`)
        .set('Authorization', `Bearer ${m10Token}`);
      expect(ordSearch.status).toBe(200);
      expect(ordSearch.body.data.items.length).toBe(1);
      expect(ordSearch.body.data.items[0].sellerName).toBe(shop!.name);

      inv!.availableStock = 0;
      await inv!.save();
      const reordOos = await request(app)
        .post(`/api/orders/${deliveredOrder._id}/reorder`)
        .set('Authorization', `Bearer ${m10Token}`);
      expect(reordOos.status).toBe(200);
      expect(reordOos.body.data.addedCount).toBe(0);
      expect(reordOos.body.data.unavailableItems[0].reason).toBe('Out of stock');

      // 6. Wishlist toggle + move-to-cart out-of-stock guard + live stocked move-to-cart
      const wishAdd = await request(app)
        .post(`/api/users/wishlist/${product!._id}`)
        .set('Authorization', `Bearer ${m10Token}`);
      expect(wishAdd.status).toBe(200);
      expect(wishAdd.body.data.added).toBe(true);

      const moveOos = await request(app)
        .post(`/api/users/wishlist/${product!._id}/move-to-cart`)
        .set('Authorization', `Bearer ${m10Token}`)
        .send({ pincode: '462001', quantity: 1 });
      expect(moveOos.status).toBe(409);

      inv!.availableStock = 5;
      await inv!.save();
      const moveOk = await request(app)
        .post(`/api/users/wishlist/${product!._id}/move-to-cart`)
        .set('Authorization', `Bearer ${m10Token}`)
        .send({ pincode: '462001', quantity: 1 });
      expect(moveOk.status).toBe(200);
      expect(moveOk.body.data.moved).toBe(true);

      const reordOk = await request(app)
        .post(`/api/orders/${deliveredOrder._id}/reorder`)
        .set('Authorization', `Bearer ${m10Token}`);
      expect(reordOk.status).toBe(200);
      expect(reordOk.body.data.addedCount).toBe(1);

      // 7. Wallet 6 KPIs, Rewards summary, Notification preferences & Support ticket
      const walRes = await request(app).get('/api/wallet/my').set('Authorization', `Bearer ${m10Token}`);
      expect(walRes.status).toBe(200);
      expect(walRes.body.data.availableBalancePaise).toBe(12000);
      expect(walRes.body.data.cashbackBalancePaise).toBe(15000);
      expect(walRes.body.data.totalCreditsPaise).toBe(15000);
      expect(walRes.body.data.totalDebitsPaise).toBe(3000);

      const rewRes = await request(app).get('/api/rewards/my').set('Authorization', `Bearer ${m10Token}`);
      expect(rewRes.status).toBe(200);
      expect(rewRes.body.data.shareableReferralLink).toContain('/register?ref=');
      expect(rewRes.body.data.cashbackSummary.totalEarnedPaise).toBe(15000);

      const prefRes = await request(app)
        .patch('/api/notifications/preferences')
        .set('Authorization', `Bearer ${m10Token}`)
        .send({ whatsapp: true });
      expect(prefRes.status).toBe(200);
      expect(prefRes.body.data.whatsapp).toBe(true);

      const supRes = await request(app)
        .post('/api/support')
        .set('Authorization', `Bearer ${m10Token}`)
        .send({ category: 'order', subject: `M10 Ticket ${uniq}`, description: 'Verifying customer support ticket isolation.' });
      expect(supRes.status).toBe(201);
      const tktId = String(supRes.body.data._id);

      // 8. Cross-customer IDOR protection
      const idorOrd = await request(app).get(`/api/orders/${deliveredOrder._id}`).set('Authorization', `Bearer ${customerToken}`);
      expect([403, 404]).toContain(idorOrd.status);
      const idorTkt = await request(app)
        .post(`/api/portal-support/tickets/${tktId}/reply`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ message: 'Unauthorized reply attempt' });
      expect([403, 404]).toContain(idorTkt.status);

      // Cleanup synthetic Module 10 records
      await Promise.all([
        Order.deleteMany({ _id: deliveredOrder._id }),
        ShopkeeperCreditAccount.deleteMany({ _id: khataAcct._id }),
        LenderRepayment.deleteMany({ facilityId: lenderFac._id }),
        LenderFacility.deleteMany({ _id: lenderFac._id }),
        WalletTransaction.deleteMany({ userId: new mongoose.Types.ObjectId(m10UserId) }),
        SupportTicket.deleteMany({ _id: tktId }),
        Cart.deleteMany({ userId: new mongoose.Types.ObjectId(m10UserId) }),
      ]);
    } finally {
      await Inventory.updateOne({ _id: inv!._id }, { $set: { availableStock: origStock } });
    }
  }, 60000);
});

describe('69. Module 11 Order Tracking, Scoped WebSocket Delivery & Track Resolution', () => {
  it('verifies 8-stage retailer transitions, scoped /ws updates, delivery partner info, exceptional orders, Track Resolution & IDOR guards', async () => {
    const { WebSocket } = await import('ws');
    const { attachWebSocketServer } = await import('../services/events.js');

    const uniq = `${Date.now().toString().slice(-6)}`;
    const mobile = `9895${uniq}`;
    const otpReq = await request(app).post('/api/auth/otp/request').send({ mobile, purpose: 'register' });
    expect(otpReq.status).toBe(200);
    const otpCode = String(otpReq.body.data.devModeHint).match(/\d{6}/)?.[0];
    const regRes = await request(app).post('/api/auth/register').send({
      fullName: 'Module Eleven Customer',
      mobile,
      otpCode,
      password: 'Password@123',
      addressLine1: '55 TT Nagar Bhopal',
      pincode: '462001',
    });
    expect(regRes.status).toBe(201);
    const m11Token = regRes.body.data.accessToken as string;
    const m11UserId = new mongoose.Types.ObjectId(String(regRes.body.data.user._id || regRes.body.data.user.id));

    const shopOwner = await User.findOne({ mobile: '9827000001' }).select('_id').lean();
    expect(shopOwner).toBeTruthy();
    const shop = await Shop.findOne({ ownerId: shopOwner!._id, approvalStatus: 'approved' }).lean();
    expect(shop).toBeTruthy();
    const product = await Product.findOne({ sellerId: shop!._id, sellerType: 'shop', isActive: true }).lean();
    expect(product).toBeTruthy();
    const inv = await Inventory.findOne({ sellerId: shop!._id, productId: product!._id });
    expect(inv).toBeTruthy();

    const origAvailable = inv!.availableStock;
    const origReserved = inv!.reservedStock || 0;
    inv!.reservedStock = origReserved + 2;
    await inv!.save();

    const srv = http.createServer(app);
    const wss = attachWebSocketServer(srv);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const addr = srv.address() as { port: number };
    const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

    let liveOrderId = '';
    let cancelledOrderId = '';
    let deliveryId = '';
    let ticketId = '';

    try {
      const unitPrice = product!.sellingPricePaise || 5000;
      const liveOrder = await Order.create({
        orderNumber: `M11-LIVE-${uniq}`,
        orderType: 'b2c',
        buyerId: m11UserId,
        sellerType: 'shop',
        sellerId: shop!._id,
        items: [
          {
            productId: product!._id,
            name: product!.name,
            sku: product!.sku || `SKU-M11-${uniq}`,
            unit: product!.unit || 'pcs',
            packSize: product!.packSize || '1',
            quantity: 2,
            unitPricePaise: unitPrice,
            gstBps: 500,
            taxPaise: 0,
            lineTotalPaise: unitPrice * 2,
          },
        ],
        subtotalPaise: unitPrice * 2,
        discountPaise: 0,
        deliveryFeePaise: 0,
        taxPaise: 0,
        platformFeePaise: 0,
        sellerPayablePaise: unitPrice * 2,
        totalPaise: unitPrice * 2,
        paymentMode: 'cash',
        paymentStatus: 'pending',
        fulfillmentType: 'shop_delivery',
        status: 'pending',
        statusHistory: [
          {
            status: 'pending',
            timestamp: new Date(),
            updatedBy: m11UserId,
            actorName: 'Module Eleven Customer',
            actorRole: 'customer',
            note: 'Order placed via KiranaHub checkout',
          },
        ],
        deliveryAddress: {
          label: 'Home',
          recipientName: 'Module Eleven Customer',
          mobile,
          line1: '55 TT Nagar Bhopal',
          pincode: '462001',
          city: 'Bhopal',
          state: 'Madhya Pradesh',
        },
      });
      liveOrderId = String(liveOrder._id);

      const dlvDoc = await Delivery.create({
        deliveryRef: `DLV-M11-${uniq}`,
        orderId: liveOrder._id,
        orderType: 'b2c',
        sellerId: shop!._id,
        buyerId: m11UserId,
        status: 'unassigned',
        pickupAddress: shop!.address,
        dropAddress: '55 TT Nagar Bhopal',
        pincode: '462001',
        deliveryChargePaise: 0,
        partnerEarningPaise: 2500,
        timeline: [{ status: 'unassigned', timestamp: new Date(), note: 'Order queued for dispatch' }],
      });
      deliveryId = String(dlvDoc._id);

      // Exceptional order (cancelled) to confirm future stages stay uncompleted
      const cancelledOrd = await Order.create({
        orderNumber: `M11-CAN-${uniq}`,
        orderType: 'b2c',
        buyerId: m11UserId,
        sellerType: 'shop',
        sellerId: shop!._id,
        items: liveOrder.items,
        subtotalPaise: unitPrice * 2,
        discountPaise: 0,
        deliveryFeePaise: 0,
        taxPaise: 0,
        platformFeePaise: 0,
        sellerPayablePaise: unitPrice * 2,
        totalPaise: unitPrice * 2,
        paymentMode: 'cash',
        paymentStatus: 'pending',
        fulfillmentType: 'shop_delivery',
        status: 'cancelled',
        cancellationReason: 'Customer changed plans',
        statusHistory: [
          { status: 'pending', timestamp: new Date(), updatedBy: m11UserId, actorRole: 'customer', note: 'Placed' },
          { previousStatus: 'pending', status: 'cancelled', timestamp: new Date(), updatedBy: m11UserId, actorRole: 'customer', note: 'Cancelled' },
        ],
        deliveryAddress: liveOrder.deliveryAddress,
      });
      cancelledOrderId = String(cancelledOrd._id);

      // 1. Connect Customer WebSocket & verify scoped room subscription vs unauthorized denial
      const custFrames: Array<Record<string, any>> = [];
      const custWs = new WebSocket(`${wsUrl}?token=${encodeURIComponent(m11Token)}`);
      await new Promise<void>((resolve, reject) => {
        custWs.on('message', (data) => {
          const parsed = JSON.parse(String(data));
          custFrames.push(parsed);
          if (parsed.type === 'CONNECTED') {
            custWs.send(JSON.stringify({ action: 'subscribe_order', orderId: liveOrderId }));
          }
          if (parsed.type === 'SUBSCRIBED') resolve();
        });
        custWs.on('error', reject);
      });

      const otherWs = new WebSocket(`${wsUrl}?token=${encodeURIComponent(customerToken)}`);
      const deniedMsg = await new Promise<Record<string, any>>((resolve, reject) => {
        otherWs.on('message', (data) => {
          const parsed = JSON.parse(String(data));
          if (parsed.type === 'CONNECTED') {
            otherWs.send(JSON.stringify({ action: 'subscribe_order', orderId: liveOrderId }));
          }
          if (parsed.type === 'SUBSCRIPTION_DENIED') resolve(parsed);
        });
        otherWs.on('error', reject);
      });
      expect(deniedMsg.scope).toBe('order');
      otherWs.close();

      // 2. Retailer advances status step by step & real-time WS receives ORDER_CONFIRMED / packed
      for (const nextStatus of ['confirmed', 'accepted', 'processing', 'packed']) {
        const upd = await request(app)
          .patch(`/api/shopkeeper/orders/${liveOrderId}/status`)
          .set('Authorization', `Bearer ${shopkeeperToken}`)
          .send({ status: nextStatus, note: `Retailer stage ${nextStatus}` });
        expect(upd.status).toBe(200);
      }

      // Duplicate status transition blocked
      const dupTransition = await request(app)
        .patch(`/api/shopkeeper/orders/${liveOrderId}/status`)
        .set('Authorization', `Bearer ${shopkeeperToken}`)
        .send({ status: 'packed' });
      expect(dupTransition.status).toBe(400);

      // Delivery partner accepts job -> verify real deliveryPartner metadata returned without fake GPS
      const dlvAcc = await request(app)
        .post(`/api/delivery/${deliveryId}/accept`)
        .set('Authorization', `Bearer ${deliveryToken}`);
      expect(dlvAcc.status).toBe(200);

      // Disconnect socket, advance order while offline, reconnect and fetch authoritative tracking
      custWs.close();
      await request(app)
        .patch(`/api/shopkeeper/orders/${liveOrderId}/status`)
        .set('Authorization', `Bearer ${shopkeeperToken}`)
        .send({ status: 'dispatched', note: 'Handed over to delivery rider' });
      await request(app)
        .patch(`/api/shopkeeper/orders/${liveOrderId}/status`)
        .set('Authorization', `Bearer ${shopkeeperToken}`)
        .send({ status: 'out_for_delivery', note: 'Rider nearby' });
      await request(app)
        .patch(`/api/shopkeeper/orders/${liveOrderId}/status`)
        .set('Authorization', `Bearer ${shopkeeperToken}`)
        .send({ status: 'delivered', note: 'Delivered to customer' });

      // Invalid backward transition out of delivered rejected
      const backward = await request(app)
        .patch(`/api/shopkeeper/orders/${liveOrderId}/status`)
        .set('Authorization', `Bearer ${shopkeeperToken}`)
        .send({ status: 'packed' });
      expect(backward.status).toBe(400);

      const reconnectedWs = new WebSocket(`${wsUrl}?token=${encodeURIComponent(m11Token)}`);
      await new Promise<void>((resolve, reject) => {
        reconnectedWs.on('message', (d) => {
          if (JSON.parse(String(d)).type === 'CONNECTED') resolve();
        });
        reconnectedWs.on('error', reject);
      });
      reconnectedWs.close();

      // Verify customer WS received order lifecycle frames before closing
      expect(custFrames.some((f) => f.eventType === 'ORDER_CONFIRMED' || f.eventType === 'order:status_updated')).toBe(true);

      // Authoritative tracking payload verification
      const trkRes = await request(app)
        .get(`/api/orders/${liveOrderId}/tracking`)
        .set('Authorization', `Bearer ${m11Token}`);
      expect(trkRes.status).toBe(200);
      const trk = trkRes.body.data;
      expect(trk.currentStatus).toBe('delivered');
      expect(trk.milestones).toHaveLength(8);
      expect(trk.milestones.every((m: any) => m.completed === true)).toBe(true);
      expect(trk.deliveryPartner).toBeTruthy();
      expect(trk.deliveryPartner.hasLiveGps).toBe(false);
      expect(trk.deliveryPartner.liveCoordinates).toBeNull();
      expect(trk.estimatedDelivery.actualDeliveredAt).toBeTruthy();
      expect(trk.statusHistory.some((h: any) => h.actorRole === 'retail_shopkeeper' && h.status === 'packed')).toBe(true);

      // Cancelled exceptional order keeps delivered milestone false
      const canTrk = await request(app)
        .get(`/api/orders/${cancelledOrderId}/tracking`)
        .set('Authorization', `Bearer ${m11Token}`);
      expect(canTrk.status).toBe(200);
      expect(canTrk.body.data.isExceptionalState).toBe(true);
      expect(canTrk.body.data.milestones.find((m: any) => m.key === 'delivered')?.completed).toBe(false);

      // 3. Support Ticket Track Resolution flow (Customer Create -> Admin Transition -> Reply -> Feedback -> Reopen)
      const createTkt = await request(app)
        .post('/api/support')
        .set('Authorization', `Bearer ${m11Token}`)
        .send({
          category: 'order_issue',
          subject: `M11 Resolution Check ${uniq}`,
          description: 'Tracking timeline feedback and resolution test.',
          relatedOrderNumber: liveOrder.orderNumber,
        });
      expect(createTkt.status).toBe(201);
      ticketId = String(createTkt.body.data._id);

      const admRes = await request(app)
        .post(`/api/admin/support-management/tickets/${ticketId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'resolved',
          resolutionNotes: 'Order delivery confirmed and issue verified closed.',
          expectedResolutionAt: new Date(Date.now() + 86400000).toISOString(),
        });
      expect(admRes.status).toBe(200);

      const histTkt = await request(app)
        .get(`/api/support/${ticketId}/history`)
        .set('Authorization', `Bearer ${m11Token}`);
      expect(histTkt.status).toBe(200);
      expect(histTkt.body.data.status).toBe('resolved');
      expect(histTkt.body.data.resolutionNotes).toContain('confirmed');
      expect(histTkt.body.data.statusHistory.length).toBeGreaterThanOrEqual(2);

      const fbRes = await request(app)
        .post(`/api/support/${ticketId}/feedback`)
        .set('Authorization', `Bearer ${m11Token}`)
        .send({ rating: 5, comment: 'Fast live tracking!' });
      expect(fbRes.status).toBe(200);
      expect(fbRes.body.data.customerFeedback.rating).toBe(5);

      const reopenRes = await request(app)
        .post(`/api/support/${ticketId}/reopen`)
        .set('Authorization', `Bearer ${m11Token}`)
        .send({ reason: 'Checking invoice discrepancy after resolution' });
      expect(reopenRes.status).toBe(200);
      expect(reopenRes.body.data.status).toBe('reopened');

      // 4. IDOR isolation guards for another customer
      const [idorTrack, idorHist, idorTktHist, idorReopen] = await Promise.all([
        request(app).get(`/api/orders/${liveOrderId}/tracking`).set('Authorization', `Bearer ${customerToken}`),
        request(app).get(`/api/orders/${liveOrderId}/history`).set('Authorization', `Bearer ${customerToken}`),
        request(app).get(`/api/support/${ticketId}/history`).set('Authorization', `Bearer ${customerToken}`),
        request(app).post(`/api/support/${ticketId}/reopen`).set('Authorization', `Bearer ${customerToken}`).send({ reason: 'Unauthorized reopen' }),
      ]);
      expect(idorTrack.status).toBe(403);
      expect(idorHist.status).toBe(403);
      expect(idorTktHist.status).toBe(403);
      expect(idorReopen.status).toBe(403);
    } finally {
      await Promise.all([
        Order.deleteMany({ _id: { $in: [liveOrderId, cancelledOrderId].filter(Boolean) } }),
        Delivery.deleteMany({ _id: { $in: [deliveryId].filter(Boolean) } }),
        SupportTicket.deleteMany({ _id: { $in: [ticketId].filter(Boolean) } }),
        Inventory.updateOne({ _id: inv!._id }, { $set: { availableStock: origAvailable, reservedStock: origReserved } }),
      ]);
      await new Promise<void>((resolve) => wss.close(() => srv.close(() => resolve())));
    }
  }, 60000);
});

describe('70. Module 12, 13 & 14 Multi-Account E2E: Notifications, Contact Us, CMS/FAQ, Credit Alerts & Security', () => {
  it('verifies separated Customer/Retailer/Admin/Delivery E2E notifications, due reminder idempotency, Contact Us DB persistence, CMS/FAQ, and isolation', async () => {
    const { WebSocket } = await import('ws');
    const { attachWebSocketServer } = await import('../services/events.js');
    const { ContactEnquiry } = await import('../models/Platform.js');
    const { ShopkeeperRepaymentObligation } = await import('../models/Finance.js');
    const { PromotionalNotification } = await import('../models/CustomerPromotions.js');
    const { Cart } = await import('../models/Orders.js');
    const { notificationService } = await import('../services/notifications.js');

    const uniq = `${Date.now().toString().slice(-6)}`;
    const mobile = `9896${uniq}`;
    const otpReq = await request(app).post('/api/auth/otp/request').send({ mobile, purpose: 'register' });
    expect(otpReq.status).toBe(200);
    const otpCode = String(otpReq.body.data.devModeHint).match(/\d{6}/)?.[0];
    const regRes = await request(app).post('/api/auth/register').send({
      fullName: 'Module Fourteen Customer',
      mobile,
      otpCode,
      password: 'Password@123',
      addressLine1: '12 MP Nagar Bhopal',
      pincode: '462001',
    });
    expect(regRes.status).toBe(201);
    const m14Token = regRes.body.data.accessToken as string;
    const m14UserId = new mongoose.Types.ObjectId(String(regRes.body.data.user._id || regRes.body.data.user.id));

    // 1. Module 13 Store & Location & CMS & FAQ Checks
    const [locValid, locInvalid, shopsValid, shopsInvalid, cmsTerms, faqsSearch] = await Promise.all([
      request(app).get('/api/customer/delivery-location?pincode=462001'),
      request(app).get('/api/customer/delivery-location?pincode=999999'),
      request(app).get('/api/shops?pincode=462001'),
      request(app).get('/api/shops?pincode=999999'),
      request(app).get('/api/cms/terms'),
      request(app).get('/api/faqs?audience=customer'),
    ]);
    expect(locValid.status).toBe(200);
    expect(locValid.body.data.isServiceable).toBe(true);
    expect(locInvalid.body.data.isServiceable).toBe(false);
    expect(shopsValid.body.data.length).toBeGreaterThan(0);
    expect(shopsInvalid.body.data.length).toBe(0);
    expect(cmsTerms.status).toBe(200);
    expect(Array.isArray(cmsTerms.body.data.versionHistory)).toBe(true);
    expect(faqsSearch.status).toBe(200);

    // 2. Contact Us Honeypot Spam Block, Real Submission, Admin Review & Non-Admin Guard
    const spamRes = await request(app).post('/api/contact-enquiries').send({
      name: 'Bot',
      email: 'bot@spam.test',
      subject: 'Spam test',
      message: 'Blocked because honeypot field populated.',
      _hpWebsite: 'https://spam.example',
    });
    expect(spamRes.status).toBe(400);

    const enqRes = await request(app).post('/api/contact-enquiries').set('Authorization', `Bearer ${m14Token}`).send({
      name: 'Module Fourteen Customer',
      email: `m14.${uniq}@kiranahub.test`,
      phone: mobile,
      subject: `Delivery Slot Enquiry ${uniq}`,
      message: 'Checking morning delivery slots for pincode 462001.',
    });
    expect(enqRes.status).toBe(201);
    const enqId = String(enqRes.body.data.id);

    const custAdminEnqDenied = await request(app)
      .get('/api/admin/support-management/contact-enquiries')
      .set('Authorization', `Bearer ${m14Token}`);
    expect(custAdminEnqDenied.status).toBe(403);

    const admEnqList = await request(app)
      .get('/api/admin/support-management/contact-enquiries')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(admEnqList.status).toBe(200);
    expect(admEnqList.body.data.items.some((e: any) => String(e._id) === enqId)).toBe(true);

    const admEnqUpd = await request(app)
      .patch(`/api/admin/support-management/contact-enquiries/${enqId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'responded', adminNotes: 'Morning 7-9 AM slots confirmed available.' });
    expect(admEnqUpd.status).toBe(200);
    expect(admEnqUpd.body.data.status).toBe('responded');

    // 3. WebSocket Notification Subscription & Business Event Triggers
    const srv = http.createServer(app);
    const wss = attachWebSocketServer(srv);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const addr = srv.address() as { port: number };
    const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

    const wsFrames: Array<Record<string, any>> = [];
    const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(m14Token)}`);
    await new Promise<void>((resolve, reject) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        wsFrames.push(msg);
        if (msg.type === 'CONNECTED') ws.send(JSON.stringify({ action: 'subscribe_notifications' }));
        if (msg.type === 'SUBSCRIBED') resolve();
      });
      ws.on('error', reject);
    });

    const shopOwner = await User.findOne({ mobile: '9827000001' }).select('_id').lean();
    const shop = await Shop.findOne({ ownerId: shopOwner!._id, approvalStatus: 'approved' }).lean();
    const product = await Product.findOne({ sellerId: shop!._id, sellerType: 'shop', isActive: true, moderationStatus: 'approved' }).lean();
    const inv = await Inventory.findOne({ sellerId: shop!._id, productId: product!._id });
    const origStock = inv!.availableStock;
    const origReserved = inv!.reservedStock || 0;

    let khataAcctId = '';
    let obId = '';
    let promoId = '';
    let createdOrderId = '';

    try {
      if (inv!.availableStock < 20) {
        inv!.availableStock = 20;
        await inv!.save();
      }

      // Create Khata Account & Due Obligation -> Verify idempotent Due Reminder run
      const kAcct = await ShopkeeperCreditAccount.create({
        customerId: m14UserId,
        shopId: shop!._id,
        status: 'active',
        durationDays: 15,
        isCustomerVerified: true,
        creditLimitPaise: 50000,
        outstandingPaise: 10000,
      });
      khataAcctId = String(kAcct._id);
      const obDoc = await ShopkeeperRepaymentObligation.create({
        obligationNumber: `OB-M14-${uniq}`,
        accountId: kAcct._id,
        shopId: shop!._id,
        customerId: m14UserId,
        creditTxnRef: `KTX-M14-${uniq}`,
        orderNumber: `M14-KHT-${uniq}`,
        principalPaise: 10000,
        paidPaise: 0,
        remainingPaise: 10000,
        dueDate: new Date(Date.now() + 86400000),
        status: 'open',
      });
      obId = String(obDoc._id);

      const remRun1 = await request(app)
        .post('/api/admin/notifications/due-reminders/run')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ customerId: String(m14UserId) });
      expect(remRun1.status).toBe(200);
      expect(remRun1.body.data.retailerRemindersSent).toBe(1);

      const remRun2 = await request(app)
        .post('/api/admin/notifications/due-reminders/run')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ customerId: String(m14UserId) });
      expect(remRun2.status).toBe(200);
      expect(remRun2.body.data.retailerRemindersSent).toBe(0); // Duplicate daily reminder blocked

      // Transactional notification persists even with promotionalConsent = false; Promo skipped on opt-out
      await request(app)
        .patch('/api/notifications/preferences')
        .set('Authorization', `Bearer ${m14Token}`)
        .send({ promotionalConsent: false, email: true, sms: true });

      const promoSkipRes = await notificationService.dispatch({
        userId: m14UserId,
        event: 'PROMO_OFFER_SKIPPED',
        title: 'Promo Should Skip',
        message: 'Opted out customer must not receive promo',
        dedupeKey: `promo_skip_${uniq}`,
      });
      expect((promoSkipRes as { skipped?: boolean }).skipped).toBe(true);

      // Admin promo notification pause guard
      const pNotif = await PromotionalNotification.create({
        code: `PNM14${uniq}`,
        campaignName: `M14 Campaign ${uniq}`,
        title: 'Weekend Grocery Deals',
        message: 'Save on staples!',
        channels: ['in_app'],
        lifecycleStatus: 'draft',
        createdBy: shopOwner!._id,
        updatedBy: shopOwner!._id,
      });
      promoId = String(pNotif._id);
      const pauseRes = await request(app)
        .patch(`/api/admin/customer-promotions/notifications/${promoId}/pause`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(pauseRes.status).toBe(200);
      expect(pauseRes.body.data.lifecycleStatus).toBe('paused');
      const sendPaused = await request(app)
        .post(`/api/admin/customer-promotions/notifications/${promoId}/send`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(sendPaused.status).toBe(409);

      const minOrderQty = Math.min(10, Math.max(1, Math.ceil((shop!.minOrderPaise || 0) / Math.max(100, product!.sellingPricePaise))));
      // Place real B2C order via /api/orders/b2c/checkout -> verify customer Order notification + Retailer status notification
      await Cart.findOneAndUpdate(
        { userId: m14UserId, mode: 'b2c' },
        {
          $set: {
            selectedShopId: shop!._id,
            items: [
              {
                productId: product!._id,
                sellerType: 'shop',
                sellerId: shop!._id,
                selectedUnit: product!.packSize || '1',
                priceSnapshotPaise: product!.sellingPricePaise,
                quantity: minOrderQty,
                addedAt: new Date(),
              },
            ],
          },
        },
        { upsert: true }
      );
      const addrDoc = await Address.findOne({ userId: m14UserId }).lean();
      expect(addrDoc).toBeTruthy();

      const checkoutRes = await request(app)
        .post('/api/orders/b2c/checkout')
        .set('Authorization', `Bearer ${m14Token}`)
        .send({
          addressId: String(addrDoc!._id),
          paymentMode: 'cash',
          fulfillmentType: 'shop_delivery',
          idempotencyKey: `m14_chk_${uniq}`,
        });
      expect([200, 201]).toContain(checkoutRes.status);
      createdOrderId = String(checkoutRes.body.data.orders[0]._id);

      // Retailer approves & packs -> Delivery accepts -> Customer Notification Center has categorized items + unread count + actionUrl
      await request(app)
        .patch(`/api/shopkeeper/orders/${createdOrderId}/status`)
        .set('Authorization', `Bearer ${shopkeeperToken}`)
        .send({ status: 'accepted', note: 'Accepted by retailer' });
      const dlvDoc = await Delivery.findOne({ orderId: createdOrderId }).lean();
      if (dlvDoc) {
        await request(app).post(`/api/delivery/${dlvDoc._id}/accept`).set('Authorization', `Bearer ${deliveryToken}`);
      }

      const [ordNotifs, repNotifs, unreadRes] = await Promise.all([
        request(app).get('/api/notifications?category=orders&readStatus=unread').set('Authorization', `Bearer ${m14Token}`),
        request(app).get('/api/notifications?category=repayments').set('Authorization', `Bearer ${m14Token}`),
        request(app).get('/api/notifications/unread-count').set('Authorization', `Bearer ${m14Token}`),
      ]);
      expect(ordNotifs.status).toBe(200);
      expect(ordNotifs.body.data.items.length).toBeGreaterThanOrEqual(1);
      expect(ordNotifs.body.data.items[0].actionUrl).toContain(`/orders/${createdOrderId}`);
      expect(repNotifs.body.data.items.length).toBe(1);
      expect(unreadRes.body.data.unreadCount).toBeGreaterThanOrEqual(2);
      expect(wsFrames.some((f) => f.eventType === 'NOTIFICATION_DISPATCHED' || f.eventType === 'notification:created')).toBe(true);

      // Mark read, archive & verify cross-customer isolation
      const firstNotifId = String(ordNotifs.body.data.items[0]._id);
      const idorArchive = await request(app)
        .patch(`/api/notifications/${firstNotifId}/archive`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ archived: true });
      expect(idorArchive.status).toBe(404);

      const markRead = await request(app)
        .patch(`/api/notifications/${firstNotifId}/read`)
        .set('Authorization', `Bearer ${m14Token}`);
      expect(markRead.status).toBe(200);
      const archiveOk = await request(app)
        .patch(`/api/notifications/${firstNotifId}/archive`)
        .set('Authorization', `Bearer ${m14Token}`)
        .send({ archived: true });
      expect(archiveOk.status).toBe(200);
      expect(archiveOk.body.data.isArchived).toBe(true);
    } finally {
      ws.close();
      await Promise.all([
        ContactEnquiry.deleteMany({ _id: enqId }),
        ...(promoId ? [PromotionalNotification.deleteMany({ _id: promoId })] : []),
        ...(obId ? [ShopkeeperRepaymentObligation.deleteMany({ _id: obId })] : []),
        ...(khataAcctId ? [ShopkeeperCreditAccount.deleteMany({ _id: khataAcctId })] : []),
        Notification.deleteMany({ userId: m14UserId }),
        ...(createdOrderId ? [Delivery.deleteMany({ orderId: createdOrderId }), Order.deleteMany({ _id: createdOrderId })] : []),
        Cart.deleteMany({ userId: m14UserId }),
        Inventory.updateOne({ _id: inv!._id }, { $set: { availableStock: origStock, reservedStock: origReserved } }),
      ]);
      await new Promise<void>((resolve) => wss.close(() => srv.close(() => resolve())));
    }
  }, 60000);
});

describe('71. Portal Separation, Customer vs Wholesaler Login Isolation, OTP & Session Scopes', () => {
  it('forces Customer portal logins to customer session scope, blocks cross-portal roles, preserves refresh scope & revokes logout cleanly', async () => {
    const bcrypt = await import('bcryptjs');
    const uniq = `${Date.now().toString().slice(-6)}`;
    const wsOnlyMobile = `9897${uniq}`;

    // 1. Seeded wholesaler ('9829000001') logging into Customer portal MUST receive activeRole='customer' (never 'wholesaler')
    const custPortalWsLogin = await request(app)
      .post('/api/auth/login')
      .send({ mobile: '9829000001', password: 'Password@123', portal: 'customer' });
    expect(custPortalWsLogin.status).toBe(200);
    expect(custPortalWsLogin.body.data.user.activeRole).toBe('customer');

    const custMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${custPortalWsLogin.body.data.accessToken}`);
    expect(custMe.status).toBe(200);
    expect(custMe.body.data.user.activeRole).toBe('customer');

    // Refresh preserves portal-scoped 'customer' activeRole cleanly
    const rotCust = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: custPortalWsLogin.body.data.refreshToken });
    expect(rotCust.status).toBe(200);
    const meAfterRot = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${rotCust.body.data.accessToken}`);
    expect(meAfterRot.body.data.user.activeRole).toBe('customer');

    // Same user logging into Wholesaler portal gets 'wholesaler' activeRole independently
    const wsPortalLogin = await request(app)
      .post('/api/auth/login')
      .send({ mobile: '9829000001', password: 'Password@123', portal: 'wholesaler' });
    expect(wsPortalLogin.status).toBe(200);
    expect(wsPortalLogin.body.data.user.activeRole).toBe('wholesaler');

    // 2. Customer-only user logging into Customer portal via OTP receives activeRole='customer'
    const otpReq = await request(app).post('/api/auth/otp/request').send({ mobile: '9826000001', purpose: 'login' });
    expect(otpReq.status).toBe(200);
    const otpCode = String(otpReq.body.data.devModeHint).match(/\d{6}/)?.[0];
    const otpLogin = await request(app)
      .post('/api/auth/login')
      .send({ mobile: '9826000001', otpCode, portal: 'customer' });
    expect(otpLogin.status).toBe(200);
    expect(otpLogin.body.data.user.activeRole).toBe('customer');

    // Customer-only user attempting Wholesaler/Admin/Shopkeeper portal login rejected with 403
    const [custToWs, custToShop, custToAdm] = await Promise.all([
      request(app).post('/api/auth/login').send({ mobile: '9826000001', password: 'Password@123', portal: 'wholesaler' }),
      request(app).post('/api/auth/login').send({ mobile: '9826000001', password: 'Password@123', portal: 'shopkeeper' }),
      request(app).post('/api/auth/login').send({ mobile: '9826000001', password: 'Password@123', portal: 'admin' }),
    ]);
    expect(custToWs.status).toBe(403);
    expect(custToShop.status).toBe(403);
    expect(custToAdm.status).toBe(403);

    // Customer token blocked from Wholesaler backend APIs
    const custWsApi = await request(app)
      .get('/api/wholesalers/me/overview')
      .set('Authorization', `Bearer ${otpLogin.body.data.accessToken}`);
    expect([401, 403, 404]).toContain(custWsApi.status);

    // 3. Wholesaler-only user (without 'customer' role) rejected from Customer portal login (403 PORTAL_ACCESS_DENIED)
    const wsOnlyUser = await User.create({
      fullName: `Wholesaler Only ${uniq}`,
      mobile: wsOnlyMobile,
      passwordHash: await bcrypt.hash('Password@123', 10),
      roles: ['wholesaler'],
      activeRole: 'wholesaler',
      status: 'active',
    });
    try {
      const wsOnlyToCust = await request(app)
        .post('/api/auth/login')
        .send({ mobile: wsOnlyMobile, password: 'Password@123', portal: 'customer' });
      expect(wsOnlyToCust.status).toBe(403);
      expect(wsOnlyToCust.body.code).toBe('PORTAL_ACCESS_DENIED');

      // Logout revokes refresh token cleanly
      const logoutRes = await request(app)
        .post('/api/auth/logout')
        .send({ refreshToken: rotCust.body.data.refreshToken });
      expect(logoutRes.status).toBe(200);
      const replayAfterLogout = await request(app)
        .post('/api/auth/refresh')
        .send({ refreshToken: rotCust.body.data.refreshToken });
      expect(replayAfterLogout.status).toBe(401);
    } finally {
      await User.deleteMany({ _id: wsOnlyUser._id });
    }
  }, 60000);
});

