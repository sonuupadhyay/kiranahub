import { Router } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { z } from 'zod';
import { CMS_MEDIA_STORAGE_DIR } from '../../services/cmsService.js';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Shop } from '../../models/Business.js';
import { User, UserRole } from '../../models/User.js';
import { Category, Inventory, MasterProduct, Product, ProductApprovalRequest, StockMovement } from '../../models/Catalog.js';
import { AgreementTemplate, SignedAgreement } from '../../models/EnterpriseGovernance.js';
import { Delivery, Order, PosBill } from '../../models/Orders.js';
import {
  FinancialLedgerEntry,
  Settlement,
  ShopkeeperCreditAccount,
  ShopkeeperCreditRequest,
  ShopkeeperCreditTransaction,
  ShopkeeperRepaymentObligation,
} from '../../models/Finance.js';
import { Coupon } from '../../models/Platform.js';
import { savePrivateKycDocument } from '../../integrations/cloudinary.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { encryptSensitive, generateRef } from '../../utils/crypto.js';
import { calculateGstPaise } from '../../utils/money.js';
import { commitReservedStockAtomic, releaseInventoryAtomic } from '../orders/b2c.routes.js';
import {
  consumeRetailerPosStock,
  emitRetailerInventoryEvents,
} from '../../services/retailerInventoryService.js';
import { notificationAdapter } from '../../integrations/adapters.js';
import { notificationService } from '../../services/notifications.js';
import { publishDomainEvent } from '../../services/events.js';
import { SHOPKEEPER_ORDER_TRANSITIONS } from '../../services/orderTrackingService.js';
import {
  applyVerifiedCreditRepayment,
  buildRetailerCreditDashboard,
  generateCreditStatementPayload,
  postAtomicCreditPurchase,
} from '../../services/retailerCreditService.js';
import {
  evaluateAndRecognizeOrderCommission,
  reverseOrderCommissionForEvent,
} from '../../services/commissions.js';
import {
  createRetailerOnboardingRouter,
  resolveRetailerShopAccess,
  shopkeeperErpRoutes,
} from './shopkeeperErp.routes.js';
import { emitRetailerDashboardEvent } from '../../services/retailerDashboardService.js';
import { extractExpandedListingFields } from '../../services/productListingHelper.js';

const router = Router();

const uploadShopDoc = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

async function getMyApprovedShop(userId: unknown) {
  const ctx = await resolveRetailerShopAccess(userId as never);
  return ctx.shop;
}

// Module 1 & 2 Onboarding, Drafts, Metadata, and Status routes
router.use('/', createRetailerOnboardingRouter());

// Register a new retail shop (available to any authenticated user; creates pending approval)
router.post(
  '/register',
  authenticate,
  validate(
    z.object({
      name: z.string().min(2).max(120),
      businessName: z.string().max(150).optional(),
      businessType: z.string().max(80).optional(),
      businessRegistrationNumber: z.string().max(80).optional(),
      gstin: z.string().max(20).optional(),
      panNumber: z.string().max(20).optional(),
      ownerEmail: z.string().email().optional().or(z.literal('')),
      ownerResidentialAddress: z.string().max(300).optional(),
      shopType: z.string().max(80).optional(),
      areaName: z.string().max(120).optional(),
      district: z.string().max(80).optional(),
      description: z.string().default(''),
      mobile: z.string().regex(/^[6-9]\d{9}$/),
      address: z.string().min(5),
      pincode: z.string().regex(/^\d{6}$/),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1),
      city: z.string().default('Bhopal'),
      state: z.string().default('Madhya Pradesh'),
      country: z.string().default('India'),
      minOrderPaise: z.number().int().min(0).default(9900),
      creditEnabled: z.boolean().default(true),
      isDraft: z.boolean().optional().default(false),
      bankDetails: z
        .object({
          accountHolderName: z.string().optional(),
          accountNumber: z.string().optional(),
          ifscCode: z.string().optional(),
          bankName: z.string().optional(),
          upiId: z.string().optional(),
        })
        .optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await Shop.findOne({ ownerId: req.user!._id });
    if (existing) throw new AppError(409, 'You already have a registered shop', 'SHOP_EXISTS');

    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const initialApproval = req.body.isDraft ? 'draft' : 'pending';
    const bankInput = req.body.bankDetails;
    const bankDetails = bankInput
      ? {
          accountHolderName: bankInput.accountHolderName,
          accountNumberEncrypted: bankInput.accountNumber ? encryptSensitive(bankInput.accountNumber) : undefined,
          accountNumberMasked: bankInput.accountNumber
            ? bankInput.accountNumber.replace(/.(?=.{4})/g, '*')
            : undefined,
          ifscCode: bankInput.ifscCode?.toUpperCase(),
          bankName: bankInput.bankName,
          upiId: bankInput.upiId,
        }
      : undefined;

    const shop = await Shop.create({
      ownerId: req.user!._id,
      slug,
      ...req.body,
      ownerEmail: req.body.ownerEmail || undefined,
      bankDetails,
      approvalStatus: initialApproval,
      accountStatus: 'inactive',
      verificationStatus: 'pending',
      approvalHistory: [
        {
          action: req.body.isDraft ? 'DRAFT_SAVED' : 'APPLICATION_SUBMITTED',
          newStatus: initialApproval,
          decision: initialApproval,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
          notes: 'Retailer application submitted',
          timestamp: new Date(),
        },
      ],
    });
    shop.retailerCode = `RET-${String(shop._id).slice(-6).toUpperCase()}`;
    await shop.save();

    if (!req.user!.roles.includes('retail_shopkeeper')) {
      req.user!.roles.push('retail_shopkeeper');
      await req.user!.save();
    }
    await UserRole.findOneAndUpdate(
      { userId: req.user!._id, role: 'retail_shopkeeper' },
      { userId: req.user!._id, role: 'retail_shopkeeper', approvalStatus: initialApproval },
      { upsert: true, new: true }
    );

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.user!.activeRole,
      action: 'SHOP_REGISTERED',
      resourceType: 'Shop',
      resourceId: String(shop._id),
      req,
    });

    return ok(res, shop, 'Shop registration submitted for Super Admin approval', 201);
  })
);

router.get(
  '/registration-status',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await Shop.findOne({ ownerId: req.user!._id }).lean();
    if (!shop) throw new AppError(404, 'No retailer application found', 'SHOP_NOT_FOUND');
    return ok(res, shop);
  })
);

router.post(
  '/documents',
  authenticate,
  uploadShopDoc.single('file'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await Shop.findOne({ ownerId: req.user!._id });
    if (!shop) throw new AppError(404, 'Shop registration not found', 'SHOP_NOT_FOUND');

    const docType = String(req.body.docType || 'identity_proof');
    const name = String(req.body.name || req.file?.originalname || `${docType}.pdf`);
    let savedUrl = String(req.body.url || '');
    let fileKey: string | undefined;
    let publicId: string | undefined;
    let storageType: 'cloudinary' | 'local_private' = 'local_private';
    let mimeType = req.file?.mimetype || String(req.body.mimeType || 'application/pdf');
    let sizeBytes = req.file?.size || 0;

    if (req.file) {
      const saved = await savePrivateKycDocument({
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        mimetype: req.file.mimetype,
        folder: `retailers/${String(shop._id)}`,
      });
      savedUrl = saved.url;
      fileKey = saved.fileKey;
      publicId = saved.publicId;
      storageType = saved.storageType;
    }

    if (!savedUrl && !fileKey) {
      throw new AppError(400, 'Provide a valid document file or private reference', 'VALIDATION_ERROR');
    }

    shop.documents = shop.documents || [];
    const existingIdx = shop.documents.findIndex((d) => d.docType === docType);
    if (existingIdx >= 0) {
      const prev = shop.documents[existingIdx];
      prev.previousVersions = prev.previousVersions || [];
      prev.previousVersions.push({
        url: prev.url,
        fileKey: prev.fileKey,
        uploadedAt: prev.uploadedAt,
        status: prev.status,
      });
      prev.url = savedUrl;
      prev.fileKey = fileKey;
      prev.publicId = publicId;
      prev.storageType = storageType;
      prev.name = name;
      prev.mimeType = mimeType;
      prev.sizeBytes = sizeBytes;
      prev.status = 'submitted';
      prev.version = (prev.version || 1) + 1;
      prev.uploadedAt = new Date();
    } else {
      shop.documents.push({
        docId: generateRef('DOC'),
        docType,
        name,
        url: savedUrl,
        fileKey,
        publicId,
        storageType,
        mimeType,
        sizeBytes,
        status: 'submitted',
        version: 1,
        uploadedAt: new Date(),
      });
    }

    if (shop.approvalStatus === 'draft' || shop.approvalStatus === 'additional_docs_required') {
      shop.approvalStatus = 'submitted';
    }
    await shop.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.user!.activeRole,
      action: 'RETAILER_DOCUMENT_UPLOADED',
      resourceType: 'Shop',
      resourceId: String(shop._id),
      details: { docType, name },
      req,
    });

    return ok(res, shop.documents, 'Document uploaded securely', 201);
  })
);

