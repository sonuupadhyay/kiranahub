import fs from 'fs';
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import { z } from 'zod';
import { logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { Wholesaler } from '../../models/Business.js';
import { Category, Inventory, Product, QuantityPriceSlab } from '../../models/Catalog.js';
import { AgreementTemplate, SignedAgreement } from '../../models/EnterpriseGovernance.js';
import { Payment, Refund, Settlement, SupplierCreditAccount } from '../../models/Finance.js';
import { B2BReturn, Delivery, Order, PurchaseOrder, Quotation, RFQ } from '../../models/Orders.js';
import { AuditLog, Notification, SupportTicket } from '../../models/Platform.js';
import { LoginHistory } from '../../models/RbacManagement.js';
import { OTPRequest, RoleName, Session, User, UserRole } from '../../models/User.js';
import { WholesalerSecurityProfile } from '../../models/WholesalerErp.js';
import {
  authenticate,
  AuthenticatedRequest,
  recordAudit,
  requireRole,
  resolveAdminPermissions,
} from '../../middleware/auth.js';
import { apiLimiter, authLimiter, otpLimiter, validate } from '../../middleware/security.js';
import { resolvePrivateKycPath, savePrivateKycDocument } from '../../integrations/cloudinary.js';
import { otpAdapter } from '../../integrations/adapters.js';
import { notificationService } from '../../services/notifications.js';
import { publishDomainEvent } from '../../services/events.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { encryptSensitive, generateOtpCode, generateRef, sha256, signHmac, verifyHmac } from '../../utils/crypto.js';
import { createSessionTokens, verifyOtpOrThrow, verifyPasswordWithLockout } from '../auth/auth.routes.js';
import { resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';
import wholesalerErpCatalogRoutes from './wholesalerErpCatalog.routes.js';
import wholesalerErpOperationsRoutes from './wholesalerErpOperations.routes.js';
import wholesalerInventoryRoutes from './wholesalerInventory.routes.js';
import { executeStockInWorkflow } from '../../services/wholesaleInventoryEngine.js';
import wholesalerPricingRoutes from './wholesalerPricing.routes.js';
import wholesalerProductManagementRoutes from './wholesalerProductManagement.routes.js';
import wholesalerRetailerCrmRoutes from './wholesalerRetailerCrm.routes.js';
import wholesalerB2bOrdersRoutes from './wholesalerB2bOrders.routes.js';
import wholesalerCreditRoutes from './wholesalerCredit.routes.js';
import wholesalerInvoicesRoutes from './wholesalerInvoices.routes.js';
import wholesalerLogisticsRoutes from './wholesalerLogistics.routes.js';
import wholesalerFinanceRoutes from './wholesalerFinance.routes.js';
import wholesalerPromotionsRoutes from './wholesalerPromotions.routes.js';
import wholesalerReportsRoutes from './wholesalerReports.routes.js';
import wholesalerStaffWarehouseRoutes from './wholesalerStaffWarehouse.routes.js';
import wholesalerSettingsRoutes from './wholesalerSettings.routes.js';
import wholesalerSecurityRoutes from './wholesalerSecurity.routes.js';

const router = Router();

export const WHOLESALER_BUSINESS_TYPES = [
  'Grocery Wholesaler',
  'FMCG Distributor',
  'Rice Mill',
  'Flour Mill',
  'Oil Distributor',
  'Pulses Wholesaler',
  'Dry Fruits Wholesaler',
  'Packaged Food Distributor',
  'Beverage Distributor',
  'Dairy Supplier',
  'Restaurant Supply Vendor',
  'Other Wholesale Business',
] as const;

export const WHOLESALER_REGISTRATION_TYPES = [
  'Sole Proprietorship',
  'Partnership',
  'Limited Liability Partnership (LLP)',
  'Private Limited Company',
  'Public Limited Company',
  'Other Registered Business',
] as const;

export const WHOLESALER_CATEGORIES = [
  'Grocery',
  'Atta & Flour',
  'Rice',
  'Pulses',
  'Edible Oil',
  'FMCG',
  'Dairy',
  'Beverages',
  'Packaged Foods',
  'Dry Fruits',
  'Restaurant Supplies',
] as const;

const FOOD_WHOLESALE_TYPES = new Set<string>(
  WHOLESALER_BUSINESS_TYPES.filter((t) => t !== 'Other Wholesale Business')
);

const ALLOWED_DOC_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const uploadKyc = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_DOC_MIMES.has(file.mimetype)) {
      return cb(new AppError(400, 'Only JPG, JPEG, PNG, WEBP, or PDF files (max 5MB) are allowed', 'INVALID_FILE_TYPE'));
    }
    cb(null, true);
  },
});

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

export function createWholesalerDocPreviewToken(fileKey: string): string {
  return signHmac(`ws_kyc_file:${fileKey}`, env.JWT_ACCESS_SECRET);
}

export function attachWholesalerSignedDocUrls(documents: unknown) {
  if (!Array.isArray(documents)) return [];
  return documents.map((raw) => {
    const entry = (raw && typeof (raw as { toObject?: () => unknown }).toObject === 'function'
      ? (raw as { toObject: () => Record<string, unknown> }).toObject()
      : { ...(raw as Record<string, unknown>) }) as Record<string, unknown>;

    if (entry.fileKey) {
      const token = createWholesalerDocPreviewToken(String(entry.fileKey));
      entry.previewUrl =
        entry.storageType === 'cloudinary' && entry.url
          ? String(entry.url)
          : `/api/wholesalers/documents/file/${encodeURIComponent(String(entry.fileKey))}?token=${token}`;
    }
    return entry;
  });
}

function issueWholesalerResubmissionToken(wholesalerId: string, userId: string): string {
  return jwt.sign(
    { sub: userId, wholesalerId, purpose: 'ws_kyc_resubmit' },
    env.JWT_ACCESS_SECRET,
    { expiresIn: '24h' }
  );
}

function verifyWholesalerResubmissionToken(rawToken?: string): { sub: string; wholesalerId: string } | null {
  if (!rawToken) return null;
  try {
    const decoded = jwt.verify(rawToken, env.JWT_ACCESS_SECRET) as {
      sub: string;
      wholesalerId: string;
      purpose: string;
    };
    if (decoded.purpose !== 'ws_kyc_resubmit') return null;
    return { sub: decoded.sub, wholesalerId: decoded.wholesalerId };
  } catch {
    return null;
  }
}

async function resolveWholesalerOrResubmitActor(
  req: Request
): Promise<{ userId: string; wholesalerId?: string; isAdmin?: boolean }> {
  const kycHeader = req.headers['x-kyc-token'];
  const kycToken = typeof kycHeader === 'string' ? kycHeader : undefined;
  const decodedKyc = verifyWholesalerResubmissionToken(kycToken);
  if (decodedKyc) {
    return { userId: decodedKyc.sub, wholesalerId: decodedKyc.wholesalerId };
  }

  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7);
    try {
      const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as { sub: string };
      const user = await User.findById(decoded.sub);
      if (user && user.status === 'active') {
        const adminAccess = await resolveAdminPermissions(user);
        return {
          userId: String(user._id),
          isAdmin:
            adminAccess.permissions.includes('wholesalers.manage') ||
            adminAccess.permissions.includes('sellers.verify') ||
            user.roles.includes('super_admin'),
        };
      }
    } catch {
      // Fall through to error
    }
  }
  throw new AppError(401, 'Authentication or valid Wholesaler KYC verification token required', 'UNAUTHORIZED');
}

async function notifyAdminsWholesalerSubmission(
  wholesaler: InstanceType<typeof Wholesaler>,
  isResubmission = false
) {
  const admins = await User.find({
    roles: { $in: ['super_admin', 'admin', 'verification_officer'] },
    status: 'active',
  }).select('_id');

  const title = isResubmission
    ? `Wholesaler KYC Resubmitted: ${wholesaler.companyName}`
    : `New Wholesaler Registration: ${wholesaler.companyName}`;
  const message = `${wholesaler.companyName} (${wholesaler.wholesalerCode || 'Pending ID'}) · ${
    wholesaler.businessType || wholesaler.category
  } · ${wholesaler.city} (${wholesaler.pincode}) submitted KYC for verification.`;

  await Promise.all(
    admins.map((admin) =>
      notificationService.dispatch({
        userId: String(admin._id),
        event: isResubmission ? 'WHOLESALER_KYC_RESUBMITTED' : 'WHOLESALER_REGISTRATION_SUBMITTED',
        title,
        message,
        metadata: {
          wholesalerId: String(wholesaler._id),
          wholesalerCode: wholesaler.wholesalerCode,
          companyName: wholesaler.companyName,
          approvalStatus: wholesaler.approvalStatus,
        },
      })
    )
  );

  await publishDomainEvent({
    eventType: 'NOTIFICATION_DISPATCHED',
    aggregateType: 'Wholesaler',
    aggregateId: String(wholesaler._id),
    targetRoles: ['super_admin', 'admin', 'verification_officer'],
    payload: {
      kind: isResubmission ? 'WHOLESALER_KYC_RESUBMITTED' : 'WHOLESALER_REGISTRATION_SUBMITTED',
      wholesalerId: String(wholesaler._id),
      wholesalerCode: wholesaler.wholesalerCode,
      companyName: wholesaler.companyName,
      businessType: wholesaler.businessType || wholesaler.category,
      pincode: wholesaler.pincode,
      approvalStatus: wholesaler.approvalStatus,
    },
  });
}

