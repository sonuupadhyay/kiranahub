import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { Address, OTPRequest, RoleName, Session, User, UserRole } from '../../models/User.js';
import { BusinessProfile, DeliveryPartner, Shop, Wholesaler } from '../../models/Business.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { generateOtpCode, sha256 } from '../../utils/crypto.js';
import { otpAdapter } from '../../integrations/adapters.js';
import { authenticate, AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { authLimiter, otpLimiter, validate } from '../../middleware/security.js';

const router = Router();

function signAccessToken(user: { _id: unknown; activeRole: RoleName; roles: RoleName[] }) {
  return jwt.sign(
    { sub: String(user._id), activeRole: user.activeRole, roles: user.roles },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'] }
  );
}

async function createSessionTokens(
  user: { _id: unknown; activeRole: RoleName; roles: RoleName[] },
  req: Request
) {
  const accessToken = signAccessToken(user);
  const rawRefresh = jwt.sign(
    { sub: String(user._id), jti: `${Date.now()}-${Math.random()}` },
    env.JWT_REFRESH_SECRET,
    { expiresIn: `${env.JWT_REFRESH_TTL_DAYS}d` }
  );
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 86400000);
  await Session.create({
    userId: user._id,
    refreshTokenHash: sha256(rawRefresh),
    userAgent: req.headers['user-agent'],
    ipAddress: req.ip,
    expiresAt,
  });
  return { accessToken, refreshToken: rawRefresh };
}

const otpReqSchema = z.object({
  mobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number'),
  purpose: z.enum(['register', 'login', 'forgot_password', 'verify_action']).default('login'),
});

router.post(
  '/otp/request',
  otpLimiter,
  validate(otpReqSchema),
  asyncHandler(async (req, res) => {
    const { mobile, purpose } = req.body;
    const otpCode = generateOtpCode();
    await OTPRequest.create({
      mobile,
      purpose,
      otpHash: sha256(otpCode),
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });
    const delivery = await otpAdapter.sendOtp(mobile, otpCode, purpose);
    return ok(
      res,
      {
        mobile,
        purpose,
        expiresInSeconds: 600,
        ...(delivery.devModeHint ? { devModeHint: delivery.devModeHint } : {}),
      },
      'OTP dispatched successfully'
    );
  })
);

async function verifyOtpOrThrow(mobile: string, purpose: string, otpCode: string) {
  const record = await OTPRequest.findOne({ mobile, purpose, verifiedAt: { $exists: false } }).sort({
    createdAt: -1,
  });
  if (!record || record.expiresAt < new Date()) {
    throw new AppError(400, 'OTP expired or not found', 'OTP_EXPIRED');
  }
  if (record.attempts >= 5) {
    throw new AppError(429, 'Too many wrong OTP attempts', 'OTP_LOCKED');
  }
  if (record.otpHash !== sha256(otpCode)) {
    record.attempts += 1;
    await record.save();
    throw new AppError(400, 'Invalid OTP code', 'INVALID_OTP');
  }
  record.verifiedAt = new Date();
  await record.save();
}

const registerSchema = z.object({
  fullName: z.string().min(2).max(120),
  mobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number'),
  email: z.string().email().optional().or(z.literal('')),
  password: z.string().min(6).max(100).optional(),
  otpCode: z.string().length(6).optional(),
  addressLine1: z.string().min(3).default('Bhopal Local Address'),
  pincode: z.string().regex(/^\d{6}$/, 'Enter valid 6-digit pincode').default('462001'),
  city: z.string().default('Bhopal'),
  state: z.string().default('Madhya Pradesh'),
  lat: z.number().optional(),
  lng: z.number().optional(),
  requestedRole: z
    .enum(['customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler', 'delivery_partner'])
    .default('customer'),
});