// Customer-facing Khata summary & repayment endpoint
router.get(
  '/khata/my',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const accounts = await ShopkeeperCreditAccount.find({ customerId: req.user!._id })
      .populate('shopId', 'name slug mobile pincode')
      .lean();
    const txns = await ShopkeeperCreditTransaction.find({ customerId: req.user!._id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const totalOutstandingPaise = accounts.reduce((sum, a) => sum + a.outstandingPaise, 0);
    return ok(res, { accounts, transactions: txns, totalOutstandingPaise });
  })
);

router.post(
  '/khata/my/:accountId/repay',
  authenticate,
  validate(
    z.object({
      amountPaise: z.number().int().positive(),
      paymentMethod: z.enum(['upi', 'card', 'netbanking', 'cash']).default('upi'),
      paymentReference: z.string().min(3).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.accountId, customerId: req.user!._id });
    if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');
    if (req.body.amountPaise > acct.outstandingPaise) {
      throw new AppError(400, 'Repayment exceeds outstanding balance', 'OVERPAYMENT');
    }

    const before = acct.outstandingPaise;
    acct.outstandingPaise -= req.body.amountPaise;
    await acct.save();

    const txnRef = generateRef('KHT-RPY');
    const txn = await ShopkeeperCreditTransaction.create({
      transactionRef: txnRef,
      accountId: acct._id,
      shopId: acct.shopId,
      customerId: acct.customerId,
      type: 'repayment',
      amountPaise: req.body.amountPaise,
      balanceBeforePaise: before,
      balanceAfterPaise: acct.outstandingPaise,
      paymentMethod: req.body.paymentMethod,
      paymentReference: req.body.paymentReference || generateRef('UPI'),
      notes: 'Customer Khata repayment',
      createdBy: req.user!._id,
    });

    await FinancialLedgerEntry.create({
      entryRef: generateRef('LDG'),
      domain: 'shopkeeper_credit',
      accountId: String(acct._id),
      debitPaise: 0,
      creditPaise: req.body.amountPaise,
      referenceType: 'ShopkeeperCreditTransaction',
      referenceId: txnRef,
      description: `Customer repayment ${txnRef}`,
    });

    return ok(res, { account: acct, transaction: txn }, 'Repayment recorded');
  })
);

// Protected Shopkeeper Dashboard Endpoints
router.use(authenticate, requireRole('retail_shopkeeper'));
router.use('/erp', shopkeeperErpRoutes);

router.get(
  '/shop',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    return ok(res, shop);
  })
);

const uploadShopMedia = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.mimetype)) {
      cb(new AppError(400, 'Only PNG, JPEG, WEBP, or GIF images are allowed', 'INVALID_FILE_TYPE'));
      return;
    }
    cb(null, true);
  },
});

router.post(
  '/shop/media',
  uploadShopMedia.single('file'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    if (!req.file) throw new AppError(400, 'Image file is required', 'FILE_REQUIRED');
    if (!fs.existsSync(CMS_MEDIA_STORAGE_DIR)) {
      fs.mkdirSync(CMS_MEDIA_STORAGE_DIR, { recursive: true });
    }
    const ext = path.extname(req.file.originalname || '').toLowerCase() || '.png';
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) ? ext : '.png';
    const key = `shop-${String(shop._id)}-${Date.now()}${safeExt}`;
    fs.writeFileSync(path.join(CMS_MEDIA_STORAGE_DIR, key), req.file.buffer);
    const url = `/api/cms/media/${key}`;
    return ok(res, { url, key }, 'Store image uploaded', 201);
  })
);

router.patch(
  '/shop',
  validate(
    z.object({
      name: z.string().min(2).max(120).optional(),
      description: z.string().max(1000).optional(),
      shopPhotoUrl: z.string().max(500).optional(),
      bannerImage: z.string().max(500).optional(),
      address: z.string().min(5).max(300).optional(),
      areaName: z.string().max(120).optional(),
      city: z.string().max(80).optional(),
      pincode: z.string().regex(/^\d{6}$/).optional(),
      isOpen: z.boolean().optional(),
      temporarilyClosed: z.boolean().optional(),
      closureReason: z.string().max(300).optional(),
      acceptingOrders: z.boolean().optional(),
      deliveryAvailable: z.boolean().optional(),
      pickupAvailable: z.boolean().optional(),
      discoveryVisible: z.boolean().optional(),
      showPublicContact: z.boolean().optional(),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1).optional(),
      estimatedDeliveryMins: z.number().int().min(5).max(240).optional(),
      minOrderPaise: z.number().int().min(0).optional(),
      deliveryFeePaise: z.number().int().min(0).optional(),
      freeDeliveryAbovePaise: z.number().int().min(0).optional(),
      creditEnabled: z.boolean().optional(),
      operatingHours: z.object({ open: z.string(), close: z.string() }).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    Object.assign(shop, req.body);
    if (req.body.temporarilyClosed === true && req.body.isOpen === undefined) {
      shop.isOpen = false;
    } else if (req.body.temporarilyClosed === false && req.body.isOpen === undefined) {
      shop.isOpen = true;
    }
    await shop.save();

    await publishDomainEvent({
      eventType: 'RETAILER_STORE_UPDATED',
      aggregateType: 'Shop',
      aggregateId: String(shop._id),
      payload: {
        shopId: String(shop._id),
        isOpen: shop.isOpen,
        temporarilyClosed: shop.temporarilyClosed,
        acceptingOrders: shop.acceptingOrders,
        deliveryFeePaise: shop.deliveryFeePaise,
        minOrderPaise: shop.minOrderPaise,
        serviceablePincodes: shop.serviceablePincodes,
      },
      targetRoles: ['customer', 'admin', 'super_admin', 'retail_shopkeeper'],
    });

    return ok(res, shop, 'Shop settings updated');
  })
);

// Products & Inventory
router.get(
  '/products',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const products = await Product.find({ sellerType: 'shop', sellerId: shop._id })
      .populate('categoryId', 'name slug')
      .sort({ createdAt: -1 })
      .lean();
    const inventories = await Inventory.find({ sellerId: shop._id }).lean();
    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const enriched = products.map((p) => ({
      ...p,
      inventory: invMap.get(String(p._id)) || null,
    }));
    return ok(res, enriched);
  })
);

// Search approved Master Catalogue items + check adoption by this shop
router.get(
  '/master-catalogue',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const search = req.query.search ? String(req.query.search).trim() : '';
    const categoryId = req.query.categoryId ? String(req.query.categoryId) : '';
    const filter: Record<string, unknown> = {
      isActive: true,
      status: { $in: ['active', 'approved'] },
      visibility: { $in: ['public', 'b2c_only'] },
    };
    if (categoryId) filter.categoryId = categoryId;
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { brand: rx }, { sku: rx }, { barcode: rx }];
    }
    const [masterItems, adopted] = await Promise.all([
      MasterProduct.find(filter)
        .populate('categoryId', 'name slug')
        .populate('subcategoryId', 'name slug')
        .sort({ createdAt: -1 })
        .limit(80)
        .lean(),
      Product.find({ sellerType: 'shop', sellerId: shop._id, masterProductId: { $ne: null } })
        .select('masterProductId')
        .lean(),
    ]);
    const adoptedSet = new Set(adopted.map((p) => String(p.masterProductId)));
    return ok(
      res,
      masterItems.map((m) => ({
        ...m,
        alreadyListed: adoptedSet.has(String(m._id)),
      }))
    );
  })
);