function buildStatusPayload(
  wholesaler: InstanceType<typeof Wholesaler>,
  includeResubmitToken = false
) {
  const obj = typeof wholesaler.toObject === 'function' ? wholesaler.toObject() : wholesaler;
  return {
    wholesalerId: String(wholesaler._id),
    wholesalerCode: wholesaler.wholesalerCode,
    companyName: wholesaler.companyName,
    businessType: wholesaler.businessType || wholesaler.category,
    registrationType: wholesaler.registrationType,
    approvalStatus: wholesaler.approvalStatus,
    verificationNotes: wholesaler.verificationNotes,
    rejectionReason: wholesaler.rejectionReason,
    suspensionReason: wholesaler.suspensionReason,
    requestedDocuments: wholesaler.requestedDocuments || [],
    panNumber: wholesaler.panNumber,
    panStatus: wholesaler.panStatus || 'pending',
    gstin: wholesaler.gstin,
    fssaiNumber: wholesaler.fssaiNumber,
    fssaiExpiryDate: wholesaler.fssaiExpiryDate,
    submittedAt: wholesaler.submittedAt || obj.createdAt,
    verifiedAt: wholesaler.verifiedAt,
    documents: attachWholesalerSignedDocUrls(wholesaler.documents),
    resubmissionToken: includeResubmitToken
      ? issueWholesalerResubmissionToken(String(wholesaler._id), String(wholesaler.ownerId))
      : undefined,
  };
}

async function getApprovedWholesaler(userId: unknown) {
  const w = await Wholesaler.findOne({ $or: [{ ownerId: userId }, { staffIds: userId }] });
  if (!w) {
    throw new AppError(404, 'Wholesaler profile not found', 'WHOLESALER_NOT_FOUND');
  }
  if (w.approvalStatus !== 'approved') {
    throw new AppError(
      403,
      `Wholesaler account is ${w.approvalStatus.replace(/_/g, ' ')}. Complete verification to access supplier operations.`,
      'WHOLESALER_ACCOUNT_NOT_APPROVED',
      buildStatusPayload(w, true)
    );
  }
  return w;
}

const kycDocInputSchema = z.object({
  docType: z.enum([
    'panProof',
    'businessCertificate',
    'gstCertificate',
    'companyPhoto',
    'fssaiCertificate',
    'ownerPhoto',
    'ownerIdProof',
    'bankProof',
    'cancelledCheque',
  ]),
  name: z.string().min(1),
  url: z.string().min(1),
  fileKey: z.string().min(1),
  publicId: z.string().optional(),
  storageType: z.enum(['cloudinary', 'local_private']).default('local_private'),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().positive(),
});

// 1. Upload private Wholesaler KYC document
router.post(
  '/upload-kyc',
  apiLimiter,
  uploadKyc.single('file'),
  asyncHandler(async (req: Request, res: Response) => {
    const file = req.file;
    if (!file) throw new AppError(400, 'Please select a JPG, PNG, WEBP or PDF file', 'FILE_REQUIRED');

    const docType = String(req.body.docType || 'document').replace(/[^a-zA-Z0-9_-]/g, '');
    const saved = await savePrivateKycDocument({
      buffer: file.buffer,
      mimetype: file.mimetype,
      originalName: file.originalname,
      folder: `wholesalers/${docType}`,
    });
    const token = createWholesalerDocPreviewToken(saved.fileKey);
    const previewUrl =
      saved.storageType === 'cloudinary'
        ? saved.url
        : `/api/wholesalers/documents/file/${encodeURIComponent(saved.fileKey)}?token=${token}`;
    const docUrl =
      saved.storageType === 'cloudinary'
        ? saved.url
        : `/api/wholesalers/documents/file/${encodeURIComponent(saved.fileKey)}`;

    return ok(
      res,
      {
        ...saved,
        url: docUrl,
        docType,
        previewUrl,
      },
      'Wholesaler KYC document uploaded securely',
      201
    );
  })
);

// 1b. Verify saved draft KYC document references before restoration / submission
router.post(
  '/verify-kyc-refs',
  apiLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const rawDocs = Array.isArray(req.body?.documents) ? req.body.documents : [];
    const validDocTypes: string[] = [];
    const missingDocTypes: string[] = [];

    for (const raw of rawDocs) {
      if (!raw || typeof raw !== 'object') continue;
      const entry = raw as { docType?: unknown; fileKey?: unknown; storageType?: unknown; url?: unknown };
      const docType = String(entry.docType || '').trim();
      const fileKey = String(entry.fileKey || '').trim();
      const storageType = String(entry.storageType || 'local_private');
      if (!docType || !fileKey) continue;

      if (storageType === 'cloudinary') {
        if (typeof entry.url === 'string' && entry.url.startsWith('http')) {
          validDocTypes.push(docType);
        } else {
          missingDocTypes.push(docType);
        }
        continue;
      }

      try {
        const resolvedPath = resolvePrivateKycPath(fileKey);
        if (fs.existsSync(resolvedPath)) {
          validDocTypes.push(docType);
        } else {
          missingDocTypes.push(docType);
        }
      } catch {
        missingDocTypes.push(docType);
      }
    }

    return ok(res, { validDocTypes, missingDocTypes });
  })
);

// 2. Private KYC file access (HMAC token OR Wholesaler owner OR Admin)
router.get(
  '/documents/file/:fileKey',
  asyncHandler(async (req: Request, res: Response) => {
    const fileKey = String(req.params.fileKey || '');
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    let authorized = Boolean(token && verifyHmac(`ws_kyc_file:${fileKey}`, token, env.JWT_ACCESS_SECRET));

    if (!authorized) {
      try {
        const actor = await resolveWholesalerOrResubmitActor(req);
        if (actor.isAdmin) {
          authorized = true;
        } else {
          const w = await Wholesaler.findOne({ ownerId: actor.userId }).lean();
          if (w?.documents?.some((d) => d.fileKey === fileKey)) {
            authorized = true;
          }
        }
      } catch {
        authorized = false;
      }
    }

    if (!authorized) {
      throw new AppError(403, 'Unauthorized KYC document access', 'FORBIDDEN');
    }

    const resolvedPath = resolvePrivateKycPath(fileKey);
    if (!fs.existsSync(resolvedPath)) throw new AppError(404, 'Document file not found', 'NOT_FOUND');

    const ext = fileKey.slice(fileKey.lastIndexOf('.')).toLowerCase();
    const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return fs.createReadStream(resolvedPath).pipe(res);
  })
);

// 3. Dedicated 5-step Wholesaler Supplier Registration
const emptyToUndefined = (val: unknown) => {
  if (val === null || val === undefined) return undefined;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed.length === 0 ? undefined : trimmed;
  }
  return val;
};

const registerWholesalerSchema = z.object({
  // Step 1: Business Details
  companyName: z.string().trim().min(2, 'Company name must be at least 2 characters').max(160),
  businessType: z.enum(WHOLESALER_BUSINESS_TYPES),
  registrationType: z.enum(WHOLESALER_REGISTRATION_TYPES),
  panNumber: z.preprocess(emptyToUndefined, z.string().trim().toUpperCase().optional()),
  gstin: z.preprocess(emptyToUndefined, z.string().trim().toUpperCase().optional()),
  email: z.string().trim().email('Valid business email is required'),
  mobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian business mobile number'),
  password: z.string().min(6, 'Password must be at least 6 characters'),

  // Step 2: Address Details
  address: z.string().trim().min(5, 'Complete business address is required'),
  warehouseAddress: z.preprocess(emptyToUndefined, z.string().optional()),
  pincode: z.string().regex(/^\d{6}$/, 'Enter a valid 6-digit pincode'),
  district: z.string().trim().min(2, 'District is required'),
  city: z.string().trim().min(2, 'City is required'),
  state: z.string().trim().min(2, 'State is required'),
  country: z.preprocess(emptyToUndefined, z.string().trim().min(2).default('India')),

  // Step 3: Owner / Authorized Representative Details
  ownerName: z.string().trim().min(2, 'Owner / Representative full name is required'),
  ownerMobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit owner mobile number'),
  ownerEmail: z.preprocess(emptyToUndefined, z.string().email('Enter a valid owner email address').optional()),
  ownerPanNumber: z.preprocess(emptyToUndefined, z.string().trim().toUpperCase().optional()),
  ownerDesignation: z.preprocess(emptyToUndefined, z.string().trim().min(2).default('Owner / Proprietor')),
  ownerAddress: z.string().trim().min(5, 'Owner residential/contact address is required'),
  ownerPincode: z.string().regex(/^\d{6}$/, 'Enter a valid 6-digit owner pincode'),
  ownerDistrict: z.string().trim().min(2, 'Owner district is required'),
  ownerCity: z.string().trim().min(2, 'Owner city is required'),
  ownerState: z.string().trim().min(2, 'Owner state is required'),

  // Step 4: Documents & FSSAI Certifications
  fssaiNumber: z.preprocess(emptyToUndefined, z.string().trim().optional()),
  fssaiExpiryDate: z.preprocess(emptyToUndefined, z.string().optional()),
  documents: z.array(kycDocInputSchema).min(2, 'Upload required KYC and business certification documents'),

  // Step 5: Wholesale Profile & Submission
  wholesaleCategories: z.array(z.string().min(1)).min(1, 'Select at least one wholesale category'),
  productsSupplied: z.array(z.string().min(1)).default([]),
  brandsDistributed: z.array(z.string().min(1)).default([]),
  serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1, 'Specify at least one serviceable pincode'),
  deliveryAvailable: z.boolean().default(true),
  deliveryRadiusKm: z.number().min(1).max(2000).default(25),
  deliveryDays: z.array(z.string()).default(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']),
  warehouseLocations: z.array(z.string()).default([]),
  deliveryChargePaise: z.number().int().min(0).default(15000),
  freeDeliveryAbovePaise: z.number().int().min(0).default(1500000),
  dispatchTimeHours: z.number().int().min(1).max(720).default(24),
  minOrderPaise: z.number().int().min(10000).default(250000),
  operatingSince: z.number().int().min(1900).max(new Date().getFullYear()).optional(),
  description: z.string().trim().min(10, 'Provide a brief wholesale business description').max(1000),
  bankDetails: z
    .object({
      holderName: z.string().optional(),
      bankName: z.string().optional(),
      accountNumber: z.string().optional(),
      ifscCode: z.string().optional(),
      branchName: z.string().optional(),
    })
    .optional(),
  termsAccepted: z.literal(true, { errorMap: () => ({ message: 'Accept Terms & Conditions to register' }) }),
  privacyAccepted: z.literal(true, { errorMap: () => ({ message: 'Accept Privacy Policy to register' }) }),
  idempotencyKey: z.preprocess(emptyToUndefined, z.string().min(8).max(120).optional()),
  applicationId: z.preprocess(emptyToUndefined, z.string().optional()),
});

