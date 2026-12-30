import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { Address, OTPRequest, RoleName, Session, User, UserRole } from '../../models/User.js';
import { BusinessProfile, DeliveryPartner, Shop, Wholesaler } from '../../models/Business.js';
import { AdminStaffAssignment } from '../../models/Enterprise.js';
import { RetailerStaffAuditLog, RetailerStaffMember } from '../../models/RetailerErp.js';
import { LoginHistory, RbacSecuritySettings } from '../../models/RbacManagement.js';
import { AuditLog } from '../../models/Platform.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { generateOtpCode, sha256 } from '../../utils/crypto.js';
import { otpAdapter } from '../../integrations/adapters.js';
import { authenticate, AuthenticatedRequest, recordAudit, resolveAdminPermissions } from '../../middleware/auth.js';
import { authLimiter, otpLimiter, validate } from '../../middleware/security.js';

const router = Router();

function signAccessToken(user: { _id: unknown; activeRole: RoleName; roles: RoleName[]; tokenVersion?: number }) {
  return jwt.sign(
    { sub: String(user._id), activeRole: user.activeRole, roles: user.roles, tv: user.tokenVersion || 0 },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'] }
  );
}

function parseUserAgentMeta(uaRaw?: string) {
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

async function logLoginEvent(params: {
  user?: InstanceType<typeof User> | null;
  mobile: string;
  portal: 'admin' | 'public';
  loginStatus: 'success' | 'failed' | 'deactivated_attempt' | 'locked' | 'logout' | 'session_expired';
  failureReason?: string;
  sessionId?: string;
  req: Request;
}) {
  try {
    const meta = parseUserAgentMeta(params.req.headers['user-agent']);
    let staffId: string | undefined;
    if (params.user?._id) {
      const assign = await AdminStaffAssignment.findOne({ userId: params.user._id }).select('staffId').lean();
      staffId = assign?.staffId;
    }
    await LoginHistory.create({
      userId: params.user?._id,
      staffId,
      fullName: params.user?.fullName || 'Unknown',
      email: params.user?.email,
      mobile: params.mobile,
      portal: params.portal,
      loginStatus: params.loginStatus,
      failureReason: params.failureReason,
      ipAddress: params.req.ip,
      sessionId: params.sessionId,
      ...meta,
    });
    if (params.user?._id) {
      const stf = await RetailerStaffMember.findOne({ userId: params.user._id })
        .select('_id shopId staffCode fullName roleCode status')
        .lean();
      if (stf) {
        if (params.loginStatus === 'success') {
          await RetailerStaffMember.updateOne({ _id: stf._id }, { $set: { lastLoginAt: new Date(), lastActiveAt: new Date() } });
        }
        const actionMap: Record<string, string> = {
          success: 'STAFF_LOGIN_SUCCESS',
          failed: 'STAFF_LOGIN_FAILED',
          deactivated_attempt: 'STAFF_LOGIN_BLOCKED',
          locked: 'STAFF_ACCOUNT_LOCKED',
          logout: 'STAFF_LOGOUT',
          session_expired: 'STAFF_SESSION_EXPIRED',
        };
        const logDoc = await RetailerStaffAuditLog.create({
          shopId: stf.shopId,
          actorId: params.user._id,
          actorName: stf.fullName || params.user.fullName,
          roleCode: stf.roleCode,
          staffMemberId: stf._id,
          staffCodeSnapshot: stf.staffCode,
          action: actionMap[params.loginStatus] || 'STAFF_LOGIN_EVENT',
          actionType: params.loginStatus,
          module: 'auth',
          description: params.failureReason || `Staff login ${params.loginStatus} (${meta.device} ${meta.browser})`,
          resourceType: 'Session',
          resourceId: params.sessionId,
          ipAddress: params.req.ip,
          deviceInfo: `${meta.device} • ${meta.browser} • ${meta.os}`,
          outcome: ['success', 'logout'].includes(params.loginStatus) ? 'success' : 'failure',
        });
        publishDomainEvent({
          eventType: 'staff:login-event',
          aggregateType: 'retailer_staff',
          aggregateId: String(stf._id),
          payload: {
            shopId: String(stf.shopId),
            staffMemberId: String(stf._id),
            loginStatus: params.loginStatus,
            auditId: String(logDoc._id),
          },
          targetRoles: ['retail_shopkeeper'],
        }).catch(() => undefined);
      }
    }
  } catch {
    // Non-blocking audit logging
  }
}

const REFRESH_COOKIE_NAME = 'refreshToken';

function setRefreshCookie(res: Response, rawRefresh: string, rememberDevice = true) {
  res.cookie(REFRESH_COOKIE_NAME, rawRefresh, {
    httpOnly: true,
    sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
    secure: env.NODE_ENV === 'production',
    path: '/api/auth',
    ...(rememberDevice ? { maxAge: 30 * 86400 * 1000 } : {}),
  });
}

let cachedSecSettings: { data: { failedLoginMaxAttempts?: number; failedLoginLockoutMinutes?: number; maxActiveSessionsPerStaff?: number; sessionExpirationHours?: number } | null; expiresAt: number } = {
  data: null,
  expiresAt: 0,
};

async function getSecuritySettingsCached() {
  if (env.NODE_ENV !== 'test' && cachedSecSettings.expiresAt > Date.now()) {
    return cachedSecSettings.data;
  }
  const doc = await RbacSecuritySettings.findOne({ key: 'default' })
    .select('failedLoginMaxAttempts failedLoginLockoutMinutes maxActiveSessionsPerStaff sessionExpirationHours')
    .lean();
  cachedSecSettings = {
    data: doc,
    expiresAt: Date.now() + 30_000,
  };
  return doc;
}

export async function createSessionTokens(
  user: { _id: unknown; activeRole: RoleName; roles: RoleName[]; tokenVersion?: number },
  req: Request,
  res?: Response,
  rememberDevice = true,
  portalRole?: RoleName
) {
  const effectiveUser = {
    _id: user._id,
    activeRole: portalRole || user.activeRole,
    roles: user.roles,
    tokenVersion: user.tokenVersion,
  };
  const sec = await getSecuritySettingsCached();
  const maxSessions = sec?.maxActiveSessionsPerStaff || 5;
  const sessionHours = sec?.sessionExpirationHours || (rememberDevice ? 24 * 30 : 24);
  const accessToken = signAccessToken(effectiveUser);
  const rawRefresh = jwt.sign(
    {
      sub: String(user._id),
      jti: `${Date.now()}-${Math.random()}`,
      ...(portalRole ? { portalRole } : {}),
    },
    env.JWT_REFRESH_SECRET,
    { expiresIn: `${rememberDevice ? 30 : 1}d` }
  );
  const expiresAt = new Date(Date.now() + (rememberDevice ? 30 * 86400000 : sessionHours * 3600000));
  if (user.roles.includes('admin') || user.roles.includes('super_admin')) {
    const activeSessions = await Session.find({
      userId: user._id,
      revokedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    })
      .select('_id')
      .sort({ createdAt: 1 })
      .lean();
    if (activeSessions.length >= maxSessions) {
      const oldestIds = activeSessions.slice(0, activeSessions.length - maxSessions + 1).map((s) => s._id);
      await Session.updateMany({ _id: { $in: oldestIds } }, { revokedAt: new Date() });
    }
  }
  const meta = parseUserAgentMeta(req.headers['user-agent']);
  const sessDoc = await Session.create({
    userId: user._id,
    refreshTokenHash: sha256(rawRefresh),
    userAgent: req.headers['user-agent'],
    deviceLabel: `${meta.browser} on ${meta.os} (${meta.device})`,
    rememberDevice: Boolean(rememberDevice),
    ipAddress: req.ip,
    expiresAt,
  });
  if (res) {
    setRefreshCookie(res, rawRefresh, rememberDevice);
  }
  return {
    accessToken,
    refreshToken: rawRefresh,
    sessionId: String(sessDoc._id),
    rememberDevice: Boolean(rememberDevice),
    sessionExpiresAt: expiresAt.toISOString(),
  };
}

const otpReqSchema = z.object({
  mobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number'),
  purpose: z.enum(['register', 'login', 'forgot_password', 'verify_action']).default('login'),
  portal: z.enum(['public', 'admin']).optional(),
});

router.post(
  '/otp/request',
  otpLimiter,
  validate(otpReqSchema),
  asyncHandler(async (req, res) => {
    const startedAt = Date.now();
    const requestId = (req as Request & { requestId?: string }).requestId;
    const { mobile, purpose, portal } = req.body;
    const cooldownSeconds = 60;
    const expiresInSeconds = 300; // 5 minutes
    const isDevMockServer = env.NODE_ENV !== 'production' && env.OTP_MODE === 'mock';

    if (!isDevMockServer && env.NODE_ENV !== 'test') {
      const recent = await OTPRequest.findOne({
        mobile,
        purpose,
        verifiedAt: { $exists: false },
        invalidatedAt: { $exists: false },
      })
        .select('createdAt')
        .sort({ createdAt: -1 })
        .lean();
      if (recent) {
        const elapsedSec = Math.floor((Date.now() - (recent as unknown as { createdAt: Date }).createdAt.getTime()) / 1000);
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

    const tLookup = Date.now();
    let adminUserId: unknown = undefined;
    if (portal === 'admin') {
      const user = await User.findOne({ mobile }).select('_id roles status activeRole').lean();
      if (!user || user.status !== 'active' || (!user.roles.includes('super_admin') && !user.roles.includes('admin'))) {
        logger.warn(
          { requestId, portal, mobileLast4: mobile.slice(-4), lookupMs: Date.now() - tLookup },
          'Admin OTP request rejected: unauthorized mobile'
        );
        throw new AppError(403, 'Mobile number is not authorized for the Admin portal', 'ADMIN_ACCESS_DENIED');
      }
      adminUserId = user._id;
    }
    const lookupMs = Date.now() - tLookup;

    // Invalidate any previous unused OTPs for this mobile & purpose
    await OTPRequest.updateMany(
      { mobile, purpose, verifiedAt: { $exists: false }, invalidatedAt: { $exists: false } },
      { invalidatedAt: new Date() }
    );

    const otpCode = generateOtpCode();
    const otpRecord = await OTPRequest.create({
      mobile,
      purpose,
      otpHash: sha256(otpCode),
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
    });

    const tProvider = Date.now();
    const delivery = await otpAdapter.sendOtp(mobile, otpCode, purpose);
    const providerMs = Date.now() - tProvider;

    if (!delivery.delivered) {
      await OTPRequest.updateOne({ _id: otpRecord._id }, { $set: { invalidatedAt: new Date() } });
      logger.error(
        {
          requestId,
          portal,
          purpose,
          mobileLast4: mobile.slice(-4),
          provider: delivery.provider,
          providerMs,
          totalMs: Date.now() - startedAt,
        },
        'OTP delivery failed'
      );
      throw new AppError(
        503,
        delivery.reason || 'OTP delivery failed. Please retry or use password login.',
        delivery.unconfigured ? 'OTP_PROVIDER_UNCONFIGURED' : 'OTP_DELIVERY_FAILED'
      );
    }

    if (portal === 'admin' && adminUserId) {
      setImmediate(() => {
        recordAudit({
          actorId: adminUserId as never,
          actorRole: 'admin_otp_request',
          action: 'ADMIN_OTP_GENERATED',
          resourceType: 'OTPRequest',
          resourceId: String(otpRecord._id),
          details: { otpMode: env.OTP_MODE, purpose, mobileLast4: mobile.slice(-4), provider: delivery.provider },
          req,
        }).catch(() => undefined);
      });
    }

    logger.info(
      {
        requestId,
        portal: portal || 'public',
        purpose,
        mobileLast4: mobile.slice(-4),
        provider: delivery.provider,
        lookupMs,
        providerMs,
        totalMs: Date.now() - startedAt,
      },
      'OTP generated and dispatched'
    );

    return ok(
      res,
      {
        mobile,
        purpose,
        otpSessionId: String(otpRecord._id),
        expiresInSeconds,
        resendCooldownSeconds: cooldownSeconds,
        otpMode: isDevMockServer ? 'mock' : 'live',
        isDevTestMode: isDevMockServer,
        ...(isDevMockServer && delivery.devOtp ? { devOtp: delivery.devOtp } : {}),
        ...(isDevMockServer && delivery.devModeHint ? { devModeHint: delivery.devModeHint } : {}),
      },
      'OTP generated successfully'
    );
  })
);

export async function verifyOtpOrThrow(mobile: string, purpose: string, otpCode: string, otpSessionId?: string) {
  const query: Record<string, unknown> = {
    mobile,
    purpose,
    verifiedAt: { $exists: false },
    invalidatedAt: { $exists: false },
  };
  if (otpSessionId) {
    query._id = otpSessionId;
  }
  const record = await OTPRequest.findOne(query).sort({ createdAt: -1 });
  if (!record || record.expiresAt < new Date()) {
    throw new AppError(400, 'OTP expired or invalidated. Please request a new OTP.', 'OTP_EXPIRED');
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

const fullNameSchema = z
  .string()
  .trim()
  .min(2)
  .max(120)
  .refine((val) => !/^\+?\d[\d\s()-]{6,16}$/.test(val), {
    message: 'Please enter your full name rather than a phone number',
  });

const registerSchema = z.object({
  fullName: fullNameSchema,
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
  termsAccepted: z.boolean().optional(),
  referralCode: z.string().trim().max(24).optional(),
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

    const referrer = body.referralCode
      ? await User.findOne({ referralCode: body.referralCode.trim().toUpperCase() }).select('_id').lean()
      : null;

    const user = await User.create({
      fullName: body.fullName,
      mobile: body.mobile,
      email: body.email || undefined,
      passwordHash,
      roles,
      activeRole: 'customer',
      termsAcceptedAt: body.termsAccepted ? new Date() : undefined,
      referredBy: referrer?._id,
      referralCode: `RH${body.mobile.slice(-4)}${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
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

    const tokens = await createSessionTokens(user, req, res, true);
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
          referralCode: user.referralCode,
        },
        ...tokens,
      },
      'Account registered successfully',
      201
    );
  })
);

const loginSchema = z
  .object({
    mobile: z.string().regex(/^[6-9]\d{9}$/).optional(),
    identifier: z.string().trim().min(3).max(160).optional(),
    password: z.string().optional(),
    otpCode: z.string().length(6).optional(),
    otpSessionId: z.string().optional(),
    rememberDevice: z.boolean().default(true),
    portal: z.enum(['customer', 'admin', 'shopkeeper', 'wholesaler', 'business', 'delivery']).optional(),
  })
  .refine((d) => Boolean((d.identifier || d.mobile || '').trim()), {
    message: 'Mobile number or email address is required',
  });

const PORTAL_TO_ROLE: Record<'customer' | 'shopkeeper' | 'wholesaler' | 'business' | 'delivery', RoleName> = {
  customer: 'customer',
  shopkeeper: 'retail_shopkeeper',
  wholesaler: 'wholesaler',
  business: 'business_buyer',
  delivery: 'delivery_partner',
};

export async function verifyPasswordWithLockout(
  user: InstanceType<typeof User>,
  password: string,
  req: Request,
  portal: 'admin' | 'public' = 'public'
) {
  const sec = await getSecuritySettingsCached();
  const maxAttempts = sec?.failedLoginMaxAttempts || 5;
  const lockoutMinutes = sec?.failedLoginLockoutMinutes || 15;
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
    await logLoginEvent({ user, mobile: user.mobile, portal, loginStatus: 'locked', failureReason: 'Account locked', req });
    throw new AppError(429, `Too many failed attempts. Account locked for ${mins} min(s).`, 'ACCOUNT_LOCKED');
  }
  if (!user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
    user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
    if (user.failedLoginAttempts >= maxAttempts) {
      user.lockedUntil = new Date(Date.now() + lockoutMinutes * 60 * 1000);
      await user.save();
      await logLoginEvent({ user, mobile: user.mobile, portal, loginStatus: 'locked', failureReason: `${maxAttempts} failed password attempts`, req });
      await recordAudit({
        actorId: user._id,
        actorRole: user.activeRole,
        action: 'ACCOUNT_LOCKED',
        resourceType: 'User',
        resourceId: String(user._id),
        details: { reason: `${maxAttempts} consecutive failed password attempts` },
        req,
      });
      throw new AppError(429, `Account locked for ${lockoutMinutes} minutes due to repeated failed attempts.`, 'ACCOUNT_LOCKED');
    }
    await user.save();
    await logLoginEvent({ user, mobile: user.mobile, portal, loginStatus: 'failed', failureReason: 'Invalid password', req });
    await recordAudit({
      actorId: user._id,
      actorRole: user.activeRole,
      action: 'USER_LOGIN_FAILED',
      resourceType: 'User',
      resourceId: String(user._id),
      details: { attempt: user.failedLoginAttempts },
      req,
    });
    throw new AppError(401, 'Invalid mobile number or password', 'INVALID_CREDENTIALS');
  }
}

router.post(
  '/login',
  authLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const { mobile, identifier, password, otpCode, otpSessionId, rememberDevice, portal } = req.body;
    const rawIdentifier = String(identifier || mobile || '').trim();
    const isMobile = /^[6-9]\d{9}$/.test(rawIdentifier);
    const user = await User.findOne(
      isMobile ? { mobile: rawIdentifier } : { email: rawIdentifier.toLowerCase() }
    ).select('+passwordHash');
    const auditMobile = user?.mobile || rawIdentifier;
    if (!user || ['deleted', 'suspended', 'blocked', 'rejected', 'inactive'].includes(user.status)) {
      await logLoginEvent({
        user,
        mobile: auditMobile,
        portal: 'public',
        loginStatus: user ? 'deactivated_attempt' : 'failed',
        failureReason: user ? `Account status: ${user.status}` : 'Account not found',
        req,
      });
      throw new AppError(401, 'Invalid credentials or restricted account', 'INVALID_CREDENTIALS');
    }

    if (otpCode) {
      if (!isMobile && !user.mobile) {
        throw new AppError(400, 'Registered mobile number is required for OTP login', 'AUTH_INPUT_REQUIRED');
      }
      await verifyOtpOrThrow(user.mobile, 'login', otpCode, otpSessionId);
    } else if (password) {
      await verifyPasswordWithLockout(user, password, req, 'public');
    } else {
      throw new AppError(400, 'Provide password or OTP code', 'AUTH_INPUT_REQUIRED');
    }

    const roleRecords = await UserRole.find({ userId: user._id });

    // Strict portal-role validation when portal context is declared
    let sessionRole: RoleName = user.activeRole;
    if (portal) {
      if (portal === 'admin') {
        if (!user.roles.includes('admin') && !user.roles.includes('super_admin')) {
          throw new AppError(403, 'Unauthorized: Admin portal credentials required.', 'PORTAL_ACCESS_DENIED');
        }
        sessionRole = user.roles.includes('super_admin') ? 'super_admin' : 'admin';
      } else {
        const expectedRole = PORTAL_TO_ROLE[portal as keyof typeof PORTAL_TO_ROLE];
        if (!user.roles.includes(expectedRole)) {
          await recordAudit({
            actorId: user._id,
            actorRole: user.activeRole,
            action: 'CROSS_PORTAL_LOGIN_DENIED',
            resourceType: 'User',
            resourceId: String(user._id),
            details: { attemptedPortal: portal, heldRoles: user.roles },
            req,
          });
          throw new AppError(
            403,
            `This account does not have ${expectedRole.replace(/_/g, ' ')} access for the ${portal} portal.`,
            'PORTAL_ACCESS_DENIED'
          );
        }
        if (['retail_shopkeeper', 'wholesaler', 'delivery_partner'].includes(expectedRole)) {
          const rec = roleRecords.find((r) => r.role === expectedRole);
          if (expectedRole === 'retail_shopkeeper') {
            const stfCheck = await RetailerStaffMember.findOne({ userId: user._id })
              .select('shopId status suspensionReason')
              .lean();
            if (stfCheck && stfCheck.status !== 'active') {
              await logLoginEvent({
                user,
                mobile: user.mobile,
                portal: 'public',
                loginStatus: 'deactivated_attempt',
                failureReason: stfCheck.suspensionReason || `Staff status: ${stfCheck.status}`,
                req,
              });
              throw new AppError(
                403,
                `Your retailer staff access is ${stfCheck.status.replace(/_/g, ' ')}. Contact the store owner.`,
                'STAFF_ACCESS_RESTRICTED'
              );
            }
            const linkedShop = await Shop.findOne({ $or: [{ ownerId: user._id }, { staffIds: user._id }] })
              .select('name retailerCode approvalStatus accountStatus rejectionReason blockedReason requestedDocuments suspendedUntil')
              .lean();
            if (linkedShop && (linkedShop.approvalStatus !== 'approved' || (linkedShop.accountStatus && linkedShop.accountStatus !== 'active'))) {
              throw new AppError(
                403,
                `Retailer account "${linkedShop.name}" is ${linkedShop.approvalStatus !== 'approved' ? linkedShop.approvalStatus.replace(/_/g, ' ') : linkedShop.accountStatus}.`,
                'SHOP_ACCOUNT_NOT_APPROVED',
                {
                  name: linkedShop.name,
                  retailerCode: linkedShop.retailerCode,
                  approvalStatus: linkedShop.approvalStatus,
                  accountStatus: linkedShop.accountStatus,
                  rejectionReason: linkedShop.rejectionReason,
                  blockedReason: linkedShop.blockedReason,
                  requestedDocuments: linkedShop.requestedDocuments || [],
                  suspendedUntil: linkedShop.suspendedUntil,
                }
              );
            }
          }
          if (!rec || rec.approvalStatus !== 'approved') {
            throw new AppError(
              403,
              `Your ${expectedRole.replace(/_/g, ' ')} role is currently ${rec?.approvalStatus || 'pending'} approval.`,
              'ROLE_NOT_APPROVED'
            );
          }
        }
        sessionRole = expectedRole;
      }
    }

    user.failedLoginAttempts = 0;
    user.lockedUntil = undefined;
    user.lastLoginAt = new Date();
    await user.save();

    const tokens = await createSessionTokens(user, req, res, rememberDevice, sessionRole);
    const adminAccess = await resolveAdminPermissions(user);
    await logLoginEvent({ user, mobile: user.mobile, portal: 'public', loginStatus: 'success', sessionId: tokens.sessionId, req });

    await recordAudit({
      actorId: user._id,
      actorRole: sessionRole,
      action: 'USER_LOGIN',
      resourceType: 'User',
      resourceId: String(user._id),
      details: { method: otpCode ? 'otp' : 'password', rememberDevice, portal: portal || 'unspecified', sessionRole },
      req,
    });

    return ok(res, {
      user: {
        id: user._id,
        fullName: user.fullName,
        mobile: user.mobile,
        email: user.email,
        roles: user.roles,
        activeRole: sessionRole,
        adminStaffRole: adminAccess.staffRoleCode,
        adminPermissions: adminAccess.permissions,
        adminDeniedPermissions: adminAccess.deniedPermissions,
        deliveryLocation: user.deliveryLocation || null,
        preferredLanguage: user.preferredLanguage || 'en',
        roleApprovals: roleRecords.map((r) => ({ role: r.role, approvalStatus: r.approvalStatus })),
      },
      ...tokens,
    });
  })
);

router.post(
  '/admin/login',
  authLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const startedAt = Date.now();
    const requestId = (req as Request & { requestId?: string }).requestId;
    const { mobile, password, otpCode, otpSessionId, rememberDevice } = req.body;
    const authMethod = otpCode ? 'otp' : 'password';

    const tLookup = Date.now();
    const user = await User.findOne({ mobile }).select('+passwordHash');
    const lookupMs = Date.now() - tLookup;

    if (!user || ['deleted', 'suspended', 'blocked', 'rejected', 'inactive'].includes(user.status)) {
      logger.warn(
        { requestId, portal: 'admin', authMethod, mobileLast4: mobile.slice(-4), lookupMs, status: user?.status || 'not_found' },
        'Admin login failed: invalid credentials or restricted account'
      );
      setImmediate(() => {
        logLoginEvent({
          user,
          mobile,
          portal: 'admin',
          loginStatus: user ? 'deactivated_attempt' : 'failed',
          failureReason: user ? `Account status: ${user.status}` : 'Account not found',
          req,
        }).catch(() => undefined);
      });
      throw new AppError(401, 'Invalid credentials or suspended admin account', 'INVALID_CREDENTIALS');
    }

    if (!user.roles.includes('super_admin') && !user.roles.includes('admin')) {
      logger.warn(
        { requestId, portal: 'admin', authMethod, userId: String(user._id), mobileLast4: mobile.slice(-4) },
        'Admin login denied: missing admin role'
      );
      setImmediate(() => {
        logLoginEvent({ user, mobile, portal: 'admin', loginStatus: 'failed', failureReason: 'Non-admin role denied', req }).catch(() => undefined);
        recordAudit({
          actorId: user._id,
          actorRole: user.activeRole,
          action: 'ADMIN_LOGIN_DENIED',
          resourceType: 'User',
          resourceId: String(user._id),
          details: { reason: 'Non-admin user attempted admin login' },
          req,
        }).catch(() => undefined);
      });
      throw new AppError(403, 'Unauthorized: Account does not have Administrator privileges.', 'ADMIN_ACCESS_DENIED');
    }

    const tVerify = Date.now();
    if (otpCode) {
      await verifyOtpOrThrow(mobile, 'login', otpCode, otpSessionId);
    } else if (password) {
      await verifyPasswordWithLockout(user, password, req, 'admin');
    } else {
      throw new AppError(400, 'Provide password or 6-digit OTP code', 'AUTH_INPUT_REQUIRED');
    }
    const verifyMs = Date.now() - tVerify;

    const tPerms = Date.now();
    const adminAccess = await resolveAdminPermissions(user);
    const permMs = Date.now() - tPerms;
    if (adminAccess.permissions.length === 0) {
      setImmediate(() => {
        logLoginEvent({ user, mobile, portal: 'admin', loginStatus: 'deactivated_attempt', failureReason: 'No active admin assignment or role deactivated', req }).catch(() => undefined);
      });
      throw new AppError(403, 'No active admin permissions assigned to this account.', 'ADMIN_ACCESS_DENIED');
    }

    const targetAdminRole: RoleName = user.roles.includes('super_admin') ? 'super_admin' : 'admin';
    user.activeRole = targetAdminRole;
    user.failedLoginAttempts = 0;
    user.lockedUntil = undefined;
    user.lastLoginAt = new Date();

    const tTokens = Date.now();
    const [, roleRecords, tokens] = await Promise.all([
      user.save(),
      UserRole.find({ userId: user._id }).select('role approvalStatus').lean(),
      createSessionTokens(user, req, res, rememberDevice),
    ]);
    const tokenMs = Date.now() - tTokens;

    logger.info(
      {
        requestId,
        portal: 'admin',
        authMethod,
        userId: String(user._id),
        staffRoleCode: adminAccess.staffRoleCode,
        rememberDevice: Boolean(rememberDevice),
        lookupMs,
        verifyMs,
        permMs,
        tokenMs,
        totalMs: Date.now() - startedAt,
      },
      'Admin login authenticated successfully'
    );

    setImmediate(() => {
      Promise.allSettled([
        logLoginEvent({ user, mobile: user.mobile, portal: 'admin', loginStatus: 'success', sessionId: tokens.sessionId, req }),
        recordAudit({
          actorId: user._id,
          actorRole: adminAccess.staffRoleCode || targetAdminRole,
          action: 'ADMIN_LOGIN_SUCCESS',
          resourceType: 'User',
          resourceId: String(user._id),
          details: { method: authMethod, rememberDevice, staffRoleCode: adminAccess.staffRoleCode },
          req,
        }),
      ]).catch(() => undefined);
    });

    return ok(res, {
      user: {
        id: user._id,
        fullName: user.fullName,
        mobile: user.mobile,
        email: user.email,
        roles: user.roles,
        activeRole: user.activeRole,
        adminStaffRole: adminAccess.staffRoleCode,
        adminPermissions: adminAccess.permissions,
        adminDeniedPermissions: adminAccess.deniedPermissions,
        deliveryLocation: user.deliveryLocation || null,
        preferredLanguage: user.preferredLanguage || 'en',
        roleApprovals: roleRecords.map((r) => ({ role: r.role, approvalStatus: r.approvalStatus })),
      },
      ...tokens,
    }, 'Admin authentication successful');
  })
);

router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const refreshToken = req.body?.refreshToken || req.cookies?.refreshToken;
    if (!refreshToken) {
      throw new AppError(401, 'Refresh token missing', 'MISSING_REFRESH_TOKEN');
    }

    let decoded: { sub: string; portalRole?: RoleName };
    try {
      decoded = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET) as { sub: string; portalRole?: RoleName };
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

    const scopedRole = decoded.portalRole && user.roles.includes(decoded.portalRole) ? decoded.portalRole : undefined;
    const tokens = await createSessionTokens(user, req, res, session.rememberDevice ?? true, scopedRole);
    return ok(res, tokens, 'Token rotated');
  })
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const refreshToken = req.body?.refreshToken || req.cookies?.refreshToken;
    if (refreshToken) {
      const sess = await Session.findOneAndUpdate({ refreshTokenHash: sha256(refreshToken) }, { revokedAt: new Date() });
      if (sess) {
        await LoginHistory.updateMany(
          { sessionId: String(sess._id), logoutAt: { $exists: false } },
          { $set: { logoutAt: new Date() } }
        );
        const u = await User.findById(sess.userId).select('fullName email mobile');
        if (u) {
          await logLoginEvent({ user: u, mobile: u.mobile, portal: 'public', loginStatus: 'logout', sessionId: String(sess._id), req });
        }
      }
    }
    res.clearCookie(REFRESH_COOKIE_NAME, {
      path: '/api/auth',
      sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
      secure: env.NODE_ENV === 'production',
    });
    return ok(res, { loggedOut: true }, 'Logged out');
  })
);

router.get(
  '/sessions',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const sessions = await Session.find({
      userId: req.user!._id,
      revokedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    })
      .select('userAgent ipAddress expiresAt createdAt')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, sessions);
  })
);

router.delete(
  '/sessions/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const sess = await Session.findOneAndUpdate(
      { _id: req.params.id, userId: req.user!._id, revokedAt: { $exists: false } },
      { revokedAt: new Date() },
      { new: true }
    );
    if (!sess) throw new AppError(404, 'Session not found or already revoked', 'NOT_FOUND');
    return ok(res, { revoked: true, sessionId: String(sess._id) }, 'Session revoked');
  })
);

router.post(
  '/logout-all',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await Session.updateMany({ userId: req.user!._id, revokedAt: { $exists: false } }, { revokedAt: new Date() });
    res.clearCookie(REFRESH_COOKIE_NAME, {
      path: '/api/auth',
      sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
      secure: env.NODE_ENV === 'production',
    });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.user!.activeRole,
      action: 'ALL_SESSIONS_REVOKED',
      resourceType: 'Session',
      resourceId: String(req.user!._id),
      req,
    });
    return ok(res, { revokedAll: true }, 'All active sessions revoked');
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
    user.failedLoginAttempts = 0;
    user.lockedUntil = undefined;
    await user.save();
    await Session.updateMany({ userId: user._id, revokedAt: { $exists: false } }, { revokedAt: new Date() });
    res.clearCookie(REFRESH_COOKIE_NAME, {
      path: '/api/auth',
      sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
      secure: env.NODE_ENV === 'production',
    });
    await recordAudit({
      actorId: user._id,
      actorRole: user.activeRole,
      action: 'PASSWORD_RESET_OTP_VERIFIED',
      resourceType: 'User',
      resourceId: String(user._id),
      req,
    });

    return ok(res, { reset: true }, 'Password updated and all sessions invalidated');
  })
);

router.get(
  '/me',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const [roleRecords, shop, wholesaler, businessProfile, deliveryPartner, adminAccess] = await Promise.all([
      UserRole.find({ userId: user._id }),
      Shop.findOne({ ownerId: user._id }),
      Wholesaler.findOne({ ownerId: user._id }),
      BusinessProfile.findOne({ userId: user._id }),
      DeliveryPartner.findOne({ userId: user._id }),
      resolveAdminPermissions(user),
    ]);

    return ok(res, {
      user: {
        id: user._id,
        fullName: user.fullName,
        mobile: user.mobile,
        email: user.email,
        profilePhotoUrl: user.profilePhotoUrl,
        dateOfBirth: user.dateOfBirth,
        gender: user.gender,
        status: user.status,
        twoFactorEnabled: Boolean(user.twoFactorEnabled),
        createdAt: user.createdAt,
        deliveryLocation: user.deliveryLocation,
        roles: user.roles,
        activeRole: req.auth?.activeRole || user.activeRole,
        adminStaffRole: adminAccess.staffRoleCode,
        adminPermissions: adminAccess.permissions,
        adminDeniedPermissions: adminAccess.deniedPermissions,
        notificationPrefs: user.notificationPrefs,
        preferredLanguage: user.preferredLanguage || 'en',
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
  validate(z.object({ role: z.enum(['customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler', 'delivery_partner', 'admin', 'super_admin']) })),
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
      fullName: fullNameSchema.optional(),
      email: z.string().email().optional(),
      profilePhotoUrl: z.string().max(500).optional(),
      dateOfBirth: z.string().max(20).optional(),
      gender: z.enum(['male', 'female', 'other', 'prefer_not_to_say']).optional(),
      preferredLanguage: z.enum(['en', 'hi']).optional(),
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
    if (req.body.email !== undefined) {
      const normalized = req.body.email.trim().toLowerCase();
      if (normalized && normalized !== (user.email || '').toLowerCase()) {
        const dup = await User.findOne({ email: normalized, _id: { $ne: user._id } }).select('_id').lean();
        if (dup) throw new AppError(409, 'Email address is already linked to another account', 'EMAIL_IN_USE');
        user.email = normalized;
      }
    }
    if (req.body.profilePhotoUrl !== undefined) user.profilePhotoUrl = req.body.profilePhotoUrl;
    if (req.body.dateOfBirth !== undefined) user.dateOfBirth = req.body.dateOfBirth;
    if (req.body.gender !== undefined) user.gender = req.body.gender;
    if (req.body.preferredLanguage !== undefined) user.preferredLanguage = req.body.preferredLanguage;
    if (req.body.notificationPrefs) {
      user.notificationPrefs = { ...user.notificationPrefs, ...req.body.notificationPrefs };
    }
    await user.save();
    await recordAudit({
      actorId: user._id,
      actorRole: user.activeRole,
      action: 'PROFILE_UPDATED',
      resourceType: 'User',
      resourceId: String(user._id),
      req,
    });
    await publishDomainEvent({
      eventType: 'customer:profile_updated',
      aggregateType: 'User',
      aggregateId: String(user._id),
      targetUserIds: [String(user._id)],
      payload: { fullName: user.fullName, email: user.email, preferredLanguage: user.preferredLanguage },
    });
    return ok(res, user, 'Profile updated');
  })
);

router.post(
  '/contact/request-otp',
  authenticate,
  otpLimiter,
  validate(z.object({ newMobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number') })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const newMobile = String(req.body.newMobile).trim();
    if (newMobile === req.user!.mobile) {
      throw new AppError(400, 'New mobile number must be different from your current mobile', 'SAME_MOBILE');
    }
    const existing = await User.findOne({ mobile: newMobile }).select('_id').lean();
    if (existing) {
      throw new AppError(409, 'This mobile number is already registered with another account', 'MOBILE_IN_USE');
    }
    await OTPRequest.updateMany(
      { mobile: newMobile, purpose: 'contact_update', verifiedAt: { $exists: false }, invalidatedAt: { $exists: false } },
      { invalidatedAt: new Date() }
    );
    const otpCode = generateOtpCode();
    await OTPRequest.create({
      mobile: newMobile,
      purpose: 'contact_update',
      otpHash: sha256(otpCode),
      expiresAt: new Date(Date.now() + 300 * 1000),
    });
    const delivery = await otpAdapter.sendOtp(newMobile, otpCode, 'contact_update');
    return ok(
      res,
      {
        expiresInSeconds: 300,
        ...(delivery.devModeHint ? { devModeHint: delivery.devModeHint } : {}),
      },
      'Verification OTP sent to your new mobile number'
    );
  })
);

router.post(
  '/contact/verify-update',
  authenticate,
  validate(
    z.object({
      newMobile: z.string().regex(/^[6-9]\d{9}$/),
      otpCode: z.string().regex(/^\d{6}$/),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const newMobile = String(req.body.newMobile).trim();
    const existing = await User.findOne({ mobile: newMobile, _id: { $ne: req.user!._id } }).select('_id').lean();
    if (existing) {
      throw new AppError(409, 'Mobile number already registered with another account', 'MOBILE_IN_USE');
    }
    const otpRecord = await OTPRequest.findOne({
      mobile: newMobile,
      purpose: 'contact_update',
      verifiedAt: { $exists: false },
      invalidatedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });
    if (!otpRecord) throw new AppError(400, 'OTP expired or not found. Please request a new OTP.', 'OTP_EXPIRED');
    if (otpRecord.otpHash !== sha256(req.body.otpCode)) {
      otpRecord.attempts += 1;
      await otpRecord.save();
      throw new AppError(400, 'Invalid verification OTP', 'INVALID_OTP');
    }
    otpRecord.verifiedAt = new Date();
    await otpRecord.save();

    const prevMobile = req.user!.mobile;
    req.user!.mobile = newMobile;
    await req.user!.save();

    await Promise.all([
      recordAudit({
        actorId: req.user!._id,
        actorRole: req.user!.activeRole,
        action: 'CONTACT_UPDATED',
        resourceType: 'User',
        resourceId: String(req.user!._id),
        details: { previousLast4: prevMobile.slice(-4), newLast4: newMobile.slice(-4) },
        req,
      }),
      notificationService.dispatch({
        userId: req.user!._id,
        event: 'SECURITY_CONTACT_UPDATED',
        title: 'Registered Mobile Number Updated',
        message: `Your verified mobile number was updated to ******${newMobile.slice(-4)}.`,
        dedupeKey: `sec_mob_${req.user!._id}_${newMobile}_${Date.now()}`,
      }),
      publishDomainEvent({
        eventType: 'customer:profile_updated',
        aggregateType: 'User',
        aggregateId: String(req.user!._id),
        targetUserIds: [String(req.user!._id)],
        payload: { mobileLast4: newMobile.slice(-4) },
      }),
    ]);

    return ok(res, { mobile: newMobile }, 'Mobile number verified and updated');
  })
);

router.get(
  '/login-history',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const [history, securityLogs] = await Promise.all([
      LoginHistory.find({ userId: req.user!._id })
        .select('portal loginStatus failureReason ipAddress device browser os createdAt')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      AuditLog.find({
        actorId: req.user!._id,
        action: { $in: ['PASSWORD_CHANGED', 'CONTACT_UPDATED', 'PROFILE_UPDATED', 'SECURITY_SETTINGS_UPDATED', 'ACCOUNT_DELETION_REQUESTED'] },
      })
        .select('action resourceType details ipAddress createdAt')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
    ]);
    return ok(res, { logins: history, securityEvents: securityLogs });
  })
);

router.patch(
  '/security',
  authenticate,
  validate(z.object({ twoFactorEnabled: z.boolean() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    req.user!.twoFactorEnabled = req.body.twoFactorEnabled;
    await req.user!.save();
    await Promise.all([
      recordAudit({
        actorId: req.user!._id,
        actorRole: req.user!.activeRole,
        action: 'SECURITY_SETTINGS_UPDATED',
        resourceType: 'User',
        resourceId: String(req.user!._id),
        details: { twoFactorEnabled: req.body.twoFactorEnabled },
        req,
      }),
      notificationService.dispatch({
        userId: req.user!._id,
        event: 'SECURITY_2FA_UPDATED',
        title: `Two-Factor Verification ${req.body.twoFactorEnabled ? 'Enabled' : 'Disabled'}`,
        message: `Account two-factor setting was updated to ${req.body.twoFactorEnabled ? 'Enabled' : 'Disabled'}.`,
      }),
    ]);
    return ok(res, { twoFactorEnabled: Boolean(req.user!.twoFactorEnabled) }, 'Security settings updated');
  })
);

router.post(
  '/change-password',
  authenticate,
  validate(
    z.object({
      currentPassword: z.string().min(4).optional(),
      newPassword: z.string().min(6).max(100),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const user = await User.findById(req.user!._id).select('+passwordHash');
    if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');
    if (user.passwordHash) {
      if (!req.body.currentPassword) {
        throw new AppError(400, 'Current password is required', 'CURRENT_PASSWORD_REQUIRED');
      }
      const match = await bcrypt.compare(req.body.currentPassword, user.passwordHash);
      if (!match) {
        throw new AppError(401, 'Current password is incorrect', 'INVALID_PASSWORD');
      }
    }
    user.passwordHash = await bcrypt.hash(req.body.newPassword, 12);
    await user.save();
    await recordAudit({
      actorId: user._id,
      actorRole: user.activeRole,
      action: 'PASSWORD_CHANGED',
      resourceType: 'User',
      resourceId: String(user._id),
      req,
    });
    return ok(res, { changed: true }, 'Password updated successfully');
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
