import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { otpLimiter, validate } from '../../middleware/security.js';
import { otpAdapter } from '../../integrations/adapters.js';
import { env } from '../../config/env.js';
import { AuditLog } from '../../models/Platform.js';
import { LoginHistory, RbacSecuritySettings } from '../../models/RbacManagement.js';
import { OTPRequest, Session, User } from '../../models/User.js';
import { WholesalerSecurityProfile } from '../../models/WholesalerErp.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { encryptSensitive, generateOtpCode, sha256 } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { verifyOtpOrThrow, verifyPasswordWithLockout } from '../auth/auth.routes.js';
import { resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';

const router = Router();

function parseUa(uaRaw?: string) {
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
  return { device, browser, os };
}

function generateRecoveryCodesList(count = 8): { plaintext: string[]; stored: Array<{ codeHash: string; hint: string; createdAt: Date }> } {
  const plaintext: string[] = [];
  const stored: Array<{ codeHash: string; hint: string; createdAt: Date }> = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    plaintext.push(formatted);
    stored.push({
      codeHash: sha256(formatted),
      hint: formatted.slice(-4),
      createdAt: new Date(),
    });
  }
  return { plaintext, stored };
}

function passwordComplexityCheck(pw: string): string | null {
  if (pw.length < 8) return 'Password must be at least 8 characters long';
  if (!/[A-Z]/.test(pw)) return 'Password must include at least one uppercase letter';
  if (!/[a-z]/.test(pw)) return 'Password must include at least one lowercase letter';
  if (!/\d/.test(pw)) return 'Password must include at least one number';
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Password must include at least one special character';
  return null;
}

async function ensureSecurityProfile(
  userId: unknown,
  wholesalerId: unknown,
  userPasswordHash?: string,
  userTwoFactorEnabled?: boolean
) {
  let profile = await WholesalerSecurityProfile.findOne({ userId });
  if (!profile) {
    profile = await WholesalerSecurityProfile.create({
      userId,
      wholesalerId,
      twoFactorEnabled: Boolean(userTwoFactorEnabled),
      recentPasswordHashes: userPasswordHash ? [userPasswordHash] : [],
      protectionPolicy: {
        maxLoginAttempts: 5,
        lockoutMinutes: 15,
        sessionExpiryHours: 168,
        idleTimeoutMinutes: 60,
        newDeviceVerification: true,
        suspiciousLoginDetection: true,
        loginAlertsEnabled: true,
        securityAlertsEnabled: true,
      },
    });
  }
  return profile;
}

function resolveCurrentRefreshTokenHash(req: Request): string | null {
  const raw =
    (typeof req.headers['x-refresh-token'] === 'string' && req.headers['x-refresh-token']) ||
    (req.cookies?.refreshToken ? String(req.cookies.refreshToken) : '') ||
    (req.body?.refreshToken ? String(req.body.refreshToken) : '');
  return raw ? sha256(raw) : null;
}

async function dispatchSecurityEvent(params: {
  userId: string;
  wholesalerId: string;
  event: string;
  title: string;
  message: string;
  domainEvent?: 'WHOLESALER_SECURITY_UPDATED' | 'SESSION_REVOKED' | 'SECURITY_ALERT';
  metadata?: Record<string, unknown>;
}) {
  await notificationService.dispatch({
    userId: params.userId,
    event: params.event,
    title: params.title,
    message: params.message,
    channels: ['in_app'],
    metadata: {
      wholesalerId: params.wholesalerId,
      mandatorySecurityAlert: true,
      ...(params.metadata || {}),
    },
  });

  await publishDomainEvent({
    eventType: params.domainEvent || 'WHOLESALER_SECURITY_UPDATED',
    aggregateType: 'WholesalerSecurityProfile',
    aggregateId: params.wholesalerId,
    targetUserIds: [params.userId],
    targetRoles: ['wholesaler', 'super_admin'],
    payload: {
      wholesalerId: params.wholesalerId,
      kind: params.event,
      ...(params.metadata || {}),
    },
  });
}