router.post(
  '/register',
  authLimiter,
  validate(registerWholesalerSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof registerWholesalerSchema>;

    // Normalize identifiers cleanly
    const normalizedCompanyName = body.companyName.trim().replace(/\s+/g, ' ').toLowerCase();
    const normalizedEmail = body.email.trim().toLowerCase();
    const normalizedPan = body.panNumber?.trim().toUpperCase() || undefined;
    const normalizedOwnerPan = body.ownerPanNumber?.trim().toUpperCase() || undefined;
    const effectivePan = normalizedPan || normalizedOwnerPan;
    const normalizedGstin = body.gstin?.trim().toUpperCase() || undefined;

    // Validate conditional tax/certification formats
    if (normalizedPan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(normalizedPan)) {
      throw new AppError(400, 'Invalid Business PAN format (e.g. ABCDE1234F)', 'INVALID_PAN', { field: 'panNumber' });
    }
    if (normalizedOwnerPan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(normalizedOwnerPan)) {
      throw new AppError(400, 'Invalid Owner PAN format (e.g. ABCDE1234F)', 'INVALID_OWNER_PAN', { field: 'ownerPanNumber' });
    }
    if (normalizedGstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(normalizedGstin)) {
      throw new AppError(400, 'Invalid 15-character GSTIN format', 'INVALID_GSTIN', { field: 'gstin' });
    }
    if (body.fssaiExpiryDate && Number.isNaN(new Date(body.fssaiExpiryDate).getTime())) {
      throw new AppError(400, 'Invalid FSSAI expiry date format', 'INVALID_FSSAI_EXPIRY', { field: 'fssaiExpiryDate' });
    }

    const companyEntityTypes = new Set([
      'Limited Liability Partnership (LLP)',
      'Private Limited Company',
      'Public Limited Company',
    ]);
    if (companyEntityTypes.has(body.registrationType) && !normalizedPan) {
      throw new AppError(400, `Business PAN Number is required for ${body.registrationType}`, 'BUSINESS_PAN_REQUIRED', {
        field: 'panNumber',
      });
    }
    if (!effectivePan) {
      throw new AppError(400, 'Provide either Business PAN Number or Owner PAN Number for KYC', 'PAN_REQUIRED', {
        field: 'panNumber',
      });
    }

    // Conditional FSSAI enforcement for food wholesalers
    const isFoodBusiness = FOOD_WHOLESALE_TYPES.has(body.businessType);
    const hasFssaiDoc = body.documents.some((d) => d.docType === 'fssaiCertificate');
    if (isFoodBusiness) {
      if (!body.fssaiNumber || !/^\d{14}$/.test(body.fssaiNumber)) {
        throw new AppError(
          400,
          'Valid 14-digit FSSAI Registration / License Number is required for food wholesale businesses',
          'FSSAI_REQUIRED',
          { field: 'fssaiNumber' }
        );
      }
      if (!hasFssaiDoc) {
        throw new AppError(400, 'FSSAI Certificate upload is required for food wholesale businesses', 'FSSAI_DOC_REQUIRED', {
          field: 'documents.fssaiCertificate',
        });
      }
    }

    const hasPanProof = body.documents.some((d) => d.docType === 'panProof');
    const hasBusinessCert = body.documents.some((d) => d.docType === 'businessCertificate');
    const hasCompanyPhoto = body.documents.some((d) => d.docType === 'companyPhoto');

    if (!hasPanProof) {
      throw new AppError(400, 'Business PAN Card / PAN Proof document is required', 'PAN_DOC_REQUIRED', {
        field: 'documents.panProof',
      });
    }
    if (!hasBusinessCert) {
      throw new AppError(400, 'Business Registration Certificate document is required', 'BUSINESS_CERT_REQUIRED', {
        field: 'documents.businessCertificate',
      });
    }
    if (!hasCompanyPhoto) {
      throw new AppError(400, 'Company / Business premise photograph is required', 'COMPANY_PHOTO_REQUIRED', {
        field: 'documents.companyPhoto',
      });
    }

    // Verify uploaded private storage references exist before saving registration
    for (const doc of body.documents) {
      if (doc.storageType === 'local_private') {
        const resolved = resolvePrivateKycPath(doc.fileKey);
        if (!fs.existsSync(resolved)) {
          throw new AppError(
            400,
            `Uploaded document "${doc.name}" (${doc.docType}) was not found or expired in storage. Please re-upload it.`,
            'INVALID_DOCUMENT_REFERENCE',
            { field: `documents.${doc.docType}` }
          );
        }
      }
    }

    // 1. Idempotency replay guard (prevents duplicate submissions on double-click or network retry)
    if (body.idempotencyKey) {
      const existingReplay = await Wholesaler.findOne({ registrationIdempotencyKey: body.idempotencyKey });
      if (existingReplay) {
        const ownerUser = await User.findById(existingReplay.ownerId);
        return ok(
          res,
          {
            ...buildStatusPayload(existingReplay, true),
            applicationId: String(existingReplay._id),
            status: 'PENDING_VERIFICATION',
            idempotentReplay: true,
            user: ownerUser
              ? {
                  id: String(ownerUser._id),
                  fullName: ownerUser.fullName,
                  mobile: ownerUser.mobile,
                  email: ownerUser.email,
                  activeRole: 'wholesaler',
                  roles: ownerUser.roles,
                }
              : undefined,
          },
          'Wholesale supplier registration submitted successfully and awaiting Admin verification.',
          200
        );
      }
    }

    // 2. Authorized application resume / rejected-application resubmission detection
    let resumeTarget: InstanceType<typeof Wholesaler> | null = null;
    const hasAuthOrToken =
      Boolean(req.headers['x-kyc-token']) ||
      Boolean(req.headers.authorization?.startsWith('Bearer '));
    if (hasAuthOrToken) {
      try {
        const actor = await resolveWholesalerOrResubmitActor(req);
        const candidate = await Wholesaler.findOne({
          $or: [{ ownerId: actor.userId }, ...(actor.wholesalerId ? [{ _id: actor.wholesalerId }] : [])],
        });
        if (
          candidate &&
          ['draft', 'pending', 'rejected', 'additional_docs_required'].includes(candidate.approvalStatus)
        ) {
          resumeTarget = candidate;
        }
      } catch {
        // Invalid/expired token is ignored here; only verified tokens exclude existing records
      }
    } else {
      // Allow legitimate owner of a REJECTED application to resubmit using matching mobile + verified password
      const rejCandidate = await Wholesaler.findOne({
        mobile: body.mobile,
        approvalStatus: 'rejected',
      }).sort({ updatedAt: -1 });
      if (rejCandidate) {
        const rejOwner = await User.findById(rejCandidate.ownerId).select('+passwordHash');
        if (rejOwner && rejOwner.passwordHash && (await bcrypt.compare(body.password, rejOwner.passwordHash))) {
          resumeTarget = rejCandidate;
        }
      }
    }

    const excludeWsId = resumeTarget?._id;
    const excludeUserId = resumeTarget?.ownerId;
    const activeWholesalerScope: Record<string, unknown> = {
      ...(excludeWsId ? { _id: { $ne: excludeWsId } } : {}),
      approvalStatus: { $ne: 'rejected' },
    };

    // 3. Single parallel duplicate business identity check (PIN code NEVER triggers duplicate error)
    const businessOrClauses: Record<string, unknown>[] = [
      { mobile: body.mobile },
      { email: normalizedEmail },
    ];
    if (normalizedGstin) businessOrClauses.push({ gstin: normalizedGstin });
    if (companyEntityTypes.has(body.registrationType) && normalizedPan) {
      businessOrClauses.push({ panNumber: normalizedPan });
    } else if (effectivePan) {
      businessOrClauses.push(
        { normalizedCompanyName, panNumber: effectivePan },
        { normalizedCompanyName, 'ownerDetails.panNumber': effectivePan }
      );
    }

    const [existingMobileUser, conflictingWholesalers] = await Promise.all([
      User.findOne({
        mobile: body.mobile,
        ...(excludeUserId ? { _id: { $ne: excludeUserId } } : {}),
      })
        .select('_id')
        .lean(),
      Wholesaler.find({
        ...activeWholesalerScope,
        $or: businessOrClauses,
      })
        .select('_id mobile email gstin panNumber normalizedCompanyName ownerDetails.panNumber')
        .limit(5)
        .lean(),
    ]);

    if (existingMobileUser || conflictingWholesalers.some((cw) => cw.mobile === body.mobile)) {
      throw new AppError(
        409,
        'An account with this business mobile number already exists. Sign in or check registration status.',
        'DUPLICATE_MOBILE',
        { field: 'mobile' }
      );
    }
    if (conflictingWholesalers.some((cw) => (cw.email || '').toLowerCase() === normalizedEmail)) {
      throw new AppError(
        409,
        'A wholesale supplier with this business email is already registered.',
        'DUPLICATE_EMAIL',
        { field: 'email' }
      );
    }
    if (normalizedGstin && conflictingWholesalers.some((cw) => (cw.gstin || '').toUpperCase() === normalizedGstin)) {
      throw new AppError(
        409,
        'A registration for this verified GSTIN already exists.',
        'DUPLICATE_BUSINESS_REGISTRATION',
        { field: 'gstin' }
      );
    }
    if (
      companyEntityTypes.has(body.registrationType) &&
      normalizedPan &&
      conflictingWholesalers.some((cw) => (cw.panNumber || '').toUpperCase() === normalizedPan)
    ) {
      throw new AppError(
        409,
        'A registration for this verified company PAN already exists.',
        'DUPLICATE_BUSINESS_REGISTRATION',
        { field: 'panNumber' }
      );
    }
    if (
      !companyEntityTypes.has(body.registrationType) &&
      effectivePan &&
      conflictingWholesalers.some(
        (cw) =>
          cw.normalizedCompanyName === normalizedCompanyName &&
          ((cw.panNumber || '').toUpperCase() === effectivePan ||
            (cw.ownerDetails?.panNumber || '').toUpperCase() === effectivePan)
      )
    ) {
      throw new AppError(
        409,
        'A registration for this verified business identity already exists.',
        'DUPLICATE_BUSINESS_REGISTRATION',
        { field: 'companyName' }
      );
    }

    const passwordHash = await bcrypt.hash(body.password, 10);
    const servicePins = Array.from(new Set([body.pincode, ...body.serviceablePincodes]));

    let user: InstanceType<typeof User>;
    let wholesaler: InstanceType<typeof Wholesaler>;
    let wholesalerCode: string;
    const isResubmission = Boolean(resumeTarget);

    try {
      if (resumeTarget) {
        const existingOwner = await User.findById(resumeTarget.ownerId);
        if (!existingOwner) {
          throw new AppError(404, 'Wholesaler owner account not found', 'NOT_FOUND');
        }
        existingOwner.fullName = body.ownerName.trim();
        existingOwner.email = normalizedEmail;
        existingOwner.passwordHash = passwordHash;
        await existingOwner.save();
        user = existingOwner;

        await UserRole.updateOne(
          { userId: user._id, role: 'wholesaler' },
          { $set: { approvalStatus: 'pending' } },
          { upsert: true }
        );

        wholesalerCode = resumeTarget.wholesalerCode || generateRef('WS');
        resumeTarget.wholesalerCode = wholesalerCode;
        resumeTarget.companyName = body.companyName.trim();
        resumeTarget.normalizedCompanyName = normalizedCompanyName;
        if (body.idempotencyKey) resumeTarget.registrationIdempotencyKey = body.idempotencyKey;
        resumeTarget.category = body.businessType;
        resumeTarget.businessType = body.businessType;
        resumeTarget.registrationType = body.registrationType;
        resumeTarget.wholesaleCategories = body.wholesaleCategories;
        resumeTarget.productsSupplied = body.productsSupplied;
        resumeTarget.brandsDistributed = body.brandsDistributed;
        resumeTarget.description = body.description.trim();
        resumeTarget.mobile = body.mobile;
        resumeTarget.email = normalizedEmail;
        resumeTarget.panNumber = effectivePan;
        resumeTarget.panStatus = 'pending';
        resumeTarget.gstin = normalizedGstin;
        resumeTarget.fssaiNumber = body.fssaiNumber || undefined;
        resumeTarget.fssaiExpiryDate = body.fssaiExpiryDate ? new Date(body.fssaiExpiryDate) : undefined;
        resumeTarget.operatingSince = body.operatingSince;
        resumeTarget.address = body.address.trim();
        resumeTarget.warehouseAddress = body.warehouseAddress?.trim() || body.address.trim();
        resumeTarget.pincode = body.pincode;
        resumeTarget.district = body.district.trim();
        resumeTarget.city = body.city.trim();
        resumeTarget.state = body.state.trim();
        resumeTarget.country = body.country.trim() || 'India';
        resumeTarget.serviceablePincodes = servicePins;
        resumeTarget.deliveryAvailable = body.deliveryAvailable;
        resumeTarget.deliveryRadiusKm = body.deliveryRadiusKm;
        resumeTarget.deliveryDays = body.deliveryDays;
        resumeTarget.warehouseLocations = body.warehouseLocations;
        resumeTarget.deliveryChargePaise = body.deliveryChargePaise;
        resumeTarget.freeDeliveryAbovePaise = body.freeDeliveryAbovePaise;
        resumeTarget.dispatchTimeHours = body.dispatchTimeHours;
        resumeTarget.minOrderPaise = body.minOrderPaise;
        resumeTarget.approvalStatus = 'pending';
        resumeTarget.verificationStatus = 'pending';
        resumeTarget.rejectionReason = undefined;
        resumeTarget.requestedDocuments = [];
        resumeTarget.ownerDetails = {
          fullName: body.ownerName.trim(),
          mobile: body.ownerMobile,
          email: body.ownerEmail ? body.ownerEmail.trim().toLowerCase() : normalizedEmail,
          panNumber: normalizedOwnerPan,
          designation: body.ownerDesignation.trim(),
          address: body.ownerAddress.trim(),
          pincode: body.ownerPincode,
          district: body.ownerDistrict.trim(),
          city: body.ownerCity.trim(),
          state: body.ownerState.trim(),
        };
        resumeTarget.documents = body.documents.map((doc) => ({
          ...doc,
          uploadedAt: new Date(),
        })) as never;
        resumeTarget.termsAcceptedAt = new Date();
        resumeTarget.privacyAcceptedAt = new Date();
        resumeTarget.submittedAt = new Date();
        await resumeTarget.save();
        wholesaler = resumeTarget;
      } else {
        // Enforce ONLY the 'wholesaler' role on registration
        user = await User.create({
          fullName: body.ownerName.trim(),
          mobile: body.mobile,
          email: normalizedEmail,
          passwordHash,
          roles: ['wholesaler'] as RoleName[],
          activeRole: 'wholesaler',
          status: 'active',
        });

        await UserRole.create({
          userId: user._id,
          role: 'wholesaler',
          approvalStatus: 'pending',
        });

        const slugBase = body.companyName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '') || 'wholesaler';
        const slug = `${slugBase}-${generateRef('S').slice(-8).toLowerCase()}`;
        wholesalerCode = generateRef('WS');

        wholesaler = await Wholesaler.create({
          wholesalerCode,
          ownerId: user._id,
          companyName: body.companyName.trim(),
          normalizedCompanyName,
          ...(body.idempotencyKey ? { registrationIdempotencyKey: body.idempotencyKey } : {}),
          slug,
          category: body.businessType,
          businessType: body.businessType,
          registrationType: body.registrationType,
          wholesaleCategories: body.wholesaleCategories,
          productsSupplied: body.productsSupplied,
          brandsDistributed: body.brandsDistributed,
          description: body.description.trim(),
          mobile: body.mobile,
          email: normalizedEmail,
          panNumber: effectivePan,
          panStatus: 'pending',
          gstin: normalizedGstin,
          fssaiNumber: body.fssaiNumber || undefined,
          fssaiExpiryDate: body.fssaiExpiryDate ? new Date(body.fssaiExpiryDate) : undefined,
          operatingSince: body.operatingSince,
          address: body.address.trim(),
          warehouseAddress: body.warehouseAddress?.trim() || body.address.trim(),
          pincode: body.pincode,
          district: body.district.trim(),
          city: body.city.trim(),
          state: body.state.trim(),
          country: body.country.trim() || 'India',
          serviceablePincodes: servicePins,
          deliveryAvailable: body.deliveryAvailable,
          deliveryRadiusKm: body.deliveryRadiusKm,
          deliveryDays: body.deliveryDays,
          warehouseLocations: body.warehouseLocations,
          deliveryChargePaise: body.deliveryChargePaise,
          freeDeliveryAbovePaise: body.freeDeliveryAbovePaise,
          dispatchTimeHours: body.dispatchTimeHours,
          minOrderPaise: body.minOrderPaise,
          supplierCreditEnabled: true,
          ...(body.bankDetails?.accountNumber
            ? {
                bankDetails: {
                  holderName: body.bankDetails.holderName,
                  bankName: body.bankDetails.bankName,
                  accountNumberMasked: `XXXX${body.bankDetails.accountNumber.slice(-4)}`,
                  accountNumberEncrypted: encryptSensitive(body.bankDetails.accountNumber),
                  ifscCode: body.bankDetails.ifscCode?.toUpperCase(),
                  branchName: body.bankDetails.branchName,
                  verified: false,
                  updatedAt: new Date(),
                },
              }
            : {}),
          approvalStatus: 'pending',
          ownerDetails: {
            fullName: body.ownerName.trim(),
            mobile: body.ownerMobile,
            email: body.ownerEmail ? body.ownerEmail.trim().toLowerCase() : normalizedEmail,
            panNumber: normalizedOwnerPan,
            designation: body.ownerDesignation.trim(),
            address: body.ownerAddress.trim(),
            pincode: body.ownerPincode,
            district: body.ownerDistrict.trim(),
            city: body.ownerCity.trim(),
            state: body.ownerState.trim(),
          },
          documents: body.documents.map((doc) => ({
            ...doc,
            uploadedAt: new Date(),
          })),
          termsAcceptedAt: new Date(),
          privacyAcceptedAt: new Date(),
          submittedAt: new Date(),
        });
      }
    } catch (err) {
      const mErr = err as { code?: number; keyPattern?: Record<string, unknown> };
      if (mErr?.code === 11000) {
        if (mErr.keyPattern?.registrationIdempotencyKey && body.idempotencyKey) {
          const replay = await Wholesaler.findOne({ registrationIdempotencyKey: body.idempotencyKey });
          if (replay) {
            return ok(
              res,
              {
                ...buildStatusPayload(replay, true),
                applicationId: String(replay._id),
                status: 'PENDING_VERIFICATION',
                idempotentReplay: true,
              },
              'Wholesale supplier registration submitted successfully and awaiting Admin verification.',
              200
            );
          }
        }
        if (mErr.keyPattern?.gstin) {
          throw new AppError(409, 'A registration for this verified GSTIN already exists.', 'DUPLICATE_BUSINESS_REGISTRATION', {
            field: 'gstin',
          });
        }
        if (mErr.keyPattern?.mobile) {
          throw new AppError(
            409,
            'An account with this business mobile number already exists. Sign in or check registration status.',
            'DUPLICATE_MOBILE',
            { field: 'mobile' }
          );
        }
      }
      throw err;
    }

    // Run notifications & audit logs asynchronously after persistence so HTTP 201 returns fast
    setImmediate(() => {
      Promise.allSettled([
        notificationService.dispatch({
          userId: String(user._id),
          event: 'WHOLESALER_REGISTRATION_RECEIVED',
          title: `Wholesale Registration Received (${wholesalerCode})`,
          message: `Your application for ${wholesaler.companyName} is under admin verification. You will be notified once approved.`,
          metadata: { wholesalerId: String(wholesaler._id), wholesalerCode },
        }),
        notifyAdminsWholesalerSubmission(wholesaler, isResubmission),
        recordAudit({
          actorId: String(user._id),
          actorRole: 'wholesaler',
          action: isResubmission ? 'WHOLESALER_REGISTRATION_RESUBMITTED' : 'WHOLESALER_REGISTERED',
          resourceType: 'Wholesaler',
          resourceId: String(wholesaler._id),
          req,
          details: {
            wholesalerCode,
            companyName: wholesaler.companyName,
            businessType: wholesaler.businessType,
            registrationType: wholesaler.registrationType,
            pincode: wholesaler.pincode,
          },
        }),
      ]).catch((bgErr) => {
        logger.warn({ err: bgErr, wholesalerId: String(wholesaler._id) }, 'Post-registration notification/audit dispatch error');
      });
    });

    return ok(
      res,
      {
        ...buildStatusPayload(wholesaler, true),
        applicationId: String(wholesaler._id),
        status: 'PENDING_VERIFICATION',
        user: {
          id: String(user._id),
          fullName: user.fullName,
          mobile: user.mobile,
          email: user.email,
          activeRole: 'wholesaler',
          roles: user.roles,
        },
      },
      'Wholesale supplier registration submitted successfully and awaiting Admin verification.',
      isResubmission ? 200 : 201
    );
  })
);

