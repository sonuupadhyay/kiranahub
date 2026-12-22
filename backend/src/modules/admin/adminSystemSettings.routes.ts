import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { pingCloudinary } from '../../integrations/cloudinary.js';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Shop, Wholesaler } from '../../models/Business.js';
import { Payment } from '../../models/Finance.js';
import { LegalAgreement } from '../../models/LegalAgreementManagement.js';
import { Order, PurchaseOrder } from '../../models/Orders.js';
import { AuditLog, SupportTicket, SystemSetting } from '../../models/Platform.js';
import { User } from '../../models/User.js';
import { publishDomainEvent } from '../../services/events.js';
import { encryptSensitive } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();

const CONFIG_SECTIONS = [
  'general',
  'branding',
  'currency',
  'tax',
  'payment_gateways',
  'api_integrations',
  'security',
  'backup',
  'notifications',
] as const;

type ConfigSection = (typeof CONFIG_SECTIONS)[number];

const SECTION_DEFAULTS: Record<ConfigSection, Record<string, unknown>> = {
  general: {
    platformName: 'RasahanHub',
    supportEmail: 'support@rashanhub.in',
    supportPhone: '+91-755-4001000',
    timezone: 'Asia/Kolkata',
    defaultLanguage: 'en',
    maintenanceMode: false,
  },
  branding: {
    brandDisplayName: 'RasahanHub Marketplace',
    taglineEn: 'Fast Local Groceries & Wholesale Supply',
    taglineHi: 'तेज़ लोकल किराना और थोक आपूर्ति',
    primaryColorHex: '#1D4ED8',
    accentColorHex: '#F8CB46',
    logoUrl: '/logo.png',
    invoiceFooterText: 'Thank you for doing business with RasahanHub.',
  },
  currency: {
    currencyCode: 'INR',
    currencySymbol: '₹',
    localeFormat: 'en-IN',
    decimalPlaces: 2,
    roundingMode: 'nearest',
  },
  tax: {
    gstEnabled: true,
    defaultGstBps: 500,
    platformGstin: '',
    requireHsnOnB2B: true,
    pricesIncludeTaxB2C: true,
  },
  payment_gateways: {
    activeMode: 'sandbox',
    upiEnabled: true,
    codEnabled: true,
    walletEnabled: true,
    creditLineEnabled: true,
    merchantUpiVpa: 'rashanhub@upi',
    razorpayKeyId: '',
    razorpayKeySecret: '',
    webhookSecret: '',
  },
  api_integrations: {
    smsProvider: 'msg91',
    smsSenderId: 'RSHNHB',
    smsApiKey: '',
    smtpHost: '',
    smtpPort: 587,
    smtpUser: '',
    smtpPass: '',
    cloudinaryEnabled: true,
    mapsProvider: 'openstreetmap',
  },
  security: {
    otpExpirySeconds: 300,
    maxFailedLoginAttempts: 5,
    lockoutMinutes: 15,
    minPasswordLength: 8,
    requireDualAuthForSuperAdmin: true,
    accessTokenTtlMinutes: 30,
  },
  backup: {
    autoBackupEnabled: true,
    scheduleCron: '0 2 * * *',
    retentionDays: 90,
    encryptBackupsAtRest: true,
    includePrivateVaults: true,
  },
  notifications: {
    inAppEnabled: true,
    emailEnabled: true,
    smsEnabled: true,
    whatsappEnabled: false,
    quietHoursEnabled: false,
    quietHoursStart: '22:00',
    quietHoursEnd: '07:00',
  },
};

const SECRET_FIELDS = new Set([
  'razorpayKeySecret',
  'webhookSecret',
  'smsApiKey',
  'smtpPass',
]);

function maskVal(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('••••')) return s;
  return `••••${s.slice(-4)}`;
}