// 1. Complete Wholesaler Security Overview (real account, sessions, trusted devices, 2FA, policy, history)
router.get(
  '/overview',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const user = await User.findById(req.user!._id).select('+passwordHash').lean();
    if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

    const profile = await ensureSecurityProfile(
      user._id,
      actor.wholesaler._id,
      user.passwordHash,
      user.twoFactorEnabled
    );
    const platformSec = await RbacSecuritySettings.findOne({ key: 'default' }).lean();
    const currentHash = resolveCurrentRefreshTokenHash(req);
    const currentUa = String(req.headers['user-agent'] || '');

    const [sessions, loginHistoryDocs, auditDocs] = await Promise.all([
      Session.find({ userId: user._id, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } })
        .sort({ createdAt: -1 })
        .limit(25)
        .lean(),
      LoginHistory.find({ userId: user._id }).sort({ createdAt: -1 }).limit(40).lean(),
      AuditLog.find({
        actorId: user._id,
        action: {
          $in: [
            'PASSWORD_CHANGED',
            'PASSWORD_RESET_OTP_VERIFIED',
            'WHOLESALER_2FA_ENABLED',
            'WHOLESALER_2FA_DISABLED',
            'WHOLESALER_RECOVERY_CODES_REGENERATED',
            'WHOLESALER_SESSION_REVOKED',
            'ALL_SESSIONS_REVOKED',
            'WHOLESALER_TRUSTED_DEVICE_ADDED',
            'WHOLESALER_TRUSTED_DEVICE_REVOKED',
            'WHOLESALER_SECURITY_POLICY_UPDATED',
            'WHOLESALER_LOGIN',
            'USER_LOGIN',
          ],
        },
      })
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
    ]);

    let currentSessionId = currentHash
      ? sessions.find((s) => s.refreshTokenHash === currentHash)?._id
      : undefined;
    if (!currentSessionId && currentUa) {
      currentSessionId = sessions.find((s) => (s.userAgent || '') === currentUa)?._id;
    }
    if (!currentSessionId && sessions[0]) {
      currentSessionId = sessions[0]._id;
    }

    const formattedSessions = sessions.map((s) => {
      const parsed = parseUa(s.userAgent);
      return {
        _id: String(s._id),
        deviceName: s.deviceLabel || `${parsed.browser} on ${parsed.os}`,
        deviceType: parsed.device,
        browser: parsed.browser,
        os: parsed.os,
        ipAddress: s.ipAddress || 'Unknown',
        approximateLocation: actor.wholesaler.city ? `${actor.wholesaler.city}, ${actor.wholesaler.state || 'India'}` : 'Not determined',
        rememberDevice: Boolean(s.rememberDevice),
        loginAt: (s as { createdAt?: Date }).createdAt,
        lastActivity: (s as { updatedAt?: Date }).updatedAt || (s as { createdAt?: Date }).createdAt,
        expiresAt: s.expiresAt,
        isCurrent: Boolean(currentSessionId && String(currentSessionId) === String(s._id)),
        status: 'active',
      };
    });

    const lastSuccess = loginHistoryDocs.find((l) => l.loginStatus === 'success') || null;
    const lastFailed = loginHistoryDocs.find((l) => l.loginStatus === 'failed' || l.loginStatus === 'locked') || null;
    const suspiciousEventsCount = loginHistoryDocs.filter(
      (l) => l.loginStatus === 'deactivated_attempt' || l.loginStatus === 'locked' || /suspicious|new_device/i.test(String(l.failureReason || ''))
    ).length;

    const twoFactorEnabled = Boolean(profile.twoFactorEnabled || user.twoFactorEnabled);
    const activeTrustedCount = (profile.trustedDevices || []).filter((d) => d.isActive && !d.revokedAt).length;
    const recoveryRemaining = (profile.recoveryCodes || []).filter((c) => !c.usedAt).length;

    let securityScore = 40;
    if (actor.wholesaler.approvalStatus === 'approved') securityScore += 15;
    if (user.passwordHash) securityScore += 15;
    if (twoFactorEnabled) securityScore += 20;
    if (profile.protectionPolicy.newDeviceVerification && profile.protectionPolicy.suspiciousLoginDetection) securityScore += 10;

    return ok(res, {
      account: {
        userId: String(user._id),
        wholesalerId: String(actor.wholesaler._id),
        companyName: actor.wholesaler.companyName,
        wholesalerCode: actor.wholesaler.wholesalerCode,
        verificationStatus: actor.wholesaler.approvalStatus,
        accountStatus: actor.wholesaler.accountStatus || 'active',
        userStatus: user.status,
        securityScore: Math.min(100, securityScore),
        passwordConfigured: Boolean(user.passwordHash),
        passwordLastChangedAt: profile.passwordLastChangedAt || null,
        lastSuccessfulLogin: lastSuccess
          ? { at: (lastSuccess as { createdAt?: Date }).createdAt, ipAddress: lastSuccess.ipAddress, device: lastSuccess.browser }
          : user.lastLoginAt
          ? { at: user.lastLoginAt }
          : null,
        lastFailedLogin: lastFailed
          ? { at: (lastFailed as { createdAt?: Date }).createdAt, reason: lastFailed.failureReason, ipAddress: lastFailed.ipAddress }
          : null,
        activeSessionsCount: formattedSessions.length,
        trustedDevicesCount: activeTrustedCount,
        suspiciousAlertsCount: suspiciousEventsCount,
      },
      twoFactor: {
        enabled: twoFactorEnabled,
        channel: profile.twoFactorChannel || 'otp_sms',
        enabledAt: profile.twoFactorEnabledAt || null,
        recoveryCodesRemaining: recoveryRemaining,
      },
      sessions: formattedSessions,
      trustedDevices: (profile.trustedDevices || []).map((d) => ({
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        browser: d.browser,
        os: d.os,
        ipAddress: d.ipAddress,
        registeredAt: d.registeredAt,
        lastUsedAt: d.lastUsedAt,
        revokedAt: d.revokedAt,
        isActive: d.isActive && !d.revokedAt,
      })),
      protectionPolicy: profile.protectionPolicy,
      platformMandatoryFloor: {
        maxAllowedLoginAttempts: platformSec?.failedLoginMaxAttempts || 5,
        minLockoutMinutes: platformSec?.failedLoginLockoutMinutes || 15,
        mandatorySecurityAlerts: true,
      },
      loginHistory: loginHistoryDocs,
      recentSecurityActivity: (profile.auditHistory || []).slice(-20).reverse(),
      auditLogs: auditDocs,
    });
  })
);