router.post(
  '/register',
  authLimiter,
  validate(registerSchema),
  asyncHandler(async (req, res) => {
    const body = req.body;
    const existing = await User.findOne({ mobile: body.mobile });
    if (existing) {
      throw new AppError(409, 'Mobile number already registered', 'MOBILE_EXISTS');
    }
    if (!body.password && !body.otpCode) {
      throw new AppError(400, 'Either password or OTP code is required', 'AUTH_INPUT_REQUIRED');
    }
    if (body.otpCode) {
      await verifyOtpOrThrow(body.mobile, 'register', body.otpCode);
    }

    const passwordHash = body.password ? await bcrypt.hash(body.password, 12) : undefined;
    const roles: RoleName[] =
      body.requestedRole === 'customer' ? ['customer'] : ['customer', body.requestedRole];

    const user = await User.create({
      fullName: body.fullName,
      mobile: body.mobile,
      email: body.email || undefined,
      passwordHash,
      roles,
      activeRole: 'customer',
      lastLoginAt: new Date(),
    });

    await UserRole.create({ userId: user._id, role: 'customer', approvalStatus: 'approved' });
    if (body.requestedRole !== 'customer') {
      const autoApprove = body.requestedRole === 'business_buyer' ? 'pending' : 'pending';
      await UserRole.create({
        userId: user._id,
        role: body.requestedRole,
        approvalStatus: autoApprove,
      });
    }

    await Address.create({
      userId: user._id,
      label: 'Primary',
      recipientName: body.fullName,
      mobile: body.mobile,
      line1: body.addressLine1,
      pincode: body.pincode,
      city: body.city,
      state: body.state,
      location: {
        type: 'Point',
        coordinates: [body.lng ?? 77.4126, body.lat ?? 23.2599],
      },
      isDefault: true,
    });

    const tokens = await createSessionTokens(user, req);
    await recordAudit({
      actorId: user._id,
      actorRole: user.activeRole,
      action: 'USER_REGISTERED',
      resourceType: 'User',
      resourceId: String(user._id),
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
        },
        ...tokens,
      },
      'Account registered successfully',
      201
    );
  })
);

const loginSchema = z.object({
  mobile: z.string().regex(/^[6-9]\d{9}$/),
  password: z.string().optional(),
  otpCode: z.string().length(6).optional(),
});

router.post(
  '/login',
  authLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const { mobile, password, otpCode } = req.body;
    const user = await User.findOne({ mobile }).select('+passwordHash');
    if (!user || user.status === 'deleted' || user.status === 'suspended') {
      throw new AppError(401, 'Invalid credentials or suspended account', 'INVALID_CREDENTIALS');
    }

    if (otpCode) {
      await verifyOtpOrThrow(mobile, 'login', otpCode);
    } else if (password) {
      if (!user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
        throw new AppError(401, 'Invalid mobile number or password', 'INVALID_CREDENTIALS');
      }
    } else {
      throw new AppError(400, 'Provide password or OTP code', 'AUTH_INPUT_REQUIRED');
    }

    user.lastLoginAt = new Date();
    await user.save();

    const roleRecords = await UserRole.find({ userId: user._id });
    const tokens = await createSessionTokens(user, req);

    await recordAudit({
      actorId: user._id,
      actorRole: user.activeRole,
      action: 'USER_LOGIN',
      resourceType: 'User',
      resourceId: String(user._id),
      req,
    });

    return ok(res, {
      user: {
        id: user._id,
        fullName: user.fullName,
        mobile: user.mobile,
        email: user.email,
        roles: user.roles,
        activeRole: user.activeRole,
        roleApprovals: roleRecords.map((r) => ({ role: r.role, approvalStatus: r.approvalStatus })),
      },
      ...tokens,
    });
  })
);

router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const refreshToken = req.body?.refreshToken || req.cookies?.refreshToken;
    if (!refreshToken) {
      throw new AppError(401, 'Refresh token missing', 'MISSING_REFRESH_TOKEN');
    }

    let decoded: { sub: string };
    try {
      decoded = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET) as { sub: string };
    } catch {
      throw new AppError(401, 'Invalid refresh token', 'INVALID_REFRESH_TOKEN');
    }

    const tokenHash = sha256(refreshToken);
    const session = await Session.findOne({ refreshTokenHash: tokenHash });
    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      throw new AppError(401, 'Session expired or revoked', 'SESSION_REVOKED');
    }

    session.revokedAt = new Date();
    await session.save();

    const user = await User.findById(decoded.sub);
    if (!user || user.status !== 'active') {
      throw new AppError(401, 'User unavailable', 'USER_UNAVAILABLE');
    }

    const tokens = await createSessionTokens(user, req);
    return ok(res, tokens, 'Token rotated');
  })
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const refreshToken = req.body?.refreshToken || req.cookies?.refreshToken;
    if (refreshToken) {
      await Session.updateOne({ refreshTokenHash: sha256(refreshToken) }, { revokedAt: new Date() });
    }
    return ok(res, { loggedOut: true }, 'Logged out');
  })
);

const forgotSchema = z.object({
  mobile: z.string().regex(/^[6-9]\d{9}$/),
  otpCode: z.string().length(6),
  newPassword: z.string().min(6).max(100),
});

