import fs from 'fs';
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../config/env.js';
import {
  B2BCategoryConfig,
  BusinessProfile,
  Wholesaler,
} from '../../models/Business.js';
import { Payment, SupplierCreditAccount } from '../../models/Finance.js';
import { Order, RFQ } from '../../models/Orders.js';
import { Address, OTPRequest, RoleName, User, UserRole } from '../../models/User.js';
import { authenticate, AuthenticatedRequest, recordAudit, resolveAdminPermissions } from '../../middleware/auth.js';
import { apiLimiter, authLimiter, otpLimiter, validate } from '../../middleware/security.js';
import { resolvePrivateKycPath, savePrivateKycDocument } from '../../integrations/cloudinary.js';
import { otpAdapter } from '../../integrations/adapters.js';
import { notificationService } from '../../services/notifications.js';
import { publishDomainEvent } from '../../services/events.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { generateOtpCode, generateRef, sha256, signHmac, verifyHmac } from '../../utils/crypto.js';
import { createSessionTokens, verifyOtpOrThrow, verifyPasswordWithLockout } from '../auth/auth.routes.js';

const router = Router();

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

export function createDocumentPreviewToken(fileKey: string): string {
  return signHmac(`kyc_file:${fileKey}`, env.JWT_ACCESS_SECRET);
}

export function attachSignedDocumentUrls(documents: unknown) {
  if (!documents || typeof documents !== 'object') return documents;
  const docs = { ...(documents as Record<string, unknown>) };
  const keys = ['panCard', 'businessCertificate', 'gstCertificate', 'shopPhoto', 'ownerPhoto'];
  for (const key of keys) {
    const entry = docs[key] as Record<string, unknown> | undefined;
    if (entry && entry.fileKey) {
      const token = createDocumentPreviewToken(String(entry.fileKey));
      docs[key] = {
        ...entry,
        previewUrl:
          entry.storageType === 'cloudinary' && entry.url
            ? String(entry.url)
            : `/api/business-buyers/documents/file/${encodeURIComponent(String(entry.fileKey))}?token=${token}`,
      };
    }
  }
  return docs;
}

function issueKycResubmissionToken(profileId: string, userId: string): string {
  return jwt.sign(
    { sub: userId, profileId, purpose: 'b2b_kyc_resubmit' },
    env.JWT_ACCESS_SECRET,
    { expiresIn: '2h' }
  );
}

function verifyKycResubmissionToken(rawToken?: string): { sub: string; profileId: string } | null {
  if (!rawToken) return null;
  try {
    const decoded = jwt.verify(rawToken, env.JWT_ACCESS_SECRET) as {
      sub: string;
      profileId: string;
      purpose: string;
    };
    if (decoded.purpose !== 'b2b_kyc_resubmit') return null;
    return { sub: decoded.sub, profileId: decoded.profileId };
  } catch {
    return null;
  }
}

async function resolveOwnerOrResubmitActor(req: Request): Promise<{ userId: string; profileId?: string; isAdmin?: boolean }> {
  const kycHeader = req.headers['x-kyc-token'];
  const kycToken = typeof kycHeader === 'string' ? kycHeader : undefined;
  const decodedKyc = verifyKycResubmissionToken(kycToken);
  if (decodedKyc) {
    return { userId: decodedKyc.sub, profileId: decodedKyc.profileId };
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
            adminAccess.permissions.includes('businesses.manage') ||
            adminAccess.permissions.includes('sellers.verify') ||
            user.roles.includes('super_admin'),
        };
      }
    } catch {
      // Fall through to error
    }
  }
  throw new AppError(401, 'Authentication or valid KYC verification token required', 'UNAUTHORIZED');
}