// 2. Password & Authentication Security — Change Password (with complexity, reuse check & session revocation policy)
router.post(
  '/change-password',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      currentPassword: z.string().min(1, 'Current password is required'),
      newPassword: z.string().min(8, 'New password must be at least 8 characters').max(120),
      revokeOtherSessions: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const user = await User.findById(req.user!._id).select('+passwordHash');
    if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

    if (user.passwordHash) {
      const okCurr = await bcrypt.compare(req.body.currentPassword, user.passwordHash);
      if (!okCurr) {
        throw new AppError(401, 'Current password is incorrect', 'INVALID_CURRENT_PASSWORD');
      }
    }

    const complexityErr = passwordComplexityCheck(req.body.newPassword);
    if (complexityErr) {
      throw new AppError(400, complexityErr, 'WEAK_PASSWORD', { field: 'newPassword' });
    }

    const profile = await WholesalerSecurityProfile.findOne({ userId: user._id }).select('+recentPasswordHashes');
    const priorHashes = Array.from(
      new Set([...(profile?.recentPasswordHashes || []), ...(user.passwordHash ? [user.passwordHash] : [])])
    );
    for (const oldHash of priorHashes) {
      if (await bcrypt.compare(req.body.newPassword, oldHash)) {
        throw new AppError(
          400,
          'Cannot reuse your current or recent passwords. Choose a unique new password.',
          'PASSWORD_REUSE_BLOCKED',
          { field: 'newPassword' }
        );
      }
    }

    const nextHash = await bcrypt.hash(req.body.newPassword, 12);
    user.passwordHash = nextHash;
    user.failedLoginAttempts = 0;
    user.lockedUntil = undefined;
    await user.save();

    const secProf = await ensureSecurityProfile(user._id, actor.wholesaler._id, nextHash, user.twoFactorEnabled);
    const prevRecent = (profile?.recentPasswordHashes || priorHashes).slice(0, 4);
    secProf.passwordLastChangedAt = new Date();
    secProf.recentPasswordHashes = [nextHash, ...prevRecent].slice(0, 5);
    secProf.auditHistory.push({
      action: 'PASSWORD_CHANGED',
      summary: req.body.revokeOtherSessions
        ? 'Account password updated and all other active sessions revoked'
        : 'Account password updated',
      actorId: actor.actorId,
      ipAddress: req.ip,
      createdAt: new Date(),
    });
    await secProf.save();

    let revokedOtherCount = 0;
    if (req.body.revokeOtherSessions) {
      const currentHash = resolveCurrentRefreshTokenHash(req);
      const filter: Record<string, unknown> = {
        userId: user._id,
        revokedAt: { $exists: false },
      };
      if (currentHash) {
        filter.refreshTokenHash = { $ne: currentHash };
      } else {
        const latestSess = await Session.findOne({ userId: user._id, revokedAt: { $exists: false } })
          .sort({ createdAt: -1 })
          .select('_id')
          .lean();
        if (latestSess) filter._id = { $ne: latestSess._id };
      }
      const upd = await Session.updateMany(filter, { $set: { revokedAt: new Date() } });
      revokedOtherCount = upd.modifiedCount || 0;
    }

    await recordAudit({
      actorId: user._id,
      actorRole: 'wholesaler',
      action: 'PASSWORD_CHANGED',
      resourceType: 'User',
      resourceId: String(user._id),
      details: { revokedOtherCount },
      req,
    });

    await dispatchSecurityEvent({
      userId: String(user._id),
      wholesalerId: String(actor.wholesaler._id),
      event: 'PASSWORD_CHANGED',
      title: 'Wholesaler Account Password Changed',
      message: `Your password for ${actor.wholesaler.companyName} was changed.${
        revokedOtherCount > 0 ? ` ${revokedOtherCount} other session(s) signed out.` : ''
      }`,
      domainEvent: 'WHOLESALER_SECURITY_UPDATED',
      metadata: { revokedOtherCount },
    });

    return ok(
      res,
      {
        changed: true,
        passwordLastChangedAt: secProf.passwordLastChangedAt,
        revokedOtherSessions: revokedOtherCount,
      },
      'Password updated securely'
    );
  })
);

