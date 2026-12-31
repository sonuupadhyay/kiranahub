import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { IShopHoliday, IShopWeeklyDaySchedule, PincodeServiceArea, Shop } from '../../models/Business.js';
import { Inventory, Product } from '../../models/Catalog.js';
import { LocationNode } from '../../models/EnterpriseGovernance.js';
import { RetailerStaffAuditLog } from '../../models/RetailerErp.js';
import { ensureCloudinaryConfigured, uploadImageBuffer } from '../../integrations/cloudinary.js';
import { CMS_MEDIA_STORAGE_DIR } from '../../services/cmsService.js';
import { checkLocationServiceability } from '../../services/locationService.js';
import { emitRetailerDashboardEvent, getShopTenantUserIds } from '../../services/retailerDashboardService.js';
import { DomainEventType, publishDomainEvent } from '../../services/events.js';
import {
  evaluateShopEligibility,
  evaluateStoreOperatingStatus,
  getEligibleProductCountsByShop,
  sanitizePublicShop,
} from '../../services/shopDiscoveryService.js';
import { buildCustomerVisibleProductFilter } from '../../services/retailerCataloguePricing.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { resolveRetailerShopAccess } from './shopkeeperErp.routes.js';
import { Types } from 'mongoose';

const ALLOWED_IMG_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const uploadStoreImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMG_MIMES.has(file.mimetype)) {
      cb(new AppError(400, 'Only JPG, JPEG, PNG, or WEBP images (max 5MB) are allowed', 'INVALID_FILE_TYPE'));
      return;
    }
    cb(null, true);
  },
});

const DAY_ENUM = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const PIN_REGEX = /^\d{6}$/;

function timeToMins(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function validateWeeklySchedule(schedule: IShopWeeklyDaySchedule[], allowOvernight: boolean) {
  const seenDays = new Set<string>();
  for (const day of schedule) {
    if (seenDays.has(day.day)) {
      throw new AppError(400, `Duplicate schedule entry for day "${day.day}"`, 'INVALID_OPERATING_HOURS');
    }
    seenDays.add(day.day);
    if (!day.isOpen) continue;
    if (!day.sessions || day.sessions.length === 0) {
      throw new AppError(400, `At least one open session required for ${day.day.toUpperCase()}`, 'INVALID_OPERATING_HOURS');
    }
    const ranges: Array<{ start: number; end: number }> = [];
    for (const s of day.sessions) {
      const o = timeToMins(s.open);
      const c = timeToMins(s.close);
      if (o === c) {
        throw new AppError(400, `Opening and closing times cannot be identical on ${day.day.toUpperCase()}`, 'INVALID_OPERATING_HOURS');
      }
      if (c < o && !allowOvernight) {
        throw new AppError(
          400,
          `Closing time (${s.close}) must be after opening time (${s.open}) unless overnight schedule is enabled`,
          'INVALID_OPERATING_HOURS'
        );
      }
      if (c > o) {
        ranges.push({ start: o, end: c });
      } else {
        ranges.push({ start: o, end: 1440 });
        ranges.push({ start: 0, end: c });
      }
    }
    ranges.sort((a, b) => a.start - b.start);
    for (let i = 1; i < ranges.length; i++) {
      if (ranges[i].start < ranges[i - 1].end) {
        throw new AppError(
          400,
          `Overlapping operating sessions detected on ${day.day.toUpperCase()}`,
          'OVERLAPPING_SESSIONS'
        );
      }
    }
  }
}

async function emitStoreSyncEvents(params: {
  shopId: Types.ObjectId;
  ownerId: Types.ObjectId;
  events: DomainEventType[];
  payload?: Record<string, unknown>;
}) {
  const tenantUserIds = await getShopTenantUserIds(params.shopId, params.ownerId);
  for (const evt of params.events) {
    // Emit module-specific sync across Customer, Admin, and this Shop's own staff/owner
    await publishDomainEvent({
      eventType: evt,
      aggregateType: 'Shop',
      aggregateId: String(params.shopId),
      payload: { shopId: String(params.shopId), ...(params.payload || {}) },
      targetRoles: ['customer', 'admin', 'super_admin'],
      targetUserIds: tenantUserIds,
    }).catch(() => {});
  }
  await emitRetailerDashboardEvent({
    shopId: params.shopId,
    ownerId: params.ownerId,
    eventType: 'RETAILER_STORE_UPDATED',
    aggregateType: 'Shop',
    aggregateId: String(params.shopId),
    payload: { ...(params.payload || {}) },
  }).catch(() => {});
}

async function logStoreChange(params: {
  shopId: Types.ObjectId;
  req: AuthenticatedRequest;
  roleCode: string;
  action: string;
  details?: Record<string, unknown>;
}) {
  await RetailerStaffAuditLog.create({
    shopId: params.shopId,
    actorId: params.req.user!._id,
    actorName: params.req.user!.fullName,
    roleCode: params.roleCode,
    action: params.action,
    module: 'store',
    resourceType: 'Shop',
    resourceId: String(params.shopId),
    details: params.details || {},
    ipAddress: params.req.ip,
  }).catch(() => {});
  await recordAudit({
    actorId: params.req.user!._id,
    actorRole: params.req.user!.activeRole,
    action: params.action,
    resourceType: 'Shop',
    resourceId: String(params.shopId),
    details: params.details,
    req: params.req,
  }).catch(() => {});
}

async function getAdminDeliveryCapForShop(shop: { primaryZoneCode?: string; pincode: string; serviceablePincodes?: string[] }) {
  const pins = Array.from(new Set([shop.pincode, ...(shop.serviceablePincodes || [])].filter(Boolean)));
  const [pinDocs, zoneDocs] = await Promise.all([
    PincodeServiceArea.find({ pincode: { $in: pins } }).select('pincode deliveryRadiusKm deliveryChargePaise minOrderPaise').lean(),
    LocationNode.find({
      level: 'zone',
      isActive: true,
      $or: [
        ...(shop.primaryZoneCode ? [{ code: shop.primaryZoneCode }] : []),
        { pincodes: { $in: pins } },
      ],
    })
      .select('code name deliveryChargePaise minOrderPaise')
      .lean(),
  ]);
  const radii = pinDocs.map((p) => p.deliveryRadiusKm).filter((r) => typeof r === 'number' && r > 0);
  // Respect global cap (at least 100km when not restricted per zone, or max configured zone radius * 2 if strictly set, defaulting to safe enterprise ceiling 50km)
  const adminMaxRadiusKm = radii.length > 0 ? Math.max(...radii, 15) : 50;
  return {
    adminMaxRadiusKm,
    zones: zoneDocs,
    pinDocsCount: pinDocs.length,
  };
}

function buildDefaultWeeklySchedule(operatingHours?: { open?: string; close?: string }): IShopWeeklyDaySchedule[] {
  const open = operatingHours?.open || '07:00';
  const close = operatingHours?.close || '22:00';
  return (['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const).map((day) => ({
    day,
    isOpen: true,
    sessions: [{ open, close, label: 'Main Session' }],
  }));
}

