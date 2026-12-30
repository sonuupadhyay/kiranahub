import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { createRetailerStoreRouter } from './retailerStore.routes.js';
import { createRetailerCatalogueRouter } from './retailerCatalogue.routes.js';
import { createRetailerInventoryRouter } from './retailerInventory.routes.js';
import { receiveB2BOrderIntoRetailerInventory } from '../../services/retailerInventoryService.js';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Wholesaler, PincodeServiceArea, Shop } from '../../models/Business.js';
import { Address, RoleName, Session, User, UserRole } from '../../models/User.js';
import {
  Category,
  ContractPrice,
  Inventory,
  MasterProduct,
  Product,
  QuantityPriceSlab,
  StockMovement,
} from '../../models/Catalog.js';
import { AgreementTemplate, LocationNode, SignedAgreement } from '../../models/EnterpriseGovernance.js';
import { CommissionCalculationLog, CommissionRule } from '../../models/Enterprise.js';
import { CommissionTransaction } from '../../models/CommissionManagement.js';
import {
  FinancialLedgerEntry,
  Payment,
  Settlement,
  ShopkeeperCreditAccount,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../../models/Finance.js';
import { CreditRequest, SupplierCreditRepayment } from '../../models/CreditManagement.js';
import {
  B2BDispute,
  B2BReturn,
  Cart,
  Delivery,
  Order,
  PosBill,
} from '../../models/Orders.js';
import {
  B2BCategoryOffer,
  B2BPromotionUsage,
  BulkDiscountRule,
  RetailerSpecificOffer,
  WholesaleCoupon,
  WholesaleCouponRedemption,
} from '../../models/B2BPromotions.js';
import { Coupon } from '../../models/Platform.js';
import { WholesaleInvoice } from '../../models/WholesalerErp.js';
import {
  RETAILER_PERMISSIONS,
  RetailerB2BPurchaseReceipt,
  RetailerOnboardingDraft,
  RetailerPackagingTask,
  RetailerPermission,
  RetailerPriceHistory,
  RetailerScheduledPrice,
  RetailerStaffAuditLog,
  RetailerStaffMember,
  RetailerStaffRole,
} from '../../models/RetailerErp.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { encryptSensitive, generateRef } from '../../utils/crypto.js';
import { calculateGstPaise } from '../../utils/money.js';
import { notificationAdapter, paymentGatewayAdapter } from '../../integrations/adapters.js';
import { notificationService } from '../../services/notifications.js';
import { publishDomainEvent } from '../../services/events.js';
import { calculateOrderCommission } from '../../services/commissions.js';
import { checkLocationServiceability } from '../../services/locationService.js';
import { assertRetailerEligibleForWholesaler } from '../../services/retailerCrmService.js';
import {
  evaluateB2BCartPromotions,
  releaseB2BPromoStockAtomic,
  reserveB2BPromoStockAtomic,
} from '../../services/b2bPromotionEngine.js';
import { creditSupplierCreditAtomic, debitSupplierCreditAtomic, recordCreditAudit } from '../../services/supplierCreditService.js';
import { releaseInventoryAtomic, reserveInventoryAtomic } from '../orders/b2c.routes.js';
import { resolveWholesaleUnitPrice } from '../b2b/b2b.routes.js';
import {
  doesBankMatchIfsc,
  lookupIfscDetails,
  normalizeIfsc,
  validateIfscFormat,
} from '../../services/bankLookupService.js';
import {
  buildConsolidatedRetailerDashboard,
  emitRetailerDashboardEvent,
  getRetailerCategorySales,
  getRetailerCreditSummary,
  getRetailerCustomerGrowth,
  getRetailerLowStockAlerts,
  getRetailerMonthlyRevenue,
  getRetailerOrderStatusDistribution,
  getRetailerOverviewSummary,
  getRetailerPaymentDistribution,
  getRetailerRecentActivity,
  getRetailerRecentOrders,
  getRetailerRecentPurchases,
  getRetailerRecentTransactions,
  getRetailerSalesTrends,
  getRetailerTopProducts,
} from '../../services/retailerDashboardService.js';
import { savePrivateKycDocument } from '../../integrations/cloudinary.js';

export async function buildVerifiedBankPayload(params: {
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  bankName: string;
  bankCode?: string;
  upiId?: string;
}) {
  const cleanAcct = params.accountNumber.trim();
  if (!/^\d{9,18}$/.test(cleanAcct)) {
    throw new AppError(400, 'Bank account number must be 9 to 18 numeric digits.', 'INVALID_ACCOUNT_NUMBER');
  }
  const cleanIfsc = normalizeIfsc(params.ifscCode);
  if (!validateIfscFormat(cleanIfsc)) {
    throw new AppError(400, 'Invalid IFSC code format (e.g., SBIN0001234).', 'INVALID_IFSC_FORMAT');
  }

  const ifscData = await lookupIfscDetails(cleanIfsc);
  if (!doesBankMatchIfsc({ selectedBankName: params.bankName, selectedBankCode: params.bankCode, ifscData })) {
    throw new AppError(
      400,
      'The selected bank does not match the bank associated with this IFSC code.',
      'BANK_IFSC_MISMATCH',
      {
        selectedBankName: params.bankName,
        expectedBankName: ifscData.bankName,
        expectedBankCode: ifscData.bankCode,
        ifscCode: cleanIfsc,
      }
    );
  }

  return {
    accountHolderName: params.accountHolderName.trim(),
    accountNumberEncrypted: encryptSensitive(cleanAcct),
    accountNumberMasked: cleanAcct.replace(/.(?=.{4})/g, '*'),
    ifscCode: ifscData.ifsc,
    bankName: ifscData.bankName,
    bankCode: ifscData.bankCode,
    branchName: ifscData.branch,
    branchAddress: ifscData.address,
    bankCity: ifscData.city,
    bankDistrict: ifscData.district,
    bankState: ifscData.state,
    micrCode: ifscData.micr,
    bankContact: ifscData.contact,
    ifscLookupStatus: 'verified' as const,
    ifscVerifiedAt: new Date(),
    upiId: params.upiId?.trim() || undefined,
    verificationStatus: 'pending_verification' as const,
  };
}
import multer from 'multer';

const uploadOnboardingDoc = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const PRESET_ROLES: Array<{
  roleCode: string;
  name: string;
  nameHi: string;
  description: string;
  permissions: RetailerPermission[];
}> = [
  {
    roleCode: 'shop_owner',
    name: 'Shop Owner',
    nameHi: 'दुकान मालिक',
    description: 'Full control over B2C store, B2B wholesale purchasing, finance, staff & settings',
    permissions: [...RETAILER_PERMISSIONS],
  },
  {
    roleCode: 'store_manager',
    name: 'Store Manager',
    nameHi: 'स्टोर प्रबंधक',
    description: 'Manages store operations, orders, products, customers & packaging',
    permissions: [
      'dashboard.view',
      'store.manage',
      'products.manage',
      'pricing.manage',
      'inventory.view',
      'inventory.manage',
      'orders.b2c.view',
      'orders.b2c.manage',
      'orders.pos.manage',
      'refunds.manage',
      'wholesale.browse',
      'wholesale.orders.manage',
      'b2b.marketplace.view',
      'b2b.marketplace.order',
      'b2b.grn.manage',
      'khata.manage',
      'credit.approve',
      'credit.limit.manage',
      'credit.repayment.record',
      'credit.reverse',
      'credit.adjust',
      'delivery.manage',
      'packaging.manage',
      'promotions.manage',
      'customers.view',
      'customers.manage',
      'customers.sensitive',
      'reports.view',
    ],
  },
  {
    roleCode: 'order_processing_staff',
    name: 'Order Processing Staff',
    nameHi: 'ऑर्डर प्रोसेसिंग स्टाफ',
    description: 'Accepts, processes, packs and prepares customer orders for pickup/delivery',
    permissions: ['dashboard.view', 'orders.b2c.view', 'orders.b2c.manage', 'packaging.manage', 'inventory.view'],
  },
  {
    roleCode: 'inventory_manager',
    name: 'Inventory Manager',
    nameHi: 'इन्वेंटरी प्रबंधक',
    description: 'Manages catalog, stock levels, batches, expiry & wholesale receiving (GRN)',
    permissions: ['dashboard.view', 'products.manage', 'inventory.view', 'inventory.manage', 'wholesale.browse', 'wholesale.orders.manage', 'b2b.marketplace.view', 'b2b.marketplace.order', 'b2b.grn.manage', 'packaging.manage'],
  },
  {
    roleCode: 'warehouse_staff',
    name: 'Warehouse Staff',
    nameHi: 'वेयरहाउस स्टाफ',
    description: 'Performs assigned stock receipts, dispatch, transfers & stock count tasks',
    permissions: ['dashboard.view', 'inventory.view', 'inventory.manage', 'packaging.manage'],
  },
  {
    roleCode: 'sales_manager',
    name: 'Sales Manager',
    nameHi: 'बिक्री प्रबंधक',
    description: 'Manages customer orders, POS billing, pricing, promotions & Khata sales',
    permissions: ['dashboard.view', 'pricing.manage', 'orders.b2c.view', 'orders.b2c.manage', 'orders.pos.manage', 'khata.manage', 'promotions.manage', 'customers.view', 'customers.manage'],
  },
  {
    roleCode: 'accountant',
    name: 'Accountant',
    nameHi: 'लेखाकार (अकाउंटेंट)',
    description: 'Access to finance, payouts, commissions, refunds, credit ledgers & financial reports',
    permissions: ['dashboard.view', 'orders.b2c.view', 'refunds.manage', 'finance.view', 'finance.manage', 'commission.view', 'khata.manage', 'credit.repayment.record', 'wholesale.credit.manage', 'b2b.marketplace.view', 'customers.view', 'reports.view'],
  },
  {
    roleCode: 'delivery_manager',
    name: 'Delivery Manager',
    nameHi: 'डिलीवरी प्रबंधक',
    description: 'Handles order packing, courier/rider dispatch & local deliveries',
    permissions: ['dashboard.view', 'orders.b2c.view', 'orders.b2c.manage', 'packaging.manage', 'delivery.manage'],
  },
];

export async function ensureShopPresetRoles(shopId: Types.ObjectId) {
  for (const preset of PRESET_ROLES) {
    await RetailerStaffRole.findOneAndUpdate(
      { shopId, roleCode: preset.roleCode },
      {
        $setOnInsert: {
          shopId,
          roleCode: preset.roleCode,
          name: preset.name,
          nameHi: preset.nameHi,
          description: preset.description,
          isSystemPreset: true,
          permissions: preset.permissions,
          isActive: true,
        },
      },
      { upsert: true }
    );
  }
}

export const RETAILER_PERMISSION_UMBRELLAS: Partial<Record<RetailerPermission, RetailerPermission[]>> = {
  'orders.b2c.accept': ['orders.b2c.manage'],
  'orders.b2c.reject': ['orders.b2c.manage'],
  'orders.b2c.status': ['orders.b2c.manage'],
  'orders.b2c.cancel': ['orders.b2c.manage'],
  'orders.b2c.export': ['orders.b2c.view', 'orders.b2c.manage'],
  'inventory.add': ['inventory.manage'],
  'inventory.adjust': ['inventory.manage'],
  'inventory.alerts': ['inventory.manage', 'inventory.view'],
  'inventory.reports': ['inventory.view', 'inventory.manage'],
  'inventory.export': ['inventory.manage'],
  'finance.bank.manage': ['finance.manage'],
  'finance.payout.manage': ['finance.manage'],
  'finance.export': ['finance.view', 'finance.manage'],
  'reports.export': ['reports.view'],
  'reports.financial': ['reports.view', 'finance.view'],
  'reports.customer': ['reports.view', 'customers.view'],
  'reports.inventory': ['reports.view', 'inventory.view'],
  'staff.view': ['staff.manage'],
  'staff.create': ['staff.manage'],
  'staff.edit': ['staff.manage'],
  'staff.roles.manage': ['staff.manage'],
  'staff.permissions.manage': ['staff.manage'],
  'staff.suspend': ['staff.manage'],
  'staff.logs.view': ['staff.manage'],
  'staff.sessions.manage': ['staff.manage'],
};

export function hasEffectiveRetailerPermission(
  permissions: string[],
  deniedPermissions: string[],
  required: RetailerPermission | RetailerPermission[]
): boolean {
  const denied = new Set(deniedPermissions);
  const candidates = Array.isArray(required) ? required : [required];
  return candidates.some((perm) => {
    if (denied.has(perm)) return false;
    if (permissions.includes(perm) || permissions.includes('*')) return true;
    const umbrellas = RETAILER_PERMISSION_UMBRELLAS[perm] || [];
    return umbrellas.some((u) => !denied.has(u) && permissions.includes(u));
  });
}

export async function resolveRetailerShopAccess(
  userId: Types.ObjectId,
  requiredPermission?: RetailerPermission | RetailerPermission[]
) {
  let shop = await Shop.findOne({ ownerId: userId });
  let isOwner = Boolean(shop);
  let staffMember = null as InstanceType<typeof RetailerStaffMember> | null;
  let roleCode = 'shop_owner';
  let permissions: string[] = [...RETAILER_PERMISSIONS];
  let deniedPermissions: string[] = [];

  if (!shop) {
    staffMember = await RetailerStaffMember.findOne({ userId });
    if (staffMember) {
      if (staffMember.status !== 'active') {
        throw new AppError(
          403,
          `Your staff access is currently ${staffMember.status.replace(/_/g, ' ')}. Contact the store owner.`,
          'STAFF_ACCESS_RESTRICTED'
        );
      }
      shop = await Shop.findById(staffMember.shopId);
      roleCode = staffMember.roleCode;
    } else {
      shop = await Shop.findOne({ staffIds: userId });
      if (shop) {
        roleCode = 'store_manager';
      }
    }
  }

  if (!shop) {
    throw new AppError(404, 'Shop profile not found', 'SHOP_NOT_FOUND');
  }
  if (shop.approvalStatus !== 'approved') {
    throw new AppError(403, `Shop account is not approved (${shop.approvalStatus})`, 'SHOP_NOT_APPROVED');
  }
  if (shop.accountStatus && shop.accountStatus !== 'active') {
    throw new AppError(403, `Shop selling access restricted (${shop.accountStatus})`, 'SHOP_RESTRICTED');
  }

  if (!isOwner) {
    if (staffMember) {
      const roleDoc = staffMember.roleId
        ? await RetailerStaffRole.findById(staffMember.roleId).lean()
        : await RetailerStaffRole.findOne({ shopId: shop._id, roleCode: staffMember.roleCode }).lean();
      const base = roleDoc?.isActive === false ? [] : roleDoc?.permissions || [];
      deniedPermissions = staffMember.deniedPermissions || [];
      const denied = new Set(deniedPermissions);
      permissions = Array.from(new Set([...base, ...(staffMember.customPermissions || [])])).filter(
        (p) => !denied.has(p)
      );
    } else {
      permissions = PRESET_ROLES.find((r) => r.roleCode === 'store_manager')?.permissions || [];
    }
    if (requiredPermission && !hasEffectiveRetailerPermission(permissions, deniedPermissions, requiredPermission)) {
      const reqLabel = Array.isArray(requiredPermission) ? requiredPermission.join(' or ') : requiredPermission;
      throw new AppError(
        403,
        `Missing retailer staff permission "${reqLabel}" for role "${roleCode}"`,
        'STAFF_PERMISSION_DENIED'
      );
    }
  }

  return { shop, isOwner, roleCode, permissions, deniedPermissions, staffMember };
}

export async function logRetailerStaffActivity(params: {
  shopId: Types.ObjectId;
  actorId: Types.ObjectId;
  actorName: string;
  roleCode: string;
  staffMemberId?: Types.ObjectId;
  staffCodeSnapshot?: string;
  targetStaffId?: Types.ObjectId;
  targetStaffName?: string;
  action: string;
  actionType?: string;
  module: string;
  description?: string;
  resourceType?: string;
  resourceId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  deviceInfo?: string;
  outcome?: 'success' | 'failure';
}) {
  try {
    const entry = await RetailerStaffAuditLog.create({
      shopId: params.shopId,
      actorId: params.actorId,
      actorName: params.actorName,
      roleCode: params.roleCode,
      staffMemberId: params.staffMemberId,
      staffCodeSnapshot: params.staffCodeSnapshot,
      targetStaffId: params.targetStaffId,
      targetStaffName: params.targetStaffName,
      action: params.action,
      actionType: params.actionType || params.action,
      module: params.module,
      description: params.description || `${params.action} (${params.module})`,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      details: params.details || {},
      ipAddress: params.ipAddress,
      deviceInfo: params.deviceInfo,
      outcome: params.outcome || 'success',
    });
    const { publishDomainEvent } = await import('../../services/events.js');
    publishDomainEvent({
      eventType: 'staff:activity-created',
      aggregateType: 'retailer_staff',
      aggregateId: String(entry._id),
      payload: {
        shopId: String(params.shopId),
        auditId: String(entry._id),
        action: params.action,
        module: params.module,
        actorName: params.actorName,
      },
      targetRoles: ['retail_shopkeeper'],
    }).catch(() => undefined);
  } catch {
    // Non-blocking activity log
  }
}

function parseRange(preset: string, fromStr?: string, toStr?: string) {
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

  if (preset === 'today') return { start: startOfDay(now), end: endOfDay(now) };
  if (preset === 'yesterday') {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    return { start: startOfDay(y), end: endOfDay(y) };
  }
  if (preset === 'last_7_days') {
    const s = new Date(now);
    s.setDate(s.getDate() - 6);
    return { start: startOfDay(s), end: endOfDay(now) };
  }
  if (preset === 'this_month') {
    return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: endOfDay(now) };
  }
  if (preset === 'last_month') {
    return {
      start: new Date(now.getFullYear(), now.getMonth() - 1, 1),
      end: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999),
    };
  }
  if (preset === 'custom' && fromStr && toStr) {
    const f = new Date(fromStr);
    const t = new Date(toStr);
    if (!Number.isNaN(f.getTime()) && !Number.isNaN(t.getTime())) {
      return { start: startOfDay(f), end: endOfDay(t) };
    }
  }
  const s30 = new Date(now);
  s30.setDate(s30.getDate() - 29);
  return { start: startOfDay(s30), end: endOfDay(now) };
}