// 3. Two-Factor Authentication (2FA) — Step A: Initiate OTP Verification
router.post(
  '/2fa/initiate',
  authenticate,
  requireRole('wholesaler'),
  otpLimiter,
  validate(
    z.object({
      channel: z.enum(['otp_sms', 'email', 'authenticator']).default('otp_sms'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const user = await User.findById(req.user!._id);
    if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

    const channel = req.body.channel as 'otp_sms' | 'email' | 'authenticator';
    if (channel === 'email' && !user.email && !actor.wholesaler.email) {
      throw new AppError(400, 'No verified email address on account for Email 2FA', 'EMAIL_REQUIRED');
    }

    await OTPRequest.updateMany(
      { mobile: user.mobile, purpose: 'verify_action', verifiedAt: { $exists: false }, invalidatedAt: { $exists: false } },
      { $set: { invalidatedAt: new Date() } }
    );

    const otpCode = generateOtpCode();
    const expiresInSeconds = 300;
    const otpRec = await OTPRequest.create({
      mobile: user.mobile,
      purpose: 'verify_action',
      otpHash: sha256(otpCode),
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
    });

    const delivery = await otpAdapter.sendOtp(user.mobile, otpCode, 'enable_2fa');
    if (!delivery.delivered) {
      await OTPRequest.updateOne({ _id: otpRec._id }, { $set: { invalidatedAt: new Date() } });
      throw new AppError(
        503,
        delivery.reason || 'Unable to deliver 2FA verification OTP',
        delivery.unconfigured ? 'OTP_PROVIDER_UNCONFIGURED' : 'OTP_DELIVERY_FAILED'
      );
    }

    const isDevMock = env.NODE_ENV !== 'production' && env.OTP_MODE === 'mock';
    let authenticatorSetup: { manualKey: string; otpauthUri: string } | undefined;
    if (channel === 'authenticator') {
      const secretHex = crypto.randomBytes(16).toString('hex').toUpperCase();
      const profile = await ensureSecurityProfile(user._id, actor.wholesaler._id, undefined, user.twoFactorEnabled);
      profile.authenticatorSecretEncrypted = encryptSensitive(secretHex);
      await profile.save();
      authenticatorSetup = {
        manualKey: secretHex,
        otpauthUri: `otpauth://totp/RasahanHub:${encodeURIComponent(user.mobile)}?secret=${secretHex}&issuer=RasahanHub`,
      };
    }

    return ok(
      res,
      {
        otpSessionId: String(otpRec._id),
        channel,
        expiresInSeconds,
        isDevTestMode: isDevMock,
        ...(isDevMock && delivery.devOtp ? { devOtp: delivery.devOtp } : {}),
        ...(isDevMock && delivery.devModeHint ? { devModeHint: delivery.devModeHint } : {}),
        ...(authenticatorSetup ? { authenticatorSetup } : {}),
      },
      '2FA verification OTP generated. Confirm code to activate Two-Factor Authentication.'
    );
  })
);

// Step B: Confirm 2FA Enable (strict OTP check; issues backup recovery codes once)
router.post(
  '/2fa/confirm-enable',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      otpCode: z.string().regex(/^\d{6}$/, 'Enter a valid 6-digit OTP code'),
      otpSessionId: z.string().optional(),
      channel: z.enum(['otp_sms', 'email', 'authenticator']).default('otp_sms'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const user = await User.findById(req.user!._id);
    if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

    await verifyOtpOrThrow(user.mobile, 'verify_action', req.body.otpCode, req.body.otpSessionId);

    const profile = await ensureSecurityProfile(user._id, actor.wholesaler._id, undefined, user.twoFactorEnabled);
    const codes = generateRecoveryCodesList(8);

    user.twoFactorEnabled = true;
    await user.save();

    profile.twoFactorEnabled = true;
    profile.twoFactorChannel = req.body.channel;
    profile.twoFactorEnabledAt = new Date();
    profile.recoveryCodes = codes.stored;
    profile.auditHistory.push({
      action: 'TWO_FACTOR_ENABLED',
      summary: `Two-factor authentication activated via ${req.body.channel}`,
      actorId: actor.actorId,
      ipAddress: req.ip,
      createdAt: new Date(),
    });
    await profile.save();

    await recordAudit({
      actorId: user._id,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_2FA_ENABLED',
      resourceType: 'WholesalerSecurityProfile',
      resourceId: String(profile._id),
      details: { channel: req.body.channel },
      req,
    });

    await dispatchSecurityEvent({
      userId: String(user._id),
      wholesalerId: String(actor.wholesaler._id),
      event: 'TWO_FACTOR_ENABLED',
      title: 'Two-Factor Authentication Activated',
      message: `2FA (${req.body.channel}) is now enabled on your ${actor.wholesaler.companyName} supplier account.`,
      domainEvent: 'WHOLESALER_SECURITY_UPDATED',
      metadata: { channel: req.body.channel },
    });

    return ok(
      res,
      {
        enabled: true,
        channel: profile.twoFactorChannel,
        enabledAt: profile.twoFactorEnabledAt,
        recoveryCodes: codes.plaintext,
        recoveryCodesRemaining: codes.plaintext.length,
      },
      'Two-Factor Authentication enabled successfully'
    );
  })
);

// Disable 2FA (requires password reauthentication or OTP)
router.post(
  '/2fa/disable',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      currentPassword: z.string().min(1).optional(),
      otpCode: z.string().regex(/^\d{6}$/).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const user = await User.findById(req.user!._id).select('+passwordHash');
    if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

    if (req.body.otpCode) {
      await verifyOtpOrThrow(user.mobile, 'verify_action', req.body.otpCode);
    } else if (req.body.currentPassword) {
      await verifyPasswordWithLockout(user, req.body.currentPassword, req);
    } else {
      throw new AppError(400, 'Reauthentication with password or OTP is required to disable 2FA', 'REAUTH_REQUIRED');
    }

    const profile = await ensureSecurityProfile(user._id, actor.wholesaler._id, user.passwordHash, user.twoFactorEnabled);
    user.twoFactorEnabled = false;
    await user.save();

    profile.twoFactorEnabled = false;
    profile.recoveryCodes = [];
    profile.authenticatorSecretEncrypted = undefined;
    profile.auditHistory.push({
      action: 'TWO_FACTOR_DISABLED',
      summary: 'Two-factor authentication deactivated after reauthentication',
      actorId: actor.actorId,
      ipAddress: req.ip,
      createdAt: new Date(),
    });
    await profile.save();

    await recordAudit({
      actorId: user._id,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_2FA_DISABLED',
      resourceType: 'WholesalerSecurityProfile',
      resourceId: String(profile._id),
      req,
    });

    await dispatchSecurityEvent({
      userId: String(user._id),
      wholesalerId: String(actor.wholesaler._id),
      event: 'TWO_FACTOR_DISABLED',
      title: 'Two-Factor Authentication Disabled',
      message: `2FA was disabled on ${actor.wholesaler.companyName}. If this wasn't you, change your password immediately.`,
      domainEvent: 'SECURITY_ALERT',
    });

    return ok(res, { enabled: false, recoveryCodesRemaining: 0 }, 'Two-Factor Authentication disabled');
  })
);