// Submit & view seller missing product approval requests
router.get(
  '/product-requests',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const items = await ProductApprovalRequest.find({ sellerType: 'shop', sellerId: shop._id })
      .populate('categoryId', 'name')
      .populate('masterProductId', 'name sku status')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/product-requests',
  validate(
    z.object({
      name: z.string().min(2),
      nameHi: z.string().optional(),
      sku: z.string().min(2),
      barcode: z.string().optional(),
      description: z.string().default(''),
      categoryId: z.string(),
      subcategoryId: z.string().optional(),
      brand: z.string().min(1),
      unit: z.enum(['piece', 'kg', 'g', 'mg', 'l', 'ml', 'pack', 'box', 'carton', 'bag', 'dozen', 'bottle', 'packet', 'quintal', 'metric_ton']).default('pack'),
      packSize: z.string().default('1 Pack'),
      packagingType: z.string().default('Pouch'),
      taxClass: z.string().default('GST 5%'),
      gstBps: z.number().int().min(0).max(2800).default(500),
      suggestedMrpPaise: z.number().int().positive(),
      sellerPricePaise: z.number().int().positive(),
      wholesalePricePaise: z.number().int().positive().optional(),
      initialStock: z.number().int().min(0).default(20),
      lowStockThreshold: z.number().int().min(0).default(5),
      moq: z.number().int().min(1).default(1),
      maxOrderQty: z.number().int().min(1).nullable().optional(),
      submitForApproval: z.boolean().default(true),
      attributes: z.record(z.string()).default({}),
      images: z.array(z.string()).default([]),
      variants: z.array(z.record(z.any())).optional(),
      listingMetadata: z.record(z.any()).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const normalizedSku = req.body.sku.trim().toUpperCase();
    const dupProd = await Product.findOne({ sellerType: 'shop', sellerId: shop._id, sku: normalizedSku }).lean();
    if (dupProd) {
      throw new AppError(409, `SKU ${normalizedSku} already exists in your store catalogue`, 'DUPLICATE_SKU');
    }

    const isSubmit = req.body.submitForApproval !== false;
    const rawMeta = (req.body.listingMetadata && typeof req.body.listingMetadata === 'object' ? req.body.listingMetadata : {}) as Record<string, any>;
    const normalizedVariants = ((req.body.variants as Array<Record<string, any>>) || []).map((v, idx) => ({
      ...v,
      variantId: v.variantId || `VAR-${idx + 1}`,
      sku: String(v.sku || `${normalizedSku}-V${idx + 1}`).trim().toUpperCase(),
      label: v.label || v.packSize || req.body.packSize,
      unit: v.unit || req.body.unit,
      packSize: v.packSize || req.body.packSize,
      mrpPaise: v.mrpPaise ?? req.body.suggestedMrpPaise,
      sellingPricePaise: v.sellingPricePaise ?? req.body.sellerPricePaise,
      wholesalePricePaise: v.wholesalePricePaise ?? v.sellingPricePaise ?? req.body.wholesalePricePaise ?? req.body.sellerPricePaise,
      stockQty: v.stockQty ?? req.body.initialStock ?? 0,
      status: v.status === 'inactive' ? 'inactive' : 'active',
    }));

    const doc = await ProductApprovalRequest.create({
      requestNumber: generateRef('PRQ'),
      requestedBy: req.user!._id,
      requesterRole: 'retail_shopkeeper',
      sellerType: 'shop',
      sellerId: shop._id,
      sellerName: shop.name,
      ...req.body,
      sku: normalizedSku,
      variants: normalizedVariants,
      status: isSubmit ? 'pending' : 'draft',
      history: [
        {
          action: isSubmit ? 'SUBMITTED' : 'SAVED_DRAFT',
          notes: isSubmit ? 'New product request submitted by retailer' : 'New product draft saved by retailer',
          actorId: req.user!._id,
          timestamp: new Date(),
        },
      ],
    });

    const expanded = extractExpandedListingFields(rawMeta);
    const mediaSlots = Array.isArray(expanded.mediaSlots) ? expanded.mediaSlots : [];
    const primarySlotUrl =
      mediaSlots.find((m: { isPrimary?: boolean }) => m.isPrimary)?.url || mediaSlots[0]?.url || req.body.images?.[0];
    if (expanded.mediaSlots) delete expanded.mediaSlots;

    const prod = await Product.create({
      ...expanded,
      sellerType: 'shop',
      sellerId: shop._id,
      categoryId: req.body.categoryId,
      subcategoryId: req.body.subcategoryId || rawMeta.subcategoryId || undefined,
      name: req.body.name.trim(),
      nameI18n: { en: req.body.name.trim(), hi: req.body.nameHi?.trim() || '' },
      slug: `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}-${Date.now().toString(36)}`,
      description: req.body.description || rawMeta.description || '',
      brand: req.body.brand.trim(),
      sku: normalizedSku,
      barcode: req.body.barcode?.trim() || undefined,
      images: req.body.images || [],
      retailerImages: mediaSlots,
      primaryImageUrl: primarySlotUrl,
      unit: req.body.unit,
      packSize: req.body.packSize,
      packagingType: req.body.packagingType || rawMeta.packagingType || 'Pouch',
      hsnCode: rawMeta.hsnCode || undefined,
      taxClass: req.body.taxClass,
      gstBps: req.body.gstBps,
      attributes: req.body.attributes || {},
      variants: normalizedVariants,
      mrpPaise: req.body.suggestedMrpPaise,
      sellingPricePaise: req.body.sellerPricePaise,
      wholesalePricePaise: req.body.wholesalePricePaise ?? req.body.sellerPricePaise,
      moq: req.body.moq || 1,
      maxOrderQty: req.body.maxOrderQty ?? null,
      hasExpiry: Boolean(rawMeta.hasExpiry || rawMeta.expiryDate),
      manufacturingDate: rawMeta.manufacturingDate ? new Date(rawMeta.manufacturingDate) : undefined,
      expiryDate: rawMeta.expiryDate ? new Date(rawMeta.expiryDate) : undefined,
      shelfLifeDays: rawMeta.shelfLifeDays ? Number(rawMeta.shelfLifeDays) : undefined,
      batchNo: rawMeta.batchNo || undefined,
      approvalStatus: isSubmit ? 'pending_approval' : 'draft',
      approvalRequestId: doc._id,
      submittedAt: isSubmit ? new Date() : undefined,
      status: isSubmit ? 'pending_approval' : 'draft',
      isActive: false,
      isAvailableForOrder: rawMeta.isAvailableForOrder !== false,
      moderationStatus: 'pending',
    });

    const initialStock = Math.max(0, Number(req.body.initialStock || 0));
    const invDoc = await Inventory.create({
      sellerType: 'shop',
      sellerId: shop._id,
      productId: prod._id,
      totalStock: initialStock,
      reservedStock: 0,
      availableStock: initialStock,
      lowStockThreshold: Math.max(0, Number(req.body.lowStockThreshold ?? rawMeta.lowStockThreshold ?? 5)),
      batches: initialStock > 0 ? [{ batchNo: rawMeta.batchNo || generateRef('INIT'), qty: initialStock }] : [],
    });

    if (initialStock > 0) {
      await StockMovement.create({
        inventoryId: invDoc._id,
        sellerId: shop._id,
        productId: prod._id,
        type: 'stock_in',
        deltaQty: initialStock,
        previousStock: 0,
        updatedStock: initialStock,
        unit: prod.unit,
        referenceType: 'Product',
        referenceId: String(prod._id),
        notes: 'Opening stock recorded on new product creation',
        createdBy: req.user!._id,
        approvedByName: req.user!.fullName,
      });
    }

    await publishDomainEvent({
      eventType: 'retailer-product:added',
      aggregateType: 'Product',
      aggregateId: String(prod._id),
      targetRoles: ['super_admin', 'admin', 'retail_shopkeeper'],
      targetUserIds: [String(req.user!._id), String(shop.ownerId)],
      payload: {
        shopId: String(shop._id),
        productId: String(prod._id),
        approvalRequestId: String(doc._id),
        sku: normalizedSku,
        status: prod.status,
      },
    });
    await emitRetailerDashboardEvent({
      shopId: shop._id,
      ownerId: shop.ownerId,
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Product',
      aggregateId: String(prod._id),
      payload: { kind: 'retailer-product:added', requestNumber: doc.requestNumber },
    });

    return ok(
      res,
      { ...doc.toObject(), productId: prod._id, product: prod },
      isSubmit ? 'Product added & submitted for Admin approval' : 'Product saved as draft in your store',
      201
    );
  })
);

router.post(
  '/products',
  validate(
    z.object({
      masterProductId: z.string().optional(),
      categoryId: z.string().optional(),
      name: z.string().min(2).optional(),
      description: z.string().default(''),
      brand: z.string().min(1).optional(),
      sku: z.string().min(2).optional(),
      barcode: z.string().optional(),
      images: z.array(z.string()).default([]),
      unit: z.enum(['piece', 'kg', 'g', 'mg', 'l', 'ml', 'pack', 'box', 'carton', 'bag', 'dozen', 'bottle', 'packet', 'quintal', 'metric_ton']).default('pack'),
      packSize: z.string().default('1 Pack'),
      packagingType: z.string().optional(),
      mrpPaise: z.number().int().positive().optional(),
      sellingPricePaise: z.number().int().positive(),
      gstBps: z.number().int().min(0).max(2800).default(500),
      initialStock: z.number().int().min(0).default(20),
      lowStockThreshold: z.number().int().min(0).default(5),
      expiryDate: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const master = req.body.masterProductId
      ? await MasterProduct.findOne({
          _id: req.body.masterProductId,
          isActive: true,
          status: { $in: ['active', 'approved'] },
        }).lean()
      : null;
    if (req.body.masterProductId && !master) {
      throw new AppError(404, 'Approved Master Product not found', 'MASTER_PRODUCT_NOT_FOUND');
    }
    if (master) {
      const dupAdopt = await Product.findOne({ sellerType: 'shop', sellerId: shop._id, masterProductId: master._id }).lean();
      if (dupAdopt) throw new AppError(409, 'This master product is already in your store catalogue', 'ALREADY_LISTED');
    }

    const catId = req.body.categoryId || (master ? String(master.categoryId) : '');
    const cat = catId ? await Category.findById(catId) : null;
    if (!cat) throw new AppError(404, 'Category not found', 'CATEGORY_NOT_FOUND');

    const finalName = req.body.name?.trim() || master?.name;
    const finalBrand = req.body.brand?.trim() || master?.brand;
    const finalSku = req.body.sku?.trim() || (master ? `${master.sku}-${String(shop._id).slice(-4).toUpperCase()}` : '');
    if (!finalName || !finalBrand || !finalSku) {
      throw new AppError(400, 'Product name, brand, and SKU (or masterProductId) are required', 'VALIDATION_ERROR');
    }

    const slug = `${finalName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const product = await Product.create({
      masterProductId: master?._id,
      sellerType: 'shop',
      sellerId: shop._id,
      categoryId: cat._id,
      subcategoryId: master?.subcategoryId,
      subcategory: master?.subcategory,
      name: finalName,
      nameI18n: master?.nameI18n,
      description: req.body.description || master?.description || '',
      brand: finalBrand,
      sku: finalSku,
      barcode: req.body.barcode || master?.barcode,
      images: req.body.images?.length ? req.body.images : master?.images || [],
      unit: master?.unit || req.body.unit,
      packSize: master?.packSize || req.body.packSize,
      packagingType: req.body.packagingType || master?.packagingType,
      taxClass: master?.taxClass,
      attributes: master?.attributes || {},
      gstBps: master?.gstBps ?? req.body.gstBps,
      mrpPaise: req.body.mrpPaise ?? master?.suggestedMrpPaise ?? req.body.sellingPricePaise,
      sellingPricePaise: req.body.sellingPricePaise,
      slug,
      expiryDate: req.body.expiryDate ? new Date(req.body.expiryDate) : undefined,
      isActive: true,
      moderationStatus: 'approved',
    });

    const inv = await Inventory.create({
      sellerType: 'shop',
      sellerId: shop._id,
      productId: product._id,
      totalStock: req.body.initialStock,
      reservedStock: 0,
      availableStock: req.body.initialStock,
      lowStockThreshold: req.body.lowStockThreshold,
      batches:
        req.body.initialStock > 0
          ? [{ batchNo: `BATCH-${Date.now().toString(36).toUpperCase()}`, qty: req.body.initialStock, expiryDate: product.expiryDate }]
          : [],
    });

    return ok(res, { product, inventory: inv }, 'Product added', 201);
  })
);

router.patch(
  '/products/:id',
  validate(
    z.object({
      name: z.string().optional(),
      mrpPaise: z.number().int().positive().optional(),
      sellingPricePaise: z.number().int().positive().optional(),
      isActive: z.boolean().optional(),
      gstBps: z.number().int().min(0).max(2800).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const product = await Product.findOneAndUpdate(
      { _id: req.params.id, sellerId: shop._id },
      req.body,
      { new: true }
    );
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    if (req.body.sellingPricePaise !== undefined || req.body.mrpPaise !== undefined || req.body.isActive !== undefined) {
      await publishDomainEvent({
        eventType: 'PRODUCT_PRICE_UPDATED',
        aggregateType: 'Product',
        aggregateId: String(product._id),
        payload: {
          productId: String(product._id),
          shopId: String(shop._id),
          sellingPricePaise: product.sellingPricePaise,
          mrpPaise: product.mrpPaise,
          isActive: product.isActive,
        },
        targetRoles: ['customer', 'admin', 'super_admin', 'retail_shopkeeper'],
      });
    }
    return ok(res, product, 'Product updated');
  })
);

router.get(
  '/inventory/alerts',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const all = await Inventory.find({ sellerId: shop._id }).populate('productId', 'name sku packSize').lean();
    const lowStock = all.filter((i) => i.availableStock <= i.lowStockThreshold);
    const soonExpiring = all.filter((i) =>
      i.batches.some((b) => b.expiryDate && new Date(b.expiryDate).getTime() < Date.now() + 30 * 86400000)
    );
    return ok(res, { lowStock, soonExpiring, totalItems: all.length });
  })
);

router.post(
  '/inventory/adjust',
  validate(
    z.object({
      productId: z.string(),
      type: z.enum(['stock_in', 'stock_out', 'damaged', 'adjustment']),
      qty: z.number().int().positive(),
      batchNo: z.string().optional(),
      expiryDate: z.string().optional(),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const inv = await Inventory.findOne({ sellerId: shop._id, productId: req.body.productId });
    if (!inv) throw new AppError(404, 'Inventory record not found', 'NOT_FOUND');

    let delta = req.body.qty;
    if (req.body.type === 'stock_in') {
      inv.totalStock += req.body.qty;
      inv.availableStock += req.body.qty;
      inv.batches.push({
        batchNo: req.body.batchNo || `BATCH-${Date.now().toString(36).toUpperCase()}`,
        qty: req.body.qty,
        expiryDate: req.body.expiryDate ? new Date(req.body.expiryDate) : undefined,
        receivedAt: new Date(),
      });
    } else if (req.body.type === 'damaged') {
      if (inv.availableStock < req.body.qty) throw new AppError(409, 'Insufficient available stock', 'INSUFFICIENT_STOCK');
      inv.availableStock -= req.body.qty;
      inv.totalStock -= req.body.qty;
      inv.damagedStock += req.body.qty;
      delta = -req.body.qty;
    } else {
      if (inv.availableStock < req.body.qty) throw new AppError(409, 'Insufficient available stock', 'INSUFFICIENT_STOCK');
      inv.availableStock -= req.body.qty;
      inv.totalStock -= req.body.qty;
      delta = -req.body.qty;
    }
    await inv.save();

    await StockMovement.create({
      inventoryId: inv._id,
      sellerId: shop._id,
      productId: inv.productId,
      type: req.body.type,
      deltaQty: delta,
      notes: req.body.notes,
      createdBy: req.user!._id,
    });

    await emitRetailerDashboardEvent({
      shopId: shop._id,
      ownerId: shop.ownerId,
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Inventory',
      aggregateId: String(inv._id),
      payload: { shopId: String(shop._id), productId: String(inv.productId), availableStock: inv.availableStock, type: req.body.type },
    });
    await publishDomainEvent({
      eventType: 'inventory:stock-updated',
      aggregateType: 'Inventory',
      aggregateId: String(inv._id),
      payload: { shopId: String(shop._id), productId: String(inv.productId), availableStock: inv.availableStock },
      targetRoles: ['super_admin', 'admin', 'customer', 'retail_shopkeeper'],
    });

    return ok(res, inv, 'Inventory updated');
  })
);

// Orders
router.get(
  '/orders',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const filter: Record<string, unknown> = { sellerType: 'shop', sellerId: shop._id };
    if (req.query.status) filter.status = req.query.status;
    const orders = await Order.find(filter)
      .populate('buyerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return ok(res, orders);
  })
);

router.patch(
  '/orders/:id/status',
  validate(
    z.object({
      status: z.enum([
        'accepted',
        'rejected',
        'confirmed',
        'processing',
        'packed',
        'ready_for_pickup',
        'dispatched',
        'out_for_delivery',
        'delivered',
      ]),
      note: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const order = await Order.findOne({ _id: req.params.id, sellerId: shop._id });
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');

    const nextStatus = req.body.status;
    const prevStatus = order.status;
    if (prevStatus === nextStatus) {
      throw new AppError(400, `Order is already in "${nextStatus}" status`, 'DUPLICATE_STATUS_TRANSITION');
    }
    const allowedNext = SHOPKEEPER_ORDER_TRANSITIONS[prevStatus] || [];
    if (!allowedNext.includes(nextStatus)) {
      throw new AppError(400, `Invalid order transition from "${prevStatus}" to "${nextStatus}"`, 'INVALID_TRANSITION');
    }

    if (nextStatus === 'rejected') {
      if (prevStatus !== 'pending') {
        throw new AppError(400, 'Only pending orders can be rejected', 'INVALID_TRANSITION');
      }
      if (!order.cancellation?.stockRestored) {
        for (const item of order.items) {
          await releaseInventoryAtomic({
            sellerId: shop._id,
            productId: item.productId,
            variantId: item.variantId,
            qty: item.quantity,
            orderId: order._id,
            actorId: req.user!._id,
            actorName: req.user!.fullName,
            referenceType: 'OrderRejection',
            referenceId: order.orderNumber,
          });
        }
        await emitRetailerInventoryEvents({
          shopId: shop._id,
          eventTypes: ['inventory:stock-updated', 'inventory:history-updated'],
          payload: { orderNumber: order.orderNumber, action: 'rejected' },
          includeCustomers: true,
        });
      }
      order.rejectionReason = req.body.note || 'Rejected by shopkeeper';
    } else if (nextStatus === 'delivered' && prevStatus !== 'delivered') {
      for (const item of order.items) {
        await commitReservedStockAtomic({
          sellerId: shop._id,
          productId: item.productId,
          variantId: item.variantId,
          qty: item.quantity,
          orderId: order._id,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
          referenceType: 'OrderDelivered',
          referenceId: order.orderNumber,
        });
      }
      await emitRetailerInventoryEvents({
        shopId: shop._id,
        eventTypes: ['inventory:stock-out', 'inventory:stock-updated', 'inventory:history-updated'],
        payload: { orderNumber: order.orderNumber, action: 'delivered' },
        includeCustomers: true,
      });
      if (order.paymentMode === 'cash') {
        order.paymentStatus = 'paid';
      }
      await Delivery.updateOne(
        { orderId: order._id },
        {
          status: 'delivered',
          $push: { timeline: { status: 'delivered', timestamp: new Date(), note: req.body.note || 'Delivered by retailer' } },
        }
      );
    } else if (nextStatus === 'dispatched' || nextStatus === 'out_for_delivery') {
      await Delivery.updateOne(
        { orderId: order._id },
        {
          status: nextStatus === 'dispatched' ? 'picked_up' : 'in_transit',
          $push: {
            timeline: {
              status: nextStatus === 'dispatched' ? 'picked_up' : 'in_transit',
              timestamp: new Date(),
              note: req.body.note || `Marked ${nextStatus.replace(/_/g, ' ')} by retailer`,
            },
          },
        }
      );
    }

    order.status = nextStatus;
    order.statusHistory.push({
      previousStatus: prevStatus,
      status: nextStatus,
      timestamp: new Date(),
      updatedBy: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: 'retail_shopkeeper',
      note: req.body.note,
    });
    await order.save();

    const histStep = order.statusHistory.length;
    await notificationService.dispatch({
      userId: order.buyerId,
      event: `ORDER_${nextStatus.toUpperCase()}`,
      title: `Order ${order.orderNumber} is ${nextStatus.replace(/_/g, ' ')}`,
      message: req.body.note || `Your order status changed from ${prevStatus.replace(/_/g, ' ')} to ${nextStatus.replace(/_/g, ' ')}.`,
      dedupeKey: `ord_status_${order._id}_${nextStatus}_${histStep}`,
      metadata: { orderId: String(order._id), orderNumber: order.orderNumber, status: nextStatus },
    });

    const evtMap: Record<
      string,
      'ORDER_CONFIRMED' | 'ORDER_ACCEPTED' | 'ORDER_REJECTED' | 'ORDER_PROCESSING' | 'ORDER_PACKED' | 'ORDER_DISPATCHED' | 'ORDER_DELIVERED'
    > = {
      confirmed: 'ORDER_CONFIRMED',
      accepted: 'ORDER_ACCEPTED',
      rejected: 'ORDER_REJECTED',
      processing: 'ORDER_PROCESSING',
      packed: 'ORDER_PACKED',
      ready_for_pickup: 'ORDER_PACKED',
      dispatched: 'ORDER_DISPATCHED',
      out_for_delivery: 'ORDER_DISPATCHED',
      delivered: 'ORDER_DELIVERED',
    };
    const domainEvt = evtMap[nextStatus] || 'order:status_updated';
    await publishDomainEvent({
      eventType: domainEvt,
      aggregateType: 'Order',
      aggregateId: String(order._id),
      payload: { orderId: String(order._id), orderNumber: order.orderNumber, previousStatus: prevStatus, status: nextStatus },
      targetRoles: ['super_admin', 'operations_manager'],
      targetUserIds: [String(order.buyerId), String(shop.ownerId)],
    });
    await publishDomainEvent({
      eventType: 'order:status_updated',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      payload: { orderId: String(order._id), orderNumber: order.orderNumber, previousStatus: prevStatus, status: nextStatus },
      targetRoles: ['super_admin', 'operations_manager'],
      targetUserIds: [String(order.buyerId), String(shop.ownerId)],
    });
    if (nextStatus === 'rejected') {
      await reverseOrderCommissionForEvent({
        orderId: order._id,
        triggerEvent: 'order_cancelled',
        reason: req.body.note || 'Rejected by shopkeeper',
        idempotencyKey: `rev_cancel_${String(order._id)}`,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
    } else if (['accepted', 'dispatched', 'out_for_delivery', 'delivered'].includes(nextStatus)) {
      await evaluateAndRecognizeOrderCommission({
        orderId: order._id,
        eventType:
          nextStatus === 'delivered'
            ? 'order_delivered'
            : nextStatus === 'accepted'
              ? 'order_accepted'
              : 'order_dispatched',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });
    }

    return ok(res, order, 'Order status updated');
  })
);

// POS Billing (with offline sync idempotency)
router.get(
  '/pos/bills',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const bills = await PosBill.find({ shopId: shop._id }).sort({ createdAt: -1 }).limit(100);
    return ok(res, bills);
  })
);

router.post(
  '/pos/bills',
  validate(
    z.object({
      customerMobile: z.string().regex(/^[6-9]\d{9}$/).optional().or(z.literal('')),
      customerName: z.string().optional(),
      items: z
        .array(
          z.object({
            productId: z.string(),
            quantity: z.number().int().min(1),
          })
        )
        .min(1),
      discountPaise: z.number().int().min(0).default(0),
      paymentMode: z.enum(['cash', 'upi', 'online', 'shopkeeper_credit']),
      syncStatus: z.enum(['synced', 'offline_queued']).default('synced'),
      clientGeneratedId: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    if (req.body.clientGeneratedId) {
      const existingBill = await PosBill.findOne({ clientGeneratedId: req.body.clientGeneratedId });
      if (existingBill) return ok(res, existingBill, 'POS bill already synced');
    }

    let subtotalPaise = 0;
    let taxPaise = 0;
    const lines = [];
    const billNumber = generateRef('POS');

    for (const item of req.body.items) {
      const prod = await Product.findOne({ _id: item.productId, sellerId: shop._id });
      if (!prod) throw new AppError(404, 'POS product not found', 'NOT_FOUND');

      await consumeRetailerPosStock({
        shopId: shop._id,
        productId: prod._id,
        qty: item.quantity,
        billNumber,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });

      const base = prod.sellingPricePaise * item.quantity;
      const tax = calculateGstPaise(base, prod.gstBps);
      subtotalPaise += base;
      taxPaise += tax;
      lines.push({
        productId: prod._id,
        name: prod.name,
        barcode: prod.barcode,
        quantity: item.quantity,
        unitPricePaise: prod.sellingPricePaise,
        gstBps: prod.gstBps,
        taxPaise: tax,
        lineTotalPaise: base + tax,
      });
    }

    const discountPaise = Math.min(req.body.discountPaise, subtotalPaise);
    const totalPaise = subtotalPaise - discountPaise + taxPaise;

    let customerId = undefined;
    if (req.body.customerMobile) {
      const customer = await User.findOne({ mobile: req.body.customerMobile });
      customerId = customer?._id;
    }

    if (req.body.paymentMode === 'shopkeeper_credit') {
      if (!customerId) {
        throw new AppError(400, 'Registered customer mobile required for Khata credit billing', 'CUSTOMER_REQUIRED');
      }
      const acct = await ShopkeeperCreditAccount.findOne({ shopId: shop._id, customerId });
      if (!acct || acct.status !== 'active' || !acct.isCustomerVerified) {
        throw new AppError(403, 'Customer is not approved for Khata credit at this shop', 'CREDIT_NOT_APPROVED');
      }
      if (acct.outstandingPaise + totalPaise > acct.creditLimitPaise) {
        throw new AppError(400, 'POS bill exceeds customer Khata credit limit', 'CREDIT_LIMIT_EXCEEDED');
      }
      const before = acct.outstandingPaise;
      acct.outstandingPaise += totalPaise;
      acct.nextDueDate = new Date(Date.now() + acct.durationDays * 86400000);
      await acct.save();

      const txnRef = generateRef('KHT-POS');
      await ShopkeeperCreditTransaction.create({
        transactionRef: txnRef,
        accountId: acct._id,
        shopId: shop._id,
        customerId,
        type: 'credit_sale',
        amountPaise: totalPaise,
        balanceBeforePaise: before,
        balanceAfterPaise: acct.outstandingPaise,
        dueDate: acct.nextDueDate,
        notes: `POS credit bill ${billNumber}`,
        createdBy: req.user!._id,
      });
    }

    const bill = await PosBill.create({
      billNumber,
      shopId: shop._id,
      cashierId: req.user!._id,
      customerId,
      customerName: req.body.customerName || 'Walk-in Customer',
      customerMobile: req.body.customerMobile || undefined,
      items: lines,
      subtotalPaise,
      discountPaise,
      taxPaise,
      totalPaise,
      paymentMode: req.body.paymentMode,
      syncStatus: 'synced',
      clientGeneratedId: req.body.clientGeneratedId,
    });

    await emitRetailerDashboardEvent({
      shopId: shop._id,
      ownerId: shop.ownerId,
      eventType: 'ORDER_CREATED',
      aggregateType: 'PosBill',
      aggregateId: String(bill._id),
      payload: { billNumber: bill.billNumber, totalPaise: bill.totalPaise, paymentMode: bill.paymentMode, isPos: true },
    });

    return ok(res, bill, 'POS bill generated and synced', 201);
  })
);

// Digital Khata & Shopkeeper Credit Management
router.get(
  '/khata/accounts',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const dashboard = await buildRetailerCreditDashboard(shop._id);
    return ok(res, dashboard);
  })
);

router.post(
  '/khata/accounts',
  validate(
    z.object({
      customerMobile: z.string().regex(/^[6-9]\d{9}$/),
      creditLimitPaise: z.number().int().positive(),
      durationDays: z.union([z.literal(7), z.literal(15), z.literal(30)]).default(15),
      dueDateRule: z.enum(['fixed_tenure', 'days_after_purchase', 'fixed_calendar_day']).optional(),
      fixedCalendarDay: z.number().int().min(1).max(28).optional(),
      repaymentTerms: z.string().max(400).optional(),
      conditions: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const customer = await User.findOne({ mobile: req.body.customerMobile });
    if (!customer) throw new AppError(404, 'Customer with this mobile is not registered yet', 'CUSTOMER_NOT_FOUND');

    const acct = await ShopkeeperCreditAccount.findOneAndUpdate(
      { shopId: shop._id, customerId: customer._id },
      {
        shopId: shop._id,
        customerId: customer._id,
        creditLimitPaise: req.body.creditLimitPaise,
        durationDays: req.body.durationDays,
        dueDateRule: req.body.dueDateRule || shop.creditDueDateRule || 'days_after_purchase',
        fixedCalendarDay: req.body.fixedCalendarDay,
        repaymentTerms: req.body.repaymentTerms || `${req.body.durationDays}-day interest-free Khata credit`,
        conditions: req.body.conditions,
        status: 'active',
        facilityStatus: 'active',
        isCustomerVerified: true,
        approvedBy: req.user!._id,
        approvedAt: new Date(),
        activatedAt: new Date(),
      },
      { upsert: true, new: true }
    );

    await Promise.all([
      notificationAdapter.notify({
        userId: customer._id,
        event: 'KHATA_CREDIT_APPROVED',
        title: `Credit Approved by ${shop.name}`,
        message: `Your Digital Khata limit of ₹${(req.body.creditLimitPaise / 100).toFixed(2)} (${req.body.durationDays} days) is active.`,
      }),
      publishDomainEvent({
        eventType: 'credit:facility_activated',
        aggregateType: 'ShopkeeperCreditAccount',
        aggregateId: String(acct._id),
        targetUserIds: [String(customer._id), String(shop.ownerId)],
        payload: { accountId: String(acct._id), shopId: String(shop._id), creditLimitPaise: acct.creditLimitPaise },
      }),
    ]);

    return ok(res, acct, 'Shopkeeper Khata account configured', 201);
  })
);

router.post(
  '/khata/requests/:requestId/decide',
  validate(
    z.object({
      decision: z.enum(['approve', 'reject', 'request_info']),
      approvedLimitPaise: z.number().int().min(10000).optional(),
      durationDays: z.union([z.literal(7), z.literal(15), z.literal(30)]).optional(),
      dueDateRule: z.enum(['fixed_tenure', 'days_after_purchase', 'fixed_calendar_day']).optional(),
      fixedCalendarDay: z.number().int().min(1).max(28).optional(),
      repaymentTerms: z.string().max(400).optional(),
      conditions: z.string().max(400).optional(),
      rejectionReason: z.string().max(400).optional(),
      notes: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const reqDoc = await ShopkeeperCreditRequest.findOne({ _id: req.params.requestId, shopId: shop._id });
    if (!reqDoc) throw new AppError(404, 'Credit request not found', 'NOT_FOUND');

    const { decision } = req.body;
    if (decision === 'reject' && (!req.body.rejectionReason || req.body.rejectionReason.trim().length < 3)) {
      throw new AppError(400, 'Rejection reason is required', 'REJECTION_REASON_REQUIRED');
    }
    if (decision === 'request_info' && (!req.body.notes || req.body.notes.trim().length < 3)) {
      throw new AppError(400, 'Information request note is required', 'INFO_NOTES_REQUIRED');
    }

    const now = new Date();
    if (decision === 'approve') {
      const finalLimit = req.body.approvedLimitPaise ?? reqDoc.requestedLimitPaise;
      const finalDays = req.body.durationDays ?? reqDoc.preferredTenureDays;
      reqDoc.status = 'approved';
      reqDoc.approvedLimitPaise = finalLimit;
      reqDoc.approvedTenureDays = finalDays;
      reqDoc.retailerResponseNotes = req.body.notes || 'Approved by retailer';
      reqDoc.decidedBy = req.user!._id;
      reqDoc.decidedAt = now;
      reqDoc.auditHistory.push({
        action: 'APPROVED',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        actorRole: req.user!.activeRole,
        notes: `Approved ₹${(finalLimit / 100).toFixed(0)} for ${finalDays} days`,
        timestamp: now,
      });
      await reqDoc.save();

      const acct = await ShopkeeperCreditAccount.findOneAndUpdate(
        { shopId: shop._id, customerId: reqDoc.customerId },
        {
          $set: {
            creditLimitPaise: finalLimit,
            durationDays: finalDays,
            dueDateRule: req.body.dueDateRule || shop.creditDueDateRule || 'days_after_purchase',
            fixedCalendarDay: req.body.fixedCalendarDay,
            repaymentTerms: req.body.repaymentTerms || `${finalDays}-day interest-free Khata credit`,
            conditions: req.body.conditions,
            status: 'active',
            facilityStatus: 'active',
            isCustomerVerified: true,
            approvedBy: req.user!._id,
            approvedAt: now,
            activatedAt: now,
          },
        },
        { upsert: true, new: true }
      );

      await Promise.all([
        notificationAdapter.notify({
          userId: reqDoc.customerId,
          event: 'KHATA_CREDIT_APPROVED',
          title: `Digital Khata Approved by ${shop.name}`,
          message: `Your credit limit of ₹${(finalLimit / 100).toFixed(2)} (${finalDays} days) is now active.`,
          metadata: { accountId: acct._id, requestId: reqDoc._id },
        }),
        publishDomainEvent({
          eventType: 'credit:request_approved',
          aggregateType: 'ShopkeeperCreditRequest',
          aggregateId: String(reqDoc._id),
          targetUserIds: [String(reqDoc.customerId), String(shop.ownerId)],
          targetRoles: ['admin', 'super_admin'],
          payload: { requestId: String(reqDoc._id), accountId: String(acct._id), approvedLimitPaise: finalLimit },
        }),
        publishDomainEvent({
          eventType: 'credit:facility_activated',
          aggregateType: 'ShopkeeperCreditAccount',
          aggregateId: String(acct._id),
          targetUserIds: [String(reqDoc.customerId), String(shop.ownerId)],
          payload: { accountId: String(acct._id), creditLimitPaise: finalLimit },
        }),
      ]);

      return ok(res, { request: reqDoc, account: acct }, 'Customer credit request approved & facility activated');
    }

    if (decision === 'reject') {
      reqDoc.status = 'rejected';
      reqDoc.rejectionReason = req.body.rejectionReason;
      reqDoc.retailerResponseNotes = req.body.notes || req.body.rejectionReason;
      reqDoc.decidedBy = req.user!._id;
      reqDoc.decidedAt = now;
      reqDoc.auditHistory.push({
        action: 'REJECTED',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        actorRole: req.user!.activeRole,
        notes: req.body.rejectionReason,
        timestamp: now,
      });
      await reqDoc.save();

      await ShopkeeperCreditAccount.updateOne(
        { shopId: shop._id, customerId: reqDoc.customerId },
        {
          $set: {
            facilityStatus: 'rejected',
            isCustomerVerified: false,
            rejectedAt: now,
            rejectionReason: req.body.rejectionReason,
          },
        }
      );

      await Promise.all([
        notificationAdapter.notify({
          userId: reqDoc.customerId,
          event: 'KHATA_CREDIT_REJECTED',
          title: `Credit Request Declined by ${shop.name}`,
          message: `Reason: ${req.body.rejectionReason}`,
          metadata: { requestId: reqDoc._id },
        }),
        publishDomainEvent({
          eventType: 'credit:request_rejected',
          aggregateType: 'ShopkeeperCreditRequest',
          aggregateId: String(reqDoc._id),
          targetUserIds: [String(reqDoc.customerId), String(shop.ownerId)],
          payload: { requestId: String(reqDoc._id), rejectionReason: req.body.rejectionReason },
        }),
      ]);

      return ok(res, { request: reqDoc }, 'Customer credit request rejected');
    }

    // request_info
    reqDoc.status = 'more_info_required';
    reqDoc.retailerResponseNotes = req.body.notes;
    reqDoc.auditHistory.push({
      action: 'REQUESTED_MORE_INFO',
      actorId: req.user!._id,
      actorName: req.user!.fullName,
      actorRole: req.user!.activeRole,
      notes: req.body.notes,
      timestamp: now,
    });
    await reqDoc.save();
    await ShopkeeperCreditAccount.updateOne(
      { shopId: shop._id, customerId: reqDoc.customerId },
      { $set: { facilityStatus: 'under_review' } }
    );

    await Promise.all([
      notificationAdapter.notify({
        userId: reqDoc.customerId,
        event: 'KHATA_INFO_REQUESTED',
        title: `More Info Needed from ${shop.name}`,
        message: req.body.notes || 'Please submit additional details for your Khata request.',
        metadata: { requestId: reqDoc._id },
      }),
      publishDomainEvent({
        eventType: 'credit:request_updated',
        aggregateType: 'ShopkeeperCreditRequest',
        aggregateId: String(reqDoc._id),
        targetUserIds: [String(reqDoc.customerId), String(shop.ownerId)],
        payload: { requestId: String(reqDoc._id), status: 'more_info_required', notes: req.body.notes },
      }),
    ]);

    return ok(res, { request: reqDoc }, 'Additional information requested from customer');
  })
);

router.patch(
  '/khata/accounts/:id/status',
  validate(
    z.object({
      status: z.enum(['active', 'blocked']),
      creditLimitPaise: z.number().int().min(0).optional(),
      reason: z.string().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const patch: Record<string, unknown> = {
      status: req.body.status,
      facilityStatus: req.body.status === 'blocked' ? 'suspended' : 'active',
    };
    if (req.body.status === 'blocked') {
      patch.suspendedAt = new Date();
      patch.suspensionReason = req.body.reason || 'Suspended by retailer';
    } else {
      patch.suspendedAt = null;
      patch.suspensionReason = null;
      patch.isCustomerVerified = true;
    }
    if (req.body.creditLimitPaise !== undefined) patch.creditLimitPaise = req.body.creditLimitPaise;

    const acct = await ShopkeeperCreditAccount.findOneAndUpdate(
      { _id: req.params.id, shopId: shop._id },
      { $set: patch },
      { new: true }
    );
    if (!acct) throw new AppError(404, 'Khata account not found', 'NOT_FOUND');

    await Promise.all([
      notificationAdapter.notify({
        userId: acct.customerId,
        event: req.body.status === 'blocked' ? 'KHATA_SUSPENDED' : 'KHATA_REACTIVATED',
        title: `Khata Facility ${req.body.status === 'blocked' ? 'Suspended' : 'Reactivated'}`,
        message: `${shop.name} ${req.body.status === 'blocked' ? 'suspended' : 'reactivated'} your Digital Khata facility.${req.body.reason ? ` (${req.body.reason})` : ''}`,
      }),
      publishDomainEvent({
        eventType: req.body.status === 'blocked' ? 'credit:facility_suspended' : 'credit:facility_activated',
        aggregateType: 'ShopkeeperCreditAccount',
        aggregateId: String(acct._id),
        targetUserIds: [String(acct.customerId), String(shop.ownerId)],
        payload: { accountId: String(acct._id), status: acct.status, creditLimitPaise: acct.creditLimitPaise },
      }),
    ]);

    return ok(res, acct, `Credit account marked ${req.body.status}`);
  })
);

router.patch(
  '/khata/accounts/:id/terms',
  validate(
    z.object({
      creditLimitPaise: z.number().int().min(0).optional(),
      durationDays: z.union([z.literal(7), z.literal(15), z.literal(30)]).optional(),
      dueDateRule: z.enum(['fixed_tenure', 'days_after_purchase', 'fixed_calendar_day']).optional(),
      fixedCalendarDay: z.number().int().min(1).max(28).optional(),
      repaymentTerms: z.string().max(400).optional(),
      conditions: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.id, shopId: shop._id });
    if (!acct) throw new AppError(404, 'Khata account not found', 'NOT_FOUND');

    if (req.body.creditLimitPaise !== undefined) acct.creditLimitPaise = req.body.creditLimitPaise;
    if (req.body.durationDays !== undefined) acct.durationDays = req.body.durationDays;
    if (req.body.dueDateRule !== undefined) acct.dueDateRule = req.body.dueDateRule;
    if (req.body.fixedCalendarDay !== undefined) acct.fixedCalendarDay = req.body.fixedCalendarDay;
    if (req.body.repaymentTerms !== undefined) acct.repaymentTerms = req.body.repaymentTerms;
    if (req.body.conditions !== undefined) acct.conditions = req.body.conditions;
    await acct.save();

    await Promise.all([
      notificationAdapter.notify({
        userId: acct.customerId,
        event: 'CREDIT_LIMIT_UPDATED',
        title: `Khata Credit Terms Updated (${shop.name})`,
        message: `Limit: ₹${(acct.creditLimitPaise / 100).toFixed(0)} • Tenure: ${acct.durationDays} days`,
      }),
      publishDomainEvent({
        eventType: 'credit:limit_updated',
        aggregateType: 'ShopkeeperCreditAccount',
        aggregateId: String(acct._id),
        targetUserIds: [String(acct.customerId), String(shop.ownerId)],
        payload: { accountId: String(acct._id), creditLimitPaise: acct.creditLimitPaise, durationDays: acct.durationDays },
      }),
    ]);

    return ok(res, acct, 'Credit facility terms updated');
  })
);

router.post(
  '/khata/accounts/:id/credit-sale',
  validate(z.object({ amountPaise: z.number().int().positive(), notes: z.string().default('Manual Khata entry') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const existingAcct = await ShopkeeperCreditAccount.findOne({ _id: req.params.id, shopId: shop._id });
    if (!existingAcct) throw new AppError(404, 'Khata account not found', 'NOT_FOUND');

    const posted = await postAtomicCreditPurchase({
      shop,
      customerId: existingAcct.customerId,
      orderNumber: generateRef('MNL'),
      totalPaise: req.body.amountPaise,
      actorId: req.user!._id,
      actorRole: req.user!.activeRole,
    });
    if (req.body.notes && posted.transaction?._id) {
      await ShopkeeperCreditTransaction.updateOne(
        { _id: posted.transaction._id },
        { $set: { notes: req.body.notes } }
      );
    }
    return ok(res, { account: posted.account, transaction: posted.transaction }, 'Khata credit entry recorded', 201);
  })
);

router.post(
  '/khata/accounts/:id/repay',
  validate(
    z.object({
      amountPaise: z.number().int().positive(),
      paymentMethod: z.enum(['cash', 'upi', 'online']).default('cash'),
      paymentReference: z.string().optional(),
      notes: z.string().default('Shopkeeper recorded repayment'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.id, shopId: shop._id });
    if (!acct) throw new AppError(404, 'Khata account not found', 'NOT_FOUND');

    const result = await applyVerifiedCreditRepayment({
      accountId: acct._id,
      amountPaise: req.body.amountPaise,
      paymentMethod: req.body.paymentMethod,
      paymentReference: req.body.paymentReference || generateRef('PAYREF'),
      actorId: req.user!._id,
      actorRole: 'retail_shopkeeper',
      notes: req.body.notes,
    });

    return ok(res, { account: result.account, transaction: result.transaction }, 'Repayment recorded');
  })
);

router.post(
  '/khata/repayments/:txnRef/confirm',
  validate(z.object({ action: z.enum(['confirm', 'reject']).default('confirm'), notes: z.string().max(300).optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const pendingTxn = await ShopkeeperCreditTransaction.findOne({
      transactionRef: req.params.txnRef,
      shopId: shop._id,
    });
    if (!pendingTxn) throw new AppError(404, 'Pending repayment transaction not found', 'NOT_FOUND');
    if (pendingTxn.verificationStatus !== 'pending_verification') {
      throw new AppError(409, `Transaction is already ${pendingTxn.verificationStatus}`, 'ALREADY_PROCESSED');
    }

    if (req.body.action === 'reject') {
      pendingTxn.verificationStatus = 'rejected';
      pendingTxn.verifiedBy = req.user!._id;
      pendingTxn.verifiedAt = new Date();
      pendingTxn.notes = req.body.notes || 'Cash receipt not confirmed by retailer';
      await pendingTxn.save();

      await notificationAdapter.notify({
        userId: pendingTxn.customerId,
        event: 'CREDIT_REPAY_FAILED',
        title: `Cash Repayment Declined (${pendingTxn.transactionRef})`,
        message: pendingTxn.notes || 'Cash receipt not confirmed by retailer',
      });
      await publishDomainEvent({
        eventType: 'credit:repayment_failed',
        aggregateType: 'ShopkeeperCreditAccount',
        aggregateId: String(pendingTxn.accountId),
        targetUserIds: [String(pendingTxn.customerId)],
        payload: { txnRef: pendingTxn.transactionRef, reason: pendingTxn.notes },
      });
      return ok(res, { transaction: pendingTxn }, 'Pending repayment declined');
    }

    pendingTxn.verificationStatus = 'verified';
    pendingTxn.verifiedBy = req.user!._id;
    pendingTxn.verifiedAt = new Date();
    await pendingTxn.save();

    const result = await applyVerifiedCreditRepayment({
      accountId: pendingTxn.accountId,
      amountPaise: pendingTxn.amountPaise,
      paymentMethod: pendingTxn.paymentMethod || 'cash',
      paymentReference: `${pendingTxn.transactionRef}-CONF`,
      actorId: req.user!._id,
      actorRole: 'retail_shopkeeper',
      notes: req.body.notes || `Retailer confirmed in-person cash repayment (${pendingTxn.transactionRef})`,
      idempotencyKey: `confirm_${pendingTxn.transactionRef}`,
    });

    return ok(res, { account: result.account, transaction: result.transaction }, 'In-person repayment confirmed');
  })
);

router.patch(
  '/khata/settings',
  validate(
    z.object({
      creditEnabled: z.boolean().optional(),
      creditPolicyText: z.string().max(600).optional(),
      creditMaxLimitPaise: z.number().int().min(10000).max(50000000).optional(),
      creditMinOrderPaise: z.number().int().min(0).optional(),
      creditMaxOrderPaise: z.number().int().min(0).optional(),
      creditDefaultTenureDays: z.union([z.literal(7), z.literal(15), z.literal(30)]).optional(),
      creditDueDateRule: z.enum(['fixed_tenure', 'days_after_purchase', 'fixed_calendar_day']).optional(),
      creditAllowPartialRepayment: z.boolean().optional(),
      creditAllowCashRepayment: z.boolean().optional(),
      creditRequireDocs: z.boolean().optional(),
      creditBlockWhenOverdue: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    Object.assign(shop, req.body);
    await shop.save();
    return ok(res, shop, 'Retailer customer credit settings updated');
  })
);

router.get(
  '/khata/accounts/:id/statement',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.id, shopId: shop._id }).select('_id').lean();
    if (!acct) throw new AppError(404, 'Account not found', 'NOT_FOUND');

    const from = req.query.from ? new Date(String(req.query.from)) : undefined;
    const to = req.query.to ? new Date(String(req.query.to)) : undefined;
    const payload = await generateCreditStatementPayload({ accountId: acct._id, from, to });

    if (req.query.export === 'csv') {
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const headers = ['Transaction ID', 'Date', 'Type', 'Order #', 'Debit (INR)', 'Credit (INR)', 'Balance Before (INR)', 'Balance After (INR)', 'Status', 'Notes'];
      const rows = payload.entries.map((e) => {
        const isDebit = e.type === 'credit_sale' || e.type === 'fee';
        return [
          e.transactionRef,
          new Date((e as { createdAt?: Date }).createdAt || Date.now()).toISOString(),
          e.type,
          e.orderNumber || '-',
          isDebit ? (e.amountPaise / 100).toFixed(2) : '0.00',
          !isDebit ? (e.amountPaise / 100).toFixed(2) : '0.00',
          (e.balanceBeforePaise / 100).toFixed(2),
          (e.balanceAfterPaise / 100).toFixed(2),
          e.verificationStatus || 'verified',
          e.notes || '',
        ];
      });
      const csv = `\uFEFF${[headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n')}`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="retailer-khata-${acct._id}.csv"`);
      return res.status(200).send(csv);
    }

    return ok(res, payload);
  })
);

router.post(
  '/khata/transactions/:txnRef/reverse',
  validate(z.object({ reason: z.string().min(3) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const orig = await ShopkeeperCreditTransaction.findOne({ transactionRef: req.params.txnRef, shopId: shop._id });
    if (!orig) throw new AppError(404, 'Original transaction not found', 'NOT_FOUND');
    if (orig.type === 'reversal') throw new AppError(400, 'Cannot reverse a reversal entry', 'INVALID_REVERSAL');

    const alreadyReversed = await ShopkeeperCreditTransaction.findOne({ reversedTransactionRef: orig.transactionRef });
    if (alreadyReversed) throw new AppError(409, 'Transaction already reversed', 'ALREADY_REVERSED');

    const acct = await ShopkeeperCreditAccount.findById(orig.accountId);
    if (!acct) throw new AppError(404, 'Account not found');

    const before = acct.outstandingPaise;
    if (orig.type === 'credit_sale') {
      acct.outstandingPaise = Math.max(0, acct.outstandingPaise - orig.amountPaise);
    } else {
      acct.outstandingPaise += orig.amountPaise;
    }
    await acct.save();

    const revRef = generateRef('KHT-REV');
    const revTxn = await ShopkeeperCreditTransaction.create({
      transactionRef: revRef,
      accountId: acct._id,
      shopId: shop._id,
      customerId: acct.customerId,
      type: 'reversal',
      amountPaise: orig.amountPaise,
      balanceBeforePaise: before,
      balanceAfterPaise: acct.outstandingPaise,
      reversedTransactionRef: orig.transactionRef,
      notes: `Reversal of ${orig.transactionRef}: ${req.body.reason}`,
      createdBy: req.user!._id,
    });

    return ok(res, { account: acct, reversal: revTxn }, 'Reversal recorded as separate immutable entry');
  })
);

router.get(
  '/khata/accounts/:id/ledger',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.id, shopId: shop._id }).populate(
      'customerId',
      'fullName mobile'
    );
    if (!acct) throw new AppError(404, 'Account not found', 'NOT_FOUND');
    const entries = await ShopkeeperCreditTransaction.find({ accountId: acct._id }).sort({ createdAt: -1 });
    return ok(res, { account: acct, entries });
  })
);