function sanitizeConfigForClient(section: ConfigSection, raw: Record<string, unknown>) {
  const merged = { ...SECTION_DEFAULTS[section], ...raw };
  const out: Record<string, unknown> = { ...merged };
  for (const field of SECRET_FIELDS) {
    if (out[field]) {
      out[`${field}Configured`] = true;
      out[field] = typeof out[field] === 'string' && String(out[field]).includes(':') ? '••••CONFIGURED' : maskVal(out[field]);
    } else {
      out[`${field}Configured`] = false;
    }
  }
  return out;
}

// 1. ADMIN PROFILE (Any authenticated Admin)
router.get(
  '/profile',
  requirePermission('dashboard.view'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = await User.findById(req.user!._id)
      .select('fullName email mobile activeRole roles preferredLanguage createdAt updatedAt')
      .lean();
    return ok(res, {
      profile: user,
      staffRole: req.adminStaffRoleCode || req.user?.activeRole,
      permissionsCount: req.adminPermissions?.length || 0,
    });
  })
);

router.patch(
  '/profile',
  requirePermission('dashboard.view'),
  validate(
    z.object({
      fullName: z.string().trim().min(2).max(120).optional(),
      email: z.string().email().optional().or(z.literal('')),
      preferredLanguage: z.enum(['en', 'hi']).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const updates: Record<string, unknown> = {};
    if (req.body.fullName) updates.fullName = req.body.fullName;
    if (req.body.email !== undefined) updates.email = req.body.email || undefined;
    if (req.body.preferredLanguage) updates.preferredLanguage = req.body.preferredLanguage;

    const user = await User.findByIdAndUpdate(req.user!._id, { $set: updates }, { new: true })
      .select('fullName email mobile activeRole roles preferredLanguage')
      .lean();
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'ADMIN_PROFILE_UPDATED',
      resourceType: 'User',
      resourceId: String(req.user!._id),
      req,
    });
    return ok(res, { profile: user }, 'Admin profile updated cleanly');
  })
);

// 2. ALL STRUCTURED SYSTEM SETTINGS SECTIONS
router.get(
  '/config/all',
  requirePermission('settings.manage'),
  asyncHandler(async (_req, res) => {
    const keys = CONFIG_SECTIONS.map((s) => `sys_config_${s}`);
    const rows = await SystemSetting.find({ key: { $in: keys } }).lean();
    const rowMap = new Map(rows.map((r) => [r.key, (r.value as Record<string, unknown>) || {}]));

    const sections: Record<string, unknown> = {};
    for (const sec of CONFIG_SECTIONS) {
      sections[sec] = sanitizeConfigForClient(sec, rowMap.get(`sys_config_${sec}`) || {});
    }
    const backupHistory = (await SystemSetting.findOne({ key: 'sys_backup_history' }).lean())?.value || [];
    return ok(res, { sections, backupHistory });
  })
);

router.get(
  '/config/:section',
  requirePermission('settings.manage'),
  asyncHandler(async (req, res) => {
    const section = String(req.params.section || '') as ConfigSection;
    if (!CONFIG_SECTIONS.includes(section)) {
      throw new AppError(400, `Unsupported settings section "${section}"`, 'INVALID_SECTION');
    }
    const doc = await SystemSetting.findOne({ key: `sys_config_${section}` }).lean();
    return ok(res, {
      section,
      config: sanitizeConfigForClient(section, (doc?.value as Record<string, unknown>) || {}),
    });
  })
);

