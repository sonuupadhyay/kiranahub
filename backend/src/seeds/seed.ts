import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { logger } from '../config/logger.js';
import { Address, RoleName, User, UserRole } from '../models/User.js';
import {
  BusinessProfile,
  DeliveryPartner,
  PincodeServiceArea,
  Shop,
  Wholesaler,
} from '../models/Business.js';
import { Category, ContractPrice, Inventory, MasterProduct, Product, QuantityPriceSlab } from '../models/Catalog.js';
import { Delivery, Order, PosBill, PurchaseOrder, Quotation, RFQ } from '../models/Orders.js';
import {
  FinancialLedgerEntry,
  LenderApplication,
  LenderConfig,
  LenderTransaction,
  Payment,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../models/Finance.js';
import { CMSPage, Coupon, FAQ, MonthlyBudget, Subscription, SystemSetting } from '../models/Platform.js';
import {
  AdCampaign,
  AdminStaffAssignment,
  AdminStaffRole,
  CommissionRule,
  MembershipPlan,
  NotificationTemplate,
  SellerSubscription,
} from '../models/Enterprise.js';
import { LocationNode } from '../models/EnterpriseGovernance.js';
import { DEFAULT_STAFF_ROLE_PERMISSIONS } from '../middleware/auth.js';
import { generateRef } from '../utils/crypto.js';

const DEV_PASSWORD = 'Password@123';

export async function seedDatabase(clearExisting = true) {
  if (clearExisting) {
    const cols = mongoose.connection.collections;
    for (const key of Object.keys(cols)) {
      await cols[key].deleteMany({});
    }
  }

  const passwordHash = await bcrypt.hash(DEV_PASSWORD, 10);

  // 1. Pincode Service Areas & Normalized Location Hierarchy (India -> Madhya Pradesh -> Bhopal -> Areas -> Zones)
  const bhopalPincodes = [
    { pincode: '462001', areaName: 'MP Nagar & New Market', district: 'Bhopal', city: 'Bhopal', state: 'Madhya Pradesh', assignedZoneCode: 'ZONE-BHO-CENTRAL', zoneName: 'Bhopal Central Zone', estimatedDeliveryMins: 18, deliveryChargePaise: 1500, minOrderPaise: 9900, freeDeliveryAbovePaise: 39900, location: { type: 'Point', coordinates: [77.4126, 23.2332] } },
    { pincode: '462011', areaName: 'Arera Colony', district: 'Bhopal', city: 'Bhopal', state: 'Madhya Pradesh', assignedZoneCode: 'ZONE-BHO-CENTRAL', zoneName: 'Bhopal Central Zone', estimatedDeliveryMins: 20, deliveryChargePaise: 1500, minOrderPaise: 9900, freeDeliveryAbovePaise: 39900, location: { type: 'Point', coordinates: [77.4344, 23.2167] } },
    { pincode: '462016', areaName: 'Kolar Road & Shahpura', district: 'Bhopal', city: 'Bhopal', state: 'Madhya Pradesh', assignedZoneCode: 'ZONE-BHO-SOUTH', zoneName: 'Bhopal South Zone', estimatedDeliveryMins: 22, deliveryChargePaise: 1900, minOrderPaise: 14900, freeDeliveryAbovePaise: 49900, location: { type: 'Point', coordinates: [77.4198, 23.1856] } },
    { pincode: '462023', areaName: 'Govindpura & BHEL', district: 'Bhopal', city: 'Bhopal', state: 'Madhya Pradesh', assignedZoneCode: 'ZONE-BHO-NORTH', zoneName: 'Bhopal Industrial & BHEL Zone', estimatedDeliveryMins: 25, deliveryChargePaise: 1900, minOrderPaise: 14900, freeDeliveryAbovePaise: 49900, location: { type: 'Point', coordinates: [77.4601, 23.2491] } },
    { pincode: '462026', areaName: 'Bagmugaliya & Hoshangabad Rd', district: 'Bhopal', city: 'Bhopal', state: 'Madhya Pradesh', assignedZoneCode: 'ZONE-BHO-SOUTH', zoneName: 'Bhopal South Zone', estimatedDeliveryMins: 24, deliveryChargePaise: 1900, minOrderPaise: 14900, freeDeliveryAbovePaise: 49900, location: { type: 'Point', coordinates: [77.4545, 23.1921] } },
    { pincode: '462030', areaName: 'Bairagarh & Sant Hirdaram Nagar', district: 'Bhopal', city: 'Bhopal', state: 'Madhya Pradesh', assignedZoneCode: 'ZONE-BHO-NORTH', zoneName: 'Bhopal Industrial & BHEL Zone', estimatedDeliveryMins: 20, deliveryChargePaise: 1900, minOrderPaise: 9900, freeDeliveryAbovePaise: 39900, location: { type: 'Point', coordinates: [77.3397, 23.2722] } },
  ];
  await PincodeServiceArea.insertMany(bhopalPincodes);

  const countryIn = await LocationNode.create({
    level: 'country',
    code: 'IN',
    name: 'India',
    nameHi: 'भारत',
    country: 'India',
    iso2: 'IN',
    iso3: 'IND',
    dialCode: '+91',
    currency: 'INR',
    currencySymbol: '₹',
    timezone: 'Asia/Kolkata',
    isActive: true,
  });
  const stateMp = await LocationNode.create({
    level: 'state',
    code: 'IN-MP',
    name: 'Madhya Pradesh',
    nameHi: 'मध्य प्रदेश',
    parentId: countryIn._id,
    country: 'India',
    state: 'Madhya Pradesh',
    isActive: true,
  });
  const cityBho = await LocationNode.create({
    level: 'city',
    code: 'MP-BHO',
    name: 'Bhopal',
    nameHi: 'भोपाल',
    parentId: stateMp._id,
    country: 'India',
    state: 'Madhya Pradesh',
    city: 'Bhopal',
    district: 'Bhopal',
    cityType: 'tier_1',
    population: 2371000,
    isActive: true,
  });
  await LocationNode.insertMany([
    ...bhopalPincodes.map((p) => ({
      level: 'area' as const,
      code: `AREA-${p.pincode}`,
      name: p.areaName,
      parentId: cityBho._id,
      country: 'India',
      state: 'Madhya Pradesh',
      city: 'Bhopal',
      district: 'Bhopal',
      areaName: p.areaName,
      zoneName: p.zoneName,
      pincodes: [p.pincode],
      lat: p.location.coordinates[1],
      lng: p.location.coordinates[0],
      estimatedDeliveryMins: p.estimatedDeliveryMins,
      deliveryChargePaise: p.deliveryChargePaise,
      minOrderPaise: p.minOrderPaise,
      isActive: true,
    })),
    {
      level: 'zone' as const,
      code: 'ZONE-BHO-CENTRAL',
      name: 'Bhopal Central Zone',
      nameHi: 'भोपाल सेंट्रल ज़ोन',
      description: 'MP Nagar, New Market & Arera Colony core rapid delivery hub',
      parentId: cityBho._id,
      country: 'India',
      state: 'Madhya Pradesh',
      city: 'Bhopal',
      zoneName: 'Bhopal Central Zone',
      pincodes: ['462001', '462011'],
      lat: 23.2265,
      lng: 77.4235,
      radiusKm: 7,
      estimatedDeliveryMins: 18,
      deliveryChargePaise: 1500,
      expressDeliveryChargePaise: 3500,
      minOrderPaise: 9900,
      freeDeliveryAbovePaise: 39900,
      priority: 1,
      b2cAvailable: true,
      b2bAvailable: true,
      isActive: true,
    },
    {
      level: 'zone' as const,
      code: 'ZONE-BHO-SOUTH',
      name: 'Bhopal South Zone',
      nameHi: 'भोपाल साउथ ज़ोन',
      description: 'Kolar Road, Shahpura, Bagmugaliya & Hoshangabad Road',
      parentId: cityBho._id,
      country: 'India',
      state: 'Madhya Pradesh',
      city: 'Bhopal',
      zoneName: 'Bhopal South Zone',
      pincodes: ['462016', '462026'],
      lat: 23.189,
      lng: 77.437,
      radiusKm: 9,
      estimatedDeliveryMins: 22,
      deliveryChargePaise: 1900,
      expressDeliveryChargePaise: 3900,
      minOrderPaise: 14900,
      freeDeliveryAbovePaise: 49900,
      priority: 2,
      b2cAvailable: true,
      b2bAvailable: true,
      isActive: true,
    },
    {
      level: 'zone' as const,
      code: 'ZONE-BHO-NORTH',
      name: 'Bhopal Industrial & BHEL Zone',
      nameHi: 'भोपाल औद्योगिक एवं BHEL ज़ोन',
      description: 'Govindpura, BHEL, Karond & Bairagarh Mandi corridor',
      parentId: cityBho._id,
      country: 'India',
      state: 'Madhya Pradesh',
      city: 'Bhopal',
      zoneName: 'Bhopal Industrial & BHEL Zone',
      pincodes: ['462023', '462030'],
      lat: 23.26,
      lng: 77.4,
      radiusKm: 11,
      estimatedDeliveryMins: 25,
      deliveryChargePaise: 1900,
      expressDeliveryChargePaise: 3900,
      minOrderPaise: 9900,
      freeDeliveryAbovePaise: 39900,
      priority: 3,
      b2cAvailable: true,
      b2bAvailable: true,
      isActive: true,
    },
  ]);

  // 2. Authorized Super Admins (8319955741 primary + 9999000001 test fixture)
  const admin = await User.create({
    fullName: 'RashanHub Super Admin',
    mobile: '8319955741',
    email: 'superadmin@rashanhub.local',
    passwordHash,
    roles: ['super_admin', 'customer'],
    activeRole: 'super_admin',
  });
  await UserRole.create([
    { userId: admin._id, role: 'super_admin', approvalStatus: 'approved', approvedBy: admin._id },
    { userId: admin._id, role: 'customer', approvalStatus: 'approved', approvedBy: admin._id },
  ]);

  const legacyAdmin = await User.create({
    fullName: 'Vikramaditya Sharma (Admin)',
    mobile: '9999000001',
    email: 'admin@kiranasetu.local',
    passwordHash,
    roles: ['super_admin', 'customer'],
    activeRole: 'super_admin',
  });
  await UserRole.create([
    { userId: legacyAdmin._id, role: 'super_admin', approvalStatus: 'approved', approvedBy: admin._id },
    { userId: legacyAdmin._id, role: 'customer', approvalStatus: 'approved', approvedBy: admin._id },
  ]);

  // 3. 10 Household Customers (first one is multi-role demo user!)
  const customers = [];
  const customerSpecs = [
    { name: 'Aarav Verma', mobile: '9826000001', pincode: '462001', area: 'MP Nagar Zone 2' },
    { name: 'Priya Tiwari', mobile: '9826000002', pincode: '462011', area: 'E-4 Arera Colony' },
    { name: 'Rohan Joshi', mobile: '9826000003', pincode: '462016', area: 'Kolar Road' },
    { name: 'Sneha Dubey', mobile: '9826000004', pincode: '462001', area: 'TT Nagar' },
    { name: 'Karan Patel', mobile: '9826000005', pincode: '462023', area: 'Indrapuri BHEL' },
    { name: 'Ananya Mishra', mobile: '9826000006', pincode: '462026', area: 'Bagmugaliya' },
    { name: 'Siddharth Jain', mobile: '9826000007', pincode: '462011', area: '10 No. Market' },
    { name: 'Meera Saxena', mobile: '9826000008', pincode: '462030', area: 'Bairagarh' },
    { name: 'Deepak Sahu', mobile: '9826000009', pincode: '462001', area: 'Jehangirabad' },
    { name: 'Neha Chouhan', mobile: '9826000010', pincode: '462016', area: 'Danish Kunj' },
  ];

  for (const c of customerSpecs) {
    const u = await User.create({
      fullName: c.name,
      mobile: c.mobile,
      email: `${c.mobile}@demo.kiranasetu.local`,
      passwordHash,
      roles: ['customer'],
      activeRole: 'customer',
    });
    await UserRole.create({ userId: u._id, role: 'customer', approvalStatus: 'approved' });
    await Address.create({
      userId: u._id,
      label: 'Home',
      recipientName: c.name,
      mobile: c.mobile,
      line1: `House 14, ${c.area}`,
      pincode: c.pincode,
      city: 'Bhopal',
      state: 'Madhya Pradesh',
      isDefault: true,
    });
    customers.push(u);
  }

  // 4. 5 Retail Shopkeepers & 5 Bhopal Kirana Shops
  const shopSpecs = [
    { owner: 'Mahesh Gupta', mobile: '9827000001', name: 'Gupta Kirana & General Store', pincode: '462001', serves: ['462001', '462011'], address: 'Shop 12, MP Nagar Zone 1, Bhopal', eta: 18 },
    { owner: 'Rajesh Agrawal', mobile: '9827000002', name: 'Arera Fresh Mart', pincode: '462011', serves: ['462011', '462001', '462016'], address: 'E-5/22 Arera Colony, Bhopal', eta: 20 },
    { owner: 'Suresh Patidar', mobile: '9827000003', name: 'Patidar Super Kirana', pincode: '462016', serves: ['462016', '462026'], address: 'Kolar Main Road, Near Bima Kunj, Bhopal', eta: 22 },
    { owner: 'Imran Khan', mobile: '9827000004', name: 'BHEL Bazaar Groceries', pincode: '462023', serves: ['462023', '462001'], address: 'Sector C, Indrapuri, Bhopal', eta: 25 },
    { owner: 'Harish Sindhi', mobile: '9827000005', name: 'Sindhi Provision & Dairy', pincode: '462030', serves: ['462030', '462001'], address: 'Main Road Bairagarh, Bhopal', eta: 20 },
  ];

  const shops = [];
  for (let i = 0; i < shopSpecs.length; i++) {
    const s = shopSpecs[i];
    const roles: RoleName[] = i === 0 ? ['customer', 'retail_shopkeeper', 'business_buyer'] : ['customer', 'retail_shopkeeper'];
    const owner = await User.create({
      fullName: s.owner,
      mobile: s.mobile,
      email: `shop${i + 1}@demo.kiranasetu.local`,
      passwordHash,
      roles,
      activeRole: 'retail_shopkeeper',
    });
    await UserRole.create({ userId: owner._id, role: 'customer', approvalStatus: 'approved' });
    await UserRole.create({ userId: owner._id, role: 'retail_shopkeeper', approvalStatus: 'approved', approvedBy: admin._id });
    if (i === 0) {
      await UserRole.create({ userId: owner._id, role: 'business_buyer', approvalStatus: 'approved', approvedBy: admin._id });
      await BusinessProfile.create({
        userId: owner._id,
        businessName: 'Gupta Kirana Enterprises',
        ownerName: s.owner,
        mobile: s.mobile,
        businessType: 'Kirana Stores',
        businessAddress: s.address,
        pincode: s.pincode,
        gstin: '23AABCG1234F1Z5',
        verificationStatus: 'approved',
        verifiedBy: admin._id,
      });
    }

    const shop = await Shop.create({
      ownerId: owner._id,
      name: s.name,
      slug: s.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      description: `Trusted neighborhood kirana store serving ${s.serves.join(', ')} with fast delivery & Digital Khata.`,
      mobile: s.mobile,
      address: s.address,
      pincode: s.pincode,
      serviceablePincodes: s.serves,
      estimatedDeliveryMins: s.eta,
      minOrderPaise: 9900,
      deliveryFeePaise: 2000,
      freeDeliveryAbovePaise: 49900,
      creditEnabled: true,
      approvalStatus: 'approved',
      isFeatured: i < 3,
      ratingAvg: 4.5 + (i % 4) * 0.1,
      ratingCount: 42 + i * 15,
    });
    shops.push(shop);
  }

  // 5. 5 Business Buyers
  const buyerSpecs = [
    { name: 'Ankit Jain', mobile: '9828000001', biz: 'Narmada Family Restaurant', type: 'Restaurants', pincode: '462001', gstin: '23AABCN4567D1Z2' },
    { name: 'Farhan Qureshi', mobile: '9828000002', biz: 'Bhopal Bakehouse & Cafe', type: 'Bakeries', pincode: '462011', gstin: '23AABCF7890E1Z8' },
    { name: 'Sunita Deshmukh', mobile: '9828000003', biz: 'Lakeview Hotel & Caterers', type: 'Hotels', pincode: '462001', gstin: '23AABCL1122G1Z1' },
    { name: 'Rakesh Malviya', mobile: '9828000004', biz: 'Malviya Kirana Mart', type: 'Kirana Stores', pincode: '462016', gstin: '' },
    { name: 'Pooja Rathore', mobile: '9828000005', biz: 'SpiceBox Cloud Kitchen', type: 'Cloud Kitchens', pincode: '462023', gstin: '23AABCS9988H1Z4' },
  ];
  const businessBuyers = [];
  for (let i = 0; i < buyerSpecs.length; i++) {
    const b = buyerSpecs[i];
    const u = await User.create({
      fullName: b.name,
      mobile: b.mobile,
      email: `buyer${i + 1}@demo.kiranasetu.local`,
      passwordHash,
      roles: ['customer', 'business_buyer'],
      activeRole: 'business_buyer',
    });
    await UserRole.create([
      { userId: u._id, role: 'customer', approvalStatus: 'approved' },
      { userId: u._id, role: 'business_buyer', approvalStatus: 'approved', approvedBy: admin._id },
    ]);
    await BusinessProfile.create({
      userId: u._id,
      businessName: b.biz,
      ownerName: b.name,
      mobile: b.mobile,
      businessType: b.type,
      businessAddress: `Plot ${10 + i}, Commercial Complex, Bhopal`,
      pincode: b.pincode,
      gstin: b.gstin || undefined,
      verificationStatus: 'approved',
      verifiedBy: admin._id,
    });
    await Address.create({
      userId: u._id,
      label: 'Business',
      recipientName: b.biz,
      mobile: b.mobile,
      line1: `Plot ${10 + i}, Commercial Complex`,
      pincode: b.pincode,
      city: 'Bhopal',
      state: 'Madhya Pradesh',
      addressType: 'business',
      isDefault: true,
    });
    businessBuyers.push(u);
  }

  // 6. 5 Wholesalers / Distributors in Bhopal
  const wholesalerSpecs = [
    { owner: 'Omprakash Bansal', mobile: '9829000001', company: 'Bansal Agro & Grain Mills', category: 'Flour Mills', pincode: '462030', serves: ['462001', '462011', '462016', '462023', '462026', '462030'], address: 'Karond Krishi Upaj Mandi, Bhopal' },
    { owner: 'Vinod Khandelwal', mobile: '9829000002', company: 'Khandelwal FMCG Distributors', category: 'FMCG Distributors', pincode: '462001', serves: ['462001', '462011', '462016', '462023', '462026', '462030'], address: 'Nadra Bus Stand Wholesale Market, Bhopal' },
    { owner: 'Dinesh Chhabra', mobile: '9829000003', company: 'Malwa Edible Oil & Pulses Co.', category: 'Oil Distributors', pincode: '462023', serves: ['462001', '462011', '462016', '462023', '462026'], address: 'Govindpura Industrial Area, Bhopal' },
    { owner: 'Nitin Maheshwari', mobile: '9829000004', company: 'MP Dry Fruits & Spices Hub', category: 'Dry Fruit Wholesalers', pincode: '462001', serves: ['462001', '462011', '462030'], address: 'Chowk Bazaar Wholesale Lane, Bhopal' },
    { owner: 'Prakash Yadav', mobile: '9829000005', company: 'Narmada Dairy & Beverage Supply', category: 'Dairy Suppliers', pincode: '462011', serves: ['462001', '462011', '462016', '462023'], address: 'Habibganj Industrial Yard, Bhopal' },
  ];
  const wholesalers = [];
  for (let i = 0; i < wholesalerSpecs.length; i++) {
    const w = wholesalerSpecs[i];
    const owner = await User.create({
      fullName: w.owner,
      mobile: w.mobile,
      email: `wholesaler${i + 1}@demo.kiranasetu.local`,
      passwordHash,
      roles: ['customer', 'wholesaler'],
      activeRole: 'wholesaler',
    });
    await UserRole.create([
      { userId: owner._id, role: 'customer', approvalStatus: 'approved' },
      { userId: owner._id, role: 'wholesaler', approvalStatus: 'approved', approvedBy: admin._id },
    ]);
    const ws = await Wholesaler.create({
      ownerId: owner._id,
      companyName: w.company,
      slug: w.company.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      category: w.category,
      description: `Verified Bhopal ${w.category} supplying Kiranas, Hotels, and Caterers across MP.`,
      mobile: w.mobile,
      gstin: `23AABCW100${i}F1Z9`,
      address: w.address,
      pincode: w.pincode,
      serviceablePincodes: w.serves,
      minOrderPaise: 200000,
      deliveryChargePaise: 15000,
      freeDeliveryAbovePaise: 1500000,
      dispatchTimeHours: 12 + i * 4,
      supplierCreditEnabled: true,
      approvalStatus: 'approved',
      isFeatured: true,
      ratingAvg: 4.7 - i * 0.05,
      ratingCount: 30 + i * 8,
    });
    wholesalers.push(ws);
  }

  // 7. 2 Delivery Partners
  const dpUser = await User.create({
    fullName: 'Ravi Kumar (Delivery)',
    mobile: '9825000001',
    email: 'delivery1@demo.kiranasetu.local',
    passwordHash,
    roles: ['customer', 'delivery_partner'],
    activeRole: 'delivery_partner',
  });
  await UserRole.create([
    { userId: dpUser._id, role: 'customer', approvalStatus: 'approved' },
    { userId: dpUser._id, role: 'delivery_partner', approvalStatus: 'approved', approvedBy: admin._id },
  ]);
  const dp = await DeliveryPartner.create({
    userId: dpUser._id,
    vehicleType: 'bike',
    vehicleNumber: 'MP04AB4512',
    licenseNumber: 'MP04-2021-88912',
    serviceablePincodes: ['462001', '462011', '462016', '462023', '462026', '462030'],
    verificationStatus: 'approved',
    totalDeliveries: 14,
    totalEarningsPaise: 48000,
  });

  // 8. 18 Grocery Categories (exceeding 15 required)
  const categoryNames = [
    'Atta & Flour',
    'Rice',
    'Pulses & Dal',
    'Edible Oil',
    'Ghee',
    'Sugar & Salt',
    'Spices & Masala',
    'Dairy Products',
    'Snacks & Biscuits',
    'Beverages',
    'Dry Fruits',
    'Vegetables',
    'Fruits',
    'Household Products',
    'Personal Care',
    'Cleaning Products',
    'Baby Products',
    'Frozen Foods',
  ];
  const categories = [];
  for (let i = 0; i < categoryNames.length; i++) {
    const name = categoryNames[i];
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const cat = await Category.create({
      name,
      slug,
      imageUrl: `/images/categories/${slug}.jpg`,
      displayOrder: i + 1,
      isActive: true,
    });
    categories.push(cat);
  }
  const catByName = new Map(categories.map((c) => [c.name, c._id]));

  // 8B. Seed Master Catalogue Units, Packaging Types, Product Attributes, Top Brands & Settings
  const { CatalogTaxonomy, CatalogueSettings } = await import('../models/EnterpriseGovernance.js');
  const unitMeta: Record<string, { name: string; symbol: string; unitType: 'weight' | 'volume' | 'count' | 'bulk'; baseUnit: string; conversionFactor: number }> = {
    kg: { name: 'Kilogram (kg)', symbol: 'kg', unitType: 'weight', baseUnit: 'G', conversionFactor: 1000 },
    g: { name: 'Gram (g)', symbol: 'g', unitType: 'weight', baseUnit: 'G', conversionFactor: 1 },
    mg: { name: 'Milligram (mg)', symbol: 'mg', unitType: 'weight', baseUnit: 'G', conversionFactor: 0.001 },
    l: { name: 'Litre (L)', symbol: 'L', unitType: 'volume', baseUnit: 'ML', conversionFactor: 1000 },
    ml: { name: 'Millilitre (ml)', symbol: 'ml', unitType: 'volume', baseUnit: 'ML', conversionFactor: 1 },
    piece: { name: 'Piece', symbol: 'pc', unitType: 'count', baseUnit: 'PIECE', conversionFactor: 1 },
    dozen: { name: 'Dozen', symbol: 'dz', unitType: 'count', baseUnit: 'PIECE', conversionFactor: 12 },
    pack: { name: 'Pack', symbol: 'pk', unitType: 'count', baseUnit: 'PIECE', conversionFactor: 1 },
    box: { name: 'Box', symbol: 'box', unitType: 'bulk', baseUnit: 'BOX', conversionFactor: 1 },
    carton: { name: 'Carton', symbol: 'ctn', unitType: 'bulk', baseUnit: 'BOX', conversionFactor: 12 },
    bag: { name: 'Bag', symbol: 'bag', unitType: 'bulk', baseUnit: 'BAG', conversionFactor: 1 },
    bottle: { name: 'Bottle', symbol: 'btl', unitType: 'count', baseUnit: 'PIECE', conversionFactor: 1 },
    packet: { name: 'Packet', symbol: 'pkt', unitType: 'count', baseUnit: 'PIECE', conversionFactor: 1 },
    quintal: { name: 'Quintal (100 kg)', symbol: 'qtl', unitType: 'weight', baseUnit: 'G', conversionFactor: 100000 },
    metric_ton: { name: 'Metric Ton (1000 kg)', symbol: 'MT', unitType: 'weight', baseUnit: 'G', conversionFactor: 1000000 },
  };
  const pkgMeta: Record<string, { material: string; isRecyclable: boolean; isReturnable: boolean }> = {
    'Single Unit': { material: 'Mixed', isRecyclable: true, isReturnable: false },
    Pouch: { material: 'Food-grade LDPE', isRecyclable: true, isReturnable: false },
    Packet: { material: 'BOPP Film', isRecyclable: true, isReturnable: false },
    Bottle: { material: 'PET / Glass', isRecyclable: true, isReturnable: true },
    Jar: { material: 'HDPE / Glass', isRecyclable: true, isReturnable: true },
    Tin: { material: 'Tinplate Steel', isRecyclable: true, isReturnable: false },
    Bag: { material: 'PP Woven / Jute', isRecyclable: true, isReturnable: false },
    Box: { material: 'Corrugated Kraft', isRecyclable: true, isReturnable: false },
    Carton: { material: '3-Ply Corrugated Box', isRecyclable: true, isReturnable: false },
    Bundle: { material: 'Shrink Wrap / Strapped', isRecyclable: true, isReturnable: false },
    'Bulk Sack': { material: 'Heavy Duty Jute/PP', isRecyclable: true, isReturnable: true },
    Crate: { material: 'Reusable HDPE', isRecyclable: true, isReturnable: true },
  };
  const standardTaxonomies = [
    // Units
    ...Object.entries(unitMeta).map(([u, meta]) => ({
      kind: 'unit' as const,
      code: u.toUpperCase(),
      name: meta.name,
      symbol: meta.symbol,
      unitType: meta.unitType,
      baseUnit: meta.baseUnit,
      conversionFactor: meta.conversionFactor,
      decimalPrecision: 2,
      isActive: true,
    })),
    // Packaging Types
    ...Object.entries(pkgMeta).map(([p, meta]) => ({
      kind: 'packaging' as const,
      code: p.toUpperCase().replace(/\s+/g, '_'),
      name: p,
      material: meta.material,
      isRecyclable: meta.isRecyclable,
      isReturnable: meta.isReturnable,
      unitsPerPack: 1,
      isActive: true,
    })),
    // Product Attributes
    ...['Weight', 'Net Quantity', 'Flavour', 'Ingredients', 'Shelf Life', 'Expiry Information', 'Storage Instructions', 'Dietary Information', 'Size', 'Colour', 'Material', 'Product Dimensions'].map((a, idx) => ({
      kind: 'attribute' as const,
      code: a.toUpperCase().replace(/\s+/g, '_'),
      name: a,
      attributeType: a === 'Colour' ? ('color' as const) : a === 'Weight' || a === 'Net Quantity' ? ('measurement' as const) : ('text' as const),
      isFilterable: true,
      isSearchable: true,
      displayOnProductPage: true,
      displayOrder: idx + 1,
      assignedCategoryIds: [catByName.get('Atta & Flour'), catByName.get('Rice'), catByName.get('Dairy Products')].filter(Boolean),
      isActive: true,
    })),
    // Brands
    ...['Aashirvaad', 'Fortune', 'India Gate', 'Tata Sampann', 'Amul', 'Sanchi', 'Daawat', 'Parle'].map((b, idx) => ({
      kind: 'brand' as const,
      code: b.toUpperCase().replace(/\s+/g, '_'),
      name: b,
      description: `Verified RasahanHub master catalogue brand: ${b}`,
      manufacturerName: `${b} Foods India Ltd.`,
      countryOfOrigin: 'India',
      verificationStatus: 'verified' as const,
      isFeatured: idx < 4,
      assignedCategoryIds: [catByName.get('Atta & Flour'), catByName.get('Rice'), catByName.get('Edible Oil')].filter(Boolean),
      isActive: true,
    })),
  ];
  await CatalogTaxonomy.insertMany(standardTaxonomies);
  await CatalogueSettings.findOneAndUpdate(
    { key: 'default' },
    { $setOnInsert: { key: 'default' } },
    { upsert: true }
  );

  // 9. 30 B2C Retail Grocery Products distributed across Bhopal Shops + MasterProduct Catalog links
  const retailCatalog: Array<[string, string, string, string, 'piece' | 'kg' | 'g' | 'l' | 'ml' | 'pack', number, number, number, boolean]> = [
    ['Aashirvaad Shudh Chakki Atta', 'Aashirvaad', 'Atta & Flour', '5 kg', 'pack', 29500, 25500, 0, true],
    ['Fortune Chakki Fresh Atta', 'Fortune', 'Atta & Flour', '10 kg', 'pack', 48000, 42500, 0, true],
    ['India Gate Classic Basmati Rice', 'India Gate', 'Rice', '5 kg', 'pack', 72000, 61900, 500, true],
    ['Daawat Rozana Gold Basmati Rice', 'Daawat', 'Rice', '5 kg', 'pack', 52000, 44900, 500, false],
    ['Tata Sampann Unpolished Toor Dal', 'Tata Sampann', 'Pulses & Dal', '1 kg', 'pack', 21000, 17900, 0, true],
    ['Tata Sampann Moong Dal', 'Tata Sampann', 'Pulses & Dal', '1 kg', 'pack', 18000, 15200, 0, false],
    ['Fortune Sunlite Refined Sunflower Oil', 'Fortune', 'Edible Oil', '1 L', 'pack', 16500, 14200, 500, true],
    ['Dhara Kachi Ghani Mustard Oil', 'Dhara', 'Edible Oil', '1 L', 'pack', 19000, 16800, 500, false],
    ['Amul Pure Cow Ghee', 'Amul', 'Ghee', '500 ml', 'pack', 34500, 31500, 1200, true],
    ['Sanchi Pure Desi Ghee', 'Sanchi', 'Ghee', '1 L', 'pack', 68000, 62900, 1200, true],
    ['Tata Salt Vacuum Evaporated', 'Tata', 'Sugar & Salt', '1 kg', 'pack', 2800, 2600, 0, true],
    ['Madhur Pure & Hygienic Sugar', 'Madhur', 'Sugar & Salt', '1 kg', 'pack', 5800, 5100, 0, false],
    ['MDH Deggi Mirch Powder', 'MDH', 'Spices & Masala', '100 g', 'pack', 9600, 8400, 500, false],
    ['Everest Garam Masala', 'Everest', 'Spices & Masala', '100 g', 'pack', 9200, 8200, 500, true],
    ['Amul Taaza Toned Milk', 'Amul', 'Dairy Products', '1 L', 'pack', 7400, 7200, 0, true],
    ['Amul Pasteurised Butter', 'Amul', 'Dairy Products', '500 g', 'pack', 28500, 27200, 1200, true],
    ['Sanchi Fresh Paneer', 'Sanchi', 'Dairy Products', '200 g', 'pack', 9500, 8800, 500, true],
    ['Parle-G Original Gluco Biscuits', 'Parle', 'Snacks & Biscuits', '800 g', 'pack', 9000, 8200, 1800, true],
    ['Haldiram Aloo Bhujia', 'Haldiram', 'Snacks & Biscuits', '400 g', 'pack', 11000, 9600, 1200, false],
    ['Tata Tea Gold Assam Blend', 'Tata Tea', 'Beverages', '500 g', 'pack', 31000, 27500, 500, true],
    ['Nescafe Classic Instant Coffee', 'Nescafe', 'Beverages', '90 g', 'pack', 36000, 32900, 1800, false],
    ['Happilo Californian Almonds', 'Happilo', 'Dry Fruits', '500 g', 'pack', 59500, 44900, 1200, true],
    ['Farm Fresh Red Onions', 'Bhopal Fresh', 'Vegetables', '1 kg', 'kg', 4800, 3800, 0, true],
    ['Farm Fresh Pahadi Potatoes', 'Bhopal Fresh', 'Vegetables', '2 kg', 'kg', 7000, 5800, 0, false],
    ['Fresh Shimla Apples', 'Orchard', 'Fruits', '1 kg', 'kg', 19000, 15900, 0, true],
    ['Robusta Bananas (6 Pcs)', 'Orchard', 'Fruits', '6 pcs', 'piece', 4500, 3600, 0, false],
    ['Surf Excel Easy Wash Detergent', 'Surf Excel', 'Household Products', '1.5 kg', 'pack', 24500, 21200, 1800, true],
    ['Dettol Original Bathing Soap (Pack of 4)', 'Dettol', 'Personal Care', '4x125 g', 'pack', 24000, 20500, 1800, false],
    ['Harpic Power Plus Toilet Cleaner', 'Harpic', 'Cleaning Products', '1 L', 'pack', 21500, 18400, 1800, false],
    ['Pampers Active Baby Pants (M)', 'Pampers', 'Baby Products', '34 pcs', 'pack', 64900, 52900, 1200, false],
  ];

  const retailProducts = [];
  for (let i = 0; i < retailCatalog.length; i++) {
    const [name, brand, catName, packSize, unit, mrpPaise, sellingPricePaise, gstBps, isBestSeller] = retailCatalog[i];
    const shop = shops[i % shops.length];
    const sku = `RTL-${String(i + 101)}`;
    const barcode = `89010${String(100000 + i)}`;
    const mp = await MasterProduct.create({
      name,
      slug: `master-rtl-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${i}`,
      sku: `M-${sku}`,
      barcode: `89090${String(100000 + i)}`,
      images: [],
      description: `${name} (${packSize}) — standardized Master Catalogue specification.`,
      categoryId: catByName.get(catName),
      brand,
      unit,
      packSize,
      packagingType: 'Pouch',
      taxClass: `GST ${Math.round(gstBps / 100)}%`,
      gstBps,
      suggestedMrpPaise: mrpPaise,
      visibility: 'public',
      status: 'active',
      isActive: true,
      approvedBy: admin._id,
      approvedAt: new Date(),
      approvalHistory: [{ action: 'SEEDED', status: 'active', actorId: admin._id, actorName: admin.fullName, timestamp: new Date() }],
    });
    const prod = await Product.create({
      masterProductId: mp._id,
      sellerType: 'shop',
      sellerId: shop._id,
      categoryId: catByName.get(catName),
      name,
      slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${i}`,
      description: `${name} (${packSize}) sourced fresh from ${shop.name}, Bhopal.`,
      brand,
      sku,
      barcode,
      images: [],
      unit,
      packSize,
      mrpPaise,
      sellingPricePaise,
      gstBps,
      isActive: true,
      isBestSeller,
      isFeatured: i < 8,
      ratingAvg: 4.3 + (i % 6) * 0.1,
      ratingCount: 18 + i * 3,
    });
    await Inventory.create({
      sellerType: 'shop',
      sellerId: shop._id,
      productId: prod._id,
      totalStock: 60 + (i % 5) * 15,
      reservedStock: 0,
      availableStock: 60 + (i % 5) * 15,
      lowStockThreshold: 10,
      batches: [{ batchNo: `BPL-${202600 + i}`, qty: 60 + (i % 5) * 15, expiryDate: new Date(Date.now() + 180 * 86400000) }],
    });
    retailProducts.push(prod);
  }

  // 10. 15 B2B Wholesale Products with Quantity Slabs & Contract Prices
  const wholesaleCatalog: Array<[string, string, string, string, number, number, number, number, number]> = [
    ['MP Sharbati Wheat Atta (10 KG Bag)', 'Bansal Mills', 'Atta & Flour', '10 KG Bag', 45000, 40000, 36500, 5, 0],
    ['Chakki Fresh Gold Atta (50 KG Sack)', 'Bansal Mills', 'Atta & Flour', '50 KG Sack', 210000, 185000, 172000, 2, 0],
    ['HMT Kolam Rice Bulk (25 KG Bag)', 'Bansal Mills', 'Rice', '25 KG Bag', 195000, 174000, 162000, 5, 500],
    ['Premium 1121 Basmati Steam Rice (25 KG)', 'Daawat Pro', 'Rice', '25 KG Bag', 295000, 255000, 238000, 3, 500],
    ['Desi Chana Dal Bulk (30 KG)', 'Malwa Pulses', 'Pulses & Dal', '30 KG Sack', 310000, 275000, 258000, 2, 0],
    ['Toor Dal Premium Sortex (30 KG)', 'Malwa Pulses', 'Pulses & Dal', '30 KG Sack', 450000, 398000, 379000, 2, 0],
    ['Refined Soyabean Oil Tin (15 L)', 'Fortune', 'Edible Oil', '15 L Tin', 235000, 212000, 201000, 3, 500],
    ['Pure Mustard Oil Commercial Jar (15 L)', 'Dhara', 'Edible Oil', '15 L Jar', 265000, 238000, 224000, 3, 500],
    ['Commercial Cow Ghee Tin (15 KG)', 'Sanchi', 'Ghee', '15 KG Tin', 960000, 885000, 845000, 2, 1200],
    ['M-30 Refined White Sugar (50 KG)', 'Madhur', 'Sugar & Salt', '50 KG Sack', 245000, 218000, 208000, 4, 0],
    ['Tata Salt Commercial Case (25x1 KG)', 'Tata', 'Sugar & Salt', '25 KG Case', 70000, 61500, 58500, 5, 0],
    ['Kashmiri Almonds Wholesale Box (10 KG)', 'MP DryFruits', 'Dry Fruits', '10 KG Box', 850000, 745000, 710000, 2, 1200],
    ['Parle-G Master Carton (144 Packs)', 'Parle', 'Snacks & Biscuits', '144 Pack Carton', 144000, 126000, 118000, 5, 1800],
    ['Hotel Blend Assam CTC Tea (10 KG)', 'Tata Tea', 'Beverages', '10 KG Sack', 420000, 365000, 340000, 3, 500],
    ['Sanchi UHT Milk Case (12x1 L)', 'Sanchi', 'Dairy Products', '12 L Case', 86400, 78000, 74500, 5, 0],
  ];

  const wholesaleProducts = [];
  for (let i = 0; i < wholesaleCatalog.length; i++) {
    const [name, brand, catName, packSize, mrpPaise, wholesalePricePaise, bulkPricePaise, moq, gstBps] = wholesaleCatalog[i];
    const ws = wholesalers[i % wholesalers.length];
    const wsSku = `WSL-${201 + i}`;
    const wsMp = await MasterProduct.create({
      name,
      slug: `master-ws-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${i}`,
      sku: `M-${wsSku}`,
      images: [],
      description: `Wholesale bulk specification: ${name}.`,
      categoryId: catByName.get(catName),
      brand,
      unit: 'carton',
      packSize,
      packagingType: 'Carton',
      taxClass: `GST ${Math.round(gstBps / 100)}%`,
      gstBps,
      suggestedMrpPaise: mrpPaise,
      visibility: 'b2b_only',
      status: 'active',
      isActive: true,
      approvedBy: admin._id,
      approvedAt: new Date(),
      approvalHistory: [{ action: 'SEEDED', status: 'active', actorId: admin._id, actorName: admin.fullName, timestamp: new Date() }],
    });
    const prod = await Product.create({
      masterProductId: wsMp._id,
      sellerType: 'wholesaler',
      sellerId: ws._id,
      categoryId: catByName.get(catName),
      name,
      slug: `ws-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${i}`,
      description: `Wholesale bulk supply: ${name}. Direct dispatch from ${ws.companyName}, Bhopal.`,
      brand,
      sku: wsSku,
      unit: 'carton',
      packSize,
      cartonQuantity: 10,
      mrpPaise,
      sellingPricePaise: wholesalePricePaise,
      wholesalePricePaise,
      bulkPricePaise,
      gstBps,
      moq,
      maxOrderQty: 500,
      dispatchTimeHours: ws.dispatchTimeHours,
      isActive: true,
      isFeatured: i < 6,
      isBestSeller: i < 5,
    });
    await Inventory.create({
      sellerType: 'wholesaler',
      sellerId: ws._id,
      productId: prod._id,
      totalStock: 400,
      reservedStock: 0,
      availableStock: 400,
      lowStockThreshold: 25,
    });

    await QuantityPriceSlab.create([
      { productId: prod._id, wholesalerId: ws._id, minQty: moq, maxQty: moq + 15, pricePaise: wholesalePricePaise },
      { productId: prod._id, wholesalerId: ws._id, minQty: moq + 16, maxQty: moq + 50, pricePaise: Math.round(wholesalePricePaise * 0.95) },
      { productId: prod._id, wholesalerId: ws._id, minQty: moq + 51, pricePaise: bulkPricePaise },
    ]);

    if (i < 3) {
      await ContractPrice.create({
        wholesalerId: ws._id,
        buyerId: businessBuyers[0]._id,
        productId: prod._id,
        contractPricePaise: Math.round(bulkPricePaise * 0.97),
        isActive: true,
      });
    }
    wholesaleProducts.push(prod);
  }

  // 11. 10 B2C Orders
  for (let i = 0; i < 10; i++) {
    const cust = customers[i];
    const prod = retailProducts[i % retailProducts.length];
    const shop = shops.find((s) => String(s._id) === String(prod.sellerId))!;
    const qty = 2;
    const subtotal = prod.sellingPricePaise * qty;
    const total = subtotal + 2000;
    const status = i < 4 ? 'delivered' : i < 7 ? 'dispatched' : 'pending';
    const order = await Order.create({
      orderNumber: `ORD-SEED-${1001 + i}`,
      orderType: 'b2c',
      buyerId: cust._id,
      sellerType: 'shop',
      sellerId: shop._id,
      items: [
        {
          productId: prod._id,
          name: prod.name,
          sku: prod.sku,
          unit: prod.unit,
          packSize: prod.packSize,
          quantity: qty,
          unitPricePaise: prod.sellingPricePaise,
          gstBps: prod.gstBps,
          taxPaise: 0,
          lineTotalPaise: subtotal,
          appliedPricingTier: 'retail',
        },
      ],
      status,
      statusHistory: [{ status, timestamp: new Date(), updatedBy: cust._id, note: 'Seed order' }],
      paymentMode: i % 3 === 0 ? 'shopkeeper_credit' : i % 2 === 0 ? 'upi' : 'cash',
      paymentStatus: status === 'delivered' ? 'paid' : 'pending',
      deliveryAddress: { recipientName: cust.fullName, mobile: cust.mobile, line1: 'Bhopal Residence', pincode: shop.pincode, city: 'Bhopal', state: 'Madhya Pradesh' },
      subtotalPaise: subtotal,
      deliveryFeePaise: 2000,
      platformFeePaise: Math.round(subtotal * 0.03),
      sellerPayablePaise: total - Math.round(subtotal * 0.03),
      totalPaise: total,
    });
    await Delivery.create({
      deliveryRef: `DLV-SEED-${1001 + i}`,
      orderId: order._id,
      orderType: 'b2c',
      sellerId: shop._id,
      buyerId: cust._id,
      deliveryPartnerId: i < 7 ? dp._id : undefined,
      status: status === 'delivered' ? 'delivered' : i < 7 ? 'in_transit' : 'unassigned',
      pickupAddress: shop.address,
      dropAddress: `Bhopal - ${shop.pincode}`,
      pincode: shop.pincode,
      deliveryChargePaise: 2000,
      partnerEarningPaise: 2500,
    });
    if (order.paymentMode === 'upi' && status === 'delivered') {
      await Payment.create({
        paymentRef: `PAY-SEED-${1001 + i}`,
        idempotencyKey: `seed_pay_${1001 + i}`,
        orderId: order._id,
        payerId: cust._id,
        mode: 'upi',
        amountPaise: total,
        status: 'verified',
        webhookVerified: true,
        isSandbox: true,
      });
    }
  }

  // 12. 10 B2B Orders
  for (let i = 0; i < 10; i++) {
    const buyer = businessBuyers[i % businessBuyers.length];
    const prod = wholesaleProducts[i % wholesaleProducts.length];
    const ws = wholesalers.find((w) => String(w._id) === String(prod.sellerId))!;
    const qty = prod.moq + 5;
    const unitPrice = prod.wholesalePricePaise || prod.sellingPricePaise;
    const subtotal = unitPrice * qty;
    const platformFee = Math.round(subtotal * 0.015);
    const status = i < 5 ? 'delivered' : i < 8 ? 'accepted' : 'pending';
    await Order.create({
      orderNumber: `B2B-SEED-${2001 + i}`,
      orderType: 'b2b',
      buyerId: buyer._id,
      sellerType: 'wholesaler',
      sellerId: ws._id,
      items: [
        {
          productId: prod._id,
          name: prod.name,
          sku: prod.sku,
          unit: prod.unit,
          packSize: prod.packSize,
          quantity: qty,
          unitPricePaise: unitPrice,
          gstBps: prod.gstBps,
          taxPaise: 0,
          lineTotalPaise: subtotal,
          appliedPricingTier: 'wholesale_base',
        },
      ],
      status,
      statusHistory: [{ status, timestamp: new Date(), updatedBy: buyer._id, note: 'Seed B2B bulk order' }],
      paymentMode: i % 2 === 0 ? 'supplier_credit' : 'upi',
      paymentStatus: status === 'delivered' ? 'paid' : 'authorized',
      fulfillmentType: 'wholesaler_delivery',
      deliveryAddress: { recipientName: buyer.fullName, mobile: buyer.mobile, line1: 'Commercial Complex, Bhopal', pincode: '462001', city: 'Bhopal', state: 'Madhya Pradesh' },
      subtotalPaise: subtotal,
      deliveryFeePaise: 0,
      platformFeePaise: platformFee,
      sellerPayablePaise: subtotal - platformFee,
      totalPaise: subtotal,
    });
  }

  // 13. Sample POS Bill
  await PosBill.create({
    billNumber: 'POS-SEED-5001',
    shopId: shops[0]._id,
    cashierId: shops[0].ownerId,
    customerId: customers[0]._id,
    customerName: customers[0].fullName,
    customerMobile: customers[0].mobile,
    items: [
      {
        productId: retailProducts[0]._id,
        name: retailProducts[0].name,
        barcode: retailProducts[0].barcode,
        quantity: 1,
        unitPricePaise: retailProducts[0].sellingPricePaise,
        gstBps: 0,
        taxPaise: 0,
        lineTotalPaise: retailProducts[0].sellingPricePaise,
      },
    ],
    subtotalPaise: retailProducts[0].sellingPricePaise,
    discountPaise: 0,
    taxPaise: 0,
    totalPaise: retailProducts[0].sellingPricePaise,
    paymentMode: 'cash',
    syncStatus: 'synced',
  });

  // 14. Sample RFQs, Quotations & PO
  const rfq1 = await RFQ.create({
    rfqNumber: 'RFQ-SEED-3001',
    buyerId: businessBuyers[0]._id,
    productId: wholesaleProducts[0]._id,
    productName: 'MP Sharbati Wheat Atta (10 KG Bag)',
    requiredQuantity: 80,
    unit: 'bag',
    requiredDeliveryDate: new Date(Date.now() + 5 * 86400000),
    deliveryPincode: '462001',
    deliveryLocation: 'Narmada Family Restaurant, MP Nagar, Bhopal',
    expectedPricePaise: 36000,
    specialInstructions: 'Require fresh batch milled within 15 days',
    status: 'quoted',
  });
  await Quotation.create({
    quotationNumber: 'QTN-SEED-4001',
    rfqId: rfq1._id,
    wholesalerId: wholesalers[0]._id,
    offeredPricePerUnitPaise: 36500,
    totalOfferedPaise: 36500 * 80,
    deliveryChargePaise: 0,
    paymentTerms: '15-Day Supplier Credit or NEFT',
    validUntil: new Date(Date.now() + 7 * 86400000),
    status: 'submitted',
    negotiationHistory: [
      {
        actorId: wholesalers[0].ownerId,
        actorRole: 'wholesaler',
        message: 'Free delivery to MP Nagar for 80 bags at ₹365/bag.',
        proposedPricePaise: 36500,
      },
    ],
  });
  await PurchaseOrder.create({
    poNumber: 'PO-SEED-6001',
    buyerId: businessBuyers[1]._id,
    wholesalerId: wholesalers[1]._id,
    items: [{ productId: wholesaleProducts[1]._id, productName: wholesaleProducts[1].name, quantity: 20, unit: 'sack', unitPricePaise: 185000, lineTotalPaise: 3700000 }],
    deliveryChargePaise: 0,
    totalPaise: 3700000,
    paymentTerms: '30-Day Supplier Credit',
    status: 'accepted',
  });

  // 15. Sample Digital Khata (Shopkeeper Credit) & Supplier Credit
  const khataAcct = await ShopkeeperCreditAccount.create({
    shopId: shops[0]._id,
    customerId: customers[0]._id,
    creditLimitPaise: 500000, // ₹5,000
    outstandingPaise: 145000, // ₹1,450
    durationDays: 15,
    status: 'active',
    isCustomerVerified: true,
    nextDueDate: new Date(Date.now() + 10 * 86400000),
  });
  await ShopkeeperCreditTransaction.create([
    {
      transactionRef: 'KHT-SEED-001',
      accountId: khataAcct._id,
      shopId: shops[0]._id,
      customerId: customers[0]._id,
      type: 'credit_sale',
      amountPaise: 245000,
      balanceBeforePaise: 0,
      balanceAfterPaise: 245000,
      dueDate: new Date(Date.now() + 10 * 86400000),
      notes: 'Monthly kirana ration purchase',
      createdBy: shops[0].ownerId,
    },
    {
      transactionRef: 'KHT-SEED-002',
      accountId: khataAcct._id,
      shopId: shops[0]._id,
      customerId: customers[0]._id,
      type: 'repayment',
      amountPaise: 100000,
      balanceBeforePaise: 245000,
      balanceAfterPaise: 145000,
      paymentMethod: 'upi',
      paymentReference: 'UPI40982112',
      notes: 'Partial repayment via UPI',
      createdBy: customers[0]._id,
    },
  ]);

  const supAcct = await SupplierCreditAccount.create({
    wholesalerId: wholesalers[0]._id,
    buyerId: businessBuyers[0]._id,
    creditLimitPaise: 5000000, // ₹50,000
    outstandingPaise: 2000000, // ₹20,000
    durationDays: 30,
    status: 'active',
    nextDueDate: new Date(Date.now() + 18 * 86400000),
    approvedBy: wholesalers[0].ownerId,
    approvedAt: new Date(),
  });
  await SupplierCreditTransaction.create({
    transactionRef: 'SUP-SEED-001',
    accountId: supAcct._id,
    wholesalerId: wholesalers[0]._id,
    buyerId: businessBuyers[0]._id,
    type: 'credit_sale',
    amountPaise: 2000000,
    balanceBeforePaise: 0,
    balanceAfterPaise: 2000000,
    dueDate: supAcct.nextDueDate,
    notes: 'Bulk atta & rice invoice settlement',
    createdBy: wholesalers[0].ownerId,
  });

  // 16. Mock Lender Config & Sample Test Loan
  await LenderConfig.create([
    {
      code: 'MOCK_NBFC_01',
      name: 'SetuFin Partner NBFC (Sandbox Mock)',
      rbiRegulatedEntityName: 'Mock RBI-Regulated NBFC Sandbox Ltd.',
      isMock: true,
      isActive: true,
      supportedTypes: ['b2c_personal', 'b2b_business'],
      minAmountPaise: 50000,
      maxAmountPaise: 50000000,
      aprRangeBps: { min: 1400, max: 2200 },
    },
  ]);

  const loanApp = await LenderApplication.create({
    applicationNumber: 'LND-SEED-001',
    applicantId: customers[0]._id,
    lendingType: 'b2c_personal',
    lenderCode: 'MOCK_NBFC_01',
    requestedAmountPaise: 300000,
    approvedLimitPaise: 300000,
    outstandingPaise: 306900,
    tenureDays: 30,
    aprBps: 1800,
    status: 'disbursed',
    isTestData: true,
    consentCapturedAt: new Date(),
    kycStatus: 'verified',
    kfsDocument: {
      principalPaise: 300000,
      interestPaise: 4438,
      processingFeePaise: 4500,
      aprBps: 1800,
      totalRepayablePaise: 308938,
      coolingOffDays: 3,
      grievanceOfficer: 'Grievance Officer — Mock Sandbox NBFC',
    },
    agreementAcceptedAt: new Date(),
    repaymentSchedule: [{ installmentNo: 1, dueDate: new Date(Date.now() + 25 * 86400000), amountPaise: 308938, status: 'pending' }],
  });
  await LenderTransaction.create({
    transactionRef: 'LTX-SEED-001',
    applicationId: loanApp._id,
    eventType: 'DIRECT_DISBURSEMENT',
    amountPaise: 300000,
    status: 'disbursed',
    isTestData: true,
    notes: 'TEST DATA: Seeded mock lender disbursement',
  });
  await FinancialLedgerEntry.create({
    entryRef: generateRef('LDG'),
    domain: 'lender',
    accountId: String(loanApp._id),
    debitPaise: 300000,
    creditPaise: 0,
    referenceType: 'LenderApplication',
    referenceId: loanApp.applicationNumber,
    description: '[TEST DATA] Seeded mock lender loan',
    isTestData: true,
  });

  // 17. Customer Extras, Coupons, Settings, CMS Pages & FAQs
  await MonthlyBudget.create({
    userId: customers[0]._id,
    monthKey: new Date().toISOString().slice(0, 7),
    budgetPaise: 1000000,
  });
  await Subscription.create({
    userId: customers[0]._id,
    shopId: shops[0]._id,
    productId: retailProducts[14]._id,
    quantity: 1,
    frequency: 'daily',
    nextDeliveryDate: new Date(Date.now() + 86400000),
    status: 'active',
  });

  await Coupon.create([
    {
      code: 'BHOPAL50',
      title: 'Flat ₹50 Off on Bhopal Launch',
      description: 'Valid on orders above ₹499',
      scope: 'platform',
      discountType: 'flat',
      discountValue: 5000,
      minOrderPaise: 49900,
      validFrom: new Date(),
      validUntil: new Date(Date.now() + 90 * 86400000),
    },
    {
      code: 'KIRANA10',
      title: '10% Off Daily Essentials',
      description: 'Up to ₹100 off on orders above ₹399',
      scope: 'platform',
      discountType: 'percentage',
      discountValue: 1000,
      maxDiscountPaise: 10000,
      minOrderPaise: 39900,
      validFrom: new Date(),
      validUntil: new Date(Date.now() + 90 * 86400000),
    },
  ]);

  await SystemSetting.create([
    { key: 'b2c_commission_bps', value: 300, description: 'Default B2C marketplace commission (3%)' },
    { key: 'b2b_commission_bps', value: 150, description: 'Default B2B wholesale commission (1.5%)' },
  ]);

  const cmsSlugs = [
    ['about-us', 'About RashanHub', 'info', 'RashanHub connects Bhopal households, local grocery stores, restaurants, and wholesale distributors on one unified platform: Retail. Wholesale. Credit.'],
    ['contact-us', 'Contact & Support', 'info', 'Launch Office: MP Nagar Zone 1, Bhopal, Madhya Pradesh 462011. Email: support@rashanhub.local | Helpline: +91-755-400-0100.'],
    ['how-it-works', 'How RashanHub Works', 'info', '1) Select your Bhopal pincode. 2) Shop B2C from nearby stores or B2B from verified wholesalers. 3) Pay via UPI/Cash, shopkeeper Digital Khata, Supplier Credit, or partner lender financing.'],
    ['become-seller', 'Become a Retail Seller', 'info', 'Digitize your kirana store with online orders, POS billing, atomic inventory, and immutable Digital Khata credit tracking.'],
    ['become-wholesaler', 'Become a Wholesaler / Distributor', 'info', 'Reach verified Kiranas, Hotels, Restaurants, and Caterers across Bhopal with MOQ slabs, RFQs, and controlled supplier credit.'],
    ['terms', 'Terms & Conditions', 'legal', 'RashanHub operates as a technology marketplace connecting independent buyers, sellers, and regulated third-party lenders. All commercial prices and credit limits are governed by respective sellers or regulated partners.'],
    ['privacy', 'Privacy Policy', 'legal', 'We collect only necessary order, delivery, and verification data. Sensitive KYC details are handled strictly per applicable Indian data protection guidelines and never sold.'],
    ['refund-policy', 'Refund & Cancellation Policy', 'legal', 'B2C and B2B orders may be cancelled prior to packing/dispatch with immediate stock release. Approved refunds are processed back to the original verified payment instrument.'],
    ['shipping-policy', 'Shipping & Delivery Policy', 'legal', 'Local Kirana deliveries in Bhopal target 15–45 minutes depending on store radius. Wholesale dispatches follow supplier dispatch SLAs (typically 12–48 hours).'],
    ['credit-terms', 'Credit Terms & Disclosures', 'legal', 'Shopkeeper Digital Khata and Wholesaler Supplier Credit are bilateral trade credit arrangements managed directly by each seller. Third-party financing is provided solely by RBI-regulated lending partners with mandatory KFS & APR disclosure.'],
    ['grievance-redressal', 'Grievance Redressal', 'legal', 'Nodal Grievance Officer: Bhopal Operations Desk. Complaints can be logged from your dashboard Support section with guaranteed SLA tracking.'],
  ];
  await CMSPage.insertMany(cmsSlugs.map(([slug, title, sectionType, content]) => ({ slug, title, sectionType, content, isPublished: true })));

  await FAQ.insertMany([
    { question: 'How does pincode-wise shop discovery work in Bhopal?', answer: 'Enter your 6-digit Bhopal pincode (e.g., 462001, 462011, 462016) or enable GPS. Only verified kirana stores servicing your pincode are displayed.', category: 'B2C', displayOrder: 1 },
    { question: 'What is Digital Khata and how is it safe?', answer: 'Digital Khata lets your neighborhood shopkeeper extend 7/15/30-day credit with immutable transaction records. Neither buyer nor seller can silently alter past entries.', category: 'Credit', displayOrder: 2 },
    { question: 'Is GSTIN mandatory for B2B wholesale buyers?', answer: 'No. Kiranas, small food businesses, and unregistered traders can register with alternative business verification documents.', category: 'B2B', displayOrder: 3 },
    { question: 'Are lender approvals on RashanHub real loans?', answer: 'In development/sandbox mode, lender flows use a clearly marked Mock Lender Adapter (TEST DATA). In production, underwriting and direct disbursement are handled exclusively by RBI-regulated lending partners.', category: 'Lending', displayOrder: 4 },
  ]);

  // 18. Enterprise Governance, Staff Roles, Versioned Commission Rules, Memberships, Ads, Notification Templates
  await AdminStaffRole.insertMany([
    { code: 'super_admin', name: 'Super Administrator', description: 'Unrestricted platform & staff control', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.super_admin, isSystemRole: true },
    { code: 'admin', name: 'Platform Admin', description: 'Day-to-day platform operations without staff role changes', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.admin, isSystemRole: true },
    { code: 'operations_manager', name: 'Operations Manager', description: 'Orders, delivery, pincodes, categories, moderation', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.operations_manager, isSystemRole: true },
    { code: 'finance_manager', name: 'Finance Manager', description: 'Payments, refunds, settlements, commissions, credit monitoring', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.finance_manager, isSystemRole: true },
    { code: 'verification_officer', name: 'Seller Verification Officer', description: 'KYC and shop/wholesaler/delivery verifications', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.verification_officer, isSystemRole: true },
    { code: 'support_manager', name: 'Support Manager', description: 'Tickets, complaints, refunds assistance', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.support_manager, isSystemRole: true },
    { code: 'analyst', name: 'Business Analyst', description: 'Read-only analytics, reports, audit logs', permissions: DEFAULT_STAFF_ROLE_PERMISSIONS.analyst, isSystemRole: true },
  ]);

  const financeOfficer = await User.create({
    fullName: 'Meera Joshi (Finance Manager)',
    mobile: '9999000002',
    email: 'finance@rashanhub.local',
    passwordHash,
    roles: ['admin', 'customer'],
    activeRole: 'admin',
  });
  await UserRole.create([
    { userId: financeOfficer._id, role: 'admin', approvalStatus: 'approved', approvedBy: admin._id },
    { userId: financeOfficer._id, role: 'customer', approvalStatus: 'approved', approvedBy: admin._id },
  ]);
  await AdminStaffAssignment.create([
    { userId: admin._id, staffRoleCode: 'super_admin', assignedBy: admin._id, isActive: true },
    { userId: legacyAdmin._id, staffRoleCode: 'super_admin', assignedBy: admin._id, isActive: true },
    { userId: financeOfficer._id, staffRoleCode: 'finance_manager', assignedBy: admin._id, isActive: true },
  ]);

  await CommissionRule.insertMany([
    {
      code: 'B2C_ORDER_DEFAULT',
      name: 'Standard B2C Retail Order Commission',
      channel: 'b2c',
      revenueType: 'order_commission',
      feeMode: 'percentage',
      rateBps: 300,
      fixedPaise: 0,
      minFeePaise: 500,
      maxFeePaise: 25000,
      version: 1,
      effectiveFrom: new Date(Date.now() - 86400000),
      isActive: true,
      createdBy: admin._id,
    },
    {
      code: 'B2B_ORDER_DEFAULT',
      name: 'Standard B2B Wholesale Commission',
      channel: 'b2b',
      revenueType: 'order_commission',
      feeMode: 'percentage',
      rateBps: 150,
      fixedPaise: 0,
      minFeePaise: 2500,
      maxFeePaise: 150000,
      version: 1,
      effectiveFrom: new Date(Date.now() - 86400000),
      isActive: true,
      createdBy: admin._id,
    },
  ]);

  const starterPlan = await MembershipPlan.create({
    code: 'KIRANA_PRO_MONTHLY',
    name: 'Kirana Pro POS + Khata Suite',
    targetRole: 'retail_shopkeeper',
    billingCycle: 'monthly',
    pricePaise: 99900,
    commissionDiscountBps: 50,
    benefits: ['Unlimited POS Billing', 'Digital Khata SMS Reminders', 'Priority Bhopal Discovery'],
    isActive: true,
  });
  await MembershipPlan.create([
    {
      code: 'WHOLESALE_GROWTH_QUARTERLY',
      name: 'Wholesaler Growth & RFQ Priority',
      targetRole: 'wholesaler',
      billingCycle: 'quarterly',
      pricePaise: 499900,
      commissionDiscountBps: 25,
      benefits: ['Featured B2B Placement', 'Automated Quantity Slab Sync', 'Supplier Credit Analytics'],
      isActive: true,
    },
    {
      code: 'BUYER_PRIME_YEARLY',
      name: 'B2B Buyer Zero-Delivery Membership',
      targetRole: 'business_buyer',
      billingCycle: 'yearly',
      pricePaise: 299900,
      commissionDiscountBps: 0,
      benefits: ['Dedicated Account Desk', 'Contract Pricing Alerts', 'Priority Dispatch'],
      isActive: true,
    },
  ]);

  await SellerSubscription.create({
    subscriberId: shops[0].ownerId,
    targetRole: 'retail_shopkeeper',
    planId: starterPlan._id,
    status: 'active',
    amountPaidPaise: starterPlan.pricePaise,
    startedAt: new Date(),
    expiresAt: new Date(Date.now() + 30 * 86400000),
  });

  await AdCampaign.create({
    title: 'Bhopal Kirana Monsoon Staples Spotlight',
    sellerType: 'shop',
    sellerId: shops[0]._id,
    adType: 'featured_listing',
    budgetPaise: 500000,
    spentPaise: 120000,
    status: 'active',
    startDate: new Date(),
    endDate: new Date(Date.now() + 30 * 86400000),
  });

  await NotificationTemplate.insertMany([
    {
      event: 'ORDER_CREATED',
      titleTemplate: 'New Order {{orderNumber}}',
      bodyTemplate: 'Order {{orderNumber}} worth ₹{{amountRupees}} has been placed.',
      enabledChannels: ['in_app', 'email', 'sms'],
      isActive: true,
    },
    {
      event: 'ORDER_ACCEPTED',
      titleTemplate: 'Order {{orderNumber}} Accepted',
      bodyTemplate: 'Seller accepted your order {{orderNumber}} and is packing items.',
      enabledChannels: ['in_app', 'whatsapp'],
      isActive: true,
    },
    {
      event: 'PAYMENT_VERIFIED',
      titleTemplate: 'Payment Verified for {{orderNumber}}',
      bodyTemplate: 'Payment of ₹{{amountRupees}} succeeded.',
      enabledChannels: ['in_app', 'email'],
      isActive: true,
    },
    {
      event: 'CREDIT_GRANTED',
      titleTemplate: 'Khata Credit Recorded',
      bodyTemplate: 'Credit entry {{txnRef}} for ₹{{amountRupees}} recorded in your Digital Khata.',
      enabledChannels: ['in_app', 'sms'],
      isActive: true,
    },
  ]);

  logger.info('Seed completed successfully');
}

if (process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js')) {
  connectDB()
    .then(() => seedDatabase(true))
    .then(() => {
      console.log('RashanHub Bhopal seed complete!');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