router.post(
  '/khata/accounts/:id/remind',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.id, shopId: shop._id });
    if (!acct) throw new AppError(404, 'Account not found', 'NOT_FOUND');
    acct.lastReminderAt = new Date();
    await acct.save();
    await notificationAdapter.notify({
      userId: acct.customerId,
      event: 'CREDIT_DUE_REMINDER',
      title: `Payment Reminder from ${shop.name}`,
      message: `Your Khata outstanding balance is ₹${(acct.outstandingPaise / 100).toFixed(2)}. Please settle before due date.`,
      channels: ['in_app', 'sms'],
    });
    return ok(res, { remindedAt: acct.lastReminderAt }, 'Payment reminder dispatched');
  })
);

router.post(
  '/coupons',
  validate(
    z.object({
      code: z.string().min(3).max(20),
      title: z.string().min(3),
      discountType: z.enum(['percentage', 'flat']),
      discountValue: z.number().int().positive(),
      minOrderPaise: z.number().int().min(0).default(19900),
      validDays: z.number().int().min(1).max(365).default(30),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const coupon = await Coupon.create({
      ...req.body,
      code: req.body.code.toUpperCase(),
      scope: 'shop',
      sellerId: shop._id,
      validFrom: new Date(),
      validUntil: new Date(Date.now() + req.body.validDays * 86400000),
    });
    return ok(res, coupon, 'Shop coupon created', 201);
  })
);

router.post(
  '/staff',
  validate(z.object({ mobile: z.string().regex(/^[6-9]\d{9}$/) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const staffUser = await User.findOne({ mobile: req.body.mobile });
    if (!staffUser) throw new AppError(404, 'User with mobile not found', 'NOT_FOUND');
    if (!shop.staffIds.some((id) => String(id) === String(staffUser._id))) {
      shop.staffIds.push(staffUser._id);
      await shop.save();
    }
    return ok(res, { staffCount: shop.staffIds.length }, 'Staff added to shop');
  })
);

router.get(
  '/reports',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const [orders, posBills, khataAccounts] = await Promise.all([
      Order.find({ sellerId: shop._id, status: { $nin: ['cancelled', 'rejected'] } }).lean(),
      PosBill.find({ shopId: shop._id }).lean(),
      ShopkeeperCreditAccount.find({ shopId: shop._id }).lean(),
    ]);
    const onlineSalesPaise = orders.reduce((s, o) => s + o.totalPaise, 0);
    const posSalesPaise = posBills.reduce((s, b) => s + b.totalPaise, 0);
    const khataOutstandingPaise = khataAccounts.reduce((s, a) => s + a.outstandingPaise, 0);
    return ok(res, {
      onlineOrdersCount: orders.length,
      onlineSalesPaise,
      posBillsCount: posBills.length,
      posSalesPaise,
      totalSalesPaise: onlineSalesPaise + posSalesPaise,
      khataOutstandingPaise,
      creditCustomersCount: khataAccounts.length,
    });
  })
);