async function notifyAdminsBusinessSubmission(profile: InstanceType<typeof BusinessProfile>, isResubmission = false) {
  const admins = await User.find({
    roles: { $in: ['super_admin', 'admin', 'verification_officer'] },
    status: 'active',
  }).select('_id');

  const title = isResubmission
    ? `KYC Resubmitted: ${profile.businessName}`
    : `New B2B Business Registration: ${profile.businessName}`;
  const message = isResubmission
    ? `${profile.businessBuyerCode || profile.businessName} (${profile.mobile}) resubmitted verification documents.`
    : `Business Buyer ${profile.businessBuyerCode} (${profile.businessType}, ${profile.pincode}) registered and awaits KYC verification.`;

  await Promise.all(
    admins.map((a) =>
      notificationService.dispatch({
        userId: a._id,
        event: 'REGISTRATION',
        title,
        message,
        metadata: {
          businessProfileId: String(profile._id),
          businessBuyerCode: profile.businessBuyerCode,
          businessName: profile.businessName,
          mobile: profile.mobile,
        },
        dedupeKey: `${isResubmission ? 'b2b_resub' : 'b2b_reg'}:${profile._id}:${a._id}:${Date.now()}`,
      })
    )
  );

  await publishDomainEvent({
    eventType: 'NOTIFICATION_DISPATCHED',
    aggregateType: 'BusinessProfile',
    aggregateId: String(profile._id),
    targetRoles: ['super_admin', 'admin', 'verification_officer'],
    payload: {
      kind: isResubmission ? 'BUSINESS_BUYER_RESUBMITTED' : 'BUSINESS_BUYER_REGISTERED',
      businessProfileId: String(profile._id),
      businessBuyerCode: profile.businessBuyerCode,
      businessName: profile.businessName,
      businessType: profile.businessType,
    },
  });
}

// 1. Upload KYC Document (JPG, JPEG, PNG, WEBP, PDF up to 5MB) -> Server-side private storage
router.post(
  '/upload-kyc',
  apiLimiter,
  uploadKyc.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw new AppError(400, 'Please select a KYC document file to upload (field: file)', 'MISSING_FILE');
    }
    const saved = await savePrivateKycDocument({
      buffer: req.file.buffer,
      mimetype: req.file.mimetype,
      originalName: req.file.originalname,
      folder: 'kiranasetu/business-docs',
    });

    const previewToken = createDocumentPreviewToken(saved.fileKey);
    const secureUrl =
      saved.storageType === 'cloudinary'
        ? saved.url
        : `/api/business-buyers/documents/file/${encodeURIComponent(saved.fileKey)}`;
    const previewUrl =
      saved.storageType === 'cloudinary'
        ? saved.url
        : `${secureUrl}?token=${previewToken}`;

    return ok(
      res,
      {
        ...saved,
        url: secureUrl,
        previewUrl,
        previewToken,
      },
      'KYC document uploaded securely',
      201
    );
  })
);

// 2. Serve private KYC document securely (never exposed via unauthenticated static dir)
router.get(
  '/documents/file/:fileKey',
  asyncHandler(async (req, res) => {
    const fileKey = String(req.params.fileKey || '');
    const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
    const hasValidSignedPreview = queryToken
      ? verifyHmac(`kyc_file:${fileKey}`, queryToken, env.JWT_ACCESS_SECRET)
      : false;

    if (!hasValidSignedPreview) {
      const actor = await resolveOwnerOrResubmitActor(req);
      if (!actor.isAdmin) {
        const ownsFile = await BusinessProfile.exists({
          userId: actor.userId,
          $or: [
            { 'documents.panCard.fileKey': fileKey },
            { 'documents.businessCertificate.fileKey': fileKey },
            { 'documents.gstCertificate.fileKey': fileKey },
            { 'documents.shopPhoto.fileKey': fileKey },
            { 'documents.ownerPhoto.fileKey': fileKey },
          ],
        });
        if (!ownsFile) {
          throw new AppError(403, 'Not authorized to access this KYC document', 'FORBIDDEN_DOCUMENT');
        }
      }
    }

    const filePath = resolvePrivateKycPath(fileKey);
    if (!fs.existsSync(filePath)) {
      throw new AppError(404, 'Document file not found', 'DOCUMENT_NOT_FOUND');
    }
    const ext = fileKey.slice(fileKey.lastIndexOf('.')).toLowerCase();
    res.setHeader('Content-Type', MIME_BY_EXT[ext] || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${fileKey}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    fs.createReadStream(filePath).pipe(res);
  })
);

const docItemSchema = z.object({
  url: z.string().min(1),
  fileKey: z.string().optional(),
  publicId: z.string().optional(),
  storageType: z.enum(['cloudinary', 'local_private']).optional(),
  mimeType: z.string().optional(),
  sizeBytes: z.number().optional(),
  name: z.string().optional(),
});

const registerBusinessBuyerSchema = z.object({
  businessName: z.string().min(2).max(160),
  businessType: z.string().min(2).max(100),
  businessMobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit business mobile number'),
  businessEmail: z.string().email('Enter a valid business email address'),
  businessAddress: z.string().min(5).max(300),
  pincode: z.string().regex(/^\d{6}$/, 'Enter a valid 6-digit pincode'),
  city: z.string().min(2).max(80),
  district: z.string().min(2).max(80),
  state: z.string().min(2).max(80),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, 'Enter a valid 15-character GSTIN')
    .optional()
    .or(z.literal('')),
  registrationNumber: z.string().max(80).optional().or(z.literal('')),
  ownerName: z.string().min(2).max(120),
  ownerMobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit owner mobile number'),
  ownerEmail: z.string().email('Enter a valid owner email').optional().or(z.literal('')),
  ownerAddress: z.string().min(5).max(300),
  ownerPincode: z.string().regex(/^\d{6}$/, 'Enter a valid 6-digit owner pincode'),
  ownerDistrict: z.string().min(2).max(80),
  ownerState: z.string().min(2).max(80),
  panNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, 'Enter a valid 10-character PAN number')
    .optional()
    .or(z.literal('')),
  password: z.string().min(6, 'Password must be at least 6 characters').max(100),
  documents: z.object({
    panCard: docItemSchema,
    businessCertificate: docItemSchema.optional(),
    gstCertificate: docItemSchema.optional(),
    shopPhoto: docItemSchema,
    ownerPhoto: docItemSchema,
  }),
  termsAccepted: z.literal(true, {
    errorMap: () => ({ message: 'You must accept the Terms and Conditions' }),
  }),
  privacyAccepted: z.literal(true, {
    errorMap: () => ({ message: 'You must accept the Privacy Policy' }),
  }),
});