// 3b. Idempotency recovery lookup if network dropped mid-flight after submission
router.get(
  '/registration-lookup',
  apiLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const idempotencyKey = String(req.query.idempotencyKey || '').trim();
    if (idempotencyKey.length < 8) {
      throw new AppError(400, 'Valid idempotencyKey is required', 'VALIDATION_ERROR');
    }
    const wholesaler = await Wholesaler.findOne({ registrationIdempotencyKey: idempotencyKey });
    if (!wholesaler) {
      throw new AppError(404, 'Registration application not found for key', 'NOT_FOUND');
    }
    return ok(res, {
      ...buildStatusPayload(wholesaler, true),
      applicationId: String(wholesaler._id),
      status: 'PENDING_VERIFICATION',
      idempotentReplay: true,
    });
  })
);

function parseLoginUa(uaRaw?: string) {
  const ua = String(uaRaw || '');
  const device = /mobile|android|iphone/i.test(ua) ? 'Mobile' : /tablet|ipad/i.test(ua) ? 'Tablet' : 'Desktop';
  const browser = /edg\//i.test(ua)
    ? 'Edge'
    : /chrome\//i.test(ua)
    ? 'Chrome'
    : /firefox\//i.test(ua)
    ? 'Firefox'
    : /safari\//i.test(ua)
    ? 'Safari'
    : 'API Client';
  const os = /windows/i.test(ua)
    ? 'Windows'
    : /mac os|macintosh/i.test(ua)
    ? 'macOS'
    : /android/i.test(ua)
    ? 'Android'
    : /linux/i.test(ua)
    ? 'Linux'
    : /iphone|ipad|ios/i.test(ua)
    ? 'iOS'
    : 'Unknown OS';
  return { device, browser, os, userAgent: ua.slice(0, 220) };
}