router.get(
  '/agreements',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const [assigned, templates] = await Promise.all([
      SignedAgreement.find({ partyType: 'shop', partyId: shop._id })
        .populate('templateId', 'code title titleHi body bodyHi agreementType version effectiveFrom expiresAt')
        .sort({ createdAt: -1 })
        .lean(),
      AgreementTemplate.find({ agreementType: { $in: ['retailer', 'platform', 'commission'] }, isActive: true }).lean(),
    ]);
    return ok(res, { assigned, templates });
  })
);

router.post(
  '/agreements/:signedId/accept',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const doc = await SignedAgreement.findOne({ _id: String(req.params.signedId), partyType: 'shop', partyId: shop._id });
    if (!doc) throw new AppError(404, 'Assigned agreement not found', 'NOT_FOUND');
    if (doc.status === 'signed') {
      return ok(res, doc, 'Agreement already accepted');
    }
    if (doc.status === 'expired' || doc.status === 'revoked') {
      throw new AppError(400, `Cannot accept an agreement with status ${doc.status}`, 'INVALID_AGREEMENT_STATUS');
    }

    doc.status = 'signed';
    doc.signedAt = new Date();
    doc.acceptedIp = req.ip;
    doc.acceptedByUserId = req.user!._id;
    doc.auditNotes = `Digitally accepted by ${req.user!.fullName} (User ${String(req.user!._id)})`;
    await doc.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.user!.activeRole,
      action: 'RETAILER_AGREEMENT_ACCEPTED',
      resourceType: 'SignedAgreement',
      resourceId: String(doc._id),
      details: { shopId: String(shop._id), templateVersion: doc.templateVersion, acceptedIp: req.ip },
      req,
    });

    await notificationService.dispatch({
      userId: shop.ownerId,
      event: 'AGREEMENT_ACCEPTED',
      title: 'Agreement Digitally Accepted',
      titleHi: 'अनुबंध डिजिटल रूप से स्वीकृत',
      message: `Agreement v${doc.templateVersion} accepted for ${shop.name}.`,
      messageHi: `${shop.name} के लिए अनुबंध v${doc.templateVersion} स्वीकार किया गया।`,
    });

    return ok(res, doc, 'Agreement accepted with digital evidence');
  })
);

router.get(
  '/payouts',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await getMyApprovedShop(req.user!._id);
    const settlements = await Settlement.find({ sellerType: 'shop', sellerId: shop._id }).sort({ createdAt: -1 }).lean();
    return ok(res, settlements);
  })
);

export default router;