// -----------------------------------------------------------------------------
// 1. MODULE 1 & 2 ONBOARDING + PRE-APPROVAL STATUS ROUTER
// -----------------------------------------------------------------------------
export function createRetailerOnboardingRouter() {
  const r = Router();

  r.get(
    '/onboarding/metadata',
    asyncHandler(async (_req, res) => {
      const [locationNodes, pincodeAreas, categories, agreements] = await Promise.all([
        LocationNode.find({ isActive: true }).select('_id level code name nameHi parentId state city district pincodes').sort({ name: 1 }).lean(),
        PincodeServiceArea.find({ isServiceable: true }).select('pincode areaName city state deliveryAvailable b2cAvailable b2bAvailable').sort({ pincode: 1 }).lean(),
        Category.find({ isActive: true }).select('_id name nameI18n slug').sort({ displayOrder: 1, name: 1 }).lean(),
        AgreementTemplate.find({ agreementType: { $in: ['retailer', 'platform', 'commission'] }, isActive: true })
          .select('_id code title titleHi body bodyHi agreementType version isMandatory effectiveFrom')
          .lean(),
      ]);

      return ok(res, {
        countries: locationNodes.filter((n) => n.level === 'country'),
        states: locationNodes.filter((n) => n.level === 'state'),
        cities: locationNodes.filter((n) => n.level === 'city'),
        areas: locationNodes.filter((n) => n.level === 'area' || n.level === 'zone'),
        serviceablePincodes: pincodeAreas,
        categories,
        agreements,
        storeTypes: ['Kirana / General Store', 'Supermarket / Mini Mart', 'Dairy & Bakery', 'Organic & Gourmet', 'Fruits & Vegetables'],
        businessTypes: ['Proprietorship', 'Partnership', 'Private Limited', 'LLP', 'HUF'],
      });
    })
  );

  r.get(
    '/onboarding/draft',
    authenticate,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const [draft, existingShop] = await Promise.all([
        RetailerOnboardingDraft.findOne({ userId: req.user!._id }).lean(),
        Shop.findOne({ ownerId: req.user!._id }).lean(),
      ]);
      return ok(res, { draft, existingShop });
    })
  );

  r.put(
    '/onboarding/draft',
    authenticate,
    validate(
      z.object({
        currentStep: z.number().int().min(1).max(8),
        formData: z.record(z.unknown()),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const draft = await RetailerOnboardingDraft.findOneAndUpdate(
        { userId: req.user!._id },
        {
          userId: req.user!._id,
          currentStep: req.body.currentStep,
          formData: req.body.formData,
          lastSavedAt: new Date(),
        },
        { upsert: true, new: true }
      );
      return ok(res, draft, 'Onboarding draft saved');
    })
  );

  r.post(
    '/onboarding/upload-doc',
    authenticate,
    uploadOnboardingDoc.single('file'),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      if (!req.file) throw new AppError(400, 'Document file is required', 'FILE_REQUIRED');
      const docType = String(req.body.docType || 'identity_proof');
      const saved = await savePrivateKycDocument({
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        mimetype: req.file.mimetype,
        folder: `retailers/onboarding/${String(req.user!._id)}`,
      });
      return ok(
        res,
        {
          docId: generateRef('DOC'),
          docType,
          name: String(req.body.name || req.file.originalname || `${docType}.pdf`),
          url: saved.url,
          fileKey: saved.fileKey,
          publicId: saved.publicId,
          storageType: saved.storageType,
          mimeType: req.file.mimetype,
          sizeBytes: req.file.size,
          status: 'submitted',
          uploadedAt: new Date(),
        },
        'KYC document uploaded securely',
        201
      );
    })
  );

  const onboardingSubmitSchema = z.object({
    // Step 1: Owner Details
    ownerFullName: z.string().min(2).max(120),
    mobile: z.string().regex(/^[6-9]\d{9}$/),
    secondaryMobile: z.string().regex(/^[6-9]\d{9}$/).optional().or(z.literal('')),
    ownerEmail: z.string().email().optional().or(z.literal('')),
    password: z.string().min(6).max(100).optional(),
    ownerResidentialAddress: z.string().min(4).max(300),
    // Step 2: Shop Details
    name: z.string().min(2).max(120),
    shopType: z.string().min(2).max(80),
    description: z.string().max(1000).default(''),
    yearsInOperation: z.number().int().min(0).max(150).default(1),
    operatingHours: z.object({ open: z.string(), close: z.string() }).default({ open: '07:00', close: '22:00' }),
    weeklyOffDays: z.array(z.string()).default([]),
    shopPhotoUrl: z.string().optional(),
    // Step 3: Business Registration
    businessName: z.string().min(2).max(150),
    businessType: z.string().min(2).max(80),
    gstRegistered: z.boolean().default(false),
    gstin: z.string().max(20).optional().or(z.literal('')),
    panNumber: z.string().min(10).max(10).optional().or(z.literal('')),
    businessRegistrationNumber: z.string().max(80).optional().or(z.literal('')),
    fssaiNumber: z.string().max(40).optional().or(z.literal('')),
    // Step 4: Address & PIN
    country: z.string().default('India'),
    state: z.string().min(2).max(80),
    city: z.string().min(2).max(80),
    district: z.string().max(80).optional().or(z.literal('')),
    areaName: z.string().max(120).optional().or(z.literal('')),
    pincode: z.string().regex(/^\d{6}$/),
    address: z.string().min(5).max(300),
    lat: z.number().optional(),
    lng: z.number().optional(),
    // Step 5: Serviceable Locations
    serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1),
    deliveryRadiusKm: z.number().min(1).max(100).default(6),
    estimatedDeliveryMins: z.number().int().min(5).max(240).default(25),
    minOrderPaise: z.number().int().min(0).default(9900),
    // Step 6: Bank Details
    bankDetails: z.object({
      accountHolderName: z.string().min(2),
      accountNumber: z.string().regex(/^\d{9,18}$/, 'Account number must be 9 to 18 digits'),
      ifscCode: z.string().min(11).max(11),
      bankName: z.string().min(2),
      bankCode: z.string().max(12).optional(),
      upiId: z.string().optional().or(z.literal('')),
    }),
    // Step 7: Documents
    documents: z
      .array(
        z.object({
          docId: z.string().optional(),
          docType: z.string(),
          name: z.string(),
          url: z.string().default(''),
          fileKey: z.string().optional(),
          publicId: z.string().optional(),
          storageType: z.enum(['cloudinary', 'local_private']).optional(),
          mimeType: z.string().optional(),
          sizeBytes: z.number().optional(),
        })
      )
      .default([]),
    // Step 8: Agreements
    acceptedAgreementIds: z.array(z.string()).default([]),
    termsAccepted: z.boolean(),
    creditEnabled: z.boolean().default(true),
  });

  r.post(
    '/onboarding/submit',
    authenticate,
    validate(onboardingSubmitSchema),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const b = req.body;
      if (!b.termsAccepted) {
        throw new AppError(400, 'Please accept the retailer platform terms & policies before submitting.', 'TERMS_REQUIRED');
      }

      // Validate shop pincode and serviceable pincodes against Admin serviceable PIN codes if configured
      const allActivePins = await PincodeServiceArea.find({ isServiceable: true }).select('pincode city state').lean();
      if (allActivePins.length > 0) {
        const pinSet = new Set(allActivePins.map((p) => p.pincode));
        const invalidPins = b.serviceablePincodes.filter((p: string) => !pinSet.has(p));
        if (invalidPins.length > 0) {
          throw new AppError(
            400,
            `Serviceable PIN(s) not enabled by Admin yet: ${invalidPins.join(', ')}`,
            'UNAPPROVED_SERVICE_PINCODE'
          );
        }
      }

      const existingShop = await Shop.findOne({ ownerId: req.user!._id });
      if (existingShop && !['draft', 'additional_docs_required', 'rejected'].includes(existingShop.approvalStatus)) {
        throw new AppError(
          409,
          `A retailer application already exists with status "${existingShop.approvalStatus}".`,
          'SHOP_EXISTS'
        );
      }

      const encryptedBank = await buildVerifiedBankPayload({
        accountHolderName: b.bankDetails.accountHolderName,
        accountNumber: b.bankDetails.accountNumber,
        ifscCode: b.bankDetails.ifscCode,
        bankName: b.bankDetails.bankName,
        bankCode: b.bankDetails.bankCode,
        upiId: b.bankDetails.upiId,
      });

      const bankHistoryEntry = {
        action: existingShop ? 'BANK_DETAILS_RESUBMITTED' : 'BANK_DETAILS_SUBMITTED',
        accountHolderName: encryptedBank.accountHolderName,
        accountNumberMasked: encryptedBank.accountNumberMasked,
        bankName: encryptedBank.bankName,
        bankCode: encryptedBank.bankCode,
        ifscCode: encryptedBank.ifscCode,
        branchName: encryptedBank.branchName,
        ifscLookupStatus: encryptedBank.ifscLookupStatus,
        verificationStatus: encryptedBank.verificationStatus,
        notes: 'IFSC & branch verified via RBI/Razorpay directory; account ownership pending Admin verification',
        actorId: req.user!._id,
        actorName: b.ownerFullName,
        timestamp: new Date(),
      };

      const templates = b.acceptedAgreementIds.length
        ? await AgreementTemplate.find({ _id: { $in: b.acceptedAgreementIds } }).lean()
        : [];

      const docsNormalized = b.documents.map((d: any) => ({
        docId: d.docId || generateRef('DOC'),
        docType: d.docType,
        name: d.name,
        url: d.url || '',
        fileKey: d.fileKey,
        publicId: d.publicId,
        storageType: d.storageType || 'local_private',
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes,
        status: 'submitted' as const,
        version: 1,
        uploadedAt: new Date(),
      }));

      let shop = existingShop;
      if (shop) {
        Object.assign(shop, {
          name: b.name,
          businessName: b.businessName,
          businessType: b.businessType,
          businessRegistrationNumber: b.businessRegistrationNumber || undefined,
          gstRegistered: b.gstRegistered,
          gstin: b.gstin ? b.gstin.toUpperCase() : undefined,
          panNumber: b.panNumber ? b.panNumber.toUpperCase() : undefined,
          fssaiNumber: b.fssaiNumber || undefined,
          ownerEmail: b.ownerEmail || undefined,
          ownerResidentialAddress: b.ownerResidentialAddress,
          shopType: b.shopType,
          shopPhotoUrl: b.shopPhotoUrl || shop.shopPhotoUrl,
          description: b.description,
          yearsInOperation: b.yearsInOperation,
          weeklyOffDays: b.weeklyOffDays,
          secondaryMobile: b.secondaryMobile || undefined,
          mobile: b.mobile,
          country: b.country,
          state: b.state,
          city: b.city,
          district: b.district || undefined,
          areaName: b.areaName || undefined,
          pincode: b.pincode,
          address: b.address,
          serviceablePincodes: Array.from(new Set([b.pincode, ...b.serviceablePincodes])),
          deliveryRadiusKm: b.deliveryRadiusKm,
          estimatedDeliveryMins: b.estimatedDeliveryMins,
          minOrderPaise: b.minOrderPaise,
          operatingHours: b.operatingHours,
          creditEnabled: b.creditEnabled,
          location: {
            type: 'Point',
            coordinates: [b.lng ?? 77.4126, b.lat ?? 23.2599],
          },
          bankDetails: encryptedBank,
          bankDetailsHistory: [bankHistoryEntry],
          ...(docsNormalized.length > 0 ? { documents: docsNormalized } : {}),
          approvalStatus: 'pending',
          verificationStatus: 'pending',
          accountStatus: 'inactive',
          requestedDocuments: [],
          rejectionReason: undefined,
          onboardingStep: 8,
        });
        shop.approvalHistory = shop.approvalHistory || [];
        shop.bankDetailsHistory = shop.bankDetailsHistory || [];
        shop.bankDetailsHistory.push(bankHistoryEntry);
        shop.approvalHistory.push({
          action: 'APPLICATION_RESUBMITTED',
          newStatus: 'pending',
          decision: 'pending',
          actorId: req.user!._id,
          actorName: b.ownerFullName,
          notes: '8-step retailer application submitted/updated for Super Admin review',
          timestamp: new Date(),
        });
        await shop.save();
      } else {
        const slug = `${b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
        shop = await Shop.create({
          ownerId: req.user!._id,
          slug,
          name: b.name,
          businessName: b.businessName,
          businessType: b.businessType,
          businessRegistrationNumber: b.businessRegistrationNumber || undefined,
          gstRegistered: b.gstRegistered,
          gstin: b.gstin ? b.gstin.toUpperCase() : undefined,
          panNumber: b.panNumber ? b.panNumber.toUpperCase() : undefined,
          fssaiNumber: b.fssaiNumber || undefined,
          ownerEmail: b.ownerEmail || undefined,
          ownerResidentialAddress: b.ownerResidentialAddress,
          shopType: b.shopType,
          shopPhotoUrl: b.shopPhotoUrl || undefined,
          description: b.description,
          yearsInOperation: b.yearsInOperation,
          weeklyOffDays: b.weeklyOffDays,
          secondaryMobile: b.secondaryMobile || undefined,
          mobile: b.mobile,
          country: b.country,
          state: b.state,
          city: b.city,
          district: b.district || undefined,
          areaName: b.areaName || undefined,
          pincode: b.pincode,
          address: b.address,
          serviceablePincodes: Array.from(new Set([b.pincode, ...b.serviceablePincodes])),
          deliveryRadiusKm: b.deliveryRadiusKm,
          estimatedDeliveryMins: b.estimatedDeliveryMins,
          minOrderPaise: b.minOrderPaise,
          operatingHours: b.operatingHours,
          creditEnabled: b.creditEnabled,
          location: {
            type: 'Point',
            coordinates: [b.lng ?? 77.4126, b.lat ?? 23.2599],
          },
          bankDetails: encryptedBank,
          bankDetailsHistory: [bankHistoryEntry],
          documents: docsNormalized,
          approvalStatus: 'pending',
          accountStatus: 'inactive',
          verificationStatus: 'pending',
          onboardingStep: 8,
          acceptedAgreements: templates.map((tpl) => ({
            templateId: tpl._id,
            agreementCode: tpl.code,
            version: tpl.version,
            acceptedAt: new Date(),
            ipAddress: req.ip,
          })),
          approvalHistory: [
            {
              action: 'APPLICATION_SUBMITTED',
              newStatus: 'pending',
              decision: 'pending',
              actorId: req.user!._id,
              actorName: b.ownerFullName,
              notes: '8-step retailer application submitted',
              timestamp: new Date(),
            },
          ],
        });
        shop.retailerCode = `RET-${String(shop._id).slice(-6).toUpperCase()}`;
        await shop.save();
      }

      for (const tpl of templates) {
        await SignedAgreement.findOneAndUpdate(
          { partyType: 'shop', partyId: shop._id, templateId: tpl._id },
          {
            partyType: 'shop',
            partyId: shop._id,
            partyName: shop.name,
            templateId: tpl._id,
            templateCode: tpl.code,
            templateVersion: tpl.version,
            agreementType: tpl.agreementType,
            status: 'signed',
            signedAt: new Date(),
            acceptedIp: req.ip,
            acceptedByUserId: req.user!._id,
            auditNotes: `Accepted during Step 8 Onboarding (${b.ownerFullName})`,
          },
          { upsert: true }
        );
      }

      if (b.password && !req.user!.passwordHash) {
        req.user!.passwordHash = await bcrypt.hash(b.password, 12);
      }
      if (b.ownerEmail && !req.user!.email) {
        req.user!.email = b.ownerEmail.toLowerCase();
      }
      if (!req.user!.roles.includes('retail_shopkeeper')) {
        req.user!.roles.push('retail_shopkeeper');
      }
      await req.user!.save();

      await UserRole.findOneAndUpdate(
        { userId: req.user!._id, role: 'retail_shopkeeper' },
        { userId: req.user!._id, role: 'retail_shopkeeper', approvalStatus: 'pending' },
        { upsert: true }
      );

      await ensureShopPresetRoles(shop._id);
      await RetailerOnboardingDraft.deleteOne({ userId: req.user!._id });

      await recordAudit({
        actorId: req.user!._id,
        actorRole: req.user!.activeRole,
        action: 'RETAILER_ONBOARDING_SUBMITTED',
        resourceType: 'Shop',
        resourceId: String(shop._id),
        details: { retailerCode: shop.retailerCode, pincode: shop.pincode },
        req,
      });

      await publishDomainEvent({
        eventType: 'RETAILER_STORE_UPDATED',
        aggregateType: 'Shop',
        aggregateId: String(shop._id),
        payload: {
          kind: 'RETAILER_ONBOARDING_SUBMITTED',
          shopId: String(shop._id),
          name: shop.name,
          retailerCode: shop.retailerCode,
          city: shop.city,
        },
        targetRoles: ['super_admin', 'admin'],
      }).catch(() => {});

      return ok(res, shop, 'Retailer onboarding application submitted for Admin approval', 201);
    })
  );

  r.get(
    '/status',
    authenticate,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const shop = await Shop.findOne({ $or: [{ ownerId: req.user!._id }, { staffIds: req.user!._id }] }).lean();
      if (!shop) {
        return ok(res, { registered: false, status: 'not_registered' });
      }
      return ok(res, {
        registered: true,
        shopId: shop._id,
        retailerCode: shop.retailerCode,
        name: shop.name,
        approvalStatus: shop.approvalStatus,
        accountStatus: shop.accountStatus,
        verificationStatus: shop.verificationStatus,
        rejectionReason: shop.rejectionReason,
        blockedReason: shop.blockedReason,
        suspendedUntil: shop.suspendedUntil,
        requestedDocuments: shop.requestedDocuments || [],
        documents: shop.documents || [],
        approvalHistory: shop.approvalHistory || [],
      });
    })
  );

  return r;
}

// -----------------------------------------------------------------------------
// 2. PROTECTED RETAILER ERP ROUTES (/api/shopkeeper/erp/*)
// -----------------------------------------------------------------------------
const erp = Router();

erp.get(
  '/context',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ctx = await resolveRetailerShopAccess(req.user!._id);
    await ensureShopPresetRoles(ctx.shop._id);
    return ok(res, {
      shop: ctx.shop,
      isOwner: ctx.isOwner,
      roleCode: ctx.roleCode,
      permissions: ctx.permissions,
      staffMember: ctx.staffMember,
    });
  })
);

// MODULE 3: UNIFIED & GRANULAR REAL-TIME RETAILER DASHBOARD ROUTER
export function createRetailerDashboardRouter() {
  const dash = Router();

  dash.get(
    '/overview',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerOverviewSummary(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/consolidated',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await buildConsolidatedRetailerDashboard(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/sales-trends',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerSalesTrends(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/monthly-revenue',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerMonthlyRevenue(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/order-status',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerOrderStatusDistribution(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/category-sales',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerCategorySales(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/top-products',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerTopProducts(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/customer-growth',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerCustomerGrowth(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/payment-distribution',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerPaymentDistribution(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/recent-orders',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerRecentOrders(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/recent-purchases',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerRecentPurchases(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/low-stock',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerLowStockAlerts(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/credit-summary',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerCreditSummary(ctx);
      return ok(res, data);
    })
  );

  dash.get(
    '/recent-transactions',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerRecentTransactions(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  dash.get(
    '/recent-activity',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
      const data = await getRetailerRecentActivity(ctx, req.query as Record<string, unknown>);
      return ok(res, data);
    })
  );

  return dash;
}

const retailerDashRouter = createRetailerDashboardRouter();
erp.use('/dashboard', retailerDashRouter);

erp.get(
  '/dashboard',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ctx = await resolveRetailerShopAccess(req.user!._id, 'dashboard.view');
    const data = await buildConsolidatedRetailerDashboard(ctx, req.query as Record<string, unknown>);
    return ok(res, data);
  })
);

// MODULE 6: RETAIL PRICING MANAGEMENT
erp.get(
  '/pricing',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'pricing.manage');
    // Apply any scheduled prices whose effectiveFrom has arrived
    const now = new Date();
    const dueSchedules = await RetailerScheduledPrice.find({
      shopId: shop._id,
      status: 'scheduled',
      effectiveFrom: { $lte: now },
    });
    for (const sched of dueSchedules) {
      const prod = await Product.findOne({ _id: sched.productId, sellerId: shop._id });
      if (prod) {
        await RetailerPriceHistory.create({
          shopId: shop._id,
          productId: prod._id,
          sku: prod.sku,
          productName: prod.name,
          previousMrpPaise: prod.mrpPaise,
          newMrpPaise: sched.mrpPaise,
          previousSellingPaise: prod.sellingPricePaise,
          newSellingPaise: sched.sellingPricePaise,
          previousCostPaise: prod.wholesalePricePaise,
          newCostPaise: sched.costPricePaise,
          changeReason: sched.reason || 'Scheduled price auto-applied',
          effectiveFrom: sched.effectiveFrom,
          effectiveTo: sched.effectiveTo,
          changedBy: sched.createdBy,
          changedByName: 'Scheduled Rule',
        });
        prod.mrpPaise = sched.mrpPaise;
        prod.sellingPricePaise = sched.sellingPricePaise;
        if (sched.costPricePaise !== undefined) prod.wholesalePricePaise = sched.costPricePaise;
        await prod.save();
      }
      sched.status = 'applied';
      await sched.save();
    }

    const [products, schedules, history] = await Promise.all([
      Product.find({ sellerType: 'shop', sellerId: shop._id }).populate('categoryId', 'name').sort({ name: 1 }).lean(),
      RetailerScheduledPrice.find({ shopId: shop._id, status: 'scheduled' }).sort({ effectiveFrom: 1 }).lean(),
      RetailerPriceHistory.find({ shopId: shop._id }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);

    return ok(res, { products, schedules, history });
  })
);

erp.patch(
  '/pricing/:productId',
  validate(
    z.object({
      mrpPaise: z.number().int().positive(),
      sellingPricePaise: z.number().int().positive(),
      costPricePaise: z.number().int().min(0).optional(),
      reason: z.string().max(300).default('Manual retail price update'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'pricing.manage');
    const prod = await Product.findOne({ _id: req.params.productId, sellerType: 'shop', sellerId: shop._id });
    if (!prod) throw new AppError(404, 'Product not found', 'NOT_FOUND');
    if (req.body.sellingPricePaise > req.body.mrpPaise) {
      throw new AppError(400, 'Selling price cannot exceed MRP', 'INVALID_PRICING');
    }

    await RetailerPriceHistory.create({
      shopId: shop._id,
      productId: prod._id,
      sku: prod.sku,
      productName: prod.name,
      previousMrpPaise: prod.mrpPaise,
      newMrpPaise: req.body.mrpPaise,
      previousSellingPaise: prod.sellingPricePaise,
      newSellingPaise: req.body.sellingPricePaise,
      previousCostPaise: prod.wholesalePricePaise,
      newCostPaise: req.body.costPricePaise ?? prod.wholesalePricePaise,
      changeReason: req.body.reason,
      changedBy: req.user!._id,
      changedByName: req.user!.fullName,
    });

    prod.mrpPaise = req.body.mrpPaise;
    prod.sellingPricePaise = req.body.sellingPricePaise;
    if (req.body.costPricePaise !== undefined) prod.wholesalePricePaise = req.body.costPricePaise;
    await prod.save();

    await logRetailerStaffActivity({
      shopId: shop._id,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      roleCode,
      action: 'RETAIL_PRICE_UPDATED',
      module: 'pricing',
      resourceType: 'Product',
      resourceId: String(prod._id),
      details: { sku: prod.sku, mrpPaise: prod.mrpPaise, sellingPricePaise: prod.sellingPricePaise },
      ipAddress: req.ip,
    });

    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Product',
      aggregateId: String(prod._id),
      payload: { kind: 'PRICE_UPDATED', shopId: String(shop._id), productId: String(prod._id), sellingPricePaise: prod.sellingPricePaise },
      targetRoles: ['customer', 'admin'],
    }).catch(() => {});

    return ok(res, prod, 'Retail pricing updated and history recorded');
  })
);

erp.post(
  '/pricing/schedule',
  validate(
    z.object({
      productId: z.string(),
      mrpPaise: z.number().int().positive(),
      sellingPricePaise: z.number().int().positive(),
      costPricePaise: z.number().int().min(0).optional(),
      effectiveFrom: z.string(),
      effectiveTo: z.string().optional(),
      reason: z.string().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'pricing.manage');
    const prod = await Product.findOne({ _id: req.body.productId, sellerId: shop._id }).lean();
    if (!prod) throw new AppError(404, 'Product not found', 'NOT_FOUND');
    if (req.body.sellingPricePaise > req.body.mrpPaise) {
      throw new AppError(400, 'Scheduled selling price cannot exceed MRP', 'INVALID_PRICING');
    }
    const sched = await RetailerScheduledPrice.create({
      shopId: shop._id,
      productId: prod._id,
      mrpPaise: req.body.mrpPaise,
      sellingPricePaise: req.body.sellingPricePaise,
      costPricePaise: req.body.costPricePaise,
      effectiveFrom: new Date(req.body.effectiveFrom),
      effectiveTo: req.body.effectiveTo ? new Date(req.body.effectiveTo) : undefined,
      reason: req.body.reason || 'Scheduled price change',
      status: 'scheduled',
      createdBy: req.user!._id,
    });
    return ok(res, sched, 'Price schedule saved', 201);
  })
);

// MODULE 6: COMPLETE INVENTORY MANAGEMENT SYSTEM
erp.use('/inventory', createRetailerInventoryRouter());

// Legacy alias routes preserved for backward compatibility
erp.post(
  '/inventory/receive-batch',
  validate(
    z.object({
      productId: z.string(),
      quantity: z.number().int().positive(),
      batchNo: z.string().min(2).max(60),
      expiryDate: z.string().optional(),
      purchasePricePaise: z.number().int().min(0).optional(),
      notes: z.string().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
    const prod = await Product.findOne({ _id: req.body.productId, sellerId: shop._id });
    if (!prod) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const prevInv = await Inventory.findOne({ sellerId: shop._id, productId: prod._id }).lean();
    const prevAvailable = prevInv?.availableStock ?? 0;

    const inv = await Inventory.findOneAndUpdate(
      { sellerId: shop._id, productId: prod._id },
      {
        $setOnInsert: { sellerType: 'shop', sellerId: shop._id, productId: prod._id },
        $inc: { totalStock: req.body.quantity, availableStock: req.body.quantity },
        $push: {
          batches: {
            batchNo: req.body.batchNo.trim(),
            qty: req.body.quantity,
            expiryDate: req.body.expiryDate ? new Date(req.body.expiryDate) : undefined,
            purchasePricePaise: req.body.purchasePricePaise,
            receivedAt: new Date(),
          },
        },
      },
      { upsert: true, new: true }
    );

    if (req.body.purchasePricePaise !== undefined) {
      prod.wholesalePricePaise = req.body.purchasePricePaise;
      await prod.save();
    }

    await StockMovement.create({
      ledgerEntryId: generateRef('STK'),
      transactionId: generateRef('TXN'),
      inventoryId: inv._id,
      sellerId: shop._id,
      productId: prod._id,
      type: 'stock_in',
      deltaQty: req.body.quantity,
      qtyIn: req.body.quantity,
      qtyOut: 0,
      unit: prod.unit,
      previousStock: prevAvailable,
      updatedStock: inv.availableStock,
      batchNo: req.body.batchNo.trim(),
      expiryDate: req.body.expiryDate ? new Date(req.body.expiryDate) : undefined,
      referenceType: 'ManualBatchReceive',
      notes: req.body.notes || `Batch ${req.body.batchNo} received`,
      createdBy: req.user!._id,
      staffMemberName: req.user!.fullName,
    });

    await logRetailerStaffActivity({
      shopId: shop._id,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      roleCode,
      action: 'BATCH_RECEIVED',
      module: 'inventory',
      resourceType: 'Product',
      resourceId: String(prod._id),
      details: { batchNo: req.body.batchNo, qty: req.body.quantity },
      ipAddress: req.ip,
    });

    return ok(res, inv, 'Stock batch added to inventory', 201);
  })
);

erp.post(
  '/inventory/mark-status',
  validate(
    z.object({
      productId: z.string(),
      quantity: z.number().int().positive(),
      status: z.enum(['damaged', 'expired']),
      notes: z.string().min(3).max(300),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'inventory.manage');
    const incField = req.body.status === 'damaged' ? { damagedStock: req.body.quantity } : { expiredStock: req.body.quantity };
    const prev = await Inventory.findOne({ sellerId: shop._id, productId: req.body.productId }).lean();
    const inv = await Inventory.findOneAndUpdate(
      { sellerId: shop._id, productId: req.body.productId, availableStock: { $gte: req.body.quantity } },
      { $inc: { availableStock: -req.body.quantity, ...incField } },
      { new: true }
    );
    if (!inv) {
      throw new AppError(409, 'Insufficient available stock to mark damaged/expired', 'INSUFFICIENT_STOCK');
    }

    await StockMovement.create({
      ledgerEntryId: generateRef('STK'),
      transactionId: generateRef('TXN'),
      inventoryId: inv._id,
      sellerId: shop._id,
      productId: inv.productId,
      type: req.body.status,
      deltaQty: -req.body.quantity,
      qtyIn: 0,
      qtyOut: req.body.quantity,
      previousStock: prev?.availableStock ?? inv.availableStock + req.body.quantity,
      updatedStock: inv.availableStock,
      referenceType: 'DamageOrExpiryWriteoff',
      notes: req.body.notes,
      createdBy: req.user!._id,
      staffMemberName: req.user!.fullName,
    });

    await logRetailerStaffActivity({
      shopId: shop._id,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      roleCode,
      action: `MARKED_${req.body.status.toUpperCase()}`,
      module: 'inventory',
      resourceType: 'Inventory',
      resourceId: String(inv._id),
      details: { qty: req.body.quantity, reason: req.body.notes },
      ipAddress: req.ip,
    });

    return ok(res, inv, `Marked ${req.body.quantity} unit(s) as ${req.body.status}`);
  })
);

// MODULE 10-12: INTEGRATED B2B WHOLESALE PURCHASING INSIDE RETAILER PANEL
erp.get(
  '/wholesale/wholesalers',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.browse');
    const q = String(req.query.q || '').trim();
    const onlyLocal = req.query.onlyServiceable === 'true';
    const filter: Record<string, unknown> = {
      approvalStatus: 'approved',
      accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
    };
    if (onlyLocal) {
      filter.serviceablePincodes = shop.pincode;
    }
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ companyName: rx }, { category: rx }, { city: rx }, { pincode: rx }];
    }

    const wholesalers = await Wholesaler.find(filter).sort({ isFeatured: -1, ratingAvg: -1 }).lean();
    const wsIds = wholesalers.map((w) => w._id);
    const [prodCounts, creditAccounts] = await Promise.all([
      Product.aggregate([
        { $match: { sellerType: 'wholesaler', sellerId: { $in: wsIds }, isActive: true } },
        { $group: { _id: '$sellerId', count: { $sum: 1 } } },
      ]),
      SupplierCreditAccount.find({ wholesalerId: { $in: wsIds }, buyerId: shop.ownerId }).lean(),
    ]);
    const countMap = new Map(prodCounts.map((c: { _id: Types.ObjectId; count: number }) => [String(c._id), c.count]));
    const creditMap = new Map(creditAccounts.map((c) => [String(c.wholesalerId), c]));

    return ok(
      res,
      wholesalers.map((w) => ({
        ...w,
        productCount: countMap.get(String(w._id)) || 0,
        servesMyPincode: (w.serviceablePincodes || []).includes(shop.pincode),
        supplierCreditAccount: creditMap.get(String(w._id)) || null,
      }))
    );
  })
);

erp.get(
  '/wholesale/wholesalers/:id/catalog',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.browse');
    const wholesaler = await Wholesaler.findOne({ _id: req.params.id, approvalStatus: 'approved' }).lean();
    if (!wholesaler) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');

    const products = await Product.find({ sellerType: 'wholesaler', sellerId: wholesaler._id, isActive: true })
      .populate('categoryId', 'name slug')
      .lean();
    const pIds = products.map((p) => p._id);
    const [slabs, inventories, contracts] = await Promise.all([
      QuantityPriceSlab.find({ productId: { $in: pIds } }).sort({ minQty: 1 }).lean(),
      Inventory.find({ sellerId: wholesaler._id, productId: { $in: pIds } }).lean(),
      ContractPrice.find({ wholesalerId: wholesaler._id, buyerId: shop.ownerId, isActive: true }).lean(),
    ]);
    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const contractMap = new Map(contracts.map((c) => [String(c.productId), c]));

    return ok(res, {
      wholesaler,
      products: products.map((p) => ({
        ...p,
        availableStock: invMap.get(String(p._id))?.availableStock ?? 0,
        slabs: slabs.filter((s) => String(s.productId) === String(p._id)),
        contractPricePaise: contractMap.get(String(p._id))?.contractPricePaise ?? null,
      })),
    });
  })
);

erp.get(
  '/wholesale/cart',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.browse');
    const cart = await Cart.findOne({ userId: shop.ownerId, mode: 'b2b' }).lean();
    if (!cart || !cart.items.length) {
      return ok(res, { items: [], wholesaler: null, summary: null });
    }
    const pIds = cart.items.map((i) => i.productId);
    const prods = await Product.find({ _id: { $in: pIds }, sellerType: 'wholesaler' }).lean();
    const prodMap = new Map(prods.map((p) => [String(p._id), p]));
    const wholesalerId = prods[0]?.sellerId;
    const [wholesaler, invs] = await Promise.all([
      wholesalerId ? Wholesaler.findById(wholesalerId).lean() : null,
      wholesalerId ? Inventory.find({ sellerId: wholesalerId, productId: { $in: pIds } }).lean() : Promise.resolve([]),
    ]);
    const invMap = new Map(invs.map((i) => [String(i.productId), i]));

    const lines = [];
    for (const item of cart.items) {
      const p = prodMap.get(String(item.productId));
      if (!p) continue;
      const quote = await resolveWholesaleUnitPrice({ product: p, buyerId: shop.ownerId, quantity: item.quantity });
      const base = quote.unitPricePaise * item.quantity;
      const tax = calculateGstPaise(base, p.gstBps || 0);
      lines.push({
        productId: p._id,
        name: p.name,
        sku: p.sku,
        brand: p.brand,
        unit: p.unit,
        packSize: p.packSize,
        moq: p.moq || 1,
        quantity: item.quantity,
        availableStock: invMap.get(String(p._id))?.availableStock ?? 0,
        unitPricePaise: quote.unitPricePaise,
        appliedTier: quote.tier,
        gstBps: p.gstBps || 0,
        taxPaise: tax,
        lineTotalPaise: base + tax,
      });
    }
    const subtotalPaise = lines.reduce((s, l) => s + l.unitPricePaise * l.quantity, 0);
    const taxPaise = lines.reduce((s, l) => s + l.taxPaise, 0);
    return ok(res, {
      wholesaler,
      items: lines,
      summary: {
        subtotalPaise,
        taxPaise,
        deliveryFeePaise: wholesaler && subtotalPaise >= (wholesaler.freeDeliveryAbovePaise || 0) ? 0 : wholesaler?.deliveryChargePaise || 0,
        totalPaise: subtotalPaise + taxPaise,
      },
    });
  })
);

erp.post(
  '/wholesale/cart/items',
  validate(z.object({ productId: z.string(), quantity: z.number().int().min(1) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.orders.manage');
    const prod = await Product.findOne({ _id: req.body.productId, sellerType: 'wholesaler', isActive: true }).lean();
    if (!prod) throw new AppError(404, 'Wholesale product not found', 'NOT_FOUND');
    if (req.body.quantity < (prod.moq || 1)) {
      throw new AppError(400, `Minimum order quantity (MOQ) is ${prod.moq || 1}`, 'MOQ_NOT_MET');
    }

    let cart = await Cart.findOne({ userId: shop.ownerId, mode: 'b2b' });
    if (!cart) {
      cart = await Cart.create({ userId: shop.ownerId, mode: 'b2b', items: [] });
    }
    if (cart.items.length > 0 && String(cart.items[0].sellerId) !== String(prod.sellerId)) {
      throw new AppError(
        409,
        'Your B2B purchase cart contains products from another wholesaler. Clear cart before switching suppliers.',
        'SINGLE_WHOLESALER_CART'
      );
    }

    const idx = cart.items.findIndex((i) => String(i.productId) === String(prod._id));
    if (idx >= 0) {
      cart.items[idx].quantity = req.body.quantity;
    } else {
      cart.items.push({
        productId: prod._id,
        sellerType: 'wholesaler',
        sellerId: prod.sellerId,
        selectedUnit: prod.unit,
        quantity: req.body.quantity,
        addedAt: new Date(),
      });
    }
    await cart.save();
    return ok(res, cart, 'Wholesale cart updated');
  })
);

erp.delete(
  '/wholesale/cart/items/:productId',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.orders.manage');
    const cart = await Cart.findOneAndUpdate(
      { userId: shop.ownerId, mode: 'b2b' },
      { $pull: { items: { productId: req.params.productId } } },
      { new: true }
    );
    return ok(res, cart, 'Item removed from wholesale cart');
  })
);

erp.delete(
  '/wholesale/cart',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.orders.manage');
    await Cart.findOneAndUpdate({ userId: shop.ownerId, mode: 'b2b' }, { $set: { items: [] } });
    return ok(res, { cleared: true }, 'Wholesale cart cleared');
  })
);

erp.post(
  '/wholesale/orders/checkout',
  validate(
    z.object({
      wholesalerId: z.string(),
      items: z.array(z.object({ productId: z.string(), quantity: z.number().int().min(1) })).min(1),
      paymentMode: z.enum(['upi', 'card', 'netbanking', 'gateway', 'supplier_credit']),
      fulfillmentType: z.enum(['wholesaler_delivery', 'third_party_transport', 'buyer_pickup']).default('wholesaler_delivery'),
      couponCode: z.string().trim().max(40).optional(),
      idempotencyKey: z.string().min(6),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.orders.manage');
    const body = req.body;

    const existing = await Order.findOne({ idempotencyKey: body.idempotencyKey, buyerId: shop.ownerId });
    if (existing) return ok(res, { order: existing, idempotentReplay: true }, 'B2B order already placed');

    const wholesaler = await Wholesaler.findById(body.wholesalerId);
    if (!wholesaler || wholesaler.approvalStatus !== 'approved') {
      throw new AppError(404, 'Wholesaler unavailable', 'WHOLESALER_UNAVAILABLE');
    }

    await assertRetailerEligibleForWholesaler({
      wholesalerId: wholesaler._id,
      buyerId: shop.ownerId,
      companyName: wholesaler.companyName,
      requireRetailerApproval: wholesaler.requireRetailerApproval,
    });

    const locSvc = await checkLocationServiceability({
      pincode: shop.pincode,
      portal: 'b2b',
      fulfillmentType: body.fulfillmentType,
    });
    if (!locSvc.isServiceable) {
      throw new AppError(
        400,
        `B2B delivery unavailable for shop PIN ${shop.pincode}`,
        locSvc.reason || 'PINCODE_NOT_SERVICEABLE'
      );
    }

    const orderNumber = generateRef('B2B');
    const reserved: { productId: Types.ObjectId; qty: number }[] = [];
    const promoReserved: { flashSaleProductId?: string; productPromotionId?: string; qty: number }[] = [];
    const evalInputs: {
      productId: Types.ObjectId;
      categoryId?: Types.ObjectId;
      subcategoryId?: Types.ObjectId;
      brand?: string;
      name: string;
      quantity: number;
      baseUnitPricePaise: number;
      appliedPricingTier?: string;
      gstBps: number;
      sku?: string;
      unit?: string;
      packSize?: string;
    }[] = [];

    try {
      for (const item of body.items) {
        const prod = await Product.findOne({ _id: item.productId, sellerType: 'wholesaler', sellerId: wholesaler._id, isActive: true });
        if (!prod) throw new AppError(404, 'Wholesale product not found', 'NOT_FOUND');
        if (item.quantity < prod.moq) {
          throw new AppError(400, `Minimum order quantity (MOQ) for ${prod.name} is ${prod.moq}`, 'MOQ_NOT_MET');
        }
        await reserveInventoryAtomic({
          sellerId: wholesaler._id,
          productId: prod._id,
          qty: item.quantity,
          actorId: req.user!._id,
          referenceType: 'B2BOrder',
          referenceId: orderNumber,
        });
        reserved.push({ productId: prod._id, qty: item.quantity });

        const resolved = await resolveWholesaleUnitPrice({ product: prod, buyerId: shop.ownerId, quantity: item.quantity });
        evalInputs.push({
          productId: prod._id,
          categoryId: prod.categoryId,
          subcategoryId: prod.subcategoryId,
          brand: prod.brand,
          name: prod.name,
          quantity: item.quantity,
          baseUnitPricePaise: resolved.unitPricePaise,
          appliedPricingTier: resolved.tier,
          gstBps: prod.gstBps,
          sku: prod.sku,
          unit: prod.unit,
          packSize: prod.packSize,
        });
      }

      const promoEval = await evaluateB2BCartPromotions({
        buyerId: shop.ownerId,
        wholesalerId: wholesaler._id,
        items: evalInputs.map((ei) => ({
          productId: ei.productId,
          categoryId: ei.categoryId,
          subcategoryId: ei.subcategoryId,
          brand: ei.brand,
          name: ei.name,
          quantity: ei.quantity,
          baseUnitPricePaise: ei.baseUnitPricePaise,
          appliedPricingTier: ei.appliedPricingTier,
        })),
        pincode: shop.pincode,
        couponCode: body.couponCode,
        strictCoupon: Boolean(body.couponCode),
      });

      let subtotalPaise = 0;
      let taxPaise = 0;
      const lines = [];
      for (let idx = 0; idx < evalInputs.length; idx++) {
        const ei = evalInputs[idx];
        const pe = promoEval.items[idx];
        if (pe?.flashSaleProductId || pe?.productPromotionId) {
          await reserveB2BPromoStockAtomic({
            flashSaleProductId: pe.flashSaleProductId,
            productPromotionId: pe.productPromotionId,
            qty: ei.quantity,
          });
          promoReserved.push({
            flashSaleProductId: pe.flashSaleProductId,
            productPromotionId: pe.productPromotionId,
            qty: ei.quantity,
          });
        }
        const effectiveUnit = pe ? pe.effectiveUnitPricePaise : ei.baseUnitPricePaise;
        const baseOrig = ei.baseUnitPricePaise * ei.quantity;
        const effectiveLineBase = effectiveUnit * ei.quantity;
        const tax = calculateGstPaise(effectiveLineBase, ei.gstBps);
        subtotalPaise += baseOrig;
        taxPaise += tax;
        lines.push({
          productId: ei.productId,
          name: ei.name,
          sku: ei.sku,
          unit: ei.unit,
          packSize: ei.packSize,
          quantity: ei.quantity,
          unitPricePaise: effectiveUnit,
          gstBps: ei.gstBps,
          taxPaise: tax,
          lineTotalPaise: effectiveLineBase + tax,
          appliedPricingTier: ei.appliedPricingTier,
        });
      }

      const discountPaise = promoEval.totalDiscountPaise;
      const netSubtotalPaise = Math.max(0, subtotalPaise - discountPaise);
      if (subtotalPaise < wholesaler.minOrderPaise) {
        throw new AppError(400, `Wholesaler minimum order is ₹${(wholesaler.minOrderPaise / 100).toFixed(2)}`, 'MIN_ORDER_NOT_MET');
      }

      const deliveryFeePaise =
        body.fulfillmentType === 'buyer_pickup' || netSubtotalPaise >= wholesaler.freeDeliveryAbovePaise
          ? 0
          : wholesaler.deliveryChargePaise;
      const comm = await calculateOrderCommission({
        channel: 'b2b',
        sellerId: wholesaler._id,
        orderNumber,
        grossOrderPaise: subtotalPaise,
        discountPaise,
        taxPaise,
        deliveryChargesPaise: deliveryFeePaise,
      });
      const totalPaise = netSubtotalPaise + taxPaise + deliveryFeePaise;
      const orderId = new Types.ObjectId();

      let paymentStatus: 'pending' | 'authorized' | 'paid' = 'pending';
      if (body.paymentMode === 'supplier_credit') {
        await debitSupplierCreditAtomic({
          wholesalerId: wholesaler._id,
          buyerId: shop.ownerId,
          amountPaise: totalPaise,
          orderId,
          orderNumber,
          type: 'credit_sale',
          idempotencyKey: `ORDER_SALE_${orderNumber}`,
          notes: `Retailer B2B credit purchase ${orderNumber}`,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        });
        paymentStatus = 'authorized';
      }

      const order = await Order.create({
        _id: orderId,
        orderNumber,
        orderType: 'b2b',
        buyerId: shop.ownerId,
        sellerType: 'wholesaler',
        sellerId: wholesaler._id,
        items: lines,
        status: 'pending',
        statusHistory: [{ status: 'pending', timestamp: new Date(), updatedBy: req.user!._id, note: `Retailer (${shop.name}) placed B2B PO` }],
        paymentMode: body.paymentMode,
        paymentStatus,
        fulfillmentType: body.fulfillmentType,
        deliveryAddress: {
          recipientName: shop.name,
          mobile: shop.mobile,
          line1: shop.address,
          pincode: shop.pincode,
          city: shop.city,
          state: shop.state,
        },
        subtotalPaise,
        discountPaise,
        couponCode: promoEval.appliedCoupon?.code,
        taxPaise,
        deliveryFeePaise,
        platformFeePaise: comm.platformFeePaise,
        sellerPayablePaise: comm.sellerPayablePaise,
        totalPaise,
        idempotencyKey: body.idempotencyKey,
      });

      if (promoEval.appliedCoupon && promoEval.couponDiscountPaise > 0) {
        await WholesaleCoupon.updateOne({ _id: promoEval.appliedCoupon.couponId }, { $inc: { usedCount: 1 } });
        await WholesaleCouponRedemption.create({
          couponId: new Types.ObjectId(promoEval.appliedCoupon.couponId),
          couponCode: promoEval.appliedCoupon.code,
          orderId: order._id,
          orderNumber,
          retailerUserId: shop.ownerId,
          wholesalerId: wholesaler._id,
          orderAmountPaise: totalPaise,
          discountPaise: promoEval.couponDiscountPaise,
          pincode: shop.pincode,
          status: 'applied',
          redeemedAt: new Date(),
        });
      }

      for (const ap of promoEval.appliedPromotions) {
        await B2BPromotionUsage.create({
          promotionKind: ap.kind as 'coupon' | 'bulk_discount' | 'retailer_offer' | 'product_promotion' | 'category_offer' | 'flash_sale',
          promotionId: new Types.ObjectId(ap.id),
          promotionCode: ap.code,
          retailerUserId: shop.ownerId,
          wholesalerId: wholesaler._id,
          orderId: order._id,
          orderNumber,
          quantity: evalInputs.reduce((s, r) => s + r.quantity, 0),
          grossAmountPaise: subtotalPaise,
          discountPaise: ap.discountPaise,
          pincode: shop.pincode,
          status: 'applied',
        });
        if (ap.kind === 'bulk_discount') await BulkDiscountRule.updateOne({ _id: ap.id }, { $inc: { usedCount: 1, totalDiscountGivenPaise: ap.discountPaise } });
        if (ap.kind === 'retailer_offer') await RetailerSpecificOffer.updateOne({ _id: ap.id }, { $inc: { usedCount: 1 } });
        if (ap.kind === 'category_offer') await B2BCategoryOffer.updateOne({ _id: ap.id }, { $inc: { usedCount: 1, totalDiscountGivenPaise: ap.discountPaise } });
      }

      await Delivery.create({
        deliveryRef: generateRef('DLV-B2B'),
        orderId: order._id,
        orderType: 'b2b',
        sellerId: wholesaler._id,
        buyerId: shop.ownerId,
        status: 'unassigned',
        pickupAddress: `${wholesaler.companyName}, ${wholesaler.address}`,
        dropAddress: `${shop.address}, ${shop.city} - ${shop.pincode}`,
        pincode: shop.pincode,
        deliveryChargePaise: deliveryFeePaise,
        partnerEarningPaise: Math.max(10000, Math.round(deliveryFeePaise * 0.7)),
        timeline: [{ status: 'unassigned', timestamp: new Date(), note: 'B2B shipment queued' }],
      });

      let paymentAction = null;
      if (['upi', 'card', 'netbanking', 'gateway'].includes(body.paymentMode)) {
        const paymentRef = generateRef('PAY');
        const gw = await paymentGatewayAdapter.initiateGatewayOrder({ paymentRef, amountPaise: totalPaise, orderNumber });
        await Payment.create({
          paymentRef,
          idempotencyKey: `pay_${body.idempotencyKey}`,
          orderId: order._id,
          payerId: shop.ownerId,
          mode: body.paymentMode,
          amountPaise: totalPaise,
          status: 'pending',
          gatewayOrderId: gw.gatewayOrderId,
          isSandbox: gw.isSandbox,
        });
        paymentAction = { paymentRef, gateway: gw };
      }

      await Cart.findOneAndUpdate({ userId: shop.ownerId, mode: 'b2b' }, { $set: { items: [] } });

      await notificationAdapter.notify({
        userId: wholesaler.ownerId,
        event: 'NEW_B2B_ORDER',
        title: `New Retailer Order ${orderNumber}`,
        message: `${shop.name} placed a bulk order worth ₹${(totalPaise / 100).toFixed(2)}`,
      });

      await logRetailerStaffActivity({
        shopId: shop._id,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        roleCode,
        action: 'B2B_ORDER_PLACED',
        module: 'wholesale',
        resourceType: 'Order',
        resourceId: String(order._id),
        details: { orderNumber, totalPaise, wholesalerId: String(wholesaler._id) },
        ipAddress: req.ip,
      });

      await publishDomainEvent({
        eventType: 'ORDER_CREATED',
        aggregateType: 'Order',
        aggregateId: String(order._id),
        payload: { orderNumber, orderType: 'b2b', totalPaise, sellerId: String(wholesaler._id) },
        targetRoles: ['super_admin', 'wholesaler'],
        targetUserIds: [String(shop.ownerId), String(wholesaler.ownerId)],
      }).catch(() => {});

      return ok(res, { order, paymentAction }, 'Bulk wholesale purchase order placed', 201);
    } catch (err) {
      for (const r of reserved) {
        await releaseInventoryAtomic({
          sellerId: wholesaler._id,
          productId: r.productId,
          qty: r.qty,
          actorId: req.user!._id,
          referenceType: 'B2BOrderRollback',
          referenceId: orderNumber,
        }).catch(() => {});
      }
      for (const pr of promoReserved) {
        await releaseB2BPromoStockAtomic(pr).catch(() => {});
      }
      throw err;
    }
  })
);

erp.get(
  '/wholesale/orders',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.orders.manage');
    const orders = await Order.find({ orderType: 'b2b', buyerId: shop.ownerId })
      .populate('sellerId', 'companyName city mobile')
      .sort({ createdAt: -1 })
      .lean();
    const orderIds = orders.map((o) => o._id);
    const [receipts, invoices, disputes, returns] = await Promise.all([
      RetailerB2BPurchaseReceipt.find({ shopId: shop._id, orderId: { $in: orderIds } }).lean(),
      WholesaleInvoice.find({ orderId: { $in: orderIds } }).lean(),
      B2BDispute.find({ orderId: { $in: orderIds } }).lean(),
      B2BReturn.find({ orderId: { $in: orderIds } }).lean(),
    ]);
    const recMap = new Map(receipts.map((r) => [String(r.orderId), r]));
    const invMap = new Map(invoices.map((i) => [String(i.orderId), i]));

    return ok(
      res,
      orders.map((o) => ({
        ...o,
        grnReceipt: recMap.get(String(o._id)) || null,
        invoice: invMap.get(String(o._id)) || null,
        disputes: disputes.filter((d) => String(d.orderId) === String(o._id)),
        returns: returns.filter((ret) => String(ret.orderId) === String(o._id)),
      }))
    );
  })
);

// Receive B2B stock directly into Shop Inventory (GRN + atomic stock_in + batch/partial receipt support)
erp.post(
  '/wholesale/orders/:orderId/receive-grn',
  validate(
    z.object({
      createMissingShopProducts: z.boolean().default(true),
      notes: z.string().max(400).optional(),
      warehouseId: z.string().optional(),
      idempotencyKey: z.string().max(120).optional(),
      items: z
        .array(
          z.object({
            wholesalerProductId: z.string(),
            receivedQty: z.number().int().min(0),
            damagedQty: z.number().int().min(0).default(0),
            batchNo: z.string().optional(),
            expiryDate: z.string().optional(),
          })
        )
        .min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.orders.manage');
    const order = await Order.findOne({ _id: req.params.orderId, orderType: 'b2b', buyerId: shop.ownerId });
    if (!order) throw new AppError(404, 'B2B order not found', 'NOT_FOUND');

    const { grn, idempotentReplay } = await receiveB2BOrderIntoRetailerInventory({
      shopId: shop._id,
      order,
      createMissingShopProducts: req.body.createMissingShopProducts,
      notes: req.body.notes,
      warehouseId: req.body.warehouseId,
      idempotencyKey: req.body.idempotencyKey,
      items: req.body.items,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      roleCode,
    });

    await emitRetailerDashboardEvent({
      shopId: shop._id,
      ownerId: shop.ownerId,
      eventType: 'inventory_stock_added',
      aggregateType: 'RetailerB2BPurchaseReceipt',
      aggregateId: String(grn._id),
      payload: { grnNumber: grn.grnNumber, orderNumber: order.orderNumber, totalAcceptedQty: grn.totalAcceptedQty, totalDamagedQty: grn.totalDamagedQty },
    });

    return ok(
      res,
      grn,
      idempotentReplay ? `Goods receipt already recorded (${grn.grnNumber})` : `Goods received (${grn.grnNumber}) and synced to Store Inventory`,
      idempotentReplay ? 200 : 201
    );
  })
);

erp.get(
  '/wholesale/invoices',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.orders.manage');
    const invoices = await WholesaleInvoice.find({ buyerId: shop.ownerId })
      .populate('wholesalerId', 'companyName gstin city')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, invoices);
  })
);

erp.post(
  '/wholesale/orders/:orderId/dispute',
  validate(
    z.object({
      category: z.enum(['short_supply', 'damaged_goods', 'wrong_item', 'pricing_gst_discrepancy', 'delivery_delay', 'payment_credit_dispute', 'quality_issue', 'other']).default('damaged_goods'),
      description: z.string().min(5).max(1000),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.orders.manage');
    const order = await Order.findOne({ _id: req.params.orderId, orderType: 'b2b', buyerId: shop.ownerId }).lean();
    if (!order) throw new AppError(404, 'B2B order not found', 'NOT_FOUND');

    const dispute = await B2BDispute.create({
      disputeRef: generateRef('DSP-B2B'),
      orderId: order._id,
      orderNumber: order.orderNumber,
      buyerId: shop.ownerId,
      wholesalerId: order.sellerId,
      category: req.body.category,
      description: req.body.description,
      status: 'open',
      history: [{ status: 'open', actorId: req.user!._id, actorName: req.user!.fullName, notes: 'Retailer raised B2B dispute', timestamp: new Date() }],
    });
    return ok(res, dispute, 'Wholesale dispute submitted', 201);
  })
);

erp.get(
  '/wholesale/credit',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
    const [accounts, transactions, requests, repayments] = await Promise.all([
      SupplierCreditAccount.find({ buyerId: shop.ownerId })
        .populate('wholesalerId', 'companyName city mobile supplierCreditEnabled')
        .lean(),
      SupplierCreditTransaction.find({ buyerId: shop.ownerId }).sort({ createdAt: -1 }).limit(150).lean(),
      CreditRequest.find({ buyerId: shop.ownerId, creditSystem: 'retailer_wholesaler' }).sort({ createdAt: -1 }).lean(),
      SupplierCreditRepayment.find({ buyerId: shop.ownerId }).sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    return ok(res, { accounts, transactions, requests, repayments });
  })
);

erp.post(
  '/wholesale/credit/apply',
  validate(
    z.object({
      wholesalerId: z.string(),
      requestedLimitPaise: z.number().int().positive(),
      durationDays: z.number().int().min(1).max(365).default(30),
      reason: z.string().min(3).max(500).default('Retailer working capital credit request'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
    const ws = await Wholesaler.findById(req.body.wholesalerId).lean();
    if (!ws || ws.approvalStatus !== 'approved') throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');
    if (!ws.supplierCreditEnabled) throw new AppError(400, `${ws.companyName} has supplier credit disabled`, 'SUPPLIER_CREDIT_DISABLED');

    let acct = await SupplierCreditAccount.findOne({ wholesalerId: ws._id, buyerId: shop.ownerId });
    if (!acct) {
      acct = await SupplierCreditAccount.create({
        wholesalerId: ws._id,
        buyerId: shop.ownerId,
        creditLimitPaise: req.body.requestedLimitPaise,
        durationDays: req.body.durationDays,
        creditPeriodDays: req.body.durationDays,
        status: 'pending',
      });
    }
    const cr = await CreditRequest.create({
      requestNumber: generateRef('CREQ'),
      creditSystem: 'retailer_wholesaler',
      requestType: 'new_facility',
      accountId: acct._id,
      wholesalerId: ws._id,
      buyerId: shop.ownerId,
      retailerName: shop.name,
      counterpartyName: ws.companyName,
      currentLimitPaise: acct.creditLimitPaise || 0,
      requestedLimitPaise: req.body.requestedLimitPaise,
      requestedTenureDays: req.body.durationDays,
      requestedPeriodDays: req.body.durationDays,
      businessReason: req.body.reason,
      status: 'submitted',
      wholesalerApprovalRequired: true,
      wholesalerDecisionStatus: 'pending',
      requestedBy: req.user!._id,
      requestedByName: shop.name,
    });
    await recordCreditAudit({
      action: 'CREDIT_REQUEST_SUBMITTED',
      entityType: 'CreditRequest',
      entityId: String(cr._id),
      actorId: req.user!._id,
      actorName: shop.name,
      summary: `${shop.name} requested ₹${(req.body.requestedLimitPaise / 100).toFixed(2)} wholesale credit from ${ws.companyName}`,
    });
    return ok(res, cr, 'Wholesale supplier credit application submitted', 201);
  })
);

erp.post(
  '/wholesale/credit/:accountId/repay',
  validate(z.object({ amountPaise: z.number().int().positive(), paymentMethod: z.string().default('upi'), paymentReference: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.accountId, buyerId: shop.ownerId });
    if (!acct) throw new AppError(404, 'Supplier credit account not found', 'NOT_FOUND');

    const ref = req.body.paymentReference || generateRef('RPY');
    const result = await creditSupplierCreditAtomic({
      accountId: acct._id,
      amountPaise: req.body.amountPaise,
      type: req.body.amountPaise >= acct.outstandingPaise ? 'full_repayment' : 'partial_repayment',
      paymentMethod: req.body.paymentMethod,
      paymentReference: ref,
      idempotencyKey: `RET_REPAY_${acct._id}_${ref}`,
      notes: `Retailer (${shop.name}) wholesaler repayment`,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
    });
    return ok(res, { account: result.account, transaction: result.transaction }, 'Wholesaler credit repayment recorded');
  })
);

// MODULE 13: COMMISSION & CHARGES
erp.get(
  '/commission',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'commission.view');
    const [txns, calcLogs, rules] = await Promise.all([
      CommissionTransaction.find({ $or: [{ sellerType: 'shop', sellerId: shop._id }, { retailerId: shop._id }, { partyId: shop._id }] }).sort({ createdAt: -1 }).limit(150).lean(),
      CommissionCalculationLog.find({ sellerId: shop._id }).sort({ createdAt: -1 }).limit(150).lean(),
      CommissionRule.find({
        isActive: true,
        $or: [{ scope: 'global' }, { sellerId: shop._id }, { channel: 'b2c' }],
      }).lean(),
    ]);
    return ok(res, { transactions: txns, logs: calcLogs, rules });
  })
);

// MODULE 14: PACKAGING MANAGEMENT
erp.get(
  '/packaging/orders',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'packaging.manage');
    const [orders, tasks] = await Promise.all([
      Order.find({
        sellerType: 'shop',
        sellerId: shop._id,
        status: { $in: ['pending', 'confirmed', 'processing', 'packed', 'ready_for_pickup', 'ready_for_dispatch'] },
      })
        .populate('buyerId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .lean(),
      RetailerPackagingTask.find({ shopId: shop._id }).sort({ packedAt: -1 }).limit(100).lean(),
    ]);
    const taskMap = new Map(tasks.map((t) => [String(t.orderId), t]));
    return ok(res, {
      config: shop.packagingConfig || {
        defaultPackagingType: 'Carry Bag',
        materialOptions: ['Carry Bag', 'Corrugated Box', 'Tamper-Evident Pouch', 'Crate'],
        requireSealVerification: false,
        autoPrintSlip: true,
      },
      orders: orders.map((o) => ({ ...o, packagingTask: taskMap.get(String(o._id)) || null })),
    });
  })
);

erp.patch(
  '/packaging/config',
  validate(
    z.object({
      defaultPackagingType: z.string().min(2),
      materialOptions: z.array(z.string()).min(1),
      requireSealVerification: z.boolean(),
      autoPrintSlip: z.boolean(),
      specialHandlingInstructions: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'packaging.manage');
    shop.packagingConfig = req.body;
    await shop.save();
    return ok(res, shop.packagingConfig, 'Packaging preferences saved');
  })
);

erp.post(
  '/packaging/orders/:orderId/pack',
  validate(
    z.object({
      packagingType: z.string().min(2),
      packageCount: z.number().int().min(1).default(1),
      weightKg: z.number().min(0).optional(),
      dimensionsCm: z.string().max(60).optional(),
      sealVerified: z.boolean().default(true),
      markOrderPacked: z.boolean().default(true),
      notes: z.string().max(300).optional(),
      checklistItems: z.array(z.object({ label: z.string(), checked: z.boolean() })).default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'packaging.manage');
    const order = await Order.findOne({ _id: req.params.orderId, sellerId: shop._id });
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');

    const task = await RetailerPackagingTask.findOneAndUpdate(
      { orderId: order._id },
      {
        shopId: shop._id,
        orderId: order._id,
        orderNumber: order.orderNumber,
        packagingType: req.body.packagingType,
        packageCount: req.body.packageCount,
        weightKg: req.body.weightKg,
        dimensionsCm: req.body.dimensionsCm,
        checklistCompleted: req.body.checklistItems.every((c: { checked: boolean }) => c.checked),
        checklistItems: req.body.checklistItems,
        sealVerified: req.body.sealVerified,
        notes: req.body.notes,
        packedBy: req.user!._id,
        packedByName: req.user!.fullName,
        packedAt: new Date(),
      },
      { upsert: true, new: true }
    );

    if (req.body.markOrderPacked && ['pending', 'confirmed', 'processing'].includes(order.status)) {
      const prev = order.status;
      order.status = 'packed';
      order.statusHistory.push({
        previousStatus: prev,
        status: 'packed',
        timestamp: new Date(),
        updatedBy: req.user!._id,
        actorName: req.user!.fullName,
        note: `Packed (${req.body.packagingType}, ${req.body.packageCount} pkg)`,
      });
      await order.save();
    }
    return ok(res, { task, orderStatus: order.status }, 'Order packing recorded');
  })
);

// MODULE 15: DELIVERY MANAGEMENT (SHOP RIDER / PLATFORM / DELHIVERY ONE ADAPTER CONFIG)
erp.get(
  '/delivery/overview',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
    const deliveries = await Delivery.find({ sellerId: shop._id })
      .populate('orderId', 'orderNumber status totalPaise paymentMode deliveryAddress')
      .sort({ createdAt: -1 })
      .limit(120)
      .lean();
    return ok(res, {
      config: shop.deliveryConfig || {
        modes: ['shop_delivery', 'platform_delivery', 'store_pickup'],
        defaultCarrier: 'shop_rider',
        delhiveryOneConfigured: false,
        baseFeePaise: shop.deliveryFeePaise,
        freeAbovePaise: shop.freeDeliveryAbovePaise,
        maxRadiusKm: shop.deliveryRadiusKm,
      },
      deliveries,
    });
  })
);

erp.patch(
  '/delivery/config',
  validate(
    z.object({
      modes: z.array(z.string()).min(1),
      defaultCarrier: z.enum(['shop_rider', 'platform_partner', 'delhivery_one']),
      delhiveryClientCode: z.string().max(80).optional(),
      baseFeePaise: z.number().int().min(0),
      freeAbovePaise: z.number().int().min(0),
      maxRadiusKm: z.number().min(1).max(100),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'delivery.manage');
    const delhiveryKeyConfigured = Boolean(process.env.DELHIVERY_API_TOKEN && req.body.delhiveryClientCode);
    shop.deliveryConfig = {
      ...req.body,
      delhiveryOneConfigured: delhiveryKeyConfigured,
    };
    shop.deliveryFeePaise = req.body.baseFeePaise;
    shop.freeDeliveryAbovePaise = req.body.freeAbovePaise;
    shop.deliveryRadiusKm = req.body.maxRadiusKm;
    await shop.save();
    return ok(res, shop.deliveryConfig, 'Delivery configuration updated');
  })
);

// MODULE 16: FINANCE & PAYOUT MANAGEMENT
erp.get(
  '/finance/overview',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.view');
    const [settlements, ledgerEntries, orders, posBills] = await Promise.all([
      Settlement.find({ sellerType: 'shop', sellerId: shop._id }).sort({ createdAt: -1 }).lean(),
      FinancialLedgerEntry.find({ accountId: String(shop._id) }).sort({ createdAt: -1 }).limit(120).lean(),
      Order.find({ sellerType: 'shop', sellerId: shop._id, status: { $nin: ['cancelled', 'rejected'] } })
        .select('totalPaise platformFeePaise paymentMode paymentStatus createdAt')
        .lean(),
      PosBill.find({ shopId: shop._id }).select('totalPaise paymentMode createdAt').lean(),
    ]);
    return ok(res, {
      bankDetails: shop.bankDetails
        ? {
            accountHolderName: shop.bankDetails.accountHolderName,
            accountNumberMasked: shop.bankDetails.accountNumberMasked,
            ifscCode: shop.bankDetails.ifscCode,
            bankName: shop.bankDetails.bankName,
            bankCode: shop.bankDetails.bankCode,
            branchName: shop.bankDetails.branchName,
            branchAddress: shop.bankDetails.branchAddress,
            bankCity: shop.bankDetails.bankCity,
            bankDistrict: shop.bankDetails.bankDistrict,
            bankState: shop.bankDetails.bankState,
            micrCode: shop.bankDetails.micrCode,
            bankContact: shop.bankDetails.bankContact,
            ifscLookupStatus: shop.bankDetails.ifscLookupStatus || 'not_checked',
            ifscVerifiedAt: shop.bankDetails.ifscVerifiedAt,
            upiId: shop.bankDetails.upiId,
            verificationStatus: shop.bankDetails.verificationStatus || 'pending_verification',
            verificationNotes: shop.bankDetails.verificationNotes,
          }
        : null,
      bankDetailsHistory: shop.bankDetailsHistory || [],
      settlements,
      ledgerEntries,
      totals: {
        onlineSalesPaise: orders.reduce((s, o) => s + o.totalPaise, 0),
        posSalesPaise: posBills.reduce((s, b) => s + b.totalPaise, 0),
        commissionsPaise: orders.reduce((s, o) => s + (o.platformFeePaise || 0), 0),
        settledPaise: settlements.filter((s) => ['settled', 'reconciled'].includes(s.status)).reduce((sum, s) => sum + s.netPayablePaise, 0),
        pendingSettlementPaise: settlements.filter((s) => ['pending', 'processing', 'on_hold'].includes(s.status)).reduce((sum, s) => sum + s.netPayablePaise, 0),
      },
    });
  })
);

erp.patch(
  '/finance/bank-details',
  validate(
    z.object({
      accountHolderName: z.string().min(2),
      accountNumber: z.string().regex(/^\d{9,18}$/, 'Account number must be 9 to 18 digits'),
      ifscCode: z.string().min(11).max(11),
      bankName: z.string().min(2),
      bankCode: z.string().max(12).optional(),
      upiId: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.manage');
    const verifiedBank = await buildVerifiedBankPayload({
      accountHolderName: req.body.accountHolderName,
      accountNumber: req.body.accountNumber,
      ifscCode: req.body.ifscCode,
      bankName: req.body.bankName,
      bankCode: req.body.bankCode,
      upiId: req.body.upiId,
    });
    shop.bankDetails = verifiedBank;
    shop.bankDetailsHistory = shop.bankDetailsHistory || [];
    shop.bankDetailsHistory.push({
      action: 'BANK_DETAILS_UPDATED',
      accountHolderName: verifiedBank.accountHolderName,
      accountNumberMasked: verifiedBank.accountNumberMasked,
      bankName: verifiedBank.bankName,
      bankCode: verifiedBank.bankCode,
      ifscCode: verifiedBank.ifscCode,
      branchName: verifiedBank.branchName,
      ifscLookupStatus: verifiedBank.ifscLookupStatus,
      verificationStatus: verifiedBank.verificationStatus,
      notes: 'Updated via Finance Settings with verified IFSC; ownership verification pending',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      timestamp: new Date(),
    });
    await shop.save();
    return ok(
      res,
      {
        accountHolderName: shop.bankDetails.accountHolderName,
        accountNumberMasked: shop.bankDetails.accountNumberMasked,
        ifscCode: shop.bankDetails.ifscCode,
        bankName: shop.bankDetails.bankName,
        bankCode: shop.bankDetails.bankCode,
        branchName: shop.bankDetails.branchName,
        branchAddress: shop.bankDetails.branchAddress,
        bankCity: shop.bankDetails.bankCity,
        bankDistrict: shop.bankDetails.bankDistrict,
        bankState: shop.bankDetails.bankState,
        micrCode: shop.bankDetails.micrCode,
        ifscLookupStatus: shop.bankDetails.ifscLookupStatus,
        upiId: shop.bankDetails.upiId,
        verificationStatus: shop.bankDetails.verificationStatus,
      },
      'Bank details verified via IFSC and queued for Admin payout verification'
    );
  })
);

// MODULE 17: STORE PROMOTIONS & OFFERS
erp.get(
  '/promotions',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'promotions.manage');
    const coupons = await Coupon.find({ shopId: shop._id }).sort({ createdAt: -1 }).lean();
    return ok(res, coupons);
  })
);

erp.patch(
  '/promotions/:id/toggle',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'promotions.manage');
    const c = await Coupon.findOne({ _id: req.params.id, shopId: shop._id });
    if (!c) throw new AppError(404, 'Store coupon not found', 'NOT_FOUND');
    c.isActive = !c.isActive;
    await c.save();
    return ok(res, c, `Offer ${c.isActive ? 'activated' : 'paused'}`);
  })
);

// MODULE 18: CUSTOMER DIRECTORY (CRM)
erp.get(
  '/customers',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'customers.view');
    const [orders, posBills, khataAccounts] = await Promise.all([
      Order.find({ sellerType: 'shop', sellerId: shop._id })
        .populate('buyerId', 'fullName mobile email')
        .select('buyerId totalPaise status createdAt')
        .lean(),
      PosBill.find({ shopId: shop._id }).select('customerName customerMobile totalPaise createdAt').lean(),
      ShopkeeperCreditAccount.find({ shopId: shop._id })
        .populate('customerId', 'fullName mobile')
        .lean(),
    ]);

    const map = new Map<
      string,
      {
        key: string;
        name: string;
        mobile: string;
        orderCount: number;
        totalSpentPaise: number;
        khataLimitPaise: number;
        khataOutstandingPaise: number;
        khataStatus: string;
        lastOrderAt?: Date;
      }
    >();

    for (const o of orders) {
      const buyer = o.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      const key = buyer?.mobile || String(o.buyerId);
      const cur = map.get(key) || {
        key,
        name: buyer?.fullName || 'Customer',
        mobile: buyer?.mobile || '—',
        orderCount: 0,
        totalSpentPaise: 0,
        khataLimitPaise: 0,
        khataOutstandingPaise: 0,
        khataStatus: 'none',
      };
      cur.orderCount += 1;
      if (!['cancelled', 'rejected'].includes(o.status)) cur.totalSpentPaise += o.totalPaise || 0;
      const dt = (o as { createdAt?: Date }).createdAt;
      if (dt && (!cur.lastOrderAt || dt > cur.lastOrderAt)) cur.lastOrderAt = dt;
      map.set(key, cur);
    }

    for (const b of posBills) {
      const key = b.customerMobile || b.customerName || String(b._id);
      const cur = map.get(key) || {
        key,
        name: b.customerName || 'Walk-in Customer',
        mobile: b.customerMobile || '—',
        orderCount: 0,
        totalSpentPaise: 0,
        khataLimitPaise: 0,
        khataOutstandingPaise: 0,
        khataStatus: 'none',
      };
      cur.orderCount += 1;
      cur.totalSpentPaise += b.totalPaise || 0;
      map.set(key, cur);
    }

    for (const k of khataAccounts) {
      const cust = k.customerId as unknown as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | null;
      const key = cust?.mobile || String(k.customerId);
      const cur = map.get(key) || {
        key,
        name: cust?.fullName || 'Khata Customer',
        mobile: cust?.mobile || '—',
        orderCount: 0,
        totalSpentPaise: 0,
        khataLimitPaise: 0,
        khataOutstandingPaise: 0,
        khataStatus: k.status,
      };
      cur.khataLimitPaise = k.creditLimitPaise;
      cur.khataOutstandingPaise = k.outstandingPaise;
      cur.khataStatus = k.status;
      map.set(key, cur);
    }

    return ok(
      res,
      [...map.values()].sort((a, b) => b.totalSpentPaise - a.totalSpentPaise)
    );
  })
);

// MODULE 22: REPORTS & ANALYTICS + CSV EXPORT
erp.get(
  '/reports/summary',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'reports.view');
    const preset = String(req.query.preset || 'last_30_days');
    const { start, end } = parseRange(preset, req.query.from as string, req.query.to as string);
    const dateMatch = { $gte: start, $lte: end };

    const [b2cOrders, posBills, b2bOrders, inventories, khataAccounts, supplierCredits] = await Promise.all([
      Order.find({ sellerType: 'shop', sellerId: shop._id, createdAt: dateMatch }).lean(),
      PosBill.find({ shopId: shop._id, createdAt: dateMatch }).lean(),
      Order.find({ orderType: 'b2b', buyerId: shop.ownerId, createdAt: dateMatch }).lean(),
      Inventory.find({ sellerId: shop._id }).populate('productId', 'name sku sellingPricePaise wholesalePricePaise').lean(),
      ShopkeeperCreditAccount.find({ shopId: shop._id }).lean(),
      SupplierCreditAccount.find({ buyerId: shop.ownerId }).lean(),
    ]);

    const validB2c = b2cOrders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
    const validB2b = b2bOrders.filter((o) => !['cancelled', 'rejected'].includes(o.status));

    const inventoryRetailValuePaise = inventories.reduce((sum, i) => {
      const p = i.productId as unknown as { sellingPricePaise?: number } | null;
      return sum + (i.availableStock || 0) * (p?.sellingPricePaise || 0);
    }, 0);
    const inventoryCostValuePaise = inventories.reduce((sum, i) => {
      const p = i.productId as unknown as { wholesalePricePaise?: number } | null;
      return sum + (i.availableStock || 0) * (p?.wholesalePricePaise || 0);
    }, 0);

    return ok(res, {
      period: { preset, start, end },
      salesReport: {
        onlineOrders: b2cOrders.length,
        onlineSalesPaise: validB2c.reduce((s, o) => s + o.totalPaise, 0),
        posBills: posBills.length,
        posSalesPaise: posBills.reduce((s, b) => s + b.totalPaise, 0),
        totalB2cTaxPaise:
          validB2c.reduce((s, o) => s + (o.taxPaise || 0), 0) +
          posBills.reduce((s, b) => s + (b.taxPaise || 0), 0),
        platformCommissionPaise: validB2c.reduce((s, o) => s + (o.platformFeePaise || 0), 0),
      },
      wholesalePurchaseReport: {
        purchaseOrders: b2bOrders.length,
        totalWholesaleSpendPaise: validB2b.reduce((s, o) => s + o.totalPaise, 0),
        inputTaxCreditGstPaise: validB2b.reduce((s, o) => s + (o.taxPaise || 0), 0),
      },
      inventoryReport: {
        totalSkus: inventories.length,
        totalAvailableUnits: inventories.reduce((s, i) => s + (i.availableStock || 0), 0),
        inventoryRetailValuePaise,
        inventoryCostValuePaise,
      },
      creditReport: {
        customerKhataAccounts: khataAccounts.length,
        customerKhataReceivablePaise: khataAccounts.reduce((s, a) => s + a.outstandingPaise, 0),
        wholesalerCreditAccounts: supplierCredits.length,
        wholesalerCreditPayablePaise: supplierCredits.reduce((s, a) => s + a.outstandingPaise, 0),
      },
    });
  })
);

erp.get(
  '/reports/export',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'reports.view');
    const reportType = String(req.query.type || 'b2c_sales');
    const rows: string[] = [];
    if (reportType === 'b2b_purchases') {
      const orders = await Order.find({ orderType: 'b2b', buyerId: shop.ownerId }).sort({ createdAt: -1 }).lean();
      rows.push('OrderNumber,Status,PaymentMode,SubtotalINR,TaxINR,TotalINR,Date');
      for (const o of orders) {
        rows.push(
          `${o.orderNumber},${o.status},${o.paymentMode},${(o.subtotalPaise / 100).toFixed(2)},${(o.taxPaise / 100).toFixed(2)},${(o.totalPaise / 100).toFixed(2)},${new Date((o as { createdAt?: Date }).createdAt || Date.now()).toISOString()}`
        );
      }
    } else {
      const orders = await Order.find({ sellerType: 'shop', sellerId: shop._id }).sort({ createdAt: -1 }).lean();
      rows.push('OrderNumber,Status,PaymentMode,SubtotalINR,TaxINR,CommissionINR,TotalINR,Date');
      for (const o of orders) {
        rows.push(
          `${o.orderNumber},${o.status},${o.paymentMode},${(o.subtotalPaise / 100).toFixed(2)},${(o.taxPaise / 100).toFixed(2)},${((o.platformFeePaise || 0) / 100).toFixed(2)},${(o.totalPaise / 100).toFixed(2)},${new Date((o as { createdAt?: Date }).createdAt || Date.now()).toISOString()}`
        );
      }
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="rashanhub-${reportType}-${Date.now()}.csv"`);
    return res.send(rows.join('\n'));
  })
);