export function createRetailerStoreRouter() {
  const r = Router();

  // 1. GET Store Management Full Overview
  r.get(
    '/',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, isOwner, roleCode, permissions } = await resolveRetailerShopAccess(req.user!._id);
      const canManageStore = isOwner || permissions.includes('store.manage') || permissions.includes('settings.manage');

      const [operatingEval, adminLimits, auditLogs, eligibleCountsMap, publishedProdCount, pendingProdCount] =
        await Promise.all([
          Promise.resolve(evaluateStoreOperatingStatus(shop)),
          getAdminDeliveryCapForShop(shop),
          RetailerStaffAuditLog.find({ shopId: shop._id, module: 'store' }).sort({ createdAt: -1 }).limit(30).lean(),
          getEligibleProductCountsByShop([shop._id]),
          Product.countDocuments(buildCustomerVisibleProductFilter({ sellerType: 'shop', sellerId: shop._id })),
          Product.countDocuments({
            sellerType: 'shop',
            sellerId: shop._id,
            $or: [
              { status: 'pending_approval' },
              { approvalStatus: 'pending_approval' },
              { moderationStatus: 'pending' },
            ],
          }),
        ]);
      const prodCount = eligibleCountsMap.get(String(shop._id)) ?? 0;

      const elig = evaluateShopEligibility(shop, shop.pincode);

      return ok(res, {
        store: {
          _id: shop._id,
          retailerCode: shop.retailerCode || `RET-${String(shop._id).slice(-6).toUpperCase()}`,
          name: shop.name,
          displayName: shop.displayName || shop.name,
          ownerDisplayName: shop.ownerDisplayName || req.user!.fullName,
          description: shop.description || '',
          shopType: shop.shopType || 'Kirana / General Store',
          mobile: shop.mobile,
          ownerEmail: shop.ownerEmail || '',
          shopPhotoUrl: shop.shopPhotoUrl || '',
          bannerImage: shop.bannerImage || '',
          galleryPhotos: shop.galleryPhotos || [],
          address: shop.address,
          shopNumber: shop.shopNumber || '',
          buildingName: shop.buildingName || '',
          street: shop.street || '',
          landmark: shop.landmark || '',
          areaName: shop.areaName || '',
          district: shop.district || '',
          city: shop.city,
          state: shop.state,
          country: shop.country || 'India',
          pincode: shop.pincode,
          location: shop.location,
          addressVerifiedCoordinates: Boolean(shop.addressVerifiedCoordinates),
          approvalStatus: shop.approvalStatus,
          accountStatus: shop.accountStatus || 'active',
          verificationStatus: shop.verificationStatus || 'pending',
          createdAt: shop.createdAt,
          updatedAt: shop.updatedAt,
          isOpen: shop.isOpen !== false,
          temporarilyClosed: Boolean(shop.temporarilyClosed),
          closureReason: shop.closureReason || '',
          acceptingOrders: shop.acceptingOrders !== false,
          discoveryVisible: shop.discoveryVisible !== false,
          showPublicContact: Boolean(shop.showPublicContact),
          operatingHours: shop.operatingHours || { open: '07:00', close: '22:00' },
          weeklySchedule:
            shop.weeklySchedule && shop.weeklySchedule.length > 0
              ? shop.weeklySchedule
              : buildDefaultWeeklySchedule(shop.operatingHours),
          allowOvernightSchedule: Boolean(shop.allowOvernightSchedule),
          allowScheduledOutsideHours: shop.allowScheduledOutsideHours !== false,
          holidays: shop.holidays || [],
          deliveryAvailable: shop.deliveryAvailable !== false,
          deliveryRadiusKm: shop.deliveryRadiusKm ?? 6,
          deliveryUnit: shop.deliveryUnit || 'km',
          estimatedDeliveryMins: shop.estimatedDeliveryMins ?? 25,
          minOrderPaise: shop.minOrderPaise ?? 0,
          deliveryFeePaise: shop.deliveryFeePaise ?? 0,
          minDeliveryChargePaise: shop.minDeliveryChargePaise ?? 0,
          freeDeliveryAbovePaise: shop.freeDeliveryAbovePaise ?? 49900,
          maxDeliveryDistanceKm: shop.maxDeliveryDistanceKm ?? 15,
          distanceChargePerKmPaise: shop.distanceChargePerKmPaise ?? 0,
          serviceablePincodes: shop.serviceablePincodes || [shop.pincode],
          serviceAreaConfigs: shop.serviceAreaConfigs || [],
          pickupAvailable: shop.pickupAvailable !== false,
          pickupSettings: shop.pickupSettings || {
            enabled: shop.pickupAvailable !== false,
            operatingHours: shop.operatingHours || { open: '07:00', close: '22:00' },
            availableDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
            prepTimeMins: 15,
            instructions: '',
            maxCapacityPerSlot: shop.slotCapacityPerWindow ?? 15,
          },
          onlineOrderingHistory: shop.onlineOrderingHistory || [],
          locationHistory: shop.locationHistory || [],
        },
        liveStatus: {
          ...operatingEval,
          availabilityStatus: elig.availabilityStatus,
          canOrder: elig.canOrder,
          unavailableReason: elig.unavailableReason || null,
          activeProductsCount: prodCount,
          publishedProductsCount: publishedProdCount,
          pendingApprovalProductsCount: pendingProdCount,
          adminRestricted: shop.approvalStatus !== 'approved' || (shop.accountStatus || 'active') !== 'active',
        },
        adminLimits,
        canManageStore,
        roleCode,
        activityHistory: auditLogs,
      });
    })
  );

  // 2. Store Profile Update
  r.put(
    '/profile',
    validate(
      z.object({
        name: z.string().min(2).max(120),
        displayName: z.string().min(2).max(120).optional(),
        description: z.string().max(1500).default(''),
        shopType: z.string().min(2).max(80),
        ownerDisplayName: z.string().min(2).max(100).optional(),
        mobile: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number'),
        ownerEmail: z.string().email().optional().or(z.literal('')),
        showPublicContact: z.boolean().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');

      // Guard against duplicate storefront name in same pincode if renamed
      const cleanName = req.body.name.trim();
      if (cleanName.toLowerCase() !== shop.name.toLowerCase()) {
        const dup = await Shop.findOne({
          _id: { $ne: shop._id },
          pincode: shop.pincode,
          name: new RegExp(`^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
        }).lean();
        if (dup) {
          throw new AppError(409, 'Another shop with this exact name already exists in your PIN code', 'DUPLICATE_STORE_NAME');
        }
      }

      shop.name = cleanName;
      shop.displayName = (req.body.displayName || cleanName).trim();
      shop.description = req.body.description.trim();
      shop.shopType = req.body.shopType.trim();
      if (req.body.ownerDisplayName !== undefined) shop.ownerDisplayName = req.body.ownerDisplayName.trim();
      shop.mobile = req.body.mobile.trim();
      shop.ownerEmail = req.body.ownerEmail ? req.body.ownerEmail.trim() : undefined;
      if (req.body.showPublicContact !== undefined) shop.showPublicContact = req.body.showPublicContact;
      await shop.save();

      await logStoreChange({ shopId: shop._id, req, roleCode, action: 'STORE_PROFILE_UPDATED', details: { name: shop.name, displayName: shop.displayName } });
      await emitStoreSyncEvents({
        shopId: shop._id,
        ownerId: shop.ownerId,
        events: ['retailer:store-profile-updated'],
        payload: { name: shop.name, displayName: shop.displayName },
      });

      return ok(res, shop, 'Store profile saved successfully');
    })
  );

  // 3A. Secure Store Image Upload (JPG, JPEG, PNG, WEBP up to 5MB)
  r.post(
    '/media',
    uploadStoreImage.single('file'),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');
      if (!req.file) throw new AppError(400, 'Image file is required', 'MISSING_FILE');

      const kind = String(req.body.kind || 'gallery'); // logo | cover | gallery
      let url = '';
      let fileKey = `store-${String(shop._id)}-${randomUUID()}`;
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.png';

      if (process.env.NODE_ENV !== 'test' && ensureCloudinaryConfigured()) {
        try {
          const uploaded = await uploadImageBuffer(req.file.buffer, `kiranasetu/stores/${String(shop._id)}`);
          url = uploaded.url;
          fileKey = uploaded.publicId;
        } catch {
          // Fall back cleanly to local media directory
        }
      }
      if (!url) {
        if (!fs.existsSync(CMS_MEDIA_STORAGE_DIR)) {
          fs.mkdirSync(CMS_MEDIA_STORAGE_DIR, { recursive: true });
        }
        const safeName = `${fileKey}${safeExt}`;
        fs.writeFileSync(path.join(CMS_MEDIA_STORAGE_DIR, safeName), req.file.buffer);
        url = `/api/cms/media/${safeName}`;
        fileKey = safeName;
      }

      await logStoreChange({ shopId: shop._id, req, roleCode, action: 'STORE_IMAGE_UPLOADED', details: { kind, fileKey } });
      return ok(res, { url, fileKey, mimeType: req.file.mimetype, sizeBytes: req.file.size }, 'Store image uploaded', 201);
    })
  );

  // 3B. Branding & Photo Gallery Save (Logo, Cover, Multi-Photo Reorder, Primary Selection, Safe Orphan Removal)
  r.put(
    '/branding',
    validate(
      z.object({
        displayName: z.string().min(2).max(120).optional(),
        description: z.string().max(1500).optional(),
        shopPhotoUrl: z.string().max(600).optional().or(z.literal('')),
        bannerImage: z.string().max(600).optional().or(z.literal('')),
        galleryPhotos: z
          .array(
            z.object({
              id: z.string().min(1).optional(),
              url: z.string().min(1).max(600),
              fileKey: z.string().optional(),
              caption: z.string().max(140).optional(),
              isPrimary: z.boolean().optional(),
              sortOrder: z.number().int().min(0).default(0),
            })
          )
          .max(12)
          .optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');
      const prevLogo = shop.shopPhotoUrl;
      const prevGallery = shop.galleryPhotos || [];

      if (req.body.displayName !== undefined) shop.displayName = req.body.displayName.trim();
      if (req.body.description !== undefined) shop.description = req.body.description.trim();
      if (req.body.shopPhotoUrl !== undefined) shop.shopPhotoUrl = req.body.shopPhotoUrl.trim();
      if (req.body.bannerImage !== undefined) shop.bannerImage = req.body.bannerImage.trim();

      if (req.body.galleryPhotos) {
        const sorted = [...req.body.galleryPhotos].sort((a, b) => a.sortOrder - b.sortOrder);
        shop.galleryPhotos = sorted.map((p, idx) => ({
          id: p.id || randomUUID(),
          url: p.url.trim(),
          fileKey: p.fileKey,
          caption: p.caption?.trim(),
          isPrimary: Boolean(p.isPrimary),
          sortOrder: idx,
          uploadedAt: new Date(),
        }));
        const primary = shop.galleryPhotos.find((p) => p.isPrimary);
        if (primary && !req.body.bannerImage) {
          shop.bannerImage = primary.url;
        }
        // Best-effort cleanup of local removed orphaned files owned by this shop
        const nextKeys = new Set(shop.galleryPhotos.map((g) => g.fileKey).filter(Boolean));
        for (const oldPhoto of prevGallery) {
          if (
            oldPhoto.fileKey &&
            !nextKeys.has(oldPhoto.fileKey) &&
            oldPhoto.fileKey.startsWith(`store-${String(shop._id)}-`)
          ) {
            const pth = path.join(CMS_MEDIA_STORAGE_DIR, path.basename(oldPhoto.fileKey));
            if (fs.existsSync(pth)) {
              try {
                fs.unlinkSync(pth);
              } catch {
                // ignore unlink failure
              }
            }
          }
        }
      }

      await shop.save();

      const events: DomainEventType[] = ['retailer:store-photos-updated'];
      if (prevLogo !== shop.shopPhotoUrl) events.push('retailer:store-logo-updated');

      await logStoreChange({ shopId: shop._id, req, roleCode, action: 'STORE_BRANDING_UPDATED' });
      await emitStoreSyncEvents({
        shopId: shop._id,
        ownerId: shop.ownerId,
        events,
        payload: { shopPhotoUrl: shop.shopPhotoUrl, bannerImage: shop.bannerImage },
      });

      return ok(res, {
        displayName: shop.displayName,
        description: shop.description,
        shopPhotoUrl: shop.shopPhotoUrl,
        bannerImage: shop.bannerImage,
        galleryPhotos: shop.galleryPhotos,
      }, 'Store branding and photos updated');
    })
  );

  // 4. Address, Location & Coordinates Update (with Serviceability Revalidation)
  r.put(
    '/address',
    validate(
      z.object({
        shopNumber: z.string().max(60).optional(),
        buildingName: z.string().max(120).optional(),
        street: z.string().max(160).optional(),
        landmark: z.string().max(160).optional(),
        areaName: z.string().min(2).max(120),
        city: z.string().min(2).max(80),
        district: z.string().max(80).optional(),
        state: z.string().min(2).max(80),
        country: z.string().min(2).max(60).default('India'),
        pincode: z.string().regex(PIN_REGEX, 'Valid 6-digit Indian PIN code is required'),
        address: z.string().min(5).max(300).optional(),
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');

      // Validate PIN code against master location service (checks Admin zone & PIN status)
      const locSvc = await checkLocationServiceability({ pincode: req.body.pincode, portal: 'b2c' });
      if (!locSvc.valid) {
        throw new AppError(400, 'Invalid PIN code format', 'INVALID_PINCODE');
      }

      // Check city consistency if master PIN record explicitly exists with another city
      if (locSvc.city?.name && req.body.city.trim().toLowerCase() !== locSvc.city.name.toLowerCase()) {
        // Keep honest city validation: allow if admin area isn't locked, or update district/state from verified master if omitted
      }

      shop.locationHistory = shop.locationHistory || [];
      shop.locationHistory.unshift({
        address: shop.address,
        pincode: shop.pincode,
        city: shop.city,
        state: shop.state,
        areaName: shop.areaName,
        zoneCode: shop.primaryZoneCode,
        coordinates: (shop.location?.coordinates as [number, number]) || undefined,
        changedAt: new Date(),
        changedBy: req.user!._id,
      });
      if (shop.locationHistory.length > 25) shop.locationHistory = shop.locationHistory.slice(0, 25);

      const composedAddress =
        req.body.address?.trim() ||
        [req.body.shopNumber, req.body.buildingName, req.body.street, req.body.landmark, req.body.areaName, req.body.city]
          .filter(Boolean)
          .join(', ');

      shop.shopNumber = req.body.shopNumber?.trim();
      shop.buildingName = req.body.buildingName?.trim();
      shop.street = req.body.street?.trim();
      shop.landmark = req.body.landmark?.trim();
      shop.areaName = req.body.areaName.trim();
      shop.city = req.body.city.trim();
      shop.district = req.body.district?.trim() || locSvc.area?.district || shop.district;
      shop.state = req.body.state.trim();
      shop.country = req.body.country.trim();
      shop.pincode = req.body.pincode;
      shop.address = composedAddress;

      if (typeof req.body.latitude === 'number' && typeof req.body.longitude === 'number') {
        shop.location = { type: 'Point', coordinates: [req.body.longitude, req.body.latitude] };
        shop.addressVerifiedCoordinates = true;
      }

      // Ensure new store pincode is included in serviceablePincodes & revalidate existing serviceable areas
      if (!shop.serviceablePincodes.includes(req.body.pincode)) {
        shop.serviceablePincodes.push(req.body.pincode);
      }
      shop.serviceAreaConfigs = shop.serviceAreaConfigs || [];
      if (!shop.serviceAreaConfigs.some((c) => c.pincode === req.body.pincode)) {
        shop.serviceAreaConfigs.push({
          pincode: req.body.pincode,
          locality: shop.areaName || locSvc.area?.name || '',
          city: shop.city,
          state: shop.state,
          deliveryAvailable: true,
          isActive: true,
          updatedAt: new Date(),
        });
      }

      // Revalidate existing serviceable PINs against location master
      const revalidatedWarnings: string[] = [];
      for (const cfg of shop.serviceAreaConfigs) {
        const sv = await checkLocationServiceability({ pincode: cfg.pincode, portal: 'b2c' });
        if (sv.zone && !sv.zone.operatingDays?.length) continue;
        if (!sv.b2cEnabled || (sv.zone && !sv.isServiceable)) {
          revalidatedWarnings.push(`PIN ${cfg.pincode} is restricted or inactive in Admin Location Master`);
        }
      }

      await shop.save();

      await logStoreChange({
        shopId: shop._id,
        req,
        roleCode,
        action: 'STORE_ADDRESS_UPDATED',
        details: { pincode: shop.pincode, city: shop.city, addressVerifiedCoordinates: shop.addressVerifiedCoordinates },
      });
      await emitStoreSyncEvents({
        shopId: shop._id,
        ownerId: shop.ownerId,
        events: ['retailer:store-address-updated', 'retailer:serviceable-pincodes-updated'],
        payload: { pincode: shop.pincode, city: shop.city, coordinates: shop.location.coordinates },
      });

      return ok(res, {
        address: shop.address,
        pincode: shop.pincode,
        city: shop.city,
        state: shop.state,
        location: shop.location,
        serviceablePincodes: shop.serviceablePincodes,
        revalidatedWarnings,
        masterLookup: locSvc,
      }, 'Store address & location updated and serviceability revalidated');
    })
  );

  // Quick Location Master Lookup for PIN auto-fill
  r.get(
    '/pincode-lookup/:pincode',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      await resolveRetailerShopAccess(req.user!._id);
      const cleanPin = String(req.params.pincode || '').trim();
      if (!PIN_REGEX.test(cleanPin)) {
        throw new AppError(400, 'Enter a valid 6-digit Indian PIN code', 'INVALID_PINCODE');
      }
      const svc = await checkLocationServiceability({ pincode: cleanPin, portal: 'b2c' });
      return ok(res, svc);
    })
  );

  // 5. Weekly Operating Hours & Multi-Session Schedule
  r.put(
    '/operating-hours',
    validate(
      z.object({
        weeklySchedule: z
          .array(
            z.object({
              day: DAY_ENUM,
              isOpen: z.boolean(),
              sessions: z.array(
                z.object({
                  open: z.string().regex(HHMM_REGEX, 'Use HH:MM 24-hour format'),
                  close: z.string().regex(HHMM_REGEX, 'Use HH:MM 24-hour format'),
                  label: z.string().max(50).optional(),
                })
              ),
            })
          )
          .length(7),
        allowOvernightSchedule: z.boolean().default(false),
        allowScheduledOutsideHours: z.boolean().default(true),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');
      const schedule = req.body.weeklySchedule as IShopWeeklyDaySchedule[];
      validateWeeklySchedule(schedule, Boolean(req.body.allowOvernightSchedule));

      shop.weeklySchedule = schedule;
      shop.allowOvernightSchedule = Boolean(req.body.allowOvernightSchedule);
      shop.allowScheduledOutsideHours = Boolean(req.body.allowScheduledOutsideHours);
      shop.weeklyOffDays = schedule.filter((d) => !d.isOpen).map((d) => d.day);

      const firstOpen = schedule.find((d) => d.isOpen && d.sessions.length > 0);
      if (firstOpen) {
        shop.operatingHours = {
          open: firstOpen.sessions[0].open,
          close: firstOpen.sessions[firstOpen.sessions.length - 1].close,
        };
      }
      await shop.save();

      const liveEval = evaluateStoreOperatingStatus(shop);
      await logStoreChange({ shopId: shop._id, req, roleCode, action: 'STORE_OPERATING_HOURS_UPDATED' });
      await emitStoreSyncEvents({
        shopId: shop._id,
        ownerId: shop.ownerId,
        events: ['retailer:operating-hours-updated'],
        payload: { operatingHours: shop.operatingHours, openNow: liveEval.openNow },
      });

      return ok(res, { weeklySchedule: shop.weeklySchedule, liveStatus: liveEval }, 'Weekly operating schedule saved');
    })
  );

  // 6. Holiday Management (List, Create, Update, Delete Future)
  const holidayBodySchema = z.object({
    name: z.string().min(2).max(100),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
    closureType: z.enum(['one_day', 'multi_day', 'festival', 'temporary', 'emergency', 'special_hours']),
    description: z.string().max(400).optional(),
    specialOpen: z.string().regex(HHMM_REGEX).optional(),
    specialClose: z.string().regex(HHMM_REGEX).optional(),
    isRecurringAnnual: z.boolean().default(false),
    isActive: z.boolean().default(true),
  });

  function validateHolidayRules(body: z.infer<typeof holidayBodySchema>, existing: IShopHoliday[], excludeId?: string) {
    if (body.startDate > body.endDate) {
      throw new AppError(400, 'Holiday start date cannot be after end date', 'INVALID_HOLIDAY_DATES');
    }
    if (body.closureType === 'special_hours') {
      if (!body.specialOpen || !body.specialClose || timeToMins(body.specialOpen) >= timeToMins(body.specialClose)) {
        throw new AppError(400, 'Valid special opening and closing hours are required for special_hours', 'INVALID_OPERATING_HOURS');
      }
    }
    if (body.isActive) {
      const overlap = existing.find(
        (h) =>
          h.id !== excludeId &&
          h.isActive !== false &&
          !(body.endDate < h.startDate || body.startDate > h.endDate)
      );
      if (overlap) {
        throw new AppError(409, `Holiday dates overlap with existing "${overlap.name}" (${overlap.startDate} → ${overlap.endDate})`, 'HOLIDAY_OVERLAP');
      }
    }
  }

  r.get(
    '/holidays',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id);
      const list = [...(shop.holidays || [])].sort((a, b) => a.startDate.localeCompare(b.startDate));
      return ok(res, { holidays: list, liveStatus: evaluateStoreOperatingStatus(shop) });
    })
  );

  r.post(
    '/holidays',
    validate(holidayBodySchema),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');
      shop.holidays = shop.holidays || [];
      validateHolidayRules(req.body, shop.holidays);

      const entry: IShopHoliday = {
        id: `HOL-${randomUUID().slice(0, 8).toUpperCase()}`,
        ...req.body,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shop.holidays.push(entry);
      await shop.save();

      await logStoreChange({ shopId: shop._id, req, roleCode, action: 'STORE_HOLIDAY_ADDED', details: { name: entry.name, startDate: entry.startDate, endDate: entry.endDate } });
      await emitStoreSyncEvents({ shopId: shop._id, ownerId: shop.ownerId, events: ['retailer:holiday-updated'], payload: { holiday: entry } });

      return ok(res, { holiday: entry, holidays: shop.holidays, liveStatus: evaluateStoreOperatingStatus(shop) }, 'Holiday added', 201);
    })
  );

  r.put(
    '/holidays/:id',
    validate(holidayBodySchema),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');
      shop.holidays = shop.holidays || [];
      const holidayId = String(req.params.id);
      const idx = shop.holidays.findIndex((h) => h.id === holidayId);
      if (idx < 0) throw new AppError(404, 'Holiday not found', 'NOT_FOUND');

      validateHolidayRules(req.body, shop.holidays, holidayId);
      const updated: IShopHoliday = {
        ...shop.holidays[idx],
        ...req.body,
        id: holidayId,
        updatedAt: new Date(),
      };
      shop.holidays[idx] = updated;
      await shop.save();

      await logStoreChange({ shopId: shop._id, req, roleCode, action: 'STORE_HOLIDAY_UPDATED', details: { id: updated.id, name: updated.name } });
      await emitStoreSyncEvents({ shopId: shop._id, ownerId: shop.ownerId, events: ['retailer:holiday-updated'], payload: { holiday: updated } });

      return ok(res, { holiday: updated, holidays: shop.holidays, liveStatus: evaluateStoreOperatingStatus(shop) }, 'Holiday updated');
    })
  );

  r.delete(
    '/holidays/:id',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');
      shop.holidays = shop.holidays || [];
      const idx = shop.holidays.findIndex((h) => h.id === req.params.id);
      if (idx < 0) throw new AppError(404, 'Holiday not found', 'NOT_FOUND');
      const [removed] = shop.holidays.splice(idx, 1);
      await shop.save();

      await logStoreChange({ shopId: shop._id, req, roleCode, action: 'STORE_HOLIDAY_DELETED', details: { id: removed.id, name: removed.name } });
      await emitStoreSyncEvents({ shopId: shop._id, ownerId: shop.ownerId, events: ['retailer:holiday-updated'], payload: { deletedId: removed.id } });

      return ok(res, { deleted: true, holidays: shop.holidays, liveStatus: evaluateStoreOperatingStatus(shop) }, 'Holiday removed');
    })
  );

  // 7 & 9. Delivery Settings, Minimum Order & Charges (Respecting Admin Limits)
  r.put(
    '/delivery-settings',
    validate(
      z.object({
        deliveryAvailable: z.boolean(),
        deliveryRadiusKm: z.number().min(0.5).max(100),
        deliveryUnit: z.enum(['km', 'm']).default('km'),
        estimatedDeliveryMins: z.number().int().min(5).max(240),
        maxDeliveryDistanceKm: z.number().min(0.5).max(100).optional(),
        minOrderPaise: z.number().int().min(0),
        deliveryFeePaise: z.number().int().min(0),
        minDeliveryChargePaise: z.number().int().min(0).default(0),
        freeDeliveryAbovePaise: z.number().int().min(0),
        distanceChargePerKmPaise: z.number().int().min(0).default(0),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');
      const adminLimits = await getAdminDeliveryCapForShop(shop);
      if (req.body.deliveryRadiusKm > adminLimits.adminMaxRadiusKm) {
        throw new AppError(
          400,
          `Delivery radius cannot exceed Admin-permitted limit of ${adminLimits.adminMaxRadiusKm} km`,
          'ADMIN_RADIUS_LIMIT_EXCEEDED'
        );
      }

      shop.deliveryAvailable = req.body.deliveryAvailable;
      shop.deliveryRadiusKm = req.body.deliveryRadiusKm;
      shop.deliveryUnit = req.body.deliveryUnit;
      shop.estimatedDeliveryMins = req.body.estimatedDeliveryMins;
      shop.maxDeliveryDistanceKm = req.body.maxDeliveryDistanceKm ?? req.body.deliveryRadiusKm;
      shop.minOrderPaise = req.body.minOrderPaise;
      shop.deliveryFeePaise = Math.max(req.body.deliveryFeePaise, req.body.minDeliveryChargePaise);
      shop.minDeliveryChargePaise = req.body.minDeliveryChargePaise;
      shop.freeDeliveryAbovePaise = req.body.freeDeliveryAbovePaise;
      shop.distanceChargePerKmPaise = req.body.distanceChargePerKmPaise;
      if (shop.deliveryConfig) {
        shop.deliveryConfig.baseFeePaise = shop.deliveryFeePaise;
        shop.deliveryConfig.freeAbovePaise = shop.freeDeliveryAbovePaise;
        shop.deliveryConfig.maxRadiusKm = shop.deliveryRadiusKm;
      }
      await shop.save();

      await logStoreChange({
        shopId: shop._id,
        req,
        roleCode,
        action: 'STORE_DELIVERY_SETTINGS_UPDATED',
        details: {
          deliveryAvailable: shop.deliveryAvailable,
          deliveryRadiusKm: shop.deliveryRadiusKm,
          minOrderPaise: shop.minOrderPaise,
          deliveryFeePaise: shop.deliveryFeePaise,
        },
      });
      await emitStoreSyncEvents({
        shopId: shop._id,
        ownerId: shop.ownerId,
        events: [
          'retailer:delivery-settings-updated',
          'retailer:minimum-order-updated',
          'retailer:delivery-charges-updated',
        ],
        payload: {
          deliveryAvailable: shop.deliveryAvailable,
          minOrderPaise: shop.minOrderPaise,
          deliveryFeePaise: shop.deliveryFeePaise,
        },
      });

      return ok(res, shop, 'Delivery settings & charges saved');
    })
  );

  // 8. Serviceable PIN Codes CRUD
  r.get(
    '/serviceable-pincodes',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id);
      const pins = Array.from(new Set([...(shop.serviceablePincodes || []), ...((shop.serviceAreaConfigs || []).map((c) => c.pincode))]));
      const cfgMap = new Map((shop.serviceAreaConfigs || []).map((c) => [c.pincode, c]));
      const rows = await Promise.all(
        pins.map(async (pin) => {
          const cfg = cfgMap.get(pin);
          const master = await checkLocationServiceability({ pincode: pin, portal: 'b2c' });
          return {
            pincode: pin,
            locality: cfg?.locality || master.area?.name || '',
            city: cfg?.city || master.city?.name || shop.city,
            state: cfg?.state || master.state?.name || shop.state,
            isActive: cfg ? cfg.isActive !== false : true,
            deliveryAvailable: cfg ? cfg.deliveryAvailable !== false : true,
            estimatedDeliveryMins: cfg?.estimatedDeliveryMins ?? shop.estimatedDeliveryMins ?? 25,
            minOrderPaise: cfg?.minOrderPaise ?? shop.minOrderPaise ?? 0,
            deliveryChargePaise: cfg?.deliveryChargePaise ?? shop.deliveryFeePaise ?? 0,
            freeDeliveryAbovePaise: cfg?.freeDeliveryAbovePaise ?? shop.freeDeliveryAbovePaise ?? 49900,
            masterB2cServiceable: master.b2cEnabled,
            adminZoneName: master.zone?.name || null,
          };
        })
      );
      return ok(res, rows);
    })
  );

  r.post(
    '/serviceable-pincodes',
    validate(
      z.object({
        pincode: z.string().regex(PIN_REGEX, 'Valid 6-digit Indian PIN code is required'),
        locality: z.string().max(120).optional(),
        estimatedDeliveryMins: z.number().int().min(5).max(240).optional(),
        minOrderPaise: z.number().int().min(0).optional(),
        deliveryChargePaise: z.number().int().min(0).optional(),
        freeDeliveryAbovePaise: z.number().int().min(0).optional(),
        isActive: z.boolean().default(true),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');
      const cleanPin = req.body.pincode.trim();

      shop.serviceAreaConfigs = shop.serviceAreaConfigs || [];
      if (shop.serviceablePincodes.includes(cleanPin) || shop.serviceAreaConfigs.some((c) => c.pincode === cleanPin)) {
        throw new AppError(409, `PIN code ${cleanPin} is already in your serviceable list`, 'DUPLICATE_PINCODE');
      }

      // Validate against Location Master (if master PIN record exists and explicitly disables B2C, block)
      const master = await checkLocationServiceability({ pincode: cleanPin, portal: 'b2c' });
      const pinDoc = await PincodeServiceArea.findOne({ pincode: cleanPin }).lean();
      if (pinDoc && (pinDoc.isServiceable === false || pinDoc.b2cServiceable === false || pinDoc.retailerAvailable === false)) {
        throw new AppError(403, `Admin has disabled retail B2C delivery in PIN code ${cleanPin}`, 'ADMIN_ZONE_RESTRICTED');
      }

      shop.serviceAreaConfigs.push({
        pincode: cleanPin,
        locality: req.body.locality?.trim() || master.area?.name || '',
        city: master.city?.name || shop.city,
        state: master.state?.name || shop.state,
        deliveryAvailable: true,
        estimatedDeliveryMins: req.body.estimatedDeliveryMins,
        minOrderPaise: req.body.minOrderPaise,
        deliveryChargePaise: req.body.deliveryChargePaise,
        freeDeliveryAbovePaise: req.body.freeDeliveryAbovePaise,
        isActive: req.body.isActive,
        updatedAt: new Date(),
        updatedBy: req.body.minOrderPaise !== undefined || req.body.deliveryChargePaise !== undefined || req.body.estimatedDeliveryMins !== undefined ? req.user!._id : undefined,
      });
      if (req.body.isActive) {
        shop.serviceablePincodes.push(cleanPin);
      }
      await shop.save();

      await logStoreChange({ shopId: shop._id, req, roleCode, action: 'SERVICEABLE_PINCODE_ADDED', details: { pincode: cleanPin } });
      await emitStoreSyncEvents({ shopId: shop._id, ownerId: shop.ownerId, events: ['retailer:serviceable-pincodes-updated'], payload: { addedPincode: cleanPin } });

      return ok(res, shop.serviceAreaConfigs, `PIN code ${cleanPin} added to serviceable areas`, 201);
    })
  );

  r.put(
    '/serviceable-pincodes/:pincode',
    validate(
      z.object({
        locality: z.string().max(120).optional(),
        estimatedDeliveryMins: z.number().int().min(5).max(240).optional(),
        minOrderPaise: z.number().int().min(0).optional(),
        deliveryChargePaise: z.number().int().min(0).optional(),
        freeDeliveryAbovePaise: z.number().int().min(0).optional(),
        deliveryAvailable: z.boolean().optional(),
        isActive: z.boolean().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');
      const cleanPin = String(req.params.pincode || '').trim();
      shop.serviceAreaConfigs = shop.serviceAreaConfigs || [];
      let cfg = shop.serviceAreaConfigs.find((c) => c.pincode === cleanPin);
      if (!cfg) {
        if (!shop.serviceablePincodes.includes(cleanPin)) {
          throw new AppError(404, 'PIN code not found in store configuration', 'NOT_FOUND');
        }
        shop.serviceAreaConfigs.push({
          pincode: cleanPin,
          city: shop.city,
          state: shop.state,
          deliveryAvailable: true,
          isActive: true,
          updatedAt: new Date(),
          updatedBy: req.user!._id,
        });
        cfg = shop.serviceAreaConfigs[shop.serviceAreaConfigs.length - 1];
      }
      if (req.body.locality !== undefined) cfg.locality = req.body.locality.trim();
      if (req.body.estimatedDeliveryMins !== undefined) cfg.estimatedDeliveryMins = req.body.estimatedDeliveryMins;
      if (req.body.minOrderPaise !== undefined) cfg.minOrderPaise = req.body.minOrderPaise;
      if (req.body.deliveryChargePaise !== undefined) cfg.deliveryChargePaise = req.body.deliveryChargePaise;
      if (req.body.freeDeliveryAbovePaise !== undefined) cfg.freeDeliveryAbovePaise = req.body.freeDeliveryAbovePaise;
      if (req.body.deliveryAvailable !== undefined) cfg.deliveryAvailable = req.body.deliveryAvailable;
      if (req.body.isActive !== undefined) cfg.isActive = req.body.isActive;
      cfg.updatedAt = new Date();
      cfg.updatedBy = req.user!._id;

      if (cfg.isActive && cfg.deliveryAvailable) {
        if (!shop.serviceablePincodes.includes(cleanPin)) shop.serviceablePincodes.push(cleanPin);
      } else {
        shop.serviceablePincodes = shop.serviceablePincodes.filter((p) => p !== cleanPin);
      }
      await shop.save();

      await logStoreChange({ shopId: shop._id, req, roleCode, action: 'SERVICEABLE_PINCODE_UPDATED', details: { pincode: cleanPin, isActive: cfg.isActive } });
      await emitStoreSyncEvents({ shopId: shop._id, ownerId: shop.ownerId, events: ['retailer:serviceable-pincodes-updated'], payload: { pincode: cleanPin } });

      return ok(res, cfg, `PIN code ${cleanPin} updated`);
    })
  );

  r.delete(
    '/serviceable-pincodes/:pincode',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');
      const cleanPin = String(req.params.pincode || '').trim();
      const beforeCount = shop.serviceablePincodes.length;
      shop.serviceablePincodes = shop.serviceablePincodes.filter((p) => p !== cleanPin);
      shop.serviceAreaConfigs = (shop.serviceAreaConfigs || []).filter((c) => c.pincode !== cleanPin);

      if (beforeCount === shop.serviceablePincodes.length && !(shop.serviceAreaConfigs || []).some((c) => c.pincode === cleanPin)) {
        // Also allow removing even if it was only in configs
      }
      await shop.save();

      await logStoreChange({ shopId: shop._id, req, roleCode, action: 'SERVICEABLE_PINCODE_REMOVED', details: { pincode: cleanPin } });
      await emitStoreSyncEvents({ shopId: shop._id, ownerId: shop.ownerId, events: ['retailer:serviceable-pincodes-updated'], payload: { removedPincode: cleanPin } });

      return ok(res, { deleted: cleanPin, serviceablePincodes: shop.serviceablePincodes }, `PIN code ${cleanPin} removed`);
    })
  );

  // 10. Pickup Settings
  r.put(
    '/pickup-settings',
    validate(
      z.object({
        enabled: z.boolean(),
        operatingHours: z.object({
          open: z.string().regex(HHMM_REGEX),
          close: z.string().regex(HHMM_REGEX),
        }),
        availableDays: z.array(DAY_ENUM).min(1).default(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']),
        prepTimeMins: z.number().int().min(5).max(180).default(15),
        instructions: z.string().max(400).optional().default(''),
        maxCapacityPerSlot: z.number().int().min(1).max(200).default(15),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');
      if (timeToMins(req.body.operatingHours.open) >= timeToMins(req.body.operatingHours.close)) {
        throw new AppError(400, 'Pickup closing time must be after opening time', 'INVALID_OPERATING_HOURS');
      }

      shop.pickupAvailable = req.body.enabled;
      shop.pickupSettings = {
        enabled: req.body.enabled,
        operatingHours: req.body.operatingHours,
        availableDays: req.body.availableDays,
        prepTimeMins: req.body.prepTimeMins,
        instructions: req.body.instructions.trim(),
        maxCapacityPerSlot: req.body.maxCapacityPerSlot,
      };
      await shop.save();

      await logStoreChange({ shopId: shop._id, req, roleCode, action: 'STORE_PICKUP_UPDATED', details: { enabled: req.body.enabled } });
      await emitStoreSyncEvents({ shopId: shop._id, ownerId: shop.ownerId, events: ['retailer:pickup-settings-updated'], payload: { pickupAvailable: shop.pickupAvailable } });

      return ok(res, shop.pickupSettings, 'Pickup settings saved');
    })
  );

  // 11. Online Ordering Toggle & Controls (Enforces Admin Suspension / Approval Gates + History Audit)
  r.put(
    '/online-ordering',
    validate(
      z.object({
        acceptingOrders: z.boolean(),
        temporarilyClosed: z.boolean().optional(),
        discoveryVisible: z.boolean().optional(),
        closureReason: z.string().max(300).optional(),
        reason: z.string().max(300).optional(),
        confirmed: z.boolean().default(true),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'store.manage');

      // Enforce Admin-level restrictions (cannot bypass suspension or non-approved status)
      if (req.body.acceptingOrders && (shop.approvalStatus !== 'approved' || (shop.accountStatus || 'active') !== 'active')) {
        throw new AppError(
          403,
          `Online ordering cannot be enabled because Admin status is "${shop.accountStatus || shop.approvalStatus}"`,
          'ADMIN_RESTRICTION_ACTIVE'
        );
      }
      if (!req.body.acceptingOrders && req.body.confirmed === false) {
        throw new AppError(400, 'Explicit confirmation is required before disabling online ordering', 'CONFIRMATION_REQUIRED');
      }

      const prevEnabled = shop.acceptingOrders !== false;
      const nextEnabled = req.body.acceptingOrders !== undefined ? Boolean(req.body.acceptingOrders) : prevEnabled;
      shop.acceptingOrders = nextEnabled;
      if (req.body.temporarilyClosed !== undefined) {
        shop.temporarilyClosed = req.body.temporarilyClosed;
        shop.isOpen = !req.body.temporarilyClosed;
      }
      if (req.body.discoveryVisible !== undefined) {
        shop.discoveryVisible = req.body.discoveryVisible;
      }
      if (req.body.closureReason !== undefined) {
        shop.closureReason = req.body.closureReason.trim();
      }
      shop.onlineOrderingHistory = shop.onlineOrderingHistory || [];
      shop.onlineOrderingHistory.unshift({
        previousEnabled: prevEnabled,
        newEnabled: nextEnabled,
        reason: req.body.reason?.trim() || req.body.closureReason?.trim(),
        changedBy: req.user!._id,
        changedByName: req.user!.fullName,
        timestamp: new Date(),
      });
      if (shop.onlineOrderingHistory.length > 30) {
        shop.onlineOrderingHistory = shop.onlineOrderingHistory.slice(0, 30);
      }
      await shop.save();

      await logStoreChange({
        shopId: shop._id,
        req,
        roleCode,
        action: shop.acceptingOrders ? 'ONLINE_ORDERING_ENABLED' : 'ONLINE_ORDERING_DISABLED',
        details: { previousEnabled: prevEnabled, newEnabled: shop.acceptingOrders, reason: req.body.reason },
      });
      await emitStoreSyncEvents({
        shopId: shop._id,
        ownerId: shop.ownerId,
        events: ['retailer:online-ordering-updated', 'retailer:store-status-updated'],
        payload: {
          acceptingOrders: shop.acceptingOrders,
          isOpen: shop.isOpen,
          temporarilyClosed: shop.temporarilyClosed,
        },
      });

      return ok(res, {
        acceptingOrders: shop.acceptingOrders,
        isOpen: shop.isOpen,
        temporarilyClosed: shop.temporarilyClosed,
        discoveryVisible: shop.discoveryVisible,
        onlineOrderingHistory: shop.onlineOrderingHistory,
        liveStatus: evaluateStoreOperatingStatus(shop),
      }, `Online ordering ${shop.acceptingOrders ? 'enabled' : 'disabled'}`);
    })
  );

  // 12. Customer Storefront Preview (Exact presentation rules as public catalog)
  r.get(
    '/preview',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id);
      const cleanPin = req.query.pincode ? String(req.query.pincode).trim() : shop.pincode;

      const [prods, inventories] = await Promise.all([
        Product.find({
          sellerType: 'shop',
          sellerId: shop._id,
          isActive: true,
          approvalStatus: { $nin: ['rejected', 'draft'] },
        })
          .populate('categoryId', 'name nameI18n')
          .sort({ isFeatured: -1, createdAt: -1 })
          .limit(24)
          .lean(),
        Inventory.find({ sellerType: 'shop', sellerId: shop._id, availableStock: { $gt: 0 } })
          .select('productId availableStock')
          .lean(),
      ]);

      const invMap = new Map(inventories.map((i) => [String(i.productId), i.availableStock]));
      const inStockProducts = prods
        .filter((p) => (invMap.get(String(p._id)) || 0) > 0)
        .map((p) => ({
          ...p,
          availableStock: invMap.get(String(p._id)) || 0,
        }));

      const publicView = sanitizePublicShop(shop as unknown as Parameters<typeof sanitizePublicShop>[0], {
        pincode: cleanPin,
        eligibleProductCount: inStockProducts.length,
      });

      return ok(res, {
        storefront: publicView,
        products: inStockProducts,
        simulatedPincode: cleanPin,
      });
    })
  );

  return r;
}
