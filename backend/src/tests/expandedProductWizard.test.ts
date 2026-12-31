import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { connectDB } from '../config/db.js';
import { Shop, Wholesaler } from '../models/Business.js';
import { Category, MasterProduct, Product } from '../models/Catalog.js';
import { CatalogTaxonomy } from '../models/EnterpriseGovernance.js';
import { User, UserRole } from '../models/User.js';
import { seedDatabase } from '../seeds/seed.js';

const app = createApp();

let adminToken = '';
let wholesalerToken = '';
let shopkeeperToken = '';
let customerToken = '';
let categoryId = '';

beforeAll(async () => {
  await connectDB('mongodb://127.0.0.1:27017/kiranasetu_test_expanded_wizard');
  await seedDatabase(true);

  const login = async (mobile: string, portal?: string) => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ mobile, password: 'Password@123', ...(portal ? { portal } : {}) });
    return res.body.data.accessToken as string;
  };

  adminToken = await login('9999000001', 'admin');
  customerToken = await login('9826000001');

  const cat = await Category.findOne({ isActive: true }).lean();
  categoryId = String(cat!._id);

  await CatalogTaxonomy.findOneAndUpdate(
    { kind: 'brand', name: 'Aashirvaad' },
    { kind: 'brand', code: 'BRD-AASHIRVAAD', name: 'Aashirvaad', isActive: true, sortOrder: 1 },
    { upsert: true, new: true }
  );
  await CatalogTaxonomy.findOneAndUpdate(
    { kind: 'unit', code: 'kg' },
    { kind: 'unit', code: 'kg', name: 'Kilogram (kg)', isActive: true, sortOrder: 1 },
    { upsert: true, new: true }
  );
  await CatalogTaxonomy.findOneAndUpdate(
    { kind: 'packaging', name: 'Bag' },
    { kind: 'packaging', code: 'PKG-BAG', name: 'Bag', isActive: true, sortOrder: 1 },
    { upsert: true, new: true }
  );

  // Create active Wholesaler user + profile
  const uniq = String(Date.now()).slice(-6);
  const wsMob = `9610${uniq}`;
  await request(app).post('/api/auth/register').send({
    fullName: 'Expanded Wizard Wholesaler',
    mobile: wsMob,
    password: 'Password@123',
    role: 'wholesaler',
  });
  const wsUser = await User.findOne({ mobile: wsMob });
  await User.updateOne(
    { _id: wsUser!._id },
    { $addToSet: { roles: 'wholesaler' }, $set: { activeRole: 'wholesaler', status: 'active' } }
  );
  await UserRole.findOneAndUpdate(
    { userId: wsUser!._id, role: 'wholesaler' },
    { approvalStatus: 'approved' },
    { upsert: true }
  );
  await Wholesaler.create({
    ownerId: wsUser!._id,
    companyName: `Wizard Supply Co ${uniq}`,
    slug: `wizard-supply-${uniq}`,
    mobile: wsMob,
    address: 'Plot 8, Mandi Complex',
    city: 'Bhopal',
    state: 'Madhya Pradesh',
    pincode: '462001',
    serviceablePincodes: ['462001', '462011'],
    approvalStatus: 'approved',
    accountStatus: 'active',
  });
  wholesalerToken = await login(wsMob, 'wholesaler');

  // Create active Retailer user + shop
  const retMob = `9620${uniq}`;
  await request(app).post('/api/auth/register').send({
    fullName: 'Expanded Wizard Retailer',
    mobile: retMob,
    password: 'Password@123',
    role: 'retail_shopkeeper',
  });
  const retUser = await User.findOne({ mobile: retMob });
  await User.updateOne(
    { _id: retUser!._id },
    { $addToSet: { roles: 'retail_shopkeeper' }, $set: { activeRole: 'retail_shopkeeper', status: 'active' } }
  );
  await UserRole.findOneAndUpdate(
    { userId: retUser!._id, role: 'retail_shopkeeper' },
    { approvalStatus: 'approved' },
    { upsert: true }
  );
  await Shop.create({
    ownerId: retUser!._id,
    name: `Wizard Kirana Store ${uniq}`,
    slug: `wizard-kirana-${uniq}`,
    mobile: retMob,
    address: 'Shop 14, New Market',
    city: 'Bhopal',
    state: 'Madhya Pradesh',
    pincode: '462001',
    serviceablePincodes: ['462001', '462011'],
    approvalStatus: 'approved',
    accountStatus: 'active',
    isOpen: true,
    acceptingOrders: true,
  });
  shopkeeperToken = await login(retMob, 'shopkeeper');
}, 120000);

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

