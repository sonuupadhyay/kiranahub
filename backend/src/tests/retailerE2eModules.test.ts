import http from 'http';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { connectDB } from '../config/db.js';
import { PincodeServiceArea, Shop, Wholesaler } from '../models/Business.js';
import { Category, Inventory, Product } from '../models/Catalog.js';
import { SupplierCreditAccount } from '../models/Finance.js';
import { ShopkeeperCreditAccount } from '../models/Finance.js';
import { LegalAgreement } from '../models/LegalAgreementManagement.js';
import { Order, PosBill } from '../models/Orders.js';
import { Notification } from '../models/Platform.js';
import {
  RetailerBankAccount,
  RetailerB2BPurchaseReceipt,
  RetailerStaffAuditLog,
} from '../models/RetailerErp.js';
import { Address, User, UserRole } from '../models/User.js';
import { seedDatabase } from '../seeds/seed.js';
import { clearIfscCacheForTesting } from '../services/bankLookupService.js';
import { signHmac } from '../utils/crypto.js';

const app = createApp();

let ifscMockServer: http.Server;
let prevIfscBaseUrl: string | undefined;

let adminToken = '';
let deliveryToken = '';
let customerToken = '';

beforeAll(async () => {
  await connectDB('mongodb://127.0.0.1:27017/kiranasetu_test_m17_e2e');
  await seedDatabase(true);

  ifscMockServer = http.createServer((req, res) => {
    const code = decodeURIComponent(String(req.url || '/').replace(/^\//, '')).toUpperCase();
    if (code === 'SBIN0001234') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          IFSC: 'SBIN0001234',
          BANK: 'State Bank of India',
          BANKCODE: 'SBIN',
          BRANCH: 'Bhopal Main Branch',
          ADDRESS: 'TT Nagar, Bhopal',
          CITY: 'Bhopal',
          DISTRICT: 'Bhopal',
          STATE: 'Madhya Pradesh',
          MICR: '462002002',
          NEFT: true,
          RTGS: true,
          IMPS: true,
          UPI: true,
        })
      );
      return;
    }
    if (code === 'HDFC0000123') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          IFSC: 'HDFC0000123',
          BANK: 'HDFC Bank',
          BANKCODE: 'HDFC',
          BRANCH: 'MP Nagar Zone II',
          CITY: 'Bhopal',
          DISTRICT: 'Bhopal',
          STATE: 'Madhya Pradesh',
          MICR: '462240002',
          NEFT: true,
          RTGS: true,
          IMPS: true,
          UPI: true,
        })
      );
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  await new Promise<void>((resolve) => {
    ifscMockServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = ifscMockServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  prevIfscBaseUrl = process.env.IFSC_LOOKUP_BASE_URL;
  process.env.IFSC_LOOKUP_BASE_URL = `http://127.0.0.1:${port}`;
  clearIfscCacheForTesting();

  const login = async (mobile: string, portal?: string) => {
    const res = await request(app).post('/api/auth/login').send({ mobile, password: 'Password@123', ...(portal ? { portal } : {}) });
    return res.body.data.accessToken as string;
  };

  adminToken = await login('9999000001', 'admin');
  deliveryToken = await login('9825000001');
  customerToken = await login('9826000001');
}, 120000);