// Helper: authenticate Wholesaler account & check approval gate + 2FA + device security
async function evaluateWholesalerLogin(
  user: InstanceType<typeof User>,
  req: Request,
  res: Response,
  opts?: { otpCode?: string; recoveryCode?: string; trustedDeviceId?: string; viaPrimaryOtp?: boolean }
) {
  if (!user.roles.includes('wholesaler')) {
    throw new AppError(
      403,
      'This portal is exclusively for Wholesale Suppliers. Please use the matching RasahanHub portal for your account.',
      'WHOLESALER_ROLE_REQUIRED'
    );
  }

  const wholesaler = await Wholesaler.findOne({ $or: [{ ownerId: user._id }, { staffIds: user._id }] });
  if (!wholesaler) {
    throw new AppError(404, 'Wholesaler business profile not found for this account.', 'WHOLESALER_NOT_FOUND');
  }

  if (wholesaler.approvalStatus !== 'approved') {
    await recordAudit({
      actorId: String(user._id),
      actorRole: 'wholesaler',
      action: 'WHOLESALER_LOGIN_BLOCKED_UNVERIFIED',
      resourceType: 'Wholesaler',
      resourceId: String(wholesaler._id),
      req,
      details: { approvalStatus: wholesaler.approvalStatus, wholesalerCode: wholesaler.wholesalerCode },
    });

    const msgByStatus: Record<string, string> = {
      pending: 'Your wholesale supplier registration is pending Admin approval.',
      under_review: 'Your wholesale application is currently under Admin review.',
      additional_docs_required: 'Admin requested additional KYC documents before approving your wholesale account.',
      rejected: `Your wholesale registration was rejected${wholesaler.rejectionReason ? `: ${wholesaler.rejectionReason}` : '.'}`,
      suspended: `Your wholesale account is suspended${wholesaler.suspensionReason ? `: ${wholesaler.suspensionReason}` : '.'}`,
    };

    throw new AppError(
      403,
      msgByStatus[wholesaler.approvalStatus] || 'Wholesaler account not approved.',
      'WHOLESALER_ACCOUNT_NOT_APPROVED',
      buildStatusPayload(wholesaler, true)
    );
  }

  // Enforce Two-Factor Authentication if enabled (trusted device MUST NOT bypass 2FA)
  const secProfile = await WholesalerSecurityProfile.findOne({ userId: user._id });
  const twoFactorActive = Boolean(secProfile?.twoFactorEnabled || user.twoFactorEnabled);
  if (twoFactorActive && !opts?.viaPrimaryOtp) {
    if (opts?.recoveryCode) {
      const normalizedRecovery = opts.recoveryCode.trim().toUpperCase();
      const codeHash = sha256(normalizedRecovery);
      const matched = secProfile?.recoveryCodes.find((c) => !c.usedAt && c.codeHash === codeHash);
      if (!matched || !secProfile) {
        await LoginHistory.create({
          userId: user._id,
          fullName: user.fullName,
          email: user.email,
          mobile: user.mobile,
          portal: 'public',
          loginStatus: 'failed',
          failureReason: 'invalid_recovery_code',
          ipAddress: req.ip,
          ...parseLoginUa(req.headers['user-agent']),
        }).catch(() => {});
        throw new AppError(401, 'Invalid or already used 2FA backup recovery code', 'INVALID_RECOVERY_CODE');
      }
      matched.usedAt = new Date();
      secProfile.auditHistory.push({
        action: 'TWO_FACTOR_RECOVERY_USED',
        summary: `Login authenticated with backup recovery code ending in ${matched.hint}`,
        actorId: user._id,
        ipAddress: req.ip,
        createdAt: new Date(),
      });
      await secProfile.save();
    } else if (opts?.otpCode) {
      await verifyOtpOrThrow(user.mobile, 'verify_action', opts.otpCode);
    } else {
      await OTPRequest.updateMany(
        { mobile: user.mobile, purpose: 'verify_action', verifiedAt: { $exists: false }, invalidatedAt: { $exists: false } },
        { $set: { invalidatedAt: new Date() } }
      );
      const otp = generateOtpCode();
      const rec = await OTPRequest.create({
        mobile: user.mobile,
        purpose: 'verify_action',
        otpHash: sha256(otp),
        expiresAt: new Date(Date.now() + 300 * 1000),
      });
      const delivery = await otpAdapter.sendOtp(user.mobile, otp, 'verify_action').catch(() => ({ delivered: false } as const));
      const isDevMode = env.NODE_ENV !== 'production' && env.OTP_MODE === 'mock';
      throw new AppError(
        403,
        'Two-Factor Authentication is enabled. Enter your 6-digit verification code or a backup recovery code.',
        'TWO_FACTOR_REQUIRED',
        {
          twoFactorRequired: true,
          channel: secProfile?.twoFactorChannel || 'otp_sms',
          otpSessionId: String(rec._id),
          otpDispatched: Boolean(delivery.delivered),
          ...(isDevMode && 'devOtp' in delivery && delivery.devOtp ? { devOtp: delivery.devOtp } : {}),
        }
      );
    }
  }

  // Ensure UserRole approvalStatus stays synced
  await UserRole.updateOne(
    { userId: user._id, role: 'wholesaler' },
    { $set: { approvalStatus: 'approved' } },
    { upsert: true }
  );

  user.activeRole = 'wholesaler';
  user.lastLoginAt = new Date();
  await user.save();

  const tokens = await createSessionTokens(user, req, res);
  const uaMeta = parseLoginUa(req.headers['user-agent']);

  // Track trusted device usage & new-device / suspicious login detection
  let matchedTrustedDevice = false;
  if (secProfile && opts?.trustedDeviceId) {
    const dev = secProfile.trustedDevices.find((d) => d.deviceId === opts.trustedDeviceId && d.isActive && !d.revokedAt);
    if (dev) {
      dev.lastUsedAt = new Date();
      dev.ipAddress = req.ip;
      matchedTrustedDevice = true;
      await secProfile.save();
    }
  }

  const priorSuccessful = await LoginHistory.findOne({
    userId: user._id,
    loginStatus: 'success',
    browser: uaMeta.browser,
    os: uaMeta.os,
  })
    .select('_id ipAddress')
    .lean();
  const isNewDeviceOrIp = !matchedTrustedDevice && (!priorSuccessful || (req.ip && priorSuccessful.ipAddress && priorSuccessful.ipAddress !== req.ip));

  await LoginHistory.create({
    userId: user._id,
    fullName: user.fullName,
    email: user.email,
    mobile: user.mobile,
    portal: 'public',
    loginStatus: 'success',
    failureReason: isNewDeviceOrIp ? 'new_device_detected' : undefined,
    ipAddress: req.ip,
    sessionId: tokens.sessionId,
    ...uaMeta,
  }).catch(() => {});

  if (isNewDeviceOrIp && secProfile && (secProfile.protectionPolicy.loginAlertsEnabled || secProfile.protectionPolicy.suspiciousLoginDetection)) {
    await notificationService
      .dispatch({
        userId: String(user._id),
        event: 'WHOLESALER_NEW_DEVICE_LOGIN',
        title: 'New Wholesaler Portal Sign-In',
        message: `Signed in from ${uaMeta.browser} on ${uaMeta.os} (${req.ip || 'unknown IP'}).`,
        channels: ['in_app'],
        metadata: {
          wholesalerId: String(wholesaler._id),
          ipAddress: req.ip,
          browser: uaMeta.browser,
          os: uaMeta.os,
        },
      })
      .catch(() => {});

    await publishDomainEvent({
      eventType: 'SECURITY_ALERT',
      aggregateType: 'WholesalerSecurityProfile',
      aggregateId: String(wholesaler._id),
      targetUserIds: [String(user._id)],
      targetRoles: ['wholesaler', 'super_admin'],
      payload: {
        wholesalerId: String(wholesaler._id),
        kind: 'NEW_DEVICE_LOGIN',
        browser: uaMeta.browser,
        os: uaMeta.os,
        ipAddress: req.ip,
      },
    }).catch(() => {});
  }

  await recordAudit({
    actorId: String(user._id),
    actorRole: 'wholesaler',
    action: 'WHOLESALER_LOGIN',
    resourceType: 'User',
    resourceId: String(user._id),
    req,
    details: { wholesalerCode: wholesaler.wholesalerCode, method: req.path, newDevice: isNewDeviceOrIp },
  });

  return ok(res, {
    ...tokens,
    user: {
      id: user._id,
      fullName: user.fullName,
      mobile: user.mobile,
      email: user.email,
      roles: user.roles,
      activeRole: 'wholesaler',
    },
    wholesaler: {
      ...wholesaler.toObject(),
      documents: attachWholesalerSignedDocUrls(wholesaler.documents),
    },
  });
}