router.post(
  '/forgot-password',
  authLimiter,
  validate(forgotSchema),
  asyncHandler(async (req, res) => {
    const { mobile, otpCode, newPassword } = req.body;
    await verifyOtpOrThrow(mobile, 'forgot_password', otpCode);
    const user = await User.findOne({ mobile });
    if (!user) throw new AppError(404, 'Account not found', 'NOT_FOUND');

    user.passwordHash = await bcrypt.hash(newPassword, 12);
    await user.save();
    await Session.updateMany({ userId: user._id, revokedAt: { $exists: false } }, { revokedAt: new Date() });

    return ok(res, { reset: true }, 'Password updated and all sessions invalidated');
  })
);

router.get(
  '/me',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const [roleRecords, shop, wholesaler, businessProfile, deliveryPartner] = await Promise.all([
      UserRole.find({ userId: user._id }),
      Shop.findOne({ ownerId: user._id }),
      Wholesaler.findOne({ ownerId: user._id }),
      BusinessProfile.findOne({ userId: user._id }),
      DeliveryPartner.findOne({ userId: user._id }),
    ]);

    return ok(res, {
      user: {
        id: user._id,
        fullName: user.fullName,
        mobile: user.mobile,
        email: user.email,
        roles: user.roles,
        activeRole: user.activeRole,
        notificationPrefs: user.notificationPrefs,
        wishlistProductIds: user.wishlistProductIds,
      },
      roleApprovals: roleRecords.map((r) => ({ role: r.role, approvalStatus: r.approvalStatus })),
      linkedProfiles: {
        shop: shop ? { id: shop._id, name: shop.name, approvalStatus: shop.approvalStatus } : null,
        wholesaler: wholesaler
          ? { id: wholesaler._id, companyName: wholesaler.companyName, approvalStatus: wholesaler.approvalStatus }
          : null,
        businessProfile: businessProfile
          ? {
              id: businessProfile._id,
              businessName: businessProfile.businessName,
              verificationStatus: businessProfile.verificationStatus,
            }
          : null,
        deliveryPartner: deliveryPartner
          ? { id: deliveryPartner._id, verificationStatus: deliveryPartner.verificationStatus }
          : null,
      },
    });
  })
);

router.post(
  '/switch-role',
  authenticate,
  validate(z.object({ role: z.enum(['customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler', 'delivery_partner', 'super_admin']) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const targetRole = req.body.role as RoleName;
    if (!user.roles.includes(targetRole)) {
      throw new AppError(403, 'You do not hold this role', 'ROLE_NOT_ASSIGNED');
    }
    if (['retail_shopkeeper', 'wholesaler', 'delivery_partner'].includes(targetRole)) {
      const roleRec = await UserRole.findOne({ userId: user._id, role: targetRole });
      if (!roleRec || roleRec.approvalStatus !== 'approved') {
        throw new AppError(403, `Role ${targetRole} requires Admin approval before activation`, 'ROLE_NOT_APPROVED');
      }
    }
    user.activeRole = targetRole;
    await user.save();
    const accessToken = signAccessToken(user);
    return ok(res, { activeRole: user.activeRole, accessToken }, 'Switched active role');
  })
);

router.patch(
  '/profile',
  authenticate,
  validate(
    z.object({
      fullName: z.string().min(2).max(120).optional(),
      email: z.string().email().optional(),
      notificationPrefs: z
        .object({
          inApp: z.boolean(),
          email: z.boolean(),
          sms: z.boolean(),
          whatsapp: z.boolean(),
        })
        .partial()
        .optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    if (req.body.fullName) user.fullName = req.body.fullName;
    if (req.body.email) user.email = req.body.email;
    if (req.body.notificationPrefs) {
      user.notificationPrefs = { ...user.notificationPrefs, ...req.body.notificationPrefs };
    }
    await user.save();
    return ok(res, user, 'Profile updated');
  })
);

router.post(
  '/delete-account',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    user.status = 'deletion_requested';
    user.deletionRequestedAt = new Date();
    await user.save();
    await Session.updateMany({ userId: user._id }, { revokedAt: new Date() });
    await recordAudit({
      actorId: user._id,
      actorRole: user.activeRole,
      action: 'ACCOUNT_DELETION_REQUESTED',
      resourceType: 'User',
      resourceId: String(user._id),
      req,
    });
    return ok(res, { status: user.status }, 'Account deletion request recorded');
  })
);

export default router;