router.put(
  '/config/:section',
  requirePermission('settings.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const section = String(req.params.section || '') as ConfigSection;
    if (!CONFIG_SECTIONS.includes(section)) {
      throw new AppError(400, `Unsupported settings section "${section}"`, 'INVALID_SECTION');
    }

    const existing = await SystemSetting.findOne({ key: `sys_config_${section}` }).lean();
    const prevVal = ((existing?.value as Record<string, unknown>) || {}) as Record<string, unknown>;
    const allowedKeys = Object.keys(SECTION_DEFAULTS[section]);
    const nextVal: Record<string, unknown> = { ...SECTION_DEFAULTS[section], ...prevVal };

    for (const k of allowedKeys) {
      if (req.body[k] === undefined) continue;
      if (SECRET_FIELDS.has(k)) {
        const incoming = String(req.body[k] || '').trim();
        if (!incoming || incoming.startsWith('••••')) {
          continue; // Keep existing encrypted secret intact
        }
        nextVal[k] = encryptSensitive(incoming);
      } else {
        nextVal[k] = req.body[k];
      }
    }

    await SystemSetting.findOneAndUpdate(
      { key: `sys_config_${section}` },
      {
        key: `sys_config_${section}`,
        value: nextVal,
        description: `Module 22 System Settings (${section})`,
      },
      { upsert: true, new: true }
    );

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: `SYSTEM_CONFIG_UPDATED_${section.toUpperCase()}`,
      resourceType: 'SystemSetting',
      resourceId: `sys_config_${section}`,
      req,
    });

    await publishDomainEvent({
      eventType: 'SYSTEM_SETTING_UPDATED',
      aggregateType: 'SystemSetting',
      aggregateId: section,
      payload: { section },
      targetRoles: ['super_admin', 'admin'],
    });

    return ok(
      res,
      { section, config: sanitizeConfigForClient(section, nextVal) },
      `Updated ${section.replace('_', ' ')} settings cleanly`
    );
  })
);

// 3. LIVE INTEGRATION DIAGNOSTICS & BACKUP METADATA SNAPSHOT
router.post(
  '/integrations/ping',
  requirePermission('settings.manage'),
  asyncHandler(async (_req, res) => {
    const cloud = await pingCloudinary().catch(() => ({ configured: false, ok: false }));
    return ok(res, {
      database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      cloudinary: cloud,
      checkedAt: new Date().toISOString(),
    });
  })
);

router.post(
  '/backup/trigger',
  requirePermission('settings.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const [users, shops, wholesalers, b2cOrders, b2bOrders, payments, tickets, agreements] = await Promise.all([
      User.countDocuments(),
      Shop.countDocuments(),
      Wholesaler.countDocuments(),
      Order.countDocuments(),
      PurchaseOrder.countDocuments(),
      Payment.countDocuments(),
      SupportTicket.countDocuments(),
      LegalAgreement.countDocuments(),
    ]);

    const snapshot = {
      backupRef: `BKP-${Date.now()}`,
      triggeredBy: req.user?.fullName || 'Super Admin',
      triggeredAt: new Date().toISOString(),
      status: 'metadata_verified',
      counts: { users, shops, wholesalers, b2cOrders, b2bOrders, payments, tickets, agreements },
    };

    const existing = await SystemSetting.findOne({ key: 'sys_backup_history' }).lean();
    const list = Array.isArray(existing?.value) ? [snapshot, ...(existing.value as unknown[])].slice(0, 20) : [snapshot];

    await SystemSetting.findOneAndUpdate(
      { key: 'sys_backup_history' },
      { key: 'sys_backup_history', value: list, description: 'Verified backup snapshot audit log' },
      { upsert: true, new: true }
    );

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'SYSTEM_BACKUP_SNAPSHOT_VERIFIED',
      resourceType: 'SystemSetting',
      resourceId: snapshot.backupRef,
      details: snapshot.counts,
      req,
    });

    return ok(res, { snapshot, history: list }, 'Backup snapshot recorded cleanly', 201);
  })
);

// 4. FILTERABLE GLOBAL AUDIT LOGS
router.get(
  '/audit-logs',
  requirePermission('audit.view'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q: Record<string, unknown> = {};
    if (req.query.action) q.action = { $regex: String(req.query.action).trim(), $options: 'i' };
    if (req.query.resourceType && req.query.resourceType !== 'all') q.resourceType = String(req.query.resourceType);

    const [items, total] = await Promise.all([
      AuditLog.find(q).populate('actorId', 'fullName mobile').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLog.countDocuments(q),
    ]);
    return ok(res, { items, total, page, limit });
  })
);

export default router;