// 4. Wholesaler Password Login (supports Mobile or Email + Password + optional 2FA OTP / Recovery Code)
router.post(
  '/login',
  authLimiter,
  validate(
    z.object({
      mobile: z.string().regex(/^[6-9]\d{9}$/).optional(),
      email: z.string().email().optional(),
      identifier: z.string().min(3).optional(),
      password: z.string().min(1),
      otpCode: z.string().regex(/^\d{6}$/).optional(),
      recoveryCode: z.string().min(4).max(32).optional(),
      trustedDeviceId: z.string().optional(),
    })
  ),
  asyncHandler(async (req: Request, res: Response) => {
    const idVal = String(req.body.identifier || req.body.mobile || req.body.email || '').trim();
    if (!idVal) {
      throw new AppError(400, 'Mobile number or email is required', 'VALIDATION_ERROR');
    }
    const query = idVal.includes('@') ? { email: idVal.toLowerCase() } : { mobile: idVal };
    const user = await User.findOne(query).select('+passwordHash');
    if (!user || user.status === 'deleted' || user.status === 'suspended') {
      throw new AppError(401, 'Invalid credentials', 'INVALID_CREDENTIALS');
    }
    try {
      await verifyPasswordWithLockout(user, req.body.password, req);
    } catch (err) {
      const appErr = err as AppError;
      await LoginHistory.create({
        userId: user._id,
        fullName: user.fullName,
        email: user.email,
        mobile: user.mobile,
        portal: 'public',
        loginStatus: appErr.code === 'ACCOUNT_LOCKED' ? 'locked' : 'failed',
        failureReason: appErr.message,
        ipAddress: req.ip,
        ...parseLoginUa(req.headers['user-agent']),
      }).catch(() => {});
      throw err;
    }
    user.failedLoginAttempts = 0;
    user.lockedUntil = undefined;
    return evaluateWholesalerLogin(user, req, res, {
      otpCode: req.body.otpCode,
      recoveryCode: req.body.recoveryCode,
      trustedDeviceId: req.body.trustedDeviceId,
    });
  })
);

// 5. Wholesaler Send OTP
router.post(
  '/send-otp',
  otpLimiter,
  validate(z.object({ mobile: z.string().regex(/^[6-9]\d{9}$/) })),
  asyncHandler(async (req: Request, res: Response) => {
    const { mobile } = req.body;
    const user = await User.findOne({ mobile }).select('_id roles status').lean();
    if (!user || !user.roles.includes('wholesaler')) {
      throw new AppError(404, 'No wholesale supplier account found with this mobile number.', 'WHOLESALER_NOT_FOUND');
    }

    await OTPRequest.updateMany(
      { mobile, purpose: 'login', verifiedAt: { $exists: false }, invalidatedAt: { $exists: false } },
      { $set: { invalidatedAt: new Date() } }
    );

    const otp = generateOtpCode();
    const expiresInSeconds = 300;
    const record = await OTPRequest.create({
      mobile,
      purpose: 'login',
      otpHash: sha256(otp),
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
    });

    const delivery = await otpAdapter.sendOtp(mobile, otp, 'login');
    if (!delivery.delivered) {
      await OTPRequest.updateOne({ _id: record._id }, { $set: { invalidatedAt: new Date() } });
      throw new AppError(
        503,
        delivery.reason || 'OTP delivery failed. Please retry or sign in with password.',
        delivery.unconfigured ? 'OTP_PROVIDER_UNCONFIGURED' : 'OTP_DELIVERY_FAILED'
      );
    }

    const isDevMode = env.NODE_ENV !== 'production' && env.OTP_MODE === 'mock';
    return ok(
      res,
      {
        mobile,
        otpSessionId: String(record._id),
        expiresInSeconds,
        isDevTestMode: isDevMode,
        ...(isDevMode && delivery.devOtp ? { devOtp: delivery.devOtp } : {}),
        ...(isDevMode && delivery.devModeHint ? { devModeHint: delivery.devModeHint } : {}),
      },
      'OTP dispatched successfully'
    );
  })
);

// 6. Wholesaler Verify OTP Login (approval-gated)
router.post(
  '/verify-otp',
  authLimiter,
  validate(
    z.object({
      mobile: z.string().regex(/^[6-9]\d{9}$/),
      otp: z.string().length(6),
      trustedDeviceId: z.string().optional(),
    })
  ),
  asyncHandler(async (req: Request, res: Response) => {
    await verifyOtpOrThrow(req.body.mobile, 'login', req.body.otp);
    const user = await User.findOne({ mobile: req.body.mobile });
    if (!user) throw new AppError(404, 'Account not found', 'NOT_FOUND');
    return evaluateWholesalerLogin(user, req, res, {
      viaPrimaryOtp: true,
      trustedDeviceId: req.body.trustedDeviceId,
    });
  })
);

// 7. Wholesaler Registration Status (works via x-kyc-token OR authenticated user)
router.get(
  '/status',
  apiLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const actor = await resolveWholesalerOrResubmitActor(req);
    const wholesaler = await Wholesaler.findOne({
      $or: [{ ownerId: actor.userId }, ...(actor.wholesalerId ? [{ _id: actor.wholesalerId }] : [])],
    });
    if (!wholesaler) throw new AppError(404, 'Wholesaler profile not found', 'NOT_FOUND');
    return ok(res, buildStatusPayload(wholesaler, false));
  })
);

// 8. Resubmit KYC / Updated Certification Documents when requested or rejected
router.put(
  '/documents',
  apiLimiter,
  validate(
    z.object({
      documents: z.array(kycDocInputSchema).min(1),
      fssaiNumber: z.string().trim().optional(),
      fssaiExpiryDate: z.string().optional(),
      panNumber: z.string().trim().toUpperCase().optional(),
      gstin: z.string().trim().toUpperCase().optional(),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: Request, res: Response) => {
    const actor = await resolveWholesalerOrResubmitActor(req);
    const wholesaler = await Wholesaler.findOne({
      $or: [{ ownerId: actor.userId }, ...(actor.wholesalerId ? [{ _id: actor.wholesalerId }] : [])],
    });
    if (!wholesaler) throw new AppError(404, 'Wholesaler profile not found', 'NOT_FOUND');
    if (wholesaler.approvalStatus === 'suspended') {
      throw new AppError(403, 'Suspended wholesale accounts cannot self-resubmit KYC. Contact support.', 'ACCOUNT_SUSPENDED');
    }

    // Merge updated docs by docType
    const existingByType = new Map(wholesaler.documents.map((d) => [d.docType, d]));
    for (const incoming of req.body.documents as z.infer<typeof kycDocInputSchema>[]) {
      existingByType.set(incoming.docType, {
        ...incoming,
        uploadedAt: new Date(),
      } as never);
    }

    wholesaler.documents = Array.from(existingByType.values());
    if (req.body.fssaiNumber) wholesaler.fssaiNumber = req.body.fssaiNumber;
    if (req.body.fssaiExpiryDate) wholesaler.fssaiExpiryDate = new Date(req.body.fssaiExpiryDate);
    if (req.body.panNumber) wholesaler.panNumber = req.body.panNumber;
    if (req.body.gstin) wholesaler.gstin = req.body.gstin;
    wholesaler.approvalStatus = 'pending';
    wholesaler.requestedDocuments = [];
    wholesaler.rejectionReason = undefined;
    if (req.body.notes) wholesaler.verificationNotes = req.body.notes;
    wholesaler.submittedAt = new Date();
    await wholesaler.save();

    await UserRole.updateOne(
      { userId: wholesaler.ownerId, role: 'wholesaler' },
      { $set: { approvalStatus: 'pending' } }
    );

    await notifyAdminsWholesalerSubmission(wholesaler, true);
    await recordAudit({
      actorId: actor.userId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_KYC_RESUBMITTED',
      resourceType: 'Wholesaler',
      resourceId: String(wholesaler._id),
      req,
      details: { wholesalerCode: wholesaler.wholesalerCode },
    });

    return ok(res, buildStatusPayload(wholesaler, true), 'Documents resubmitted for Admin verification');
  })
);

// ---------- APPROVED WHOLESALER PORTAL OPERATIONS ----------

// Profile view & update
router.get(
  '/profile',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const w = await getApprovedWholesaler(req.user!._id);
    return ok(res, {
      ...w.toObject(),
      documents: attachWholesalerSignedDocUrls(w.documents),
    });
  })
);