afterAll(async () => {
  if (prevIfscBaseUrl === undefined) delete process.env.IFSC_LOOKUP_BASE_URL;
  else process.env.IFSC_LOOKUP_BASE_URL = prevIfscBaseUrl;
  clearIfscCacheForTesting();
  if (ifscMockServer) {
    await new Promise<void>((resolve) => ifscMockServer.close(() => resolve()));
  }
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

describe('Module 16 + Module 17 + Full B2C & B2B E2E Workflows', () => {
  it('1. Module 16 E2E: enforces custom staffCode, avatarUrl, invitations, granular RBAC, JWT tokenVersion revocation, suspension & immutable logs', async () => {
    const uniq = String(Date.now()).slice(-6);
    const ownerMob = `9710${uniq}`;
    const staffAMob = `9711${uniq}`;
    const staffBMob = `9712${uniq}`;

    await request(app).post('/api/auth/register').send({
      fullName: 'M16 Store Owner',
      mobile: ownerMob,
      password: 'Password@123',
      role: 'retail_shopkeeper',
    });
    const ownerUser = await User.findOne({ mobile: ownerMob });
    await User.updateOne({ _id: ownerUser!._id }, { $addToSet: { roles: 'retail_shopkeeper' }, $set: { activeRole: 'retail_shopkeeper', status: 'active' } });
    await UserRole.findOneAndUpdate({ userId: ownerUser!._id, role: 'retail_shopkeeper' }, { approvalStatus: 'approved' }, { upsert: true });

    const shop = await Shop.create({
      ownerId: ownerUser!._id,
      name: `M16 Grocery ${uniq}`,
      slug: `m16-grocery-${uniq}`,
      mobile: ownerMob,
      address: '12 Main Market',
      city: 'Bhopal',
      state: 'Madhya Pradesh',
      pincode: '462001',
      serviceablePincodes: ['462001'],
      approvalStatus: 'approved',
      accountStatus: 'active',
      isOpen: true,
      acceptingOrders: true,
    });

    const cat = await Category.findOne({ isActive: true }).lean();
    const prod = await Product.create({
      sellerType: 'shop',
      sellerId: shop._id,
      categoryId: cat?._id || shop._id,
      name: `M16 Basmati Rice ${uniq}`,
      brand: 'RoyalGrain',
      slug: `m16-rice-${uniq}`,
      sku: `M16-RC-${uniq}`,
      unit: 'bag',
      packSize: '5 kg',
      mrpPaise: 50000,
      sellingPricePaise: 45000,
      isActive: true,
      moderationStatus: 'approved',
    });
    await Inventory.create({ sellerType: 'shop', sellerId: shop._id, productId: prod._id, availableStock: 25, reservedStock: 0 });

    const cust = await User.findOne({ mobile: '9826000001' }).lean();
    const ord = await Order.create({
      orderNumber: `M16-ORD-${uniq}`,
      orderType: 'b2c',
      buyerId: cust!._id,
      sellerType: 'shop',
      sellerId: shop._id,
      items: [{ productId: prod._id, name: prod.name, sku: prod.sku, quantity: 1, unitPricePaise: 45000, taxPaise: 0, lineTotalPaise: 45000 }],
      status: 'pending_acceptance',
      paymentMode: 'upi',
      paymentStatus: 'paid',
      fulfillmentType: 'shop_delivery',
      deliveryAddress: { recipientName: 'Customer', mobile: '9826000001', line1: 'Arera', pincode: '462001', city: 'Bhopal', state: 'MP' },
      subtotalPaise: 45000,
      sellerPayablePaise: 45000,
      totalPaise: 45000,
    });

    const ownerToken = await request(app)
      .post('/api/auth/login')
      .send({ mobile: ownerMob, password: 'Password@123', portal: 'shopkeeper' })
      .then((r) => r.body.data.accessToken as string);

    // Custom role creation & duplicate guard
    const roleRes = await request(app).post('/api/retailer/staff/roles').set('Authorization', `Bearer ${ownerToken}`).send({
      name: 'B2C Order Accepter',
      permissions: ['dashboard.view', 'orders.b2c.view', 'orders.b2c.accept'],
    });
    expect(roleRes.status).toBe(201);
    const customRoleId = roleRes.body.data._id as string;
    const customRoleCode = roleRes.body.data.roleCode as string;

    // Direct password creation with explicit custom Staff ID + avatarUrl + inactive status -> then duplicate Staff ID guard
    const directRes = await request(app).post('/api/retailer/staff/members').set('Authorization', `Bearer ${ownerToken}`).send({
      staffCode: `STF-C-${uniq}`,
      fullName: 'Direct Staff User',
      mobile: staffAMob,
      avatarUrl: '/api/cms/media/avatar-sample.png',
      designation: 'Shift Assistant',
      department: 'Counter',
      roleCode: customRoleCode,
      activationMode: 'direct_password',
      password: 'Password@123',
      status: 'inactive',
    });
    expect(directRes.status).toBe(201);
    expect(directRes.body.data.member.staffCode).toBe(`STF-C-${uniq}`);
    expect(directRes.body.data.member.status).toBe('inactive');

    // Duplicate Staff ID rejected cleanly (409)
    const dupCodeRes = await request(app).post('/api/retailer/staff/members').set('Authorization', `Bearer ${ownerToken}`).send({
      staffCode: `STF-C-${uniq}`,
      fullName: 'Other User',
      mobile: `9719${uniq}`,
      roleCode: customRoleCode,
      activationMode: 'direct_password',
      password: 'Password@123',
    });
    expect(dupCodeRes.status).toBe(409);

    // Inactive staff cannot log in
    const inactiveLoginRes = await request(app)
      .post('/api/auth/login')
      .send({ mobile: staffAMob, password: 'Password@123', portal: 'shopkeeper' });
    expect(inactiveLoginRes.status).toBe(403);

    // Invitation flow (single-use token)
    const inviteRes = await request(app).post('/api/retailer/staff/members').set('Authorization', `Bearer ${ownerToken}`).send({
      fullName: 'Invited Order Staff',
      mobile: staffBMob,
      email: `inv_${uniq}@store.in`,
      roleCode: customRoleCode,
      activationMode: 'invitation',
      deliveryChannel: 'email',
    });
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.data.providerDelivered).toBe(false);
    expect(inviteRes.body.data.providerStatus).toBe('unconfigured_provider');
    const rawTok = inviteRes.body.data.testActivationToken as string;
    const invMemberId = inviteRes.body.data.member._id as string;

    expect((await request(app).get(`/api/retailer/staff-invitations/${rawTok}`)).status).toBe(200);
    expect((await request(app).post('/api/retailer/staff-invitations/accept').send({ token: rawTok, password: 'Password@123' })).status).toBe(200);
    expect((await request(app).post('/api/retailer/staff-invitations/accept').send({ token: rawTok, password: 'Password@123' })).status).toBe(410);

    const staffBToken = await request(app)
      .post('/api/auth/login')
      .send({ mobile: staffBMob, password: 'Password@123', portal: 'shopkeeper' })
      .then((r) => r.body.data.accessToken as string);

    // Granular permissions enforcement
    expect((await request(app).post(`/api/retailer/b2c-orders/${ord._id}/accept`).set('Authorization', `Bearer ${staffBToken}`).send({ note: 'Accepted' })).status).toBe(200);
    expect((await request(app).post('/api/retailer/inventory/adjustments').set('Authorization', `Bearer ${staffBToken}`).send({ productId: String(prod._id), physicallyCountedStock: 10, adjustmentType: 'physical_count', reason: 'Denied' })).status).toBe(403);
    expect((await request(app).get('/api/retailer/finance/dashboard').set('Authorization', `Bearer ${staffBToken}`)).status).toBe(403);
    expect((await request(app).patch(`/api/retailer/staff/members/${invMemberId}`).set('Authorization', `Bearer ${staffBToken}`).send({ customPermissions: ['finance.manage'] })).status).toBe(403);

    // Role retirement guard while staff assigned
    expect((await request(app).delete(`/api/retailer/staff/roles/${customRoleId}`).set('Authorization', `Bearer ${ownerToken}`)).status).toBe(400);

    // Permission update invalidates old JWT immediately via tokenVersion
    expect((await request(app).patch(`/api/retailer/staff/members/${invMemberId}`).set('Authorization', `Bearer ${ownerToken}`).send({ customPermissions: ['inventory.view'] })).status).toBe(200);
    expect((await request(app).get('/api/retailer/inventory/overview').set('Authorization', `Bearer ${staffBToken}`)).status).toBe(401);

    // Activity logs immutable
    const logs = await request(app).get('/api/retailer/staff/activity-logs').set('Authorization', `Bearer ${ownerToken}`);
    expect(logs.status).toBe(200);
    const firstLogId = logs.body.data.rows[0]._id as string;
    expect((await request(app).delete(`/api/retailer/staff/activity-logs/${firstLogId}`).set('Authorization', `Bearer ${ownerToken}`)).status).toBe(403);
    await expect(RetailerStaffAuditLog.updateOne({ _id: firstLogId }, { $set: { action: 'HACK' } })).rejects.toThrow();
  }, 60000);

  it('2. Module 17 E2E: enforces settings dashboard, bank destination safeguard, private docs & expiry, pincode bulk coverage, security 2FA/password & historical immutability', async () => {
    const uniq = String(Date.now()).slice(-6);
    const ownerMob = `9720${uniq}`;
    const otherMob = `9721${uniq}`;
    const staffMob = `9722${uniq}`;

    await Promise.all([
      request(app).post('/api/auth/register').send({ fullName: 'M17 Owner', mobile: ownerMob, password: 'Password@123', role: 'retail_shopkeeper' }),
      request(app).post('/api/auth/register').send({ fullName: 'M17 Other Owner', mobile: otherMob, password: 'Password@123', role: 'retail_shopkeeper' }),
    ]);
    const [ownerUser, otherUser] = await Promise.all([User.findOne({ mobile: ownerMob }), User.findOne({ mobile: otherMob })]);
    await Promise.all([
      User.updateMany({ _id: { $in: [ownerUser!._id, otherUser!._id] } }, { $addToSet: { roles: 'retail_shopkeeper' }, $set: { activeRole: 'retail_shopkeeper', status: 'active' } }),
      UserRole.findOneAndUpdate({ userId: ownerUser!._id, role: 'retail_shopkeeper' }, { approvalStatus: 'approved' }, { upsert: true }),
      UserRole.findOneAndUpdate({ userId: otherUser!._id, role: 'retail_shopkeeper' }, { approvalStatus: 'approved' }, { upsert: true }),
    ]);

    const [shopA, shopB] = await Promise.all([
      Shop.create({
        ownerId: ownerUser!._id,
        name: `M17 Store Alpha ${uniq}`,
        slug: `m17-alpha-${uniq}`,
        mobile: ownerMob,
        address: '101 New Market',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: '462001',
        serviceablePincodes: ['462001'],
        deliveryFeePaise: 2500,
        approvalStatus: 'approved',
        accountStatus: 'active',
        isOpen: true,
        acceptingOrders: true,
      }),
      Shop.create({
        ownerId: otherUser!._id,
        name: `M17 Store Beta ${uniq}`,
        slug: `m17-beta-${uniq}`,
        mobile: otherMob,
        address: '202 Old Market',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: '462001',
        serviceablePincodes: ['462001'],
        approvalStatus: 'approved',
        accountStatus: 'active',
        isOpen: true,
      }),
    ]);

    const cust = await User.findOne({ mobile: '9826000001' }).lean();
    // Pre-existing historical order before store/delivery edits (MUST remain immutable!)
    const histOrder = await Order.create({
      orderNumber: `M17-HIST-${uniq}`,
      orderType: 'b2c',
      buyerId: cust!._id,
      sellerType: 'shop',
      sellerId: shopA._id,
      items: [],
      status: 'delivered',
      paymentMode: 'upi',
      paymentStatus: 'paid',
      fulfillmentType: 'shop_delivery',
      deliveryAddress: { recipientName: 'Customer', mobile: '9826000001', line1: 'Arera', pincode: '462001', city: 'Bhopal', state: 'MP' },
      subtotalPaise: 15000,
      deliveryFeePaise: 2500,
      sellerPayablePaise: 17500,
      totalPaise: 17500,
    });

    const ownerToken = await request(app).post('/api/auth/login').send({ mobile: ownerMob, password: 'Password@123', portal: 'shopkeeper' }).then((r) => r.body.data.accessToken as string);
    const otherToken = await request(app).post('/api/auth/login').send({ mobile: otherMob, password: 'Password@123', portal: 'shopkeeper' }).then((r) => r.body.data.accessToken as string);

    // 1. Settings Dashboard
    const stgDash = await request(app).get('/api/retailer/settings/dashboard').set('Authorization', `Bearer ${ownerToken}`);
    expect(stgDash.status).toBe(200);
    expect(stgDash.body.data.summary.storeProfileCompletionPct).toBeGreaterThan(0);
    expect(stgDash.body.data.pendingVerifications.length).toBeGreaterThan(0);

    // 2. Store Profile + Delivery Settings update -> historical Order fee/snapshot untouched
    expect(
      (await request(app).put('/api/retailer/store/profile').set('Authorization', `Bearer ${ownerToken}`).send({
        name: `M17 Store Alpha Renamed ${uniq}`,
        description: 'Complete enterprise kirana supermarket',
        shopType: 'Supermarket & Mini Mart',
        mobile: ownerMob,
      })).status
    ).toBe(200);
    expect(
      (await request(app).put('/api/retailer/store/delivery-settings').set('Authorization', `Bearer ${ownerToken}`).send({
        deliveryAvailable: true,
        deliveryRadiusKm: 8,
        deliveryUnit: 'km',
        estimatedDeliveryMins: 35,
        minOrderPaise: 19900,
        deliveryFeePaise: 4900,
        freeDeliveryAbovePaise: 99900,
      })).status
    ).toBe(200);
    const histAfter = await Order.findById(histOrder._id).lean();
    expect(histAfter?.deliveryFeePaise).toBe(2500);
    expect(histAfter?.totalPaise).toBe(17500);

    // 3. Bank Details: Verified payout destination safeguard + masking + deactivate
    const bank1Res = await request(app).put('/api/retailer/finance/bank-details').set('Authorization', `Bearer ${ownerToken}`).send({
      accountHolderName: 'M17 Owner',
      accountNumber: '123456789012',
      confirmAccountNumber: '123456789012',
      ifscCode: 'SBIN0001234',
      bankName: 'State Bank of India',
      bankCode: 'SBIN',
      accountType: 'current',
      setPrimary: true,
    });
    expect(bank1Res.status).toBe(200);
    const bank1Id = bank1Res.body.data.account._id as string;
    expect(bank1Res.body.data.account.accountNumberMasked).toMatch(/^\*+9012$/);

    // Self-verify blocked (403)
    expect((await request(app).post('/api/retailer/finance/bank-details/verify').set('Authorization', `Bearer ${ownerToken}`)).status).toBe(403);

    // Simulate Admin verification of Bank 1
    await RetailerBankAccount.updateOne({ _id: bank1Id }, { $set: { verificationStatus: 'verified' } });
    await Shop.updateOne({ _id: shopA._id }, { $set: { 'bankDetails.verificationStatus': 'verified' } });

    // Adding unverified Bank 2 MUST NOT overwrite primary payout destination Bank 1
    const bank2Res = await request(app).put('/api/retailer/finance/bank-details').set('Authorization', `Bearer ${ownerToken}`).send({
      accountHolderName: 'M17 Secondary',
      accountNumber: '987654321098',
      confirmAccountNumber: '987654321098',
      ifscCode: 'HDFC0000123',
      bankName: 'HDFC Bank',
      bankCode: 'HDFC',
      accountType: 'current',
      setPrimary: true,
    });
    expect(bank2Res.status).toBe(200);
    expect(bank2Res.body.data.account.isPrimary).toBe(false);
    const bank2Id = bank2Res.body.data.account._id as string;

    // Switching primary to unverified Bank 2 rejected (400) while Bank 1 verified exists
    expect((await request(app).post(`/api/retailer/finance/bank-details/${bank2Id}/primary`).set('Authorization', `Bearer ${ownerToken}`)).status).toBe(400);
    // Deactivating non-primary Bank 2 succeeds; deactivating primary Bank 1 blocked
    expect((await request(app).post(`/api/retailer/finance/bank-details/${bank1Id}/deactivate`).set('Authorization', `Bearer ${ownerToken}`)).status).toBe(400);
    expect((await request(app).post(`/api/retailer/finance/bank-details/${bank2Id}/deactivate`).set('Authorization', `Bearer ${ownerToken}`)).status).toBe(200);

    // 4. Business Documents: private upload, expiry reminder, private authenticated viewer, reject -> resubmit versioning
    const soonDate = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
    const docUp1 = await request(app)
      .post('/api/retailer/settings/documents')
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('docType', 'fssai_license')
      .field('name', 'FSSAI Certificate 2026')
      .field('expiresAt', soonDate)
      .attach('file', pdfBuf, 'fssai.pdf');
    expect(docUp1.status).toBe(201);
    expect(docUp1.body.data.status).toBe('submitted');
    expect(docUp1.body.data.isExpiringSoon).toBe(true);
    const docId = docUp1.body.data.docId as string;

    // Unauthenticated & cross-tenant access blocked on private view endpoint
    expect((await request(app).get(`/api/retailer/settings/documents/${docId}/view`)).status).toBe(401);
    expect((await request(app).get(`/api/retailer/settings/documents/${docId}/view`).set('Authorization', `Bearer ${otherToken}`)).status).toBe(404);
    expect((await request(app).get(`/api/retailer/settings/documents/${docId}/view`).set('Authorization', `Bearer ${ownerToken}`)).status).toBe(200);

    // Admin rejects -> Retailer resubmits -> version increments & status returns to submitted
    expect((await request(app).put(`/api/admin/retailers/${shopA._id}/documents/${docId}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'rejected', reason: 'Blurry copy' })).status).toBe(200);
    const docResub = await request(app)
      .post('/api/retailer/settings/documents')
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('docType', 'fssai_license')
      .field('name', 'FSSAI Certificate Clear')
      .attach('file', pdfBuf, 'fssai_v2.pdf');
    expect(docResub.status).toBe(201);
    expect(docResub.body.data.status).toBe('submitted');
    expect(docResub.body.data.version).toBe(2);
    expect(docResub.body.data.previousVersionsCount).toBe(1);

    // 5. PIN Code Coverage search & bulk import
    await PincodeServiceArea.findOneAndUpdate(
      { pincode: '462003' },
      { pincode: '462003', areaName: 'Arera Colony', city: 'Bhopal', state: 'Madhya Pradesh', isServiceable: true, b2cServiceable: true, retailerAvailable: true },
      { upsert: true }
    );
    const pinSearch = await request(app).get('/api/retailer/settings/pincodes/search?q=462003').set('Authorization', `Bearer ${ownerToken}`);
    expect(pinSearch.status).toBe(200);
    expect(pinSearch.body.data.items.some((i: { pincode: string }) => i.pincode === '462003')).toBe(true);

    const bulkRes = await request(app).post('/api/retailer/settings/pincodes/bulk').set('Authorization', `Bearer ${ownerToken}`).send({
      pincodes: ['462003', '462001', '12345'],
    });
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.body.data.added).toContain('462003');
    expect(bulkRes.body.data.skipped.length).toBeGreaterThanOrEqual(1);
    expect(bulkRes.body.data.rejected.length).toBe(1);

    // 6. Notification preferences (Security alerts cannot be suppressed!)
    const notifPut = await request(app).put('/api/retailer/settings/notifications').set('Authorization', `Bearer ${ownerToken}`).send({
      promotions: false,
      staffSecurityAlerts: false,
      inAppEnabled: false,
      quietHoursEnabled: true,
      quietHoursStart: '23:00',
      quietHoursEnd: '06:00',
    });
    expect(notifPut.status).toBe(200);
    expect(notifPut.body.data.preferences.promotions).toBe(false);
    expect(notifPut.body.data.preferences.staffSecurityAlerts).toBe(true);
    expect(notifPut.body.data.preferences.inAppEnabled).toBe(true);
    expect((await request(app).post('/api/retailer/settings/notifications/reset').set('Authorization', `Bearer ${ownerToken}`)).body.data.preferences.promotions).toBe(true);

    // 7. Legal Agreements explicit consent
    const ag = await LegalAgreement.create({
      agreementRef: `LGL-${uniq}`,
      agreementType: 'retailer',
      title: 'Retailer Platform Agreement',
      partnerType: 'shop',
      partnerId: shopA._id,
      partnerName: shopA.name,
      recipientUserId: ownerUser!._id,
      recipientName: ownerUser!.fullName,
      version: 2,
      draftContent: 'Official Retailer Agreement v2 terms.',
      resolvedSnapshot: 'Official Retailer Agreement v2 terms.',
      contentHash: signHmac(`LGL-${uniq}:2`),
      status: 'issued',
      issuedByName: 'Super Admin',
    });
    const agList = await request(app).get('/api/retailer/settings/agreements').set('Authorization', `Bearer ${ownerToken}`);
    expect(agList.status).toBe(200);
    expect(agList.body.data.agreements[0].requiresAcceptance).toBe(true);

    expect(
      (await request(app).post(`/api/agreements/my/${ag._id}/respond`).set('Authorization', `Bearer ${ownerToken}`).send({
        decision: 'accepted',
        declarationChecked: true,
      })).status
    ).toBe(201);
    const agListAfter = await request(app).get('/api/retailer/settings/agreements').set('Authorization', `Bearer ${ownerToken}`);
    expect(agListAfter.body.data.agreements[0].requiresAcceptance).toBe(false);

    // 8. Support Ticket scoped creation & cross-tenant isolation
    const tktRes = await request(app).post('/api/support').set('Authorization', `Bearer ${ownerToken}`).send({
      category: 'payout',
      subject: 'Verify Bank Settlement Cycle',
      description: 'Need confirmation on payout settlement schedule.',
    });
    expect(tktRes.status).toBe(201);
    const tktId = tktRes.body.data._id as string;
    expect((await request(app).get(`/api/support/${tktId}`).set('Authorization', `Bearer ${otherToken}`)).status).toBe(403);

    // 9. Security: Staff cannot toggle owner 2FA, weak password blocked, password change invalidates old JWT, logout-all revokes all sessions
    await request(app).post('/api/retailer/staff/members').set('Authorization', `Bearer ${ownerToken}`).send({
      fullName: 'Settings Staff',
      mobile: staffMob,
      roleCode: 'store_manager',
      activationMode: 'direct_password',
      password: 'Password@123',
    });
    const staffToken = await request(app).post('/api/auth/login').send({ mobile: staffMob, password: 'Password@123', portal: 'shopkeeper' }).then((r) => r.body.data.accessToken as string);
    expect((await request(app).post('/api/retailer/settings/security/2fa').set('Authorization', `Bearer ${staffToken}`).send({ enabled: true })).status).toBe(403);
    expect((await request(app).post('/api/retailer/settings/security/2fa').set('Authorization', `Bearer ${ownerToken}`).send({ enabled: true })).status).toBe(200);

    expect((await request(app).post('/api/retailer/settings/security/change-password').set('Authorization', `Bearer ${ownerToken}`).send({ currentPassword: 'Password@123', newPassword: 'weak' })).status).toBe(400);
    const chPwRes = await request(app).post('/api/retailer/settings/security/change-password').set('Authorization', `Bearer ${ownerToken}`).send({ currentPassword: 'Password@123', newPassword: 'StrongPass@999' });
    expect(chPwRes.status).toBe(200);
    const freshOwnerToken = chPwRes.body.data.accessToken as string;
    // Old owner JWT immediately rejected via tokenVersion!
    expect((await request(app).get('/api/retailer/settings/security').set('Authorization', `Bearer ${ownerToken}`)).status).toBe(401);
    expect((await request(app).get('/api/retailer/settings/security').set('Authorization', `Bearer ${freshOwnerToken}`)).status).toBe(200);

    expect((await request(app).post('/api/retailer/settings/security/logout-all').set('Authorization', `Bearer ${freshOwnerToken}`)).status).toBe(200);
    expect((await request(app).get('/api/retailer/settings/security').set('Authorization', `Bearer ${freshOwnerToken}`)).status).toBe(401);
    expect(Boolean(shopB)).toBe(true);
  }, 60000);

  it('3. WORKFLOW A E2E: Retailer Registration -> Admin Approval -> Store Setup -> Product & Stock -> Customer Order -> Accept -> Pack -> Delivery POD -> Commission/Finance Settlement & Refund', async () => {
    const uniq = String(Date.now()).slice(-6);
    const regMob = `9730${uniq}`;
    const staffMob = `9731${uniq}`;
    const unauthStaffMob = `9732${uniq}`;

    await request(app).post('/api/auth/register').send({
      fullName: 'Workflow A Retailer',
      mobile: regMob,
      password: 'Password@123',
      role: 'customer',
    });
    const regToken = await request(app).post('/api/auth/login').send({ mobile: regMob, password: 'Password@123' }).then((r) => r.body.data.accessToken as string);

    // Step 1: Retailer Registration
    const regShopRes = await request(app).post('/api/shopkeeper/register').set('Authorization', `Bearer ${regToken}`).send({
      name: `Workflow A Kirana ${uniq}`,
      mobile: regMob,
      address: '44 DB City Road',
      pincode: '462001',
      serviceablePincodes: ['462001'],
      city: 'Bhopal',
      state: 'Madhya Pradesh',
      minOrderPaise: 9900,
    });
    expect(regShopRes.status).toBe(201);
    const shopId = regShopRes.body.data._id as string;

    // Pending retailer blocked before Admin approval!
    expect((await request(app).get('/api/retailer/store').set('Authorization', `Bearer ${regToken}`)).status).toBe(403);

    // Step 2: Admin Approval
    expect(
      (await request(app).put(`/api/admin/retailers/${shopId}/approve`).set('Authorization', `Bearer ${adminToken}`).send({
        decision: 'approved',
        activateImmediately: true,
        internalNotes: 'Approved for E2E test',
      })).status
    ).toBe(200);
    const retToken = await request(app).post('/api/auth/login').send({ mobile: regMob, password: 'Password@123', portal: 'shopkeeper' }).then((r) => r.body.data.accessToken as string);

    // Step 3: Store Setup (Bank, PINs, Delivery)
    expect((await request(app).put('/api/retailer/finance/bank-details').set('Authorization', `Bearer ${retToken}`).send({
      accountHolderName: 'Workflow A Owner',
      accountNumber: '112233445566',
      confirmAccountNumber: '112233445566',
      ifscCode: 'SBIN0001234',
      bankName: 'State Bank of India',
      bankCode: 'SBIN',
      accountType: 'current',
      setPrimary: true,
    })).status).toBe(200);

    // Step 4 & 5: Product Listing & Initial Inventory Setup
    const cat = await Category.findOne({ isActive: true }).lean();
    const prodRes = await request(app).post('/api/shopkeeper/products').set('Authorization', `Bearer ${retToken}`).send({
      name: `Workflow A Premium Atta ${uniq}`,
      brand: 'Shakti',
      sku: `WFA-ATT-${uniq}`,
      packSize: '10 kg',
      unit: 'bag',
      categoryId: String(cat!._id),
      mrpPaise: 50000,
      sellingPricePaise: 40000,
      initialStock: 10,
      gstBps: 500,
    });
    expect([200, 201]).toContain(prodRes.status);
    const prodId = prodRes.body.data.product._id as string;
    await Product.updateOne({ _id: prodId }, { $set: { moderationStatus: 'approved', status: 'active', isActive: true } });

    // Create authorized Order Accepter/Packer staff + unauthorized Viewer staff
    await request(app).post('/api/retailer/staff/members').set('Authorization', `Bearer ${retToken}`).send({
      fullName: 'Order Packer Staff',
      mobile: staffMob,
      roleCode: 'order_processing_staff',
      activationMode: 'direct_password',
      password: 'Password@123',
    });
    const invViewerRole = await request(app).post('/api/retailer/staff/roles').set('Authorization', `Bearer ${retToken}`).send({
      name: 'Viewer Only Role',
      permissions: ['dashboard.view', 'orders.b2c.view'],
    });
    await request(app).post('/api/retailer/staff/members').set('Authorization', `Bearer ${retToken}`).send({
      fullName: 'Viewer Staff',
      mobile: unauthStaffMob,
      roleCode: invViewerRole.body.data.roleCode,
      activationMode: 'direct_password',
      password: 'Password@123',
    });
    const orderStaffToken = await request(app).post('/api/auth/login').send({ mobile: staffMob, password: 'Password@123', portal: 'shopkeeper' }).then((r) => r.body.data.accessToken as string);
    const unauthStaffToken = await request(app).post('/api/auth/login').send({ mobile: unauthStaffMob, password: 'Password@123', portal: 'shopkeeper' }).then((r) => r.body.data.accessToken as string);

    // Step 6: Customer Discovery -> Cart -> Payment Failure -> Retry -> Verified Payment
    const custUser = await User.findOne({ mobile: '9826000001' }).lean();
    const custAddr = await Address.findOne({ userId: custUser!._id }).lean();

    // Non-serviceable PIN blocked
    expect((await request(app).post('/api/carts/items').set('Authorization', `Bearer ${customerToken}`).send({ mode: 'b2c', productId: prodId, quantity: 2, pincode: '999999' })).status).toBe(400);

    // Clear & add 2 qty to cart cleanly
    expect((await request(app).post('/api/carts/items').set('Authorization', `Bearer ${customerToken}`).send({ mode: 'b2c', productId: prodId, quantity: 2, pincode: '462001', conflictAction: 'clear_and_switch' })).status).toBe(200);

    const idemKey = `WFA-CHK-${uniq}`;
    const checkoutRes = await request(app).post('/api/orders/b2c/checkout').set('Authorization', `Bearer ${customerToken}`).send({
      addressId: String(custAddr!._id),
      shopId,
      paymentMode: 'upi',
      fulfillmentType: 'shop_delivery',
      idempotencyKey: idemKey,
    });
    expect(checkoutRes.status).toBe(201);
    const order = checkoutRes.body.data.orders[0];
    const paymentRef = checkoutRes.body.data.paymentActions[0].paymentRef as string;

    // Duplicate checkout submission idempotent replay!
    const dupCheckout = await request(app).post('/api/orders/b2c/checkout').set('Authorization', `Bearer ${customerToken}`).send({
      addressId: String(custAddr!._id),
      shopId,
      paymentMode: 'upi',
      fulfillmentType: 'shop_delivery',
      idempotencyKey: idemKey,
    });
    expect(dupCheckout.status).toBe(200);
    expect(dupCheckout.body.data.idempotentReplay).toBe(true);

    // Simulated payment failure -> retry -> verified callback + duplicate callback idempotency
    expect((await request(app).post(`/api/payments/${paymentRef}/fail`).set('Authorization', `Bearer ${customerToken}`).send({ reason: 'Bank timeout' })).status).toBe(200);
    const retryRes = await request(app).post(`/api/payments/${paymentRef}/retry`).set('Authorization', `Bearer ${customerToken}`);
    expect(retryRes.status).toBe(200);
    const gwOrderId = retryRes.body.data.gateway.gatewayOrderId as string;

    const verifyPay = await request(app).post('/api/payments/verify').set('Authorization', `Bearer ${customerToken}`).send({
      paymentRef,
      gatewayOrderId: gwOrderId,
      gatewayPaymentId: `gw_pay_${uniq}`,
      sandboxSimulateSuccess: true,
    });
    expect(verifyPay.status).toBe(200);
    expect(verifyPay.body.data.payment.status).toBe('verified');

    // Duplicate payment verify idempotency
    const dupPayVerify = await request(app).post('/api/payments/verify').set('Authorization', `Bearer ${customerToken}`).send({
      paymentRef,
      gatewayOrderId: gwOrderId,
      gatewayPaymentId: `gw_pay_${uniq}`,
      sandboxSimulateSuccess: true,
    });
    expect(dupPayVerify.status).toBe(200);
    expect(dupPayVerify.body.data.idempotent).toBe(true);

    // Step 7 & 8: Unauthorized staff blocked (`403`); Authorized staff accepts & packs (stock deducted ONCE: 10 -> 8)
    expect((await request(app).post(`/api/retailer/b2c-orders/${order._id}/accept`).set('Authorization', `Bearer ${unauthStaffToken}`).send({})).status).toBe(403);
    expect((await request(app).post(`/api/retailer/b2c-orders/${order._id}/accept`).set('Authorization', `Bearer ${orderStaffToken}`).send({ note: 'Accepted' })).status).toBe(200);
    expect((await request(app).post(`/api/retailer/b2c-orders/${order._id}/processing`).set('Authorization', `Bearer ${orderStaffToken}`).send({ note: 'Processing' })).status).toBe(200);
    expect((await request(app).post(`/api/retailer/b2c-orders/${order._id}/packed`).set('Authorization', `Bearer ${orderStaffToken}`).send({ packageCount: 1 })).status).toBe(200);

    const invAfterPack = await Inventory.findOne({ sellerId: shopId, productId: prodId }).lean();
    expect(invAfterPack!.availableStock).toBe(8);
    expect(invAfterPack!.reservedStock).toBe(2);

    // Step 9: Delivery assignment + POD OTP enforcement (cannot deliver without valid OTP!)
    const riderRes = await request(app).post('/api/retailer/delivery/staff').set('Authorization', `Bearer ${retToken}`).send({
      fullName: 'Workflow A Rider',
      mobile: `9733${uniq}`,
      vehicleType: 'bike',
      vehicleNumber: 'MP04AB1234',
      licenseNumber: `DLMP04${uniq}`,
    });
    expect(riderRes.status).toBe(201);
    const partnerId = riderRes.body.data._id as string;

    expect((await request(app).post('/api/retailer/delivery/assignments').set('Authorization', `Bearer ${retToken}`).send({ orderId: order._id, deliveryPartnerId: partnerId })).status).toBe(201);
    const otpGen = await request(app).post(`/api/retailer/delivery/pod/${order._id}/generate-otp`).set('Authorization', `Bearer ${retToken}`);
    expect(otpGen.status).toBe(200);
    const otpNotif = await Notification.findOne({
      userId: custUser!._id,
      event: 'DELIVERY_OTP_GENERATED',
      entityId: String(order._id),
    }).sort({ createdAt: -1 }).lean();
    const podOtp = otpNotif?.message.match(/OTP (\d{6})/)?.[1] || '';
    expect(podOtp).toMatch(/^\d{6}$/);

    // Wrong OTP rejected
    expect((await request(app).post(`/api/retailer/delivery/pod/${order._id}/verify`).set('Authorization', `Bearer ${retToken}`).send({ verificationMethod: 'customer_otp', otpCode: '000000' })).status).toBe(400);
    // Valid OTP marks delivered
    const podVerify = await request(app).post(`/api/retailer/delivery/pod/${order._id}/verify`).set('Authorization', `Bearer ${retToken}`).send({ verificationMethod: 'customer_otp', otpCode: podOtp });
    expect(podVerify.status).toBe(200);

    const deliveredOrder = await Order.findById(order._id).lean();
    expect(deliveredOrder?.status).toBe('delivered');
    const invAfterDeliver = await Inventory.findOne({ sellerId: shopId, productId: prodId }).lean();
    expect(invAfterDeliver!.availableStock).toBe(8);
    expect(invAfterDeliver!.reservedStock).toBe(0);

    // Step 10: Finance Dashboard & Commission + Refund Scenario
    const finDash = await request(app).get('/api/retailer/finance/dashboard').set('Authorization', `Bearer ${retToken}`);
    expect(finDash.status).toBe(200);
    expect(finDash.body.data.kpis.grossSalesPaise).toBeGreaterThanOrEqual(80000);

    // Test partial/full refund path cleanly
    const refundRes = await request(app).post('/api/retailer/b2c-orders/refunds').set('Authorization', `Bearer ${retToken}`).send({
      orderId: order._id,
      amountPaise: 10000,
      reason: 'Customer partial damaged pack adjustment',
      idempotencyKey: `WFA-RFND-${uniq}`,
    });
    expect(refundRes.status).toBe(201);
    expect(Boolean(deliveryToken)).toBe(true);
  }, 60000);

  it('4. WORKFLOW B E2E: Search Wholesalers -> Price Comparison -> Supplier Credit -> PO -> Partial Dispatch -> Partial GRN -> Retailer Stock Sync -> Partial/Full Credit Repayment & Khata Separation', async () => {
    const uniq = String(Date.now()).slice(-6);
    const retMob = `9740${uniq}`;
    const wsMob = `9741${uniq}`;
    const unauthGrnMob = `9742${uniq}`;

    await Promise.all([
      request(app).post('/api/auth/register').send({ fullName: 'Workflow B Retailer', mobile: retMob, password: 'Password@123', role: 'retail_shopkeeper' }),
      request(app).post('/api/auth/register').send({ fullName: 'Workflow B Wholesaler', mobile: wsMob, password: 'Password@123', role: 'wholesaler' }),
    ]);
    const [retUser, wsUser] = await Promise.all([User.findOne({ mobile: retMob }), User.findOne({ mobile: wsMob })]);
    await Promise.all([
      User.updateOne({ _id: retUser!._id }, { $addToSet: { roles: 'retail_shopkeeper' }, $set: { activeRole: 'retail_shopkeeper', status: 'active' } }),
      User.updateOne({ _id: wsUser!._id }, { $addToSet: { roles: 'wholesaler' }, $set: { activeRole: 'wholesaler', status: 'active' } }),
      UserRole.findOneAndUpdate({ userId: retUser!._id, role: 'retail_shopkeeper' }, { approvalStatus: 'approved' }, { upsert: true }),
      UserRole.findOneAndUpdate({ userId: wsUser!._id, role: 'wholesaler' }, { approvalStatus: 'approved' }, { upsert: true }),
    ]);

    const [shop, ws] = await Promise.all([
      Shop.create({
        ownerId: retUser!._id,
        name: `Workflow B Mart ${uniq}`,
        slug: `wfb-mart-${uniq}`,
        mobile: retMob,
        address: '88 Kolar Road',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: '462001',
        serviceablePincodes: ['462001'],
        approvalStatus: 'approved',
        accountStatus: 'active',
        isOpen: true,
        acceptingOrders: true,
      }),
      Wholesaler.create({
        ownerId: wsUser!._id,
        companyName: `Workflow B Agro Depot ${uniq}`,
        slug: `wfb-ws-${uniq}`,
        mobile: wsMob,
        address: 'Plot 55 Mandideep',
        city: 'Bhopal',
        state: 'Madhya Pradesh',
        pincode: '462001',
        serviceablePincodes: ['462001'],
        minOrderPaise: 50000,
        supplierCreditEnabled: true,
        approvalStatus: 'approved',
        accountStatus: 'active',
      }),
    ]);

    await Address.create({
      userId: retUser!._id,
      label: 'Shop Receiving',
      recipientName: shop.name,
      mobile: retMob,
      line1: shop.address,
      pincode: '462001',
      city: 'Bhopal',
      state: 'Madhya Pradesh',
      addressType: 'business',
      isDefault: true,
    });

    const cat = await Category.findOne({ isActive: true }).lean();
    const wsProd = await Product.create({
      sellerType: 'wholesaler',
      sellerId: ws._id,
      categoryId: cat?._id || ws._id,
      name: `WFB Mustard Oil Case ${uniq}`,
      brand: 'PureGold',
      slug: `wfb-oil-${uniq}`,
      sku: `WFB-OIL-${uniq}`,
      unit: 'pack',
      packSize: '12x1L',
      mrpPaise: 180000,
      sellingPricePaise: 150000,
      wholesalePricePaise: 100000,
      moq: 5,
      gstBps: 500,
      isActive: true,
      moderationStatus: 'approved',
    });
    await Inventory.create({ sellerType: 'wholesaler', sellerId: ws._id, productId: wsProd._id, availableStock: 100, reservedStock: 0 });

    const [retToken, wsToken] = await Promise.all([
      request(app).post('/api/auth/login').send({ mobile: retMob, password: 'Password@123', portal: 'shopkeeper' }).then((r) => r.body.data.accessToken as string),
      request(app).post('/api/auth/login').send({ mobile: wsMob, password: 'Password@123', portal: 'wholesaler' }).then((r) => r.body.data.accessToken as string),
    ]);

    // Step 1 & 2: Search Wholesalers + Compare Prices
    const wsSearch = await request(app).get('/api/retailer/b2b/wholesalers').set('Authorization', `Bearer ${retToken}`);
    expect(wsSearch.status).toBe(200);
    expect((wsSearch.body.data.wholesalers as Array<{ _id: string }>).some((x) => x._id === String(ws._id))).toBe(true);

    const cmpRes = await request(app).get(`/api/retailer/b2b/compare-prices?q=Mustard&qty=10`).set('Authorization', `Bearer ${retToken}`);
    expect(cmpRes.status).toBe(200);

    // Apply for Supplier Credit (₹25,000 limit) & Wholesaler approves
    const credApply = await request(app).post('/api/retailer/b2b/credit/apply').set('Authorization', `Bearer ${retToken}`).send({
      wholesalerId: String(ws._id),
      requestedLimitPaise: 2500000,
      durationDays: 30,
      reason: 'Monthly oil stocking',
    });
    expect(credApply.status).toBe(201);
    const credReqId = credApply.body.data.request._id as string;

    const wsApproveCred = await request(app).post(`/api/wholesalers/credit/requests/${credReqId}/approve`).set('Authorization', `Bearer ${wsToken}`).send({
      approvedLimitPaise: 2500000,
      creditPeriodDays: 30,
    });
    expect(wsApproveCred.status).toBe(200);

    // Create unauthorized staff without GRN permission
    await request(app).post('/api/retailer/staff/members').set('Authorization', `Bearer ${retToken}`).send({
      fullName: 'No GRN Order Staff',
      mobile: unauthGrnMob,
      roleCode: 'order_processing_staff',
      activationMode: 'direct_password',
      password: 'Password@123',
    });
    const noGrnToken = await request(app).post('/api/auth/login').send({ mobile: unauthGrnMob, password: 'Password@123', portal: 'shopkeeper' }).then((r) => r.body.data.accessToken as string);

    // Step 3: Enforce MOQ + Create B2B Purchase Order on Supplier Credit (10 units) with idempotency
    expect((await request(app).post('/api/retailer/b2b/cart/items').set('Authorization', `Bearer ${retToken}`).send({ productId: String(wsProd._id), quantity: 2 })).status).toBe(400);
    expect((await request(app).post('/api/retailer/b2b/cart/items').set('Authorization', `Bearer ${retToken}`).send({ productId: String(wsProd._id), quantity: 10 })).status).toBe(200);

    const b2bIdem = `WFB-PO-${uniq}`;
    const poRes = await request(app).post('/api/retailer/b2b/checkout').set('Authorization', `Bearer ${retToken}`).send({
      wholesalerId: String(ws._id),
      paymentMode: 'supplier_credit',
      idempotencyKey: b2bIdem,
    });
    expect(poRes.status).toBe(201);
    const b2bOrderId = poRes.body.data.order._id as string;

    // Duplicate PO checkout blocked via idempotency
    const poDup = await request(app).post('/api/retailer/b2b/checkout').set('Authorization', `Bearer ${retToken}`).send({
      wholesalerId: String(ws._id),
      paymentMode: 'supplier_credit',
      idempotencyKey: b2bIdem,
    });
    expect(poDup.status).toBe(200);
    expect(poDup.body.data.idempotentReplay).toBe(true);

    // ZERO STOCK BEFORE GRN check!
    expect(await Inventory.countDocuments({ sellerType: 'shop', sellerId: shop._id })).toBe(0);

    // Step 4: Wholesaler Accepts, Starts Processing, Packs & Partially Dispatches 6 of 10 units
    expect((await request(app).post(`/api/wholesaler/b2b-orders/${b2bOrderId}/accept`).set('Authorization', `Bearer ${wsToken}`).send({ decision: 'accept' })).status).toBe(200);
    expect((await request(app).post(`/api/wholesaler/b2b-orders/${b2bOrderId}/start-processing`).set('Authorization', `Bearer ${wsToken}`).send({})).status).toBe(200);
    expect((await request(app).post(`/api/wholesaler/b2b-orders/${b2bOrderId}/packing`).set('Authorization', `Bearer ${wsToken}`).send({ packageCount: 2, packedItems: [{ productId: String(wsProd._id), packedQty: 6 }] })).status).toBe(200);
    const dispRes = await request(app).post(`/api/wholesaler/b2b-orders/${b2bOrderId}/dispatch`).set('Authorization', `Bearer ${wsToken}`).send({
      items: [{ productId: String(wsProd._id), quantity: 6 }],
      trackingNumber: `TRK-${uniq}`,
    });
    expect(dispRes.status).toBe(200);

    // Credit posted ONLY for dispatched 6 units (less than 10-unit totalPaise!)
    const acctAfterDisp = await SupplierCreditAccount.findOne({ wholesalerId: ws._id, buyerId: retUser!._id }).lean();
    expect(acctAfterDisp!.outstandingPaise).toBeGreaterThan(0);
    expect(acctAfterDisp!.outstandingPaise).toBeLessThan(poRes.body.data.order.totalPaise);

    // Step 5 & 6: GRN Permissions + Over-GRN Guard + Partial GRN (6 units) -> Inventory updates ONCE!
    expect((await request(app).post(`/api/retailer/b2b/orders/${b2bOrderId}/grn`).set('Authorization', `Bearer ${noGrnToken}`).send({
      items: [{ wholesalerProductId: String(wsProd._id), acceptedQty: 6 }],
    })).status).toBe(403);

    expect((await request(app).post(`/api/retailer/b2b/orders/${b2bOrderId}/grn`).set('Authorization', `Bearer ${retToken}`).send({
      items: [{ wholesalerProductId: String(wsProd._id), acceptedQty: 8 }],
    })).status).toBe(409);

    const grnKey = `WFB-GRN-${uniq}`;
    const grnRes = await request(app).post(`/api/retailer/b2b/orders/${b2bOrderId}/grn`).set('Authorization', `Bearer ${retToken}`).send({
      idempotencyKey: grnKey,
      items: [{ wholesalerProductId: String(wsProd._id), acceptedQty: 6, batchNo: `BTH-${uniq}` }],
    });
    expect(grnRes.status).toBe(201);
    expect(grnRes.body.data.grn.totalAcceptedQty).toBe(6);

    // Idempotent GRN replay does NOT credit inventory twice
    const grnDup = await request(app).post(`/api/retailer/b2b/orders/${b2bOrderId}/grn`).set('Authorization', `Bearer ${retToken}`).send({
      idempotencyKey: grnKey,
      items: [{ wholesalerProductId: String(wsProd._id), acceptedQty: 6 }],
    });
    expect(grnDup.status).toBe(200);
    expect(grnDup.body.data.idempotentReplay).toBe(true);

    const retInv = await Inventory.findOne({ sellerType: 'shop', sellerId: shop._id }).lean();
    expect(retInv?.availableStock).toBe(6);

    // Step 7: Overpayment & Duplicate Guard + Partial Repayment + Full Repayment -> Credit restored, Customer Khata completely untouched!
    const khataBefore = await ShopkeeperCreditAccount.countDocuments({ shopId: shop._id });
    const halfPay = Math.floor(acctAfterDisp!.outstandingPaise / 2);
    const remPay = acctAfterDisp!.outstandingPaise - halfPay;

    // Overpayment blocked
    const overPay = await request(app).post('/api/retailer/wholesaler-credit/repayments').set('Authorization', `Bearer ${retToken}`).send({
      accountId: String(acctAfterDisp!._id),
      amountPaidPaise: acctAfterDisp!.outstandingPaise + 5000,
      paymentMethod: 'upi',
      paymentReference: `OVER-${uniq}`,
    });
    expect(overPay.status).toBe(400);

    const rep1 = await request(app).post('/api/retailer/wholesaler-credit/repayments').set('Authorization', `Bearer ${retToken}`).send({
      accountId: String(acctAfterDisp!._id),
      amountPaidPaise: halfPay,
      paymentMethod: 'upi',
      paymentReference: `UTR1-${uniq}`,
      idempotencyKey: `RPY1-${uniq}`,
    });
    expect(rep1.status).toBe(201);
    const rep1Id = rep1.body.data.repayment._id as string;

    // Duplicate repayment submission idempotently deduplicated
    const rep1Dup = await request(app).post('/api/retailer/wholesaler-credit/repayments').set('Authorization', `Bearer ${retToken}`).send({
      accountId: String(acctAfterDisp!._id),
      amountPaidPaise: halfPay,
      paymentMethod: 'upi',
      paymentReference: `UTR1-${uniq}`,
      idempotencyKey: `RPY1-${uniq}`,
    });
    expect(rep1Dup.status).toBe(200);
    expect(rep1Dup.body.data.deduplicated).toBe(true);

    expect((await request(app).post(`/api/wholesalers/credit/repayments/${rep1Id}/verify`).set('Authorization', `Bearer ${wsToken}`).send({ decision: 'verify' })).status).toBe(200);

    const rep2 = await request(app).post('/api/retailer/wholesaler-credit/repayments').set('Authorization', `Bearer ${retToken}`).send({
      accountId: String(acctAfterDisp!._id),
      amountPaidPaise: remPay,
      paymentMethod: 'bank_transfer',
      paymentReference: `UTR2-${uniq}`,
      idempotencyKey: `RPY2-${uniq}`,
    });
    expect(rep2.status).toBe(201);
    const rep2Id = rep2.body.data.repayment._id as string;
    expect((await request(app).post(`/api/wholesalers/credit/repayments/${rep2Id}/verify`).set('Authorization', `Bearer ${wsToken}`).send({ decision: 'verify' })).status).toBe(200);

    const acctFinal = await SupplierCreditAccount.findById(acctAfterDisp!._id).lean();
    expect(acctFinal?.outstandingPaise).toBe(0);
    expect(await ShopkeeperCreditAccount.countDocuments({ shopId: shop._id })).toBe(khataBefore);
    expect(await RetailerB2BPurchaseReceipt.countDocuments({ shopId: shop._id })).toBe(1);
    expect(await RetailerBankAccount.countDocuments({ shopId: shop._id })).toBe(0);
    expect(await PosBill.countDocuments({ shopId: shop._id })).toBe(0);
  }, 60000);
});