// Regenerate Recovery Codes (requires reauthentication)
router.post(
  '/2fa/recovery-codes/regenerate',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      currentPassword: z.string().min(1).optional(),
      otpCode: z.string().regex(/^\d{6}$/).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const user = await User.findById(req.user!._id).select('+passwordHash');
    if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

    const profile = await ensureSecurityProfile(user._id, actor.wholesaler._id, user.passwordHash, user.twoFactorEnabled);
    if (!profile.twoFactorEnabled && !user.twoFactorEnabled) {
      throw new AppError(400, 'Enable Two-Factor Authentication before generating recovery codes', 'TWO_FACTOR_NOT_ENABLED');
    }

    if (req.body.otpCode) {
      await verifyOtpOrThrow(user.mobile, 'verify_action', req.body.otpCode);
    } else if (req.body.currentPassword) {
      await verifyPasswordWithLockout(user, req.body.currentPassword, req);
    } else {
      throw new AppError(400, 'Password or OTP verification required to regenerate recovery codes', 'REAUTH_REQUIRED');
    }

    const codes = generateRecoveryCodesList(8);
    profile.recoveryCodes = codes.stored;
    profile.auditHistory.push({
      action: 'RECOVERY_CODES_REGENERATED',
      summary: 'Backup recovery codes rotated cleanly',
      actorId: actor.actorId,
      ipAddress: req.ip,
      createdAt: new Date(),
    });
    await profile.save();

    await recordAudit({
      actorId: user._id,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_RECOVERY_CODES_REGENERATED',
      resourceType: 'WholesalerSecurityProfile',
      resourceId: String(profile._id),
      req,
    });

    await dispatchSecurityEvent({
      userId: String(user._id),
      wholesalerId: String(actor.wholesaler._id),
      event: 'RECOVERY_CODES_REGENERATED',
      title: '2FA Backup Recovery Codes Regenerated',
      message: 'Previous backup recovery codes were invalidated and 8 new codes were generated.',
      domainEvent: 'WHOLESALER_SECURITY_UPDATED',
    });

    return ok(
      res,
      {
        recoveryCodes: codes.plaintext,
        recoveryCodesRemaining: codes.plaintext.length,
      },
      'Recovery codes regenerated'
    );
  })
);