router.patch(
  '/profile',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      description: z.string().min(5).max(1000).optional(),
      warehouseAddress: z.string().optional(),
      address: z.string().optional(),
      city: z.string().optional(),
      state: z.string().optional(),
      email: z.string().email().optional(),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1).optional(),
      wholesaleCategories: z.array(z.string()).optional(),
      productsSupplied: z.array(z.string()).optional(),
      brandsDistributed: z.array(z.string()).optional(),
      deliveryAvailable: z.boolean().optional(),
      deliveryRadiusKm: z.number().min(1).max(2000).optional(),
      deliveryDays: z.array(z.string()).optional(),
      warehouseLocations: z.array(z.string()).optional(),
      dispatchTimeHours: z.number().int().min(1).max(720).optional(),
      minOrderPaise: z.number().int().min(0).optional(),
      deliveryChargePaise: z.number().int().min(0).optional(),
      freeDeliveryAbovePaise: z.number().int().min(0).optional(),
      supplierCreditEnabled: z.boolean().optional(),
      requireRetailerApproval: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    Object.assign(w, req.body);
    await w.save();
    return ok(res, w, 'Wholesale profile updated');
  })
);

// Encrypted Bank Details update (never echoes raw account number back)
router.put(
  '/bank-details',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      holderName: z.string().min(2),
      bankName: z.string().min(2),
      accountNumber: z.string().min(6).max(24),
      ifscCode: z.string().regex(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/, 'Enter a valid 11-character IFSC code'),
      branchName: z.string().min(2),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const rawAcct = req.body.accountNumber.trim();
    w.bankDetails = {
      holderName: req.body.holderName.trim(),
      bankName: req.body.bankName.trim(),
      accountNumberMasked: `${'X'.repeat(Math.max(4, rawAcct.length - 4))}${rawAcct.slice(-4)}`,
      accountNumberEncrypted: encryptSensitive(rawAcct),
      ifscCode: req.body.ifscCode.toUpperCase().trim(),
      branchName: req.body.branchName.trim(),
      verified: false,
      updatedAt: new Date(),
    };
    await w.save();
    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_BANK_UPDATED',
      resourceType: 'Wholesaler',
      resourceId: String(w._id),
      req,
      details: { bankName: w.bankDetails.bankName, ifscCode: w.bankDetails.ifscCode },
    });
    const safeObj = { ...w.bankDetails };
    delete (safeObj as { accountNumberEncrypted?: string }).accountNumberEncrypted;
    return ok(res, safeObj, 'Bank details securely encrypted and saved');
  })
);

// Dedicated Wholesaler Security Center (2FA, Password, Active Sessions, Trusted Devices, Login History, Policy)
router.use('/security', wholesalerSecurityRoutes);

// Legal Agreements for Wholesalers
router.get(
  '/agreements',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const [templates, signed] = await Promise.all([
      AgreementTemplate.find({ agreementType: { $in: ['wholesaler', 'platform', 'commission'] }, isActive: true }).lean(),
      SignedAgreement.find({ partyId: actor.wholesaler._id }).sort({ signedAt: -1 }).lean(),
    ]);
    return ok(res, { templates, signed });
  })
);

router.post(
  '/agreements/:templateId/sign',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const tpl = await AgreementTemplate.findById(req.params.templateId);
    if (!tpl) throw new AppError(404, 'Agreement template not found', 'NOT_FOUND');

    const signed = await SignedAgreement.findOneAndUpdate(
      { templateId: tpl._id, partyId: actor.wholesaler._id },
      {
        templateId: tpl._id,
        agreementType: tpl.agreementType,
        partyType: 'wholesaler',
        partyId: actor.wholesaler._id,
        partyName: actor.wholesaler.companyName,
        templateVersion: tpl.version,
        status: 'signed',
        signedAt: new Date(),
        acceptedIp: req.ip,
        acceptedByUserId: actor.actorId,
      },
      { upsert: true, new: true }
    );
    return ok(res, signed, 'Legal agreement accepted & signed', 201);
  })
);

// Wholesaler Support Tickets
router.get(
  '/support',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const tickets = await SupportTicket.find({ userId: req.user!._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return ok(res, tickets);
  })
);

router.post(
  '/support',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      category: z.enum(['order', 'payment', 'credit', 'lending', 'seller', 'other']).default('seller'),
      priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
      subject: z.string().min(3),
      description: z.string().min(5),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const ticket = await SupportTicket.create({
      ticketNumber: generateRef('TKT'),
      userId: req.user!._id,
      ticketType: 'wholesaler',
      category: req.body.category,
      priority: req.body.priority,
      subject: req.body.subject,
      description: req.body.description,
    });
    return ok(res, ticket, 'Support ticket raised', 201);
  })
);

// Overview KPIs & Dashboard summary
router.get(
  '/dashboard/summary',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const w = await getApprovedWholesaler(req.user!._id);
    const [
      productsCount,
      invs,
      orders,
      openRfqsCount,
      myQuotesCount,
      poCount,
      creditAccounts,
      settlements,
      returnsCount,
      unreadNotifications,
    ] = await Promise.all([
      Product.countDocuments({ sellerType: 'wholesaler', sellerId: w._id }),
      Inventory.find({ sellerType: 'wholesaler', sellerId: w._id }).lean(),
      Order.find({ sellerType: 'wholesaler', sellerId: w._id }).lean(),
      RFQ.countDocuments({ status: { $in: ['open', 'quoted'] } }),
      Quotation.countDocuments({ wholesalerId: w._id }),
      PurchaseOrder.countDocuments({ wholesalerId: w._id }),
      SupplierCreditAccount.find({ wholesalerId: w._id }).lean(),
      Settlement.find({ sellerType: 'wholesaler', sellerId: w._id }).lean(),
      B2BReturn.countDocuments({ wholesalerId: w._id, status: { $in: ['requested', 'approved'] } }),
      Notification.countDocuments({ userId: req.user!._id, isRead: false }),
    ]);

    const lowStockSkus = invs.filter((i) => i.availableStock <= i.lowStockThreshold).length;
    const totalRevenuePaise = orders
      .filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status))
      .reduce((acc, o) => acc + (o.totalPaise || 0), 0);
    const pendingOrders = orders.filter((o) =>
      ['pending', 'accepted', 'confirmed', 'processing', 'packed'].includes(o.status)
    ).length;
    const dispatchedOrders = orders.filter((o) => ['dispatched', 'out_for_delivery'].includes(o.status)).length;
    const outstandingCreditPaise = creditAccounts.reduce((acc, a) => acc + (a.outstandingPaise || 0), 0);
    const settledPaise = settlements
      .filter((s) => ['settled', 'reconciled'].includes(s.status))
      .reduce((acc, s) => acc + (s.netPayablePaise || 0), 0);

    return ok(res, {
      wholesaler: {
        _id: w._id,
        wholesalerCode: w.wholesalerCode,
        companyName: w.companyName,
        businessType: w.businessType || w.category,
        approvalStatus: w.approvalStatus,
        city: w.city,
        pincode: w.pincode,
      },
      kpis: {
        productsCount,
        lowStockSkus,
        totalOrders: orders.length,
        pendingOrders,
        dispatchedOrders,
        totalRevenuePaise,
        openRfqsCount,
        myQuotesCount,
        poCount,
        activeCreditAccounts: creditAccounts.filter((a) => a.status === 'active').length,
        outstandingCreditPaise,
        settledPaise,
        openReturnsCount: returnsCount,
        unreadNotifications,
      },
    });
  })
);

// Complete Module 4 Wholesaler Product Management APIs (/api/wholesaler/products & /api/wholesalers/products)
router.use('/products', wholesalerProductManagementRoutes);

// Complete Module 5 Wholesaler Price Management APIs (/api/wholesaler/pricing & /api/wholesalers/pricing)
router.use('/pricing', wholesalerPricingRoutes);

// Complete Module 6 Wholesaler Inventory Management APIs (/api/wholesaler/inventory & /api/wholesalers/inventory)
router.use('/inventory', wholesalerInventoryRoutes);

// Complete Module 7 Wholesaler Retailer CRM APIs (/api/wholesaler/retailers & /api/wholesalers/retailers)
router.use('/retailers', wholesalerRetailerCrmRoutes);

// Complete Module 8 Wholesaler B2B Order Management APIs (/api/wholesaler/b2b-orders & /api/wholesalers/b2b-orders)
router.use('/b2b-orders', wholesalerB2bOrdersRoutes);

// Complete Module 9 Wholesaler Retailer Credit / Udhaar APIs (/api/wholesaler/credit & /api/wholesalers/credit)
router.use('/credit', wholesalerCreditRoutes);

// Complete Module 10 Wholesaler Invoice & Tax Management APIs (/api/wholesaler/invoices & /api/wholesalers/invoices)
router.use('/invoices', wholesalerInvoicesRoutes);

// Complete Module 11 Wholesaler Delivery & Logistics APIs (/api/wholesaler/logistics & /api/wholesalers/logistics)
router.use('/logistics', wholesalerLogisticsRoutes);

// Complete Module 12 Wholesaler Finance & Payout APIs (/api/wholesaler/finance & /api/wholesalers/finance)
router.use('/finance', wholesalerFinanceRoutes);

// Complete Module 13 Wholesaler Offers & Promotions APIs (/api/wholesaler/promotions & /api/wholesalers/promotions)
router.use('/promotions', wholesalerPromotionsRoutes);

// Complete Module 14 Wholesaler Reports & Analytics APIs (/api/wholesaler/reports & /api/wholesalers/reports)
router.use('/reports', wholesalerReportsRoutes);

// Complete Module 15 Wholesaler Staff & Warehouse Management APIs (/api/wholesaler/staff-warehouse & /api/wholesalers/staff-warehouse)
router.use('/staff-warehouse', wholesalerStaffWarehouseRoutes);

// Complete Module 16 Wholesaler Settings APIs (/api/wholesaler/settings & /api/wholesalers/settings)
router.use('/settings', wholesalerSettingsRoutes);

// Categories list helper for Wholesaler Product Management
router.get(
  '/categories',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
    const categories = await Category.find({ isActive: true }).sort({ displayOrder: 1, name: 1 }).lean();
    return ok(res, categories);
  })
);