// 3. Complete 4-Step Business Buyer Registration
router.post(
  '/register',
  authLimiter,
  validate(registerBusinessBuyerSchema),
  asyncHandler(async (req, res) => {
    const body = req.body;

    // Validate conditional GSTIN requirement against Admin B2B category config (Hotels & Supermarkets require GSTIN by default, small kirana stores do not)
    const categoryCfg = await B2BCategoryConfig.findOne({
      kind: 'business_buyer',
      name: body.businessType,
      isActive: true,
    });
    const gstinRequired = categoryCfg ? categoryCfg.requiresGstin : ['Hotels', 'Supermarkets'].includes(body.businessType);
    if (gstinRequired && !body.gstin) {
      throw new AppError(
        400,
        `GSTIN is required for business category "${body.businessType}"`,
        'GSTIN_REQUIRED_FOR_CATEGORY'
      );
    }

    // Prevent duplicate registrations using mobile, email, GSTIN or same business name + pincode
    const dupProfile = await BusinessProfile.findOne({
      $or: [
        { mobile: body.businessMobile },
        { businessEmail: body.businessEmail.toLowerCase() },
        ...(body.gstin ? [{ gstin: body.gstin.toUpperCase() }] : []),
        {
          businessName: new RegExp(`^${body.businessName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
          pincode: body.pincode,
        },
      ],
    });
    if (dupProfile) {
      throw new AppError(
        409,
        'A business registration already exists with this mobile number, email, GSTIN, or business name in this pincode.',
        'DUPLICATE_BUSINESS_REGISTRATION'
      );
    }

    const existingUser = await User.findOne({ mobile: body.businessMobile }).select('+passwordHash');
    if (existingUser) {
      throw new AppError(
        409,
        'Mobile number is already registered on RashanHub. Please use your business mobile number or log in.',
        'MOBILE_EXISTS'
      );
    }

    const passwordHash = await bcrypt.hash(body.password, 12);
    const roles: RoleName[] = ['customer', 'business_buyer'];
    const user = await User.create({
      fullName: body.ownerName,
      mobile: body.businessMobile,
      email: body.businessEmail.toLowerCase(),
      passwordHash,
      roles,
      activeRole: 'customer',
      status: 'active',
    });

    await UserRole.create([
      { userId: user._id, role: 'customer', approvalStatus: 'approved' },
      { userId: user._id, role: 'business_buyer', approvalStatus: 'pending' },
    ]);

    const businessBuyerCode = generateRef('BB');
    const now = new Date();
    const profile = await BusinessProfile.create({
      userId: user._id,
      businessBuyerCode,
      businessName: body.businessName,
      ownerName: body.ownerName,
      mobile: body.businessMobile,
      businessEmail: body.businessEmail.toLowerCase(),
      businessType: body.businessType,
      businessAddress: body.businessAddress,
      pincode: body.pincode,
      city: body.city,
      district: body.district,
      state: body.state,
      gstin: body.gstin || undefined,
      registrationNumber: body.registrationNumber || undefined,
      ownerMobile: body.ownerMobile,
      ownerEmail: body.ownerEmail ? body.ownerEmail.toLowerCase() : undefined,
      ownerAddress: body.ownerAddress,
      ownerPincode: body.ownerPincode,
      ownerDistrict: body.ownerDistrict,
      ownerState: body.ownerState,
      panNumber: body.panNumber || undefined,
      panStatus: 'pending',
      documents: body.documents,
      verificationStatus: 'pending',
      termsAcceptedAt: now,
      privacyAcceptedAt: now,
      submittedAt: now,
    });

    await Address.create({
      userId: user._id,
      label: 'Business',
      recipientName: body.businessName,
      mobile: body.businessMobile,
      line1: body.businessAddress,
      pincode: body.pincode,
      city: body.city,
      state: body.state,
      addressType: 'business',
      isDefault: true,
    });

    await notificationService.dispatch({
      userId: user._id,
      event: 'REGISTRATION',
      title: `Registration Received (${businessBuyerCode})`,
      message: `Your business registration for "${body.businessName}" has been submitted for Admin KYC review.`,
      metadata: { businessBuyerCode, businessProfileId: String(profile._id) },
    });

    await notifyAdminsBusinessSubmission(profile, false);

    await recordAudit({
      actorId: user._id,
      actorRole: 'business_buyer',
      action: 'BUSINESS_BUYER_REGISTERED',
      resourceType: 'BusinessProfile',
      resourceId: String(profile._id),
      details: {
        businessBuyerCode,
        businessName: profile.businessName,
        businessType: profile.businessType,
        pincode: profile.pincode,
      },
      req,
    });

    const resubmissionToken = issueKycResubmissionToken(String(profile._id), String(user._id));

    return ok(
      res,
      {
        businessProfile: {
          _id: profile._id,
          businessBuyerCode: profile.businessBuyerCode,
          businessName: profile.businessName,
          businessType: profile.businessType,
          verificationStatus: profile.verificationStatus,
          submittedAt: profile.submittedAt,
        },
        resubmissionToken,
      },
      'Business buyer registration submitted. Awaiting Admin KYC approval.',
      201
    );
  })
);

function buildUnapprovedResponsePayload(profile: InstanceType<typeof BusinessProfile>) {
  const statusMessages: Record<string, string> = {
    pending: 'Your business account is awaiting Admin KYC verification.',
    under_review: 'Your business KYC application is currently under review by our verification team.',
    additional_docs_required: 'Admin requested additional or updated KYC documents before approval.',
    rejected: `Your business application was rejected${profile.rejectionReason ? `: ${profile.rejectionReason}` : '.'}`,
    suspended: `Your business buyer account has been suspended${profile.suspensionReason ? `: ${profile.suspensionReason}` : '.'}`,
  };
  return {
    message: statusMessages[profile.verificationStatus] || 'Business buyer account is not approved.',
    details: {
      verificationStatus: profile.verificationStatus,
      businessBuyerCode: profile.businessBuyerCode,
      businessName: profile.businessName,
      mobile: profile.mobile,
      submittedAt: profile.submittedAt,
      rejectionReason: profile.rejectionReason,
      suspensionReason: profile.suspensionReason,
      requestedDocuments: profile.requestedDocuments || [],
      canResubmitDocuments: ['additional_docs_required', 'rejected'].includes(profile.verificationStatus),
      resubmissionToken: ['additional_docs_required', 'rejected', 'pending', 'under_review'].includes(
        profile.verificationStatus
      )
        ? issueKycResubmissionToken(String(profile._id), String(profile.userId))
        : undefined,
    },
  };
}

// 4. B2B Login — Phone + Password (enforces Admin verification gate strictly)
router.post(
  '/login',
  authLimiter,
  validate(
    z.object({
      mobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit registered mobile number'),
      password: z.string().min(1, 'Password is required'),
      rememberDevice: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req, res) => {
    const { mobile, password, rememberDevice } = req.body;
    const user = await User.findOne({ mobile }).select('+passwordHash');
    if (!user || user.status === 'deleted' || user.status === 'suspended') {
      throw new AppError(401, 'Invalid mobile number or password', 'INVALID_CREDENTIALS');
    }

    await verifyPasswordWithLockout(user, password, req);

    const profile = await BusinessProfile.findOne({ userId: user._id });
    if (!profile) {
      throw new AppError(
        403,
        'No Business Buyer registration found for this mobile number. Please register your business first.',
        'BUSINESS_NOT_REGISTERED'
      );
    }

    // Clear password lockout counter since password succeeded
    user.failedLoginAttempts = 0;
    user.lockedUntil = undefined;

    if (profile.verificationStatus !== 'approved') {
      await user.save();
      const gate = buildUnapprovedResponsePayload(profile);
      await recordAudit({
        actorId: user._id,
        actorRole: 'business_buyer',
        action: 'B2B_LOGIN_BLOCKED_UNAPPROVED',
        resourceType: 'BusinessProfile',
        resourceId: String(profile._id),
        details: { verificationStatus: profile.verificationStatus },
        req,
      });
      throw new AppError(403, gate.message, 'B2B_ACCOUNT_NOT_APPROVED', gate.details);
    }

    if (!user.roles.includes('business_buyer')) {
      user.roles.push('business_buyer');
    }
    user.activeRole = 'business_buyer';
    user.lastLoginAt = new Date();
    await user.save();

    const roleRecords = await UserRole.find({ userId: user._id });
    const tokens = await createSessionTokens(user, req, res, rememberDevice);
    const adminAccess = await resolveAdminPermissions(user);

    await recordAudit({
      actorId: user._id,
      actorRole: 'business_buyer',
      action: 'B2B_BUYER_LOGIN',
      resourceType: 'BusinessProfile',
      resourceId: String(profile._id),
      details: { method: 'password', businessBuyerCode: profile.businessBuyerCode },
      req,
    });

    return ok(
      res,
      {
        user: {
          id: user._id,
          fullName: user.fullName,
          mobile: user.mobile,
          email: user.email,
          roles: user.roles,
          activeRole: user.activeRole,
          adminStaffRole: adminAccess.staffRoleCode,
          adminPermissions: adminAccess.permissions,
          roleApprovals: roleRecords.map((r) => ({ role: r.role, approvalStatus: r.approvalStatus })),
        },
        businessProfile: {
          ...profile.toObject(),
          documents: attachSignedDocumentUrls(profile.documents),
        },
        ...tokens,
      },
      'Business Buyer login successful'
    );
  })
);

// 5. B2B Login — Send OTP
router.post(
  '/send-otp',
  otpLimiter,
  validate(
    z.object({
      mobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit registered mobile number'),
    })
  ),
  asyncHandler(async (req, res) => {
    const { mobile } = req.body;
    const user = await User.findOne({ mobile }).select('_id status');
    if (!user || user.status === 'deleted' || user.status === 'suspended') {
      throw new AppError(404, 'No active business buyer account found for this mobile number', 'BUSINESS_NOT_FOUND');
    }
    const profile = await BusinessProfile.findOne({ userId: user._id }).select('verificationStatus businessBuyerCode');
    if (!profile) {
      throw new AppError(404, 'No business registration found for this mobile number', 'BUSINESS_NOT_REGISTERED');
    }

    const cooldownSeconds = 60;
    const expiresInSeconds = 300;
    const isDevMockServer = env.NODE_ENV !== 'production' && env.OTP_MODE === 'mock';

    if (!isDevMockServer && env.NODE_ENV !== 'test') {
      const recent = await OTPRequest.findOne({
        mobile,
        purpose: 'login',
        verifiedAt: { $exists: false },
        invalidatedAt: { $exists: false },
      }).sort({ createdAt: -1 });
      if (recent) {
        const elapsedSec = Math.floor(
          (Date.now() - (recent as unknown as { createdAt: Date }).createdAt.getTime()) / 1000
        );
        if (elapsedSec < cooldownSeconds) {
          throw new AppError(
            429,
            `Please wait ${cooldownSeconds - elapsedSec}s before requesting another OTP`,
            'OTP_COOLDOWN',
            { retryAfterSeconds: cooldownSeconds - elapsedSec }
          );
        }
      }
    }

    await OTPRequest.updateMany(
      { mobile, purpose: 'login', verifiedAt: { $exists: false }, invalidatedAt: { $exists: false } },
      { $set: { invalidatedAt: new Date() } }
    );

    const otp = generateOtpCode();
    const record = await OTPRequest.create({
      mobile,
      purpose: 'login',
      otpHash: sha256(otp),
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
    });

    const delivery = await otpAdapter.sendOtp(mobile, otp, 'b2b_login');

    return ok(
      res,
      {
        otpSessionId: String(record._id),
        expiresInSeconds,
        cooldownSeconds,
        verificationStatus: profile.verificationStatus,
        isDevTestMode: isDevMockServer,
        ...(isDevMockServer && delivery.devOtp ? { devOtp: delivery.devOtp } : {}),
        ...(isDevMockServer && delivery.devModeHint ? { devModeHint: delivery.devModeHint } : {}),
      },
      'Business OTP generated successfully'
    );
  })
);

// 6. B2B Login — Verify OTP
router.post(
  '/verify-otp',
  authLimiter,
  validate(
    z.object({
      mobile: z.string().regex(/^[6-9]\d{9}$/),
      otpCode: z.string().length(6, 'Enter the 6-digit OTP'),
      otpSessionId: z.string().optional(),
      rememberDevice: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req, res) => {
    const { mobile, otpCode, otpSessionId, rememberDevice } = req.body;
    await verifyOtpOrThrow(mobile, 'login', otpCode, otpSessionId);

    const user = await User.findOne({ mobile });
    if (!user || user.status === 'deleted' || user.status === 'suspended') {
      throw new AppError(401, 'Business buyer account inactive or suspended', 'INVALID_CREDENTIALS');
    }

    const profile = await BusinessProfile.findOne({ userId: user._id });
    if (!profile) {
      throw new AppError(403, 'No business buyer registration found', 'BUSINESS_NOT_REGISTERED');
    }

    if (profile.verificationStatus !== 'approved') {
      const gate = buildUnapprovedResponsePayload(profile);
      throw new AppError(403, gate.message, 'B2B_ACCOUNT_NOT_APPROVED', gate.details);
    }

    if (!user.roles.includes('business_buyer')) {
      user.roles.push('business_buyer');
    }
    user.activeRole = 'business_buyer';
    user.lastLoginAt = new Date();
    await user.save();

    const roleRecords = await UserRole.find({ userId: user._id });
    const tokens = await createSessionTokens(user, req, res, rememberDevice);
    const adminAccess = await resolveAdminPermissions(user);

    await recordAudit({
      actorId: user._id,
      actorRole: 'business_buyer',
      action: 'B2B_BUYER_LOGIN',
      resourceType: 'BusinessProfile',
      resourceId: String(profile._id),
      details: { method: 'otp', businessBuyerCode: profile.businessBuyerCode },
      req,
    });

    return ok(
      res,
      {
        user: {
          id: user._id,
          fullName: user.fullName,
          mobile: user.mobile,
          email: user.email,
          roles: user.roles,
          activeRole: user.activeRole,
          adminStaffRole: adminAccess.staffRoleCode,
          adminPermissions: adminAccess.permissions,
          roleApprovals: roleRecords.map((r) => ({ role: r.role, approvalStatus: r.approvalStatus })),
        },
        businessProfile: {
          ...profile.toObject(),
          documents: attachSignedDocumentUrls(profile.documents),
        },
        ...tokens,
      },
      'Business Buyer OTP verification successful'
    );
  })
);

// 7. Authenticated/Resubmission-Token Status & Profile Inspection
router.get(
  '/status',
  asyncHandler(async (req, res) => {
    const actor = await resolveOwnerOrResubmitActor(req);
    const profile = await BusinessProfile.findOne(
      actor.profileId ? { _id: actor.profileId } : { userId: actor.userId }
    );
    if (!profile) {
      throw new AppError(404, 'Business registration profile not found', 'BUSINESS_NOT_FOUND');
    }
    return ok(res, {
      ...profile.toObject(),
      documents: attachSignedDocumentUrls(profile.documents),
    });
  })
);

router.get(
  '/profile',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const profile = await BusinessProfile.findOne({ userId: req.user!._id });
    if (!profile) {
      throw new AppError(404, 'Business profile not found', 'BUSINESS_NOT_FOUND');
    }
    const [
      orders,
      activeRfqsCount,
      creditAccounts,
      pendingPayments,
      wholesalerCount,
    ] = await Promise.all([
      Order.find({ buyerId: req.user!._id, orderType: 'b2b' }).select('status totalPaise wholesalerId').lean(),
      RFQ.countDocuments({ buyerId: req.user!._id, status: { $in: ['open', 'quoted'] } }),
      SupplierCreditAccount.find({ buyerId: req.user!._id, status: 'active' }).lean(),
      Payment.find({ payerId: req.user!._id, status: 'pending' }).select('amountPaise').lean(),
      Wholesaler.countDocuments({ verificationStatus: 'approved' }),
    ]);

    const totalPurchasesPaise = orders
      .filter((o) => !['cancelled', 'rejected'].includes(o.status))
      .reduce((sum, o) => sum + (o.totalPaise || 0), 0);
    const pendingOrdersCount = orders.filter((o) =>
      ['pending', 'accepted', 'packed', 'dispatched', 'in_transit'].includes(o.status)
    ).length;
    const completedOrdersCount = orders.filter((o) => o.status === 'delivered').length;
    const pendingPaymentsPaise = pendingPayments.reduce((s, p) => s + (p.amountPaise || 0), 0);
    const outstandingCreditPaise = creditAccounts.reduce((s, c) => s + (c.outstandingPaise || 0), 0);
    const creditLimitPaise = creditAccounts.reduce((s, c) => s + (c.creditLimitPaise || 0), 0);

    return ok(res, {
      profile: {
        ...profile.toObject(),
        documents: attachSignedDocumentUrls(profile.documents),
      },
      metrics: {
        totalPurchasesPaise,
        pendingOrders: pendingOrdersCount,
        completedOrders: completedOrdersCount,
        pendingPaymentsPaise,
        outstandingCreditPaise,
        creditLimitPaise,
        availableCreditPaise: Math.max(0, creditLimitPaise - outstandingCreditPaise),
        savedSuppliersCount: creditAccounts.length || Math.min(3, wholesalerCount),
        activeRfqsCount,
      },
    });
  })
);

// 8. Resubmit or Update KYC Documents (when additional_docs_required or rejected, or updating optional cert)
router.put(
  '/documents',
  validate(
    z.object({
      documents: z.object({
        panCard: docItemSchema.optional(),
        businessCertificate: docItemSchema.optional(),
        gstCertificate: docItemSchema.optional(),
        shopPhoto: docItemSchema.optional(),
        ownerPhoto: docItemSchema.optional(),
      }),
      panNumber: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/)
        .optional()
        .or(z.literal('')),
      gstin: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/)
        .optional()
        .or(z.literal('')),
    })
  ),
  asyncHandler(async (req, res) => {
    const actor = await resolveOwnerOrResubmitActor(req);
    const profile = await BusinessProfile.findOne(
      actor.profileId ? { _id: actor.profileId } : { userId: actor.userId }
    );
    if (!profile) {
      throw new AppError(404, 'Business profile not found', 'BUSINESS_NOT_FOUND');
    }

    const currentDocs = ((profile.documents as unknown as Record<string, unknown>) || {});
    profile.documents = {
      ...currentDocs,
      ...req.body.documents,
    } as typeof profile.documents;

    if (req.body.panNumber !== undefined) profile.panNumber = req.body.panNumber || undefined;
    if (req.body.gstin !== undefined) profile.gstin = req.body.gstin || undefined;

    if (['additional_docs_required', 'rejected'].includes(profile.verificationStatus)) {
      profile.verificationStatus = 'pending';
      profile.rejectionReason = undefined;
      profile.requestedDocuments = [];
      profile.submittedAt = new Date();
      await UserRole.updateOne(
        { userId: profile.userId, role: 'business_buyer' },
        { approvalStatus: 'pending' },
        { upsert: true }
      );
    }

    await profile.save();
    await notifyAdminsBusinessSubmission(profile, true);

    await recordAudit({
      actorId: actor.userId,
      actorRole: 'business_buyer',
      action: 'BUSINESS_KYC_RESUBMITTED',
      resourceType: 'BusinessProfile',
      resourceId: String(profile._id),
      details: { updatedKeys: Object.keys(req.body.documents || {}) },
      req,
    });

    return ok(
      res,
      {
        ...profile.toObject(),
        documents: attachSignedDocumentUrls(profile.documents),
      },
      'KYC documents updated and returned to Admin verification queue'
    );
  })
);

export default router;