// 4. Active Sessions Management
router.get(
  '/sessions',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const [sessions, auditLoginHistory, structuredLoginHistory] = await Promise.all([
      Session.find({ userId: req.user!._id, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } })
        .sort({ createdAt: -1 })
        .lean(),
      AuditLog.find({ actorId: req.user!._id }).sort({ createdAt: -1 }).limit(30).lean(),
      LoginHistory.find({ userId: req.user!._id }).sort({ createdAt: -1 }).limit(30).lean(),
    ]);
    const currentHash = resolveCurrentRefreshTokenHash(req);
    const enriched = sessions.map((s) => {
      const parsed = parseUa(s.userAgent);
      return {
        _id: String(s._id),
        deviceName: s.deviceLabel || `${parsed.browser} on ${parsed.os}`,
        browser: parsed.browser,
        os: parsed.os,
        ipAddress: s.ipAddress || 'Unknown',
        approximateLocation: actor.wholesaler.city || 'Not determined',
        loginAt: (s as { createdAt?: Date }).createdAt,
        lastActivity: (s as { updatedAt?: Date }).updatedAt,
        isCurrent: Boolean(currentHash && s.refreshTokenHash === currentHash),
        status: 'active',
      };
    });
    return ok(res, {
      sessions: enriched,
      loginHistory: auditLoginHistory,
      deviceLoginHistory: structuredLoginHistory,
    });
  })
);

router.delete(
  '/sessions/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const sess = await Session.findOneAndUpdate(
      { _id: req.params.id, userId: req.user!._id, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
      { new: true }
    );
    if (!sess) throw new AppError(404, 'Active session not found', 'SESSION_NOT_FOUND');

    const profile = await ensureSecurityProfile(req.user!._id, actor.wholesaler._id);
    profile.auditHistory.push({
      action: 'SESSION_REVOKED',
      summary: `Revoked session on ${sess.deviceLabel || sess.ipAddress || 'device'}`,
      actorId: actor.actorId,
      ipAddress: req.ip,
      createdAt: new Date(),
    });
    await profile.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_SESSION_REVOKED',
      resourceType: 'Session',
      resourceId: String(sess._id),
      req,
    });

    await dispatchSecurityEvent({
      userId: String(req.user!._id),
      wholesalerId: String(actor.wholesaler._id),
      event: 'SESSION_REVOKED',
      title: 'Active Session Revoked',
      message: `Session on ${sess.deviceLabel || 'device'} was signed out remotely.`,
      domainEvent: 'SESSION_REVOKED',
      metadata: { sessionId: String(sess._id) },
    });

    return ok(res, { id: String(sess._id), revoked: true }, 'Session revoked');
  })
);