// Inventory stock adjustment & threshold update
router.patch(
  '/inventory/:productId',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      deltaStock: z.number().int().optional(),
      totalStock: z.number().int().min(0).optional(),
      lowStockThreshold: z.number().int().min(0).optional(),
      batchNo: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const w = await getApprovedWholesaler(req.user!._id);
    const product = await Product.findOne({ _id: req.params.productId, sellerType: 'wholesaler', sellerId: w._id });
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    let inv = await Inventory.findOne({ sellerType: 'wholesaler', sellerId: w._id, productId: product._id });
    if (!inv) {
      inv = await Inventory.create({
        sellerType: 'wholesaler',
        sellerId: w._id,
        productId: product._id,
        totalStock: 0,
        reservedStock: 0,
        availableStock: 0,
        lowStockThreshold: 20,
      });
    }

    if (typeof req.body.totalStock === 'number') {
      inv.totalStock = req.body.totalStock;
    } else if (typeof req.body.deltaStock === 'number') {
      inv.totalStock = Math.max(0, inv.totalStock + req.body.deltaStock);
      if (req.body.deltaStock > 0) {
        inv.batches.push({
          batchNo: req.body.batchNo || generateRef('BCH'),
          qty: req.body.deltaStock,
          receivedAt: new Date(),
        });
      }
    }
    if (typeof req.body.lowStockThreshold === 'number') {
      inv.lowStockThreshold = req.body.lowStockThreshold;
    }
    inv.availableStock = Math.max(0, inv.totalStock - inv.reservedStock);
    await inv.save();
    return ok(res, inv, 'Inventory updated');
  })
);

// Quantity-Based Pricing Slabs replacement for a product
router.put(
  '/slabs/:productId',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      slabs: z.array(
        z.object({
          minQty: z.number().int().min(1),
          maxQty: z.number().int().positive().optional(),
          pricePaise: z.number().int().positive(),
        })
      ),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const w = await getApprovedWholesaler(req.user!._id);
    const product = await Product.findOne({ _id: req.params.productId, sellerType: 'wholesaler', sellerId: w._id });
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    await QuantityPriceSlab.deleteMany({ productId: product._id, wholesalerId: w._id });
    const created = req.body.slabs.length
      ? await QuantityPriceSlab.insertMany(
          req.body.slabs.map((s: { minQty: number; maxQty?: number; pricePaise: number }) => ({
            productId: product._id,
            wholesalerId: w._id,
            minQty: s.minQty,
            maxQty: s.maxQty,
            pricePaise: s.pricePaise,
          }))
        )
      : [];
    return ok(res, created, 'Quantity pricing slabs updated');
  })
);

// Dispatch & Delivery tracking for Wholesaler orders
router.get(
  '/deliveries',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const w = await getApprovedWholesaler(req.user!._id);
    const orders = await Order.find({ sellerType: 'wholesaler', sellerId: w._id })
      .populate('buyerId', 'fullName mobile email')
      .sort({ createdAt: -1 })
      .lean();
    const orderIds = orders.map((o) => o._id);
    const deliveries = await Delivery.find({ orderId: { $in: orderIds } }).lean();
    const delMap = new Map(deliveries.map((d) => [String(d.orderId), d]));
    return ok(
      res,
      orders.map((o) => ({
        order: o,
        delivery: delMap.get(String(o._id)) || null,
      }))
    );
  })
);

// Payments received for Wholesaler orders
router.get(
  '/payments',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const w = await getApprovedWholesaler(req.user!._id);
    const orders = await Order.find({ sellerType: 'wholesaler', sellerId: w._id }).select('_id orderNumber').lean();
    const orderIds = orders.map((o) => o._id);
    const [payments, refunds] = await Promise.all([
      Payment.find({ orderId: { $in: orderIds } })
        .populate('orderId', 'orderNumber totalPaise status')
        .populate('payerId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .lean(),
      Refund.find({ orderId: { $in: orderIds } })
        .populate('orderId', 'orderNumber')
        .sort({ createdAt: -1 })
        .lean(),
    ]);
    return ok(res, { payments, refunds });
  })
);

// Wholesaler Settlements
router.get(
  '/settlements',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const w = await getApprovedWholesaler(req.user!._id);
    const settlements = await Settlement.find({ sellerType: 'wholesaler', sellerId: w._id })
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, settlements);
  })
);

// Returns & Complaints
router.get(
  '/returns',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const w = await getApprovedWholesaler(req.user!._id);
    const returns = await B2BReturn.find({ wholesalerId: w._id })
      .populate('buyerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, returns);
  })
);

router.patch(
  '/returns/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      status: z.enum(['approved', 'rejected', 'replacement_dispatched', 'resolved']),
      resolutionNotes: z.string().min(2).optional(),
      restockItems: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const w = await getApprovedWholesaler(req.user!._id);
    const ret = await B2BReturn.findOne({ _id: req.params.id, wholesalerId: w._id });
    if (!ret) throw new AppError(404, 'Return claim not found', 'NOT_FOUND');

    ret.status = req.body.status;
    if (req.body.resolutionNotes) ret.resolutionNotes = req.body.resolutionNotes;

    const shouldRestock =
      !ret.stockRestored &&
      req.body.status === 'resolved' &&
      (req.body.restockItems === true || ret.type === 'return');
    if (shouldRestock && Array.isArray(ret.items) && ret.items.length > 0) {
      let restoredAny = false;
      for (const item of ret.items) {
        if (item.restockable === false || (item.returnQty || 0) <= 0) continue;
        await executeStockInWorkflow({
          wholesalerId: w._id,
          productId: String(item.productId),
          quantity: item.returnQty,
          sourceType: 'return_receipt',
          sourceRef: ret.returnNumber,
          remarks: `Return receipt from B2B claim ${ret.returnNumber} (Order ${ret.orderNumber})`,
          requireVerification: false,
          idempotencyKey: `B2B_RET_${ret._id}_${item.productId}`,
          actorId: req.user!._id,
          actorName: req.user!.fullName || 'Wholesaler',
        });
        restoredAny = true;
      }
      if (restoredAny) {
        ret.stockRestored = true;
        ret.restockReferenceId = ret.returnNumber;
      }
    }

    await ret.save();

    await notificationService.dispatch({
      userId: String(ret.buyerId),
      event: 'B2B_RETURN_UPDATED',
      title: `Return ${ret.returnNumber} ${req.body.status}`,
      message: req.body.resolutionNotes || `Wholesaler updated claim status to ${req.body.status}.`,
      metadata: { returnId: String(ret._id), orderNumber: ret.orderNumber },
    });

    return ok(res, ret, 'Return / complaint status updated');
  })
);

// Notifications feed
router.get(
  '/notifications',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const items = await Notification.find({ userId: req.user!._id }).sort({ createdAt: -1 }).limit(50).lean();
    return ok(res, items);
  })
);

router.patch(
  '/notifications/:id/read',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    await Notification.updateOne({ _id: req.params.id, userId: req.user!._id }, { $set: { isRead: true } });
    return ok(res, { id: req.params.id, isRead: true });
  })
);

// Delivery Service Areas — GET & PUT Serviceable Pincodes
router.get(
  '/serviceable-pincodes',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const w = await getApprovedWholesaler(req.user!._id);
    const list =
      w.serviceablePincodes && w.serviceablePincodes.length > 0
        ? w.serviceablePincodes
        : /^\d{6}$/.test(w.pincode)
        ? [w.pincode]
        : [];

    if (!w.serviceablePincodes?.length && list.length > 0) {
      w.serviceablePincodes = list;
      await w.save();
    }

    return ok(res, {
      wholesalerId: String(w._id),
      wholesalerCode: w.wholesalerCode,
      companyName: w.companyName,
      businessPincode: w.pincode,
      serviceablePincodes: list,
      totalLocations: list.length,
      updatedAt: w.updatedAt,
    });
  })
);

router.put(
  '/serviceable-pincodes',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      serviceablePincodes: z
        .array(z.string().trim().regex(/^\d{6}$/, 'Each serviceable pincode must be exactly 6 digits'))
        .min(1, 'At least one serviceable pincode is required'),
      businessPincode: z
        .string()
        .trim()
        .regex(/^\d{6}$/, 'Business pincode must be exactly 6 digits')
        .optional(),
      includeBusinessPincode: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const w = await getApprovedWholesaler(req.user!._id);
    const previousPincodes = [...(w.serviceablePincodes || [])];

    if (req.body.businessPincode) {
      w.pincode = req.body.businessPincode;
    }

    const dedup = new Set<string>(req.body.serviceablePincodes as string[]);
    if (req.body.includeBusinessPincode && /^\d{6}$/.test(w.pincode)) {
      dedup.add(w.pincode);
    }

    w.serviceablePincodes = Array.from(dedup);
    await w.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_SERVICE_PINCODES_UPDATED',
      resourceType: 'Wholesaler',
      resourceId: String(w._id),
      req,
      details: {
        previousPincodes,
        serviceablePincodes: w.serviceablePincodes,
        businessPincode: w.pincode,
      },
    });

    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Wholesaler',
      aggregateId: String(w._id),
      targetRoles: ['customer', 'business_buyer', 'super_admin', 'admin'],
      payload: {
        kind: 'WHOLESALER_PINCODES_UPDATED',
        wholesalerId: String(w._id),
        serviceablePincodes: w.serviceablePincodes,
      },
    });

    return ok(
      res,
      {
        wholesalerId: String(w._id),
        wholesalerCode: w.wholesalerCode,
        companyName: w.companyName,
        businessPincode: w.pincode,
        serviceablePincodes: w.serviceablePincodes,
        totalLocations: w.serviceablePincodes.length,
        updatedAt: w.updatedAt,
      },
      `Saved ${w.serviceablePincodes.length} serviceable delivery pincode(s)`
    );
  })
);

// Mount modular Enterprise Wholesaler ERP routes
router.use(wholesalerErpCatalogRoutes);
router.use(wholesalerErpOperationsRoutes);

export default router;