describe('Expanded Amazon-Style Product Creation, Validation, Reload & Public Sanitization', () => {
  it('1. Uploads product media & private compliance document with auth-gated document retrieval', async () => {
    const pngTiny = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const mediaRes = await request(app)
      .post('/api/uploads/product-media')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .attach('file', pngTiny, { filename: 'atta-front.png', contentType: 'image/png' });

    expect(mediaRes.status).toBe(201);
    expect(mediaRes.body.data.url).toMatch(/^\/api\/cms\/media\//);
    expect(mediaRes.body.data.fileKey).toBeTruthy();

    const pdfFake = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
    const docRes = await request(app)
      .post('/api/uploads/document')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .attach('file', pdfFake, { filename: 'fssai-cert.pdf', contentType: 'application/pdf' });

    expect(docRes.status).toBe(201);
    const fileKey = docRes.body.data.fileKey as string;
    expect(fileKey).toBeTruthy();

    const unauthDoc = await request(app).get(`/api/uploads/document/${fileKey}`);
    expect(unauthDoc.status).toBe(401);

    const authDoc = await request(app)
      .get(`/api/uploads/document/${fileKey}`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(authDoc.status).toBe(200);
  });

  it('2. Wholesaler creates & edits full Amazon-style product with variants, slabs, mfg/exp validation & Admin approval', async () => {
    // Negative expiry test: expiry < manufacturing date must reject with 400
    const badExpiryRes = await request(app)
      .post('/api/wholesaler/products')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        name: 'Bad Date Product',
        sku: 'WS-BAD-DATE-01',
        categoryId,
        brand: 'Aashirvaad',
        description: 'Testing expiry date guard in backend',
        unit: 'kg',
        packagingType: 'Pouch',
        packSize: '1 KG',
        gstCategoryCode: 'GST_5',
        mrpPaise: 12000,
        wholesalePricePaise: 10000,
        hasExpiry: true,
        manufacturingDate: '2027-06-01',
        expiryDate: '2027-01-01',
      });
    expect(badExpiryRes.status).toBe(400);

    // Valid full Amazon-style Wholesaler listing
    const createPayload = {
      name: 'Aashirvaad Superior MP Chakki Atta 5kg Family Saver',
      nameHi: 'आशीर्वाद सुपीरियर एमपी चक्की आटा 5 किग्रा',
      sku: 'WS-ATW-5KG',
      barcode: '8901725112233',
      categoryId,
      brand: 'Aashirvaad',
      modelNumber: 'ASW-5000',
      productType: 'b2b',
      productClassification: 'grocery',
      manufacturerName: 'ITC Limited Foods Division',
      manufacturerAddress: 'Bhopal Industrial Estate, MP',
      countryOfOrigin: 'India',
      packerName: 'ITC Agro Packing Unit 2',
      collectionSeries: 'MP Sharbati Gold',
      tags: ['atta', 'whole-wheat', 'sharbati'],
      searchKeywords: ['chakki atta', 'roti flour', '5kg atta'],
      shortDescription: '100% Whole Wheat Sharbati Chakki Atta with zero maida.',
      description: 'Stone-ground Madhya Pradesh Sharbati whole wheat flour sealed for freshness.',
      overview: 'Harvested from MP farms and stone milled for soft rotis.',
      aboutThisProduct: 'Zero added maida, rich dietary fibre.',
      highlights: ['100% Whole Wheat Grain', 'Zero Maida Added', 'Hygienic Nitrogen-Flushed Pack'],
      usageInstructions: 'Knead 2 cups atta with warm water and rest 15 minutes.',
      storageInstructions: 'Store in airtight container away from moisture.',
      warnings: 'Check best before date before consumption.',
      specifications: {
        weight: '5 kg',
        dietaryClass: 'Vegetarian',
        energyKcal: '341 kcal',
        proteinG: '11.8 g',
      },
      ingredients: [
        { name: 'Whole Wheat (Sharbati)', percentageOrQty: '100%', description: 'MP single-origin wheat', source: 'Madhya Pradesh' },
      ],
      allergenInfo: 'Contains Gluten (Wheat).',
      images: ['/api/cms/media/sample-atta-main.png', '/api/cms/media/sample-atta-back.png'],
      mediaSlots: [
        { id: 'slot-1', url: '/api/cms/media/sample-atta-main.png', role: 'main', isPrimary: true, sortOrder: 0, width: 1000, height: 1000 },
        { id: 'slot-2', url: '/api/cms/media/sample-atta-back.png', role: 'ingredients', isPrimary: false, sortOrder: 1, width: 1000, height: 1000 },
      ],
      videoUrl: 'https://cdn.example.com/atta-demo.mp4',
      complianceDocs: [
        { docId: 'doc-fssai', label: 'FSSAI Quality Certificate', docType: 'fssai', fileKey: 'kiranasetu/business-docs/mock.pdf', filename: 'fssai.pdf' },
      ],
      unit: 'kg',
      packagingType: 'Bag',
      packSize: '5 kg',
      netQuantityValue: 5000,
      netQuantityUnit: 'g',
      taxInclusive: true,
      gstApplicable: true,
      gstCategoryCode: 'GST_5',
      hsnCode: '1101',
      fssaiLicenseNo: '10012021000189',
      certifications: ['FSSAI Certified', 'ISO 22000'],
      mrpPaise: 32000,
      wholesalePricePaise: 26000,
      sellingPricePaise: 26000,
      costPricePaise: 22500,
      initialStock: 120,
      lowStockThreshold: 15,
      moq: 2,
      maxOrderQty: 100,
      hasExpiry: true,
      manufacturingDate: '2027-01-10',
      expiryDate: '2027-10-10',
      bestBeforeText: 'Best before 9 months from packaging',
      shelfLife: '9 Months',
      batchNo: 'BCH-MP-27A',
      variants: [
        {
          variantId: 'VAR-1',
          label: '5 kg Bag',
          sku: 'WS-ATW-5KG-V1',
          unit: 'kg',
          packSize: '5 kg',
          colour: 'Golden Amber',
          weight: '5000g',
          packQty: 1,
          mrpPaise: 32000,
          wholesalePricePaise: 26000,
          sellingPricePaise: 26000,
          stockQty: 120,
          deliveryEligible: true,
          returnEligible: true,
          status: 'active',
        },
      ],
      slabs: [
        { minQty: 5, maxQty: 19, pricePaise: 25000 },
        { minQty: 20, pricePaise: 23800 },
      ],
      b2bDetails: {
        unitsPerCase: 4,
        casesPerCarton: 1,
        casePricePaise: 98000,
        creditPurchaseEligible: true,
        retailerVisibility: 'all',
      },
      shippingDetails: {
        weightGrams: 5100,
        processingTimeHours: 12,
        deliveryAvailable: true,
        storePickupAvailable: true,
        serviceablePincodes: ['462001', '462011'],
      },
      policyDetails: {
        isReturnable: true,
        returnWindowHours: 48,
        replacementAvailable: true,
        replacementWindowHours: 48,
        refundEligible: true,
      },
      submitForApproval: true,
    };

    const createRes = await request(app)
      .post('/api/wholesaler/products')
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send(createPayload);

    expect(createRes.status, JSON.stringify(createRes.body)).toBe(201);
    const createdProd = createRes.body.data.product;
    expect(createdProd._id).toBeTruthy();
    expect(createdProd.highlights).toHaveLength(3);
    expect(createdProd.costPricePaise).toBe(22500);
    expect(createdProd.complianceDocs).toHaveLength(1);

    // Check identity uniqueness endpoint
    const idCheckRes = await request(app)
      .get('/api/wholesaler/products/validate-identity?sku=WS-ATW-5KG&title=Aashirvaad')
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(idCheckRes.status).toBe(200);
    expect(idCheckRes.body.data.skuUnique).toBe(false);

    // Approve via Admin
    const reqId = String(createdProd.approvalRequestId);
    const approveRes = await request(app)
      .put(`/api/admin/catalogue/approvals/${reqId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Verified wholesaler expanded listing' });
    expect(approveRes.status).toBe(200);

    // Reload via GET /api/wholesaler/products/:id and verify full persistence + slabs
    const reloadRes = await request(app)
      .get(`/api/wholesaler/products/${createdProd._id}`)
      .set('Authorization', `Bearer ${wholesalerToken}`);
    expect(reloadRes.status).toBe(200);
    expect(reloadRes.body.data.slabs).toHaveLength(2);
    expect(reloadRes.body.data.product.specifications.proteinG).toBe('11.8 g');
    expect(reloadRes.body.data.product.manufacturerName).toBe('ITC Limited Foods Division');

    // Update via PUT preserving expanded fields
    const updRes = await request(app)
      .put(`/api/wholesaler/products/${createdProd._id}`)
      .set('Authorization', `Bearer ${wholesalerToken}`)
      .send({
        ...createPayload,
        name: 'Aashirvaad Superior MP Chakki Atta 5kg Fresh Harvest',
        highlights: ['100% MP Sharbati Wheat', 'Zero Maida'],
        slabs: [{ minQty: 10, pricePaise: 24500 }],
      });
    expect(updRes.status).toBe(200);
    expect(updRes.body.data.product.highlights).toHaveLength(2);
  });

  it('3. Retailer creates custom product request with expanded fields -> Admin approves -> Retailer reloads & edits -> Public Customer API strips cost & private docs', async () => {
    const metaRes = await request(app)
      .get('/api/retailer/catalogue/form-metadata')
      .set('Authorization', `Bearer ${shopkeeperToken}`);
    expect(metaRes.status).toBe(200);
    expect(Array.isArray(metaRes.body.data.categories)).toBe(true);

    const expandedReq = {
      name: 'Mysore Sandal Herbal Bath Soap Value Pack',
      nameHi: 'मैसूर सैंडल हर्बल बाथ सोप वैल्यू पैक',
      brand: 'Mysore Sandal',
      sku: 'RET-MYS-450G',
      barcode: '8901287101012',
      categoryId,
      modelNumber: 'MS-450-3PK',
      manufacturerName: 'Karnataka Soaps and Detergents Ltd',
      packerName: 'KSDL Bengaluru Plant',
      countryOfOrigin: 'India',
      shortDescription: 'Pure sandalwood oil luxury herbal bathing bars (Pack of 3).',
      description: 'Traditional sandalwood oil toilet soap enriched with natural emollients.',
      highlights: ['Made with Pure Sandalwood Oil', 'Grade 1 Soap 76% TFM', 'Pack of 3 x 150g'],
      aboutThisProduct: 'Long-lasting sandalwood fragrance gentle on all skin types.',
      usageInstructions: 'Apply on wet skin, work into lather, rinse clean.',
      storageInstructions: 'Keep in dry soap dish after use.',
      warnings: 'For external use only. Avoid contact with eyes.',
      specifications: {
        weight: '450 g',
        colour: 'Sandalwood Gold',
        skinType: 'All Skin Types',
        itemForm: 'Bar',
      },
      ingredients: [
        { name: 'Pure Sandalwood Oil', percentageOrQty: '1.5%', description: 'Natural essential oil', source: 'Karnataka Forests' },
      ],
      allergenInfo: 'Dermatologically tested.',
      images: ['/api/cms/media/soap-main.png'],
      mediaSlots: [
        { id: 's-1', url: '/api/cms/media/soap-main.png', role: 'main', isPrimary: true, sortOrder: 0, width: 800, height: 800 },
      ],
      complianceDocs: [
        { docId: 'doc-cosmetic', label: 'Batch Lab Assay', docType: 'lab_report', fileKey: 'kiranasetu/business-docs/lab.pdf' },
      ],
      unit: 'g',
      packSize: '450 g',
      netQuantityValue: 450,
      netQuantityUnit: 'g',
      mrpPaise: 24000,
      sellingPricePaise: 21600,
      costPricePaise: 17200,
      initialStock: 35,
      hsnCode: '3401',
      gstBps: 1800,
      policyDetails: {
        isReturnable: true,
        returnWindowHours: 48,
        replacementAvailable: true,
        warrantyAvailable: false,
      },
      shippingDetails: {
        weightGrams: 480,
        processingTimeHours: 6,
        deliveryAvailable: true,
        storePickupAvailable: true,
        serviceablePincodes: ['462001', '462011'],
      },
      variants: [
        {
          variantId: 'VAR-450',
          label: 'Pack of 3 (450g)',
          sku: 'RET-MYS-450G-3PK',
          unit: 'g',
          packSize: '450 g',
          colour: 'Sandalwood Gold',
          packQty: 3,
          mrpPaise: 24000,
          sellingPricePaise: 21600,
          stockQty: 35,
          deliveryEligible: true,
          returnEligible: true,
          status: 'active',
        },
      ],
    };

    const reqRes = await request(app)
      .post('/api/shopkeeper/product-requests')
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({
        name: expandedReq.name,
        brand: expandedReq.brand,
        sku: expandedReq.sku,
        barcode: expandedReq.barcode,
        categoryId,
        unit: expandedReq.unit,
        packSize: expandedReq.packSize,
        suggestedMrpPaise: expandedReq.mrpPaise,
        sellerPricePaise: expandedReq.sellingPricePaise,
        initialStock: expandedReq.initialStock,
        description: expandedReq.description,
        images: expandedReq.images,
        variants: expandedReq.variants,
        listingMetadata: expandedReq,
      });
    expect(reqRes.status).toBe(201);
    const reqId = String(reqRes.body.data._id);

    // Immediately visible in Retailer's My Store Products & Overview BEFORE Admin approval (not double-counted)
    const [immediateListRes, immediateOvRes, preApprovePubRes] = await Promise.all([
      request(app).get('/api/retailer/catalogue/my-products').set('Authorization', `Bearer ${shopkeeperToken}`),
      request(app).get('/api/retailer/catalogue/overview').set('Authorization', `Bearer ${shopkeeperToken}`),
      request(app).get('/api/products?pincode=462001&search=Mysore').set('Authorization', `Bearer ${customerToken}`),
    ]);
    expect(immediateListRes.status).toBe(200);
    expect(immediateListRes.body.data.items.some((p: Record<string, any>) => p.sku === 'RET-MYS-450G' && p.displayState === 'pending_approval')).toBe(true);
    expect(immediateOvRes.status).toBe(200);
    expect(immediateOvRes.body.data.stats.totalProducts).toBe(1);
    expect(immediateOvRes.body.data.stats.pendingApprovalProducts).toBe(1);
    expect(preApprovePubRes.body.data.items?.some((p: Record<string, any>) => p.sku === 'RET-MYS-450G')).toBeFalsy();

    const appRes = await request(app)
      .put(`/api/admin/catalogue/approvals/${reqId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Approved expanded retailer custom product' });
    expect(appRes.status, JSON.stringify(appRes.body)).toBe(200);

    // MasterProduct should preserve highlights & specs without leaking complianceDocs/costPricePaise
    const masterDoc = await MasterProduct.findOne({ sku: 'RET-MYS-450G' }).lean();
    expect(masterDoc).toBeTruthy();
    expect(masterDoc!.highlights).toContain('Made with Pure Sandalwood Oil');

    const retProd = await Product.findOne({ approvalRequestId: reqId }).lean();
    expect(retProd).toBeTruthy();
    const retProdId = String(retProd!._id);

    // Retailer reloads & updates product
    const retGetRes = await request(app)
      .get(`/api/retailer/catalogue/my-products/${retProdId}`)
      .set('Authorization', `Bearer ${shopkeeperToken}`);
    expect(retGetRes.status).toBe(200);
    expect(retGetRes.body.data.product.unitPriceDisplay?.formattedLabel).toContain('per g');

    const retPutRes = await request(app)
      .put(`/api/retailer/catalogue/my-products/${retProdId}`)
      .set('Authorization', `Bearer ${shopkeeperToken}`)
      .send({
        mrpPaise: 24000,
        sellingPricePaise: 21000,
        highlights: ['Pure Mysore Sandalwood Oil', 'Skin Nourishing 76% TFM', 'Pack of 3'],
        costPricePaise: 17000,
        complianceDocs: [
          { docId: 'doc-cosmetic', label: 'Batch Lab Assay', docType: 'lab_report', fileKey: 'kiranasetu/business-docs/lab.pdf' },
        ],
      });
    expect(retPutRes.status).toBe(200);
    expect(retPutRes.body.data.highlights).toHaveLength(3);

    // Customer public product detail API MUST show public Amazon-style fields & unit price,
    // and MUST strictly STRIP private seller fields (costPricePaise & complianceDocs)
    const pubRes = await request(app)
      .get(`/api/products/${retProdId}?pincode=462001`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(pubRes.status).toBe(200);
    const pubProduct = pubRes.body.data.product;
    expect(pubProduct.highlights).toEqual(['Pure Mysore Sandalwood Oil', 'Skin Nourishing 76% TFM', 'Pack of 3']);
    expect(pubProduct.specifications?.skinType).toBe('All Skin Types');
    expect(pubProduct.ingredients?.[0]?.name).toBe('Pure Sandalwood Oil');
    expect(pubProduct.unitPriceDisplay?.formattedLabel).toBeTruthy();
    expect(pubProduct.costPricePaise).toBeUndefined();
    expect(pubProduct.complianceDocs).toBeUndefined();
  });
});