router.post(
  '/sessions/revoke-others',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const currentHash = resolveCurrentRefreshTokenHash(req);
    const filter: Record<string, unknown> = {
      userId: req.user!._id,
      revokedAt: { $exists: false },
    };
    if (currentHash) {
      filter.refreshTokenHash = { $ne: currentHash };
    } else {
      const latest = await Session.findOne({ userId: req.user!._id, revokedAt: { $exists: false } })
        .sort({ createdAt: -1 })
        .select('_id')
        .lean();
      if (latest) filter._id = { $ne: latest._id };
    }
    const upd = await Session.updateMany(filter, { $set: { revokedAt: new Date() } });

    const profile = await ensureSecurityProfile(req.user!._id, actor.wholesaler._id);
    profile.auditHistory.push({
      action: 'OTHER_SESSIONS_REVOKED',
      summary: `Logged out ${upd.modifiedCount || 0} other active session(s)`,
      actorId: actor.actorId,
      ipAddress: req.ip,
      createdAt: new Date(),
    });
    await profile.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_OTHER_SESSIONS_REVOKED',
      resourceType: 'Session',
      resourceId: String(req.user!._id),
      details: { revokedCount: upd.modifiedCount || 0 },
      req,
    });

    await dispatchSecurityEvent({
      userId: String(req.user!._id),
      wholesalerId: String(actor.wholesaler._id),
      event: 'OTHER_SESSIONS_REVOKED',
      title: 'Other Devices Signed Out',
      message: `${upd.modifiedCount || 0} other active session(s) were signed out.`,
      domainEvent: 'SESSION_REVOKED',
    });

    return ok(res, { revokedCount: upd.modifiedCount || 0 }, 'Signed out from all other devices');
  })
);

router.post(
  '/sessions/revoke-all',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const upd = await Session.updateMany(
      { userId: req.user!._id, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } }
    );
    await User.updateOne({ _id: req.user!._id }, { $inc: { tokenVersion: 1 } });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: 'wholesaler',
      action: 'ALL_SESSIONS_REVOKED',
      resourceType: 'Session',
      resourceId: String(req.user!._id),
      req,
    });

    await dispatchSecurityEvent({
      userId: String(req.user!._id),
      wholesalerId: String(actor.wholesaler._id),
      event: 'ALL_SESSIONS_REVOKED',
      title: 'All Sessions Terminated',
      message: 'All active sessions and access tokens have been invalidated.',
      domainEvent: 'SESSION_REVOKED',
    });

    return ok(res, { revokedAll: true, revokedCount: upd.modifiedCount || 0 }, 'All sessions terminated');
  })
);

// 5. Trusted Devices Management
router.post(
  '/trusted-devices',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      deviceName: z.string().trim().min(2).max(80).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const user = await User.findById(req.user!._id).select('+passwordHash');
    if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

    const profile = await ensureSecurityProfile(user._id, actor.wholesaler._id, user.passwordHash, user.twoFactorEnabled);
    const parsed = parseUa(req.headers['user-agent']);
    const deviceId = `dev_${crypto.randomBytes(8).toString('hex')}`;
    const label = req.body.deviceName || `${parsed.browser} on ${parsed.os} (${parsed.device})`;

    const entry = {
      deviceId,
      deviceName: label,
      browser: parsed.browser,
      os: parsed.os,
      ipAddress: req.ip,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 220),
      registeredAt: new Date(),
      lastUsedAt: new Date(),
      isActive: true,
    };
    profile.trustedDevices.push(entry);
    profile.auditHistory.push({
      action: 'TRUSTED_DEVICE_REGISTERED',
      summary: `Registered trusted device: ${label}`,
      actorId: actor.actorId,
      ipAddress: req.ip,
      createdAt: new Date(),
    });
    await profile.save();

    await recordAudit({
      actorId: user._id,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_TRUSTED_DEVICE_ADDED',
      resourceType: 'WholesalerSecurityProfile',
      resourceId: String(profile._id),
      details: { deviceId, deviceName: label },
      req,
    });

    await dispatchSecurityEvent({
      userId: String(user._id),
      wholesalerId: String(actor.wholesaler._id),
      event: 'TRUSTED_DEVICE_REGISTERED',
      title: 'Trusted Device Registered',
      message: `Device "${label}" was added to your trusted devices list.`,
      domainEvent: 'WHOLESALER_SECURITY_UPDATED',
      metadata: { deviceId, deviceName: label },
    });

    return ok(res, entry, 'Trusted device registered', 201);
  })
);

router.delete(
  '/trusted-devices/:deviceId',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const profile = await WholesalerSecurityProfile.findOne({ userId: req.user!._id });
    if (!profile) throw new AppError(404, 'Security profile not found', 'NOT_FOUND');

    const target = profile.trustedDevices.find((d) => d.deviceId === req.params.deviceId && d.isActive);
    if (!target) throw new AppError(404, 'Active trusted device not found', 'NOT_FOUND');

    target.isActive = false;
    target.revokedAt = new Date();
    profile.auditHistory.push({
      action: 'TRUSTED_DEVICE_REVOKED',
      summary: `Revoked trusted device: ${target.deviceName}`,
      actorId: actor.actorId,
      ipAddress: req.ip,
      createdAt: new Date(),
    });
    await profile.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_TRUSTED_DEVICE_REVOKED',
      resourceType: 'WholesalerSecurityProfile',
      resourceId: String(profile._id),
      details: { deviceId: target.deviceId, deviceName: target.deviceName },
      req,
    });

    await dispatchSecurityEvent({
      userId: String(req.user!._id),
      wholesalerId: String(actor.wholesaler._id),
      event: 'TRUSTED_DEVICE_REVOKED',
      title: 'Trusted Device Authorization Revoked',
      message: `Device "${target.deviceName}" was revoked and requires fresh verification.`,
      domainEvent: 'WHOLESALER_SECURITY_UPDATED',
      metadata: { deviceId: target.deviceId },
    });

    return ok(res, { deviceId: target.deviceId, revoked: true }, 'Trusted device revoked');
  })
);