// MODULE 24: MULTI-USER STAFF & ROLE MANAGEMENT (RBAC)
erp.get(
  '/staff/roles',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'staff.manage');
    await ensureShopPresetRoles(shop._id);
    const roles = await RetailerStaffRole.find({ shopId: shop._id }).sort({ isSystemPreset: -1, name: 1 }).lean();
    return ok(res, { roles, availablePermissions: RETAILER_PERMISSIONS });
  })
);

erp.post(
  '/staff/roles',
  validate(
    z.object({
      name: z.string().min(2).max(80),
      nameHi: z.string().optional(),
      description: z.string().max(300).optional(),
      permissions: z.array(z.enum(RETAILER_PERMISSIONS)).min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'staff.manage');
    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`;
    const role = await RetailerStaffRole.create({
      shopId: shop._id,
      roleCode: slug,
      name: req.body.name.trim(),
      nameHi: req.body.nameHi?.trim(),
      description: req.body.description?.trim(),
      isSystemPreset: false,
      permissions: req.body.permissions,
      isActive: true,
    });
    await logRetailerStaffActivity({
      shopId: shop._id,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      roleCode,
      action: 'STAFF_ROLE_CREATED',
      module: 'staff',
      resourceType: 'RetailerStaffRole',
      resourceId: String(role._id),
      details: { roleName: role.name, permissions: role.permissions },
      ipAddress: req.ip,
    });
    return ok(res, role, 'Custom staff role created', 201);
  })
);

erp.get(
  '/staff/members',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'staff.manage');
    const members = await RetailerStaffMember.find({ shopId: shop._id }).sort({ createdAt: -1 }).lean();
    return ok(res, members);
  })
);

erp.post(
  '/staff/members',
  validate(
    z.object({
      fullName: z.string().min(2).max(100),
      mobile: z.string().regex(/^[6-9]\d{9}$/),
      email: z.string().email().optional().or(z.literal('')),
      password: z.string().min(6).max(100).optional(),
      roleCode: z.string().min(2),
      customPermissions: z.array(z.enum(RETAILER_PERMISSIONS)).default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop, roleCode: actorRole } = await resolveRetailerShopAccess(req.user!._id, 'staff.manage');
    await ensureShopPresetRoles(shop._id);
    const targetRole = await RetailerStaffRole.findOne({ shopId: shop._id, roleCode: req.body.roleCode }).lean();
    if (!targetRole) throw new AppError(404, 'Selected staff role not found', 'NOT_FOUND');

    let staffUser = await User.findOne({ mobile: req.body.mobile });
    if (!staffUser) {
      if (!req.body.password) {
        throw new AppError(400, 'Password is required when creating a new staff user account', 'PASSWORD_REQUIRED');
      }
      staffUser = await User.create({
        fullName: req.body.fullName.trim(),
        mobile: req.body.mobile,
        email: req.body.email ? req.body.email.toLowerCase() : undefined,
        passwordHash: await bcrypt.hash(req.body.password, 12),
        roles: ['retail_shopkeeper'] as RoleName[],
        activeRole: 'retail_shopkeeper',
        status: 'active',
      });
    } else if (!staffUser.roles.includes('retail_shopkeeper')) {
      staffUser.roles.push('retail_shopkeeper');
      await staffUser.save();
    }

    await UserRole.findOneAndUpdate(
      { userId: staffUser._id, role: 'retail_shopkeeper' },
      { userId: staffUser._id, role: 'retail_shopkeeper', approvalStatus: 'approved', approvedBy: req.user!._id, approvedAt: new Date() },
      { upsert: true }
    );

    if (!shop.staffIds.some((id) => String(id) === String(staffUser!._id))) {
      shop.staffIds.push(staffUser._id);
      await shop.save();
    }

    const member = await RetailerStaffMember.findOneAndUpdate(
      { shopId: shop._id, userId: staffUser._id },
      {
        shopId: shop._id,
        userId: staffUser._id,
        staffCode: generateRef('STF'),
        fullName: req.body.fullName.trim(),
        mobile: req.body.mobile,
        email: req.body.email ? req.body.email.toLowerCase() : undefined,
        roleId: targetRole._id,
        roleCode: targetRole.roleCode,
        roleName: targetRole.name,
        customPermissions: req.body.customPermissions,
        status: 'active',
        invitedBy: req.user!._id,
      },
      { upsert: true, new: true }
    );

    await logRetailerStaffActivity({
      shopId: shop._id,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      roleCode: actorRole,
      action: 'STAFF_MEMBER_ADDED',
      module: 'staff',
      resourceType: 'RetailerStaffMember',
      resourceId: String(member._id),
      details: { staffMobile: req.body.mobile, assignedRole: targetRole.roleCode },
      ipAddress: req.ip,
    });

    return ok(res, member, 'Staff member added and role assigned', 201);
  })
);

erp.patch(
  '/staff/members/:memberId',
  validate(
    z.object({
      status: z.enum(['active', 'inactive', 'suspended']).optional(),
      roleCode: z.string().optional(),
      customPermissions: z.array(z.enum(RETAILER_PERMISSIONS)).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop, roleCode: actorRole } = await resolveRetailerShopAccess(req.user!._id, 'staff.manage');
    const member = await RetailerStaffMember.findOne({ _id: req.params.memberId, shopId: shop._id });
    if (!member) throw new AppError(404, 'Staff member not found', 'NOT_FOUND');

    if (req.body.roleCode) {
      const r = await RetailerStaffRole.findOne({ shopId: shop._id, roleCode: req.body.roleCode }).lean();
      if (!r) throw new AppError(404, 'Staff role not found', 'NOT_FOUND');
      member.roleId = r._id;
      member.roleCode = r.roleCode;
      member.roleName = r.name;
    }
    if (req.body.status) {
      member.status = req.body.status;
      if (req.body.status !== 'active') {
        await Session.updateMany({ userId: member.userId, revokedAt: { $exists: false } }, { revokedAt: new Date() });
      }
    }
    if (req.body.customPermissions) member.customPermissions = req.body.customPermissions;
    await member.save();

    await logRetailerStaffActivity({
      shopId: shop._id,
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      roleCode: actorRole,
      action: 'STAFF_MEMBER_UPDATED',
      module: 'staff',
      resourceType: 'RetailerStaffMember',
      resourceId: String(member._id),
      details: req.body,
      ipAddress: req.ip,
    });

    return ok(res, member, 'Staff member updated');
  })
);

erp.get(
  '/staff/audit-logs',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'staff.manage');
    const logs = await RetailerStaffAuditLog.find({ shopId: shop._id }).sort({ createdAt: -1 }).limit(120).lean();
    return ok(res, logs);
  })
);

// MODULE 25 & 26: DOCUMENTS + NOTIFICATION/SHOP PREFERENCES + SECURITY
erp.get(
  '/documents',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'documents.manage');
    return ok(res, {
      verificationStatus: shop.verificationStatus,
      requestedDocuments: shop.requestedDocuments || [],
      documents: shop.documents || [],
    });
  })
);

erp.patch(
  '/settings/preferences',
  validate(
    z.object({
      notificationPrefs: z.object({
        orders: z.boolean(),
        lowStock: z.boolean(),
        b2bOrders: z.boolean(),
        khataDue: z.boolean(),
        payouts: z.boolean(),
        promotions: z.boolean(),
        smsEnabled: z.boolean(),
        emailEnabled: z.boolean(),
      }),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { shop } = await resolveRetailerShopAccess(req.user!._id, 'settings.manage');
    shop.notificationPrefs = req.body.notificationPrefs;
    await shop.save();
    return ok(res, shop.notificationPrefs, 'Notification & store preferences updated');
  })
);

erp.use('/store', createRetailerStoreRouter());
erp.use('/catalogue', createRetailerCatalogueRouter());

export const shopkeeperErpRoutes = erp;