// 6. Security Protection Policy Update (validated & clamped against platform mandatory floor)
router.put(
  '/policy',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      maxLoginAttempts: z.number().int().min(3).max(5).optional(),
      lockoutMinutes: z.number().int().min(15).max(120).optional(),
      sessionExpiryHours: z.number().int().min(1).max(720).optional(),
      idleTimeoutMinutes: z.number().int().min(5).max(240).optional(),
      newDeviceVerification: z.boolean().optional(),
      suspiciousLoginDetection: z.boolean().optional(),
      loginAlertsEnabled: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const platformSec = await RbacSecuritySettings.findOne({ key: 'default' }).lean();
    const maxAllowedAttempts = platformSec?.failedLoginMaxAttempts || 5;
    const minLockout = platformSec?.failedLoginLockoutMinutes || 15;

    if (typeof req.body.maxLoginAttempts === 'number' && req.body.maxLoginAttempts > maxAllowedAttempts) {
      throw new AppError(
        400,
        `Platform security policy limits maximum failed attempts to ${maxAllowedAttempts}`,
        'POLICY_FLOOR_VIOLATION',
        { field: 'maxLoginAttempts' }
      );
    }
    if (typeof req.body.lockoutMinutes === 'number' && req.body.lockoutMinutes < minLockout) {
      throw new AppError(
        400,
        `Platform security policy requires at least ${minLockout} minutes lockout duration`,
        'POLICY_FLOOR_VIOLATION',
        { field: 'lockoutMinutes' }
      );
    }

    const profile = await ensureSecurityProfile(req.user!._id, actor.wholesaler._id);
    profile.protectionPolicy = {
      ...profile.protectionPolicy,
      ...req.body,
      // Mandatory critical security alerts cannot be suppressed
      securityAlertsEnabled: true,
    };
    profile.auditHistory.push({
      action: 'SECURITY_POLICY_UPDATED',
      summary: 'Updated wholesaler login protection & session policy',
      actorId: actor.actorId,
      ipAddress: req.ip,
      createdAt: new Date(),
    });
    await profile.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_SECURITY_POLICY_UPDATED',
      resourceType: 'WholesalerSecurityProfile',
      resourceId: String(profile._id),
      details: profile.protectionPolicy,
      req,
    });

    await dispatchSecurityEvent({
      userId: String(req.user!._id),
      wholesalerId: String(actor.wholesaler._id),
      event: 'SECURITY_POLICY_UPDATED',
      title: 'Security Policy Updated',
      message: 'Your wholesaler login protection and session timeout preferences were updated.',
      domainEvent: 'WHOLESALER_SECURITY_UPDATED',
      metadata: { policy: profile.protectionPolicy },
    });

    return ok(res, profile.protectionPolicy, 'Security policy saved');
  })
);

// 7. Filterable Login History & Security Activity
router.get(
  '/login-history',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    await resolveApprovedWholesalerActor(req, 'view');
    const filter: Record<string, unknown> = { userId: req.user!._id };
    if (req.query.status && req.query.status !== 'all') {
      filter.loginStatus = String(req.query.status);
    }
    if (req.query.device && req.query.device !== 'all') {
      const devRx = new RegExp(String(req.query.device).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ browser: devRx }, { device: devRx }, { os: devRx }];
    }
    if (req.query.from || req.query.to) {
      const dtFilter: Record<string, Date> = {};
      if (req.query.from) dtFilter.$gte = new Date(String(req.query.from));
      if (req.query.to) dtFilter.$lte = new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`);
      filter.createdAt = dtFilter;
    }

    const [events, audits] = await Promise.all([
      LoginHistory.find(filter).sort({ createdAt: -1 }).limit(100).lean(),
      AuditLog.find({
        actorId: req.user!._id,
        ...(req.query.eventType && req.query.eventType !== 'all' ? { action: String(req.query.eventType) } : {}),
        ...(filter.createdAt ? { createdAt: filter.createdAt } : {}),
      })
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);

    return ok(res, { events, audits });
  })
);

export default router;
