import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import {
  DeliveryPartner,
  PincodeServiceArea,
  Shop,
  Wholesaler,
  WholesalerWarehouse,
} from '../../models/Business.js';
import { LocationNode } from '../../models/EnterpriseGovernance.js';
import { Order } from '../../models/Orders.js';
import { AuditLog, SystemSetting } from '../../models/Platform.js';
import { User } from '../../models/User.js';
import { publishDomainEvent } from '../../services/events.js';
import {
  checkLocationServiceability,
  getLocationPerformanceAnalytics,
  getPincodeDetailData,
} from '../../services/locationService.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';

const router = Router();

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function broadcastLocationChange(kind: string, resourceId: string, extra: Record<string, unknown> = {}) {
  await publishDomainEvent({
    eventType: 'STOCK_UPDATED',
    aggregateType: 'LocationNode',
    aggregateId: resourceId,
    payload: { kind, ...extra },
    targetRoles: ['super_admin', 'customer', 'business_buyer', 'retail_shopkeeper', 'wholesaler', 'delivery_partner'],
  });
}

// ─── 1. CASCADE DROPDOWNS & GLOBAL LOCATION SEARCH ─────────────────────────────
router.get(
  '/cascade',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    const country = req.query.country ? String(req.query.country).trim() : '';
    const state = req.query.state ? String(req.query.state).trim() : '';
    const city = req.query.city ? String(req.query.city).trim() : '';

    const [countries, states, cities, areas, pincodes, zones] = await Promise.all([
      LocationNode.find({ level: 'country', isActive: true }).sort({ name: 1 }).lean(),
      LocationNode.find({
        level: 'state',
        isActive: true,
        ...(country ? { country: new RegExp(`^${escapeRegex(country)}$`, 'i') } : {}),
      })
        .sort({ name: 1 })
        .lean(),
      LocationNode.find({
        level: 'city',
        isActive: true,
        ...(country ? { country: new RegExp(`^${escapeRegex(country)}$`, 'i') } : {}),
        ...(state ? { state: new RegExp(`^${escapeRegex(state)}$`, 'i') } : {}),
      })
        .sort({ name: 1 })
        .lean(),
      LocationNode.find({
        level: 'area',
        isActive: true,
        ...(city ? { city: new RegExp(`^${escapeRegex(city)}$`, 'i') } : {}),
      })
        .sort({ name: 1 })
        .lean(),
      PincodeServiceArea.find({
        ...(country ? { country: new RegExp(`^${escapeRegex(country)}$`, 'i') } : {}),
        ...(state ? { state: new RegExp(`^${escapeRegex(state)}$`, 'i') } : {}),
        ...(city ? { city: new RegExp(`^${escapeRegex(city)}$`, 'i') } : {}),
      })
        .sort({ pincode: 1 })
        .lean(),
      LocationNode.find({
        level: 'zone',
        ...(city ? { city: new RegExp(`^${escapeRegex(city)}$`, 'i') } : {}),
      })
        .sort({ priority: 1, name: 1 })
        .lean(),
    ]);

    return ok(res, { countries, states, cities, areas, pincodes, zones });
  })
);

// ─── 2. COUNTRY MANAGEMENT ───────────────────────────────────────────────────────
const countrySchema = z.object({
  code: z.string().min(2).max(16),
  name: z.string().min(2).max(80),
  nameHi: z.string().optional(),
  iso2: z.string().length(2),
  iso3: z.string().length(3),
  dialCode: z.string().min(2).max(8),
  currency: z.string().min(3).max(6).default('INR'),
  currencySymbol: z.string().min(1).max(4).default('₹'),
  timezone: z.string().min(2).max(60).default('Asia/Kolkata'),
  isActive: z.boolean().default(true),
});

router.get(
  '/countries',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    const search = req.query.search ? String(req.query.search).trim() : '';
    const status = req.query.status ? String(req.query.status) : '';
    const filter: Record<string, unknown> = { level: 'country' };
    if (status === 'active') filter.isActive = true;
    else if (status === 'inactive') filter.isActive = false;
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: rx }, { code: rx }, { iso2: rx }, { iso3: rx }, { currency: rx }];
    }

    const [countries, states, cities, pincodes] = await Promise.all([
      LocationNode.find(filter).sort({ name: 1 }).lean(),
      LocationNode.find({ level: 'state' }).select('country isActive').lean(),
      LocationNode.find({ level: 'city' }).select('country isActive').lean(),
      PincodeServiceArea.find().select('country isServiceable').lean(),
    ]);

    const items = countries.map((c) => {
      const rx = new RegExp(`^${escapeRegex(c.name)}$`, 'i');
      return {
        ...c,
        totalStates: states.filter((s) => rx.test(s.country)).length,
        totalCities: cities.filter((ct) => rx.test(ct.country)).length,
        totalPincodes: pincodes.filter((p) => rx.test(p.country || 'India')).length,
      };
    });

    return ok(res, items);
  })
);

router.post(
  '/countries',
  requirePermission('pincodes.manage'),
  validate(countrySchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.code.trim().toUpperCase();
    const dup = await LocationNode.findOne({
      level: 'country',
      $or: [{ code }, { iso2: req.body.iso2.toUpperCase() }, { iso3: req.body.iso3.toUpperCase() }],
    });
    if (dup) throw new AppError(409, 'Country code or ISO code already exists', 'DUPLICATE_COUNTRY_CODE');

    const node = await LocationNode.create({
      level: 'country',
      code,
      name: req.body.name.trim(),
      nameHi: req.body.nameHi,
      country: req.body.name.trim(),
      iso2: req.body.iso2.toUpperCase(),
      iso3: req.body.iso3.toUpperCase(),
      dialCode: req.body.dialCode.trim(),
      currency: req.body.currency.toUpperCase(),
      currencySymbol: req.body.currencySymbol.trim(),
      timezone: req.body.timezone.trim(),
      isActive: req.body.isActive,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'COUNTRY_CREATED',
      resourceType: 'LocationNode',
      resourceId: String(node._id),
      details: { previousValue: null, updatedValue: node },
      req,
    });
    await broadcastLocationChange('COUNTRY_CREATED', String(node._id), { code: node.code });
    return ok(res, node, 'Country created', 201);
  })
);

router.put(
  '/countries/:id',
  requirePermission('pincodes.manage'),
  validate(countrySchema.partial().extend({ reason: z.string().optional(), forceConfirmed: z.boolean().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await LocationNode.findOne({ _id: req.params.id, level: 'country' });
    if (!existing) throw new AppError(404, 'Country not found', 'NOT_FOUND');

    if (req.body.isActive === false && existing.isActive) {
      const [activeShops, activePendingOrders] = await Promise.all([
        Shop.countDocuments({ approvalStatus: 'approved', country: new RegExp(`^${escapeRegex(existing.name)}$`, 'i') }),
        Order.countDocuments({ status: { $in: ['pending', 'accepted', 'processing', 'packed', 'dispatched'] } }),
      ]);
      if ((activeShops > 0 || activePendingOrders > 0) && !req.body.forceConfirmed) {
        throw new AppError(
          409,
          `Confirmation required: ${activeShops} active shops or pending orders linked. Send forceConfirmed=true with reason.`,
          'CONFIRMATION_REQUIRED'
        );
      }
    }

    const prevSnap = existing.toObject();
    const { reason: _r, forceConfirmed: _fc, ...updates } = req.body;
    if (updates.code) updates.code = updates.code.toUpperCase();
    if (updates.iso2) updates.iso2 = updates.iso2.toUpperCase();
    if (updates.iso3) updates.iso3 = updates.iso3.toUpperCase();
    if (updates.name) updates.country = updates.name.trim();

    const updated = await LocationNode.findByIdAndUpdate(existing._id, updates, { new: true });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'COUNTRY_UPDATED',
      resourceType: 'LocationNode',
      resourceId: String(existing._id),
      details: { previousValue: prevSnap, updatedValue: updates, reason: req.body.reason || 'Admin edit' },
      req,
    });
    await broadcastLocationChange('COUNTRY_UPDATED', String(existing._id), { name: updated?.name });
    return ok(res, updated, 'Country updated');
  })
);

router.get(
  '/countries/:id',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    const country = await LocationNode.findOne({ _id: req.params.id, level: 'country' }).lean();
    if (!country) throw new AppError(404, 'Country not found', 'NOT_FOUND');
    const rx = new RegExp(`^${escapeRegex(country.name)}$`, 'i');
    const [states, cities, pincodes, auditLogs] = await Promise.all([
      LocationNode.find({ level: 'state', country: rx }).sort({ name: 1 }).lean(),
      LocationNode.find({ level: 'city', country: rx }).sort({ name: 1 }).lean(),
      PincodeServiceArea.find({ country: rx }).sort({ pincode: 1 }).lean(),
      AuditLog.find({ resourceId: String(country._id) }).populate('actorId', 'fullName').sort({ createdAt: -1 }).limit(20).lean(),
    ]);
    return ok(res, { record: country, states, cities, pincodes, auditLogs });
  })
);

// ─── 3. STATE MANAGEMENT ─────────────────────────────────────────────────────────
const stateSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2).max(80),
  nameHi: z.string().optional(),
  country: z.string().min(2).max(80).default('India'),
  isActive: z.boolean().default(true),
});

router.get(
  '/states',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    const search = req.query.search ? String(req.query.search).trim() : '';
    const country = req.query.country ? String(req.query.country).trim() : '';
    const status = req.query.status ? String(req.query.status) : '';
    const filter: Record<string, unknown> = { level: 'state' };
    if (country) filter.country = new RegExp(`^${escapeRegex(country)}$`, 'i');
    if (status === 'active') filter.isActive = true;
    else if (status === 'inactive') filter.isActive = false;
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: rx }, { code: rx }, { country: rx }];
    }

    const [states, cities, areas, pincodes, shops, wholesalers, orderStats] = await Promise.all([
      LocationNode.find(filter).sort({ name: 1 }).lean(),
      LocationNode.find({ level: 'city' }).select('state').lean(),
      LocationNode.find({ level: 'area' }).select('state').lean(),
      PincodeServiceArea.find().select('state').lean(),
      Shop.find().select('state').lean(),
      Wholesaler.find().select('state').lean(),
      Order.aggregate([
        { $match: { status: { $nin: ['cancelled', 'rejected'] } } },
        {
          $group: {
            _id: '$deliveryAddress.state',
            totalOrders: { $sum: 1 },
            totalRevenuePaise: { $sum: '$platformFeePaise' },
            gmvPaise: { $sum: '$totalPaise' },
          },
        },
      ]),
    ]);

    const ordMap = new Map(orderStats.map((o) => [String(o._id || '').toLowerCase(), o]));
    const items = states.map((s) => {
      const rx = new RegExp(`^${escapeRegex(s.name)}$`, 'i');
      const o = ordMap.get(s.name.toLowerCase());
      return {
        ...s,
        totalCities: cities.filter((c) => rx.test(c.state || '')).length,
        totalAreas: areas.filter((a) => rx.test(a.state || '')).length,
        totalPincodes: pincodes.filter((p) => rx.test(p.state || '')).length,
        totalRetailers: shops.filter((sh) => rx.test(sh.state || '')).length,
        totalWholesalers: wholesalers.filter((w) => rx.test(w.state || '')).length,
        totalOrders: o?.totalOrders || 0,
        totalRevenuePaise: o?.totalRevenuePaise || 0,
        gmvPaise: o?.gmvPaise || 0,
      };
    });

    return ok(res, items);
  })
);

router.post(
  '/states',
  requirePermission('pincodes.manage'),
  validate(stateSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const countryNode = await LocationNode.findOne({
      level: 'country',
      name: new RegExp(`^${escapeRegex(req.body.country.trim())}$`, 'i'),
    });
    if (!countryNode) {
      throw new AppError(400, `Country "${req.body.country}" not found in hierarchy`, 'INVALID_COUNTRY_HIERARCHY');
    }

    const dup = await LocationNode.findOne({
      level: 'state',
      country: countryNode.name,
      $or: [{ name: new RegExp(`^${escapeRegex(req.body.name.trim())}$`, 'i') }, { code: req.body.code.toUpperCase() }],
    });
    if (dup) throw new AppError(409, 'Duplicate state within the same country', 'DUPLICATE_STATE');

    const node = await LocationNode.create({
      level: 'state',
      code: req.body.code.toUpperCase().trim(),
      name: req.body.name.trim(),
      nameHi: req.body.nameHi,
      parentId: countryNode._id,
      country: countryNode.name,
      state: req.body.name.trim(),
      isActive: req.body.isActive,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'STATE_CREATED',
      resourceType: 'LocationNode',
      resourceId: String(node._id),
      details: { updatedValue: node },
      req,
    });
    await broadcastLocationChange('STATE_CREATED', String(node._id), { name: node.name });
    return ok(res, node, 'State created', 201);
  })
);

router.put(
  '/states/:id',
  requirePermission('pincodes.manage'),
  validate(stateSchema.partial().extend({ reason: z.string().optional(), forceConfirmed: z.boolean().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await LocationNode.findOne({ _id: req.params.id, level: 'state' });
    if (!existing) throw new AppError(404, 'State not found', 'NOT_FOUND');

    if (req.body.isActive === false && existing.isActive) {
      const linkedShops = await Shop.countDocuments({ approvalStatus: 'approved', state: new RegExp(`^${escapeRegex(existing.name)}$`, 'i') });
      if (linkedShops > 0 && !req.body.forceConfirmed) {
        throw new AppError(409, `${linkedShops} active retailers exist in this state. Pass forceConfirmed=true to deactivate.`, 'CONFIRMATION_REQUIRED');
      }
    }

    const prevSnap = existing.toObject();
    const { reason: _r, forceConfirmed: _fc, ...updates } = req.body;
    if (updates.name) updates.state = updates.name.trim();
    if (updates.code) updates.code = updates.code.toUpperCase();

    const updated = await LocationNode.findByIdAndUpdate(existing._id, updates, { new: true });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'STATE_UPDATED',
      resourceType: 'LocationNode',
      resourceId: String(existing._id),
      details: { previousValue: prevSnap, updatedValue: updates, reason: req.body.reason || 'Admin edit' },
      req,
    });
    await broadcastLocationChange('STATE_UPDATED', String(existing._id), { name: updated?.name });
    return ok(res, updated, 'State updated');
  })
);

// ─── 4. CITY MANAGEMENT ──────────────────────────────────────────────────────────
const citySchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2).max(80),
  nameHi: z.string().optional(),
  country: z.string().default('India'),
  state: z.string().min(2).max(80),
  district: z.string().optional(),
  cityType: z.enum(['metro', 'tier_1', 'tier_2', 'tier_3', 'town', 'rural']).default('tier_2'),
  population: z.number().int().min(0).optional(),
  isActive: z.boolean().default(true),
});

router.get(
  '/cities',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    const search = req.query.search ? String(req.query.search).trim() : '';
    const country = req.query.country ? String(req.query.country).trim() : '';
    const state = req.query.state ? String(req.query.state).trim() : '';
    const filter: Record<string, unknown> = { level: 'city' };
    if (country) filter.country = new RegExp(`^${escapeRegex(country)}$`, 'i');
    if (state) filter.state = new RegExp(`^${escapeRegex(state)}$`, 'i');
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: rx }, { code: rx }, { district: rx }, { state: rx }];
    }

    const [cities, areas, pincodes, shops, wholesalers, customersAgg, orderStats] = await Promise.all([
      LocationNode.find(filter).sort({ name: 1 }).lean(),
      LocationNode.find({ level: 'area' }).select('city').lean(),
      PincodeServiceArea.find().select('city isServiceable').lean(),
      Shop.find().select('city').lean(),
      Wholesaler.find().select('city').lean(),
      User.aggregate([
        { $match: { $or: [{ activeRole: 'customer' }, { roles: 'customer' }], status: { $ne: 'deleted' } } },
        { $group: { _id: { $toLower: { $ifNull: ['$deliveryLocation.city', ''] } }, count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { status: { $nin: ['cancelled', 'rejected'] } } },
        {
          $group: {
            _id: { city: { $toLower: { $ifNull: ['$deliveryAddress.city', ''] } }, orderType: '$orderType' },
            count: { $sum: 1 },
            gmvPaise: { $sum: '$totalPaise' },
          },
        },
      ]),
    ]);

    const custMap = new Map(customersAgg.map((c) => [c._id, c.count]));
    const items = cities.map((c) => {
      const rx = new RegExp(`^${escapeRegex(c.name)}$`, 'i');
      const key = c.name.toLowerCase();
      const b2cOrd = orderStats.find((o) => o._id.city === key && o._id.orderType === 'b2c');
      const b2bOrd = orderStats.find((o) => o._id.city === key && o._id.orderType === 'b2b');
      return {
        ...c,
        totalPincodes: pincodes.filter((p) => rx.test(p.city || '')).length,
        totalServiceableAreas: areas.filter((a) => rx.test(a.city || '')).length || pincodes.filter((p) => rx.test(p.city || '') && p.isServiceable).length,
        totalRetailers: shops.filter((sh) => rx.test(sh.city || '')).length,
        totalWholesalers: wholesalers.filter((w) => rx.test(w.city || '')).length,
        totalCustomers: custMap.get(key) || 0,
        totalB2cOrders: b2cOrd?.count || 0,
        totalB2bOrders: b2bOrd?.count || 0,
        totalGmvPaise: (b2cOrd?.gmvPaise || 0) + (b2bOrd?.gmvPaise || 0),
      };
    });

    return ok(res, items);
  })
);

router.post(
  '/cities',
  requirePermission('pincodes.manage'),
  validate(citySchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const stateNode = await LocationNode.findOne({
      level: 'state',
      country: new RegExp(`^${escapeRegex(req.body.country.trim())}$`, 'i'),
      name: new RegExp(`^${escapeRegex(req.body.state.trim())}$`, 'i'),
    });
    if (!stateNode) {
      throw new AppError(400, `State "${req.body.state}" under "${req.body.country}" not found`, 'INVALID_STATE_HIERARCHY');
    }

    const dup = await LocationNode.findOne({
      level: 'city',
      state: stateNode.name,
      $or: [{ name: new RegExp(`^${escapeRegex(req.body.name.trim())}$`, 'i') }, { code: req.body.code.toUpperCase() }],
    });
    if (dup) throw new AppError(409, 'City or code already exists in this state', 'DUPLICATE_CITY');

    const node = await LocationNode.create({
      level: 'city',
      code: req.body.code.toUpperCase().trim(),
      name: req.body.name.trim(),
      nameHi: req.body.nameHi,
      parentId: stateNode._id,
      country: stateNode.country,
      state: stateNode.name,
      city: req.body.name.trim(),
      district: req.body.district || req.body.name.trim(),
      cityType: req.body.cityType,
      population: req.body.population,
      isActive: req.body.isActive,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'CITY_CREATED',
      resourceType: 'LocationNode',
      resourceId: String(node._id),
      details: { updatedValue: node },
      req,
    });
    await broadcastLocationChange('CITY_CREATED', String(node._id), { city: node.name });
    return ok(res, node, 'City created', 201);
  })
);

router.put(
  '/cities/:id',
  requirePermission('pincodes.manage'),
  validate(citySchema.partial().extend({ reason: z.string().optional(), forceConfirmed: z.boolean().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await LocationNode.findOne({ _id: req.params.id, level: 'city' });
    if (!existing) throw new AppError(404, 'City not found', 'NOT_FOUND');

    if (req.body.isActive === false && existing.isActive) {
      const [activeShops, activeWs] = await Promise.all([
        Shop.countDocuments({ approvalStatus: 'approved', city: new RegExp(`^${escapeRegex(existing.name)}$`, 'i') }),
        Wholesaler.countDocuments({ approvalStatus: 'approved', city: new RegExp(`^${escapeRegex(existing.name)}$`, 'i') }),
      ]);
      if ((activeShops > 0 || activeWs > 0) && !req.body.forceConfirmed) {
        throw new AppError(409, `${activeShops + activeWs} active sellers operate in ${existing.name}. Pass forceConfirmed=true to deactivate.`, 'CONFIRMATION_REQUIRED');
      }
    }

    const prevSnap = existing.toObject();
    const { reason: _r, forceConfirmed: _fc, ...updates } = req.body;
    if (updates.name) updates.city = updates.name.trim();
    if (updates.code) updates.code = updates.code.toUpperCase();
    const updated = await LocationNode.findByIdAndUpdate(existing._id, updates, { new: true });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'CITY_UPDATED',
      resourceType: 'LocationNode',
      resourceId: String(existing._id),
      details: { previousValue: prevSnap, updatedValue: updates, reason: req.body.reason || 'Admin edit' },
      req,
    });
    await broadcastLocationChange('CITY_UPDATED', String(existing._id), { city: updated?.name });
    return ok(res, updated, 'City updated');
  })
);

// ─── 5. AREA MANAGEMENT ──────────────────────────────────────────────────────────
const areaSchema = z.object({
  code: z.string().min(2).max(24),
  name: z.string().min(2).max(100),
  nameHi: z.string().optional(),
  country: z.string().default('India'),
  state: z.string().min(2),
  city: z.string().min(2),
  district: z.string().optional(),
  pincodes: z.array(z.string().regex(/^\d{6}$/)).default([]),
  description: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  zoneName: z.string().optional(),
  estimatedDeliveryMins: z.number().int().min(1).default(25),
  deliveryChargePaise: z.number().int().min(0).default(1900),
  minOrderPaise: z.number().int().min(0).default(9900),
  homeDeliveryAvailable: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

router.get(
  '/areas',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    const search = req.query.search ? String(req.query.search).trim() : '';
    const city = req.query.city ? String(req.query.city).trim() : '';
    const filter: Record<string, unknown> = { level: 'area' };
    if (city) filter.city = new RegExp(`^${escapeRegex(city)}$`, 'i');
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: rx }, { code: rx }, { pincodes: rx }, { city: rx }, { zoneName: rx }];
    }

    const [areas, shops, wholesalers, ordersAgg] = await Promise.all([
      LocationNode.find(filter).sort({ city: 1, name: 1 }).lean(),
      Shop.find().select('pincode serviceablePincodes city areaName').lean(),
      Wholesaler.find().select('pincode serviceablePincodes city areaName').lean(),
      Order.aggregate([
        { $match: { status: { $nin: ['cancelled', 'rejected'] } } },
        {
          $group: {
            _id: '$deliveryAddress.pincode',
            orders: { $sum: 1 },
            gmvPaise: { $sum: '$totalPaise' },
          },
        },
      ]),
    ]);

    const ordByPin = new Map(orderStatsToPin(ordersAgg));
    const items = areas.map((a) => {
      const pins = a.pincodes || [];
      let totalOrders = 0;
      let totalRevenuePaise = 0;
      for (const p of pins) {
        const s = ordByPin.get(p);
        if (s) {
          totalOrders += s.orders;
          totalRevenuePaise += s.gmvPaise;
        }
      }
      return {
        ...a,
        totalRetailers: shops.filter((sh) => pins.some((p) => sh.serviceablePincodes?.includes(p) || sh.pincode === p)).length,
        totalWholesalers: wholesalers.filter((w) => pins.some((p) => w.serviceablePincodes?.includes(p) || w.pincode === p)).length,
        totalOrders,
        totalRevenuePaise,
      };
    });
    return ok(res, items);
  })
);

function orderStatsToPin(arr: Array<{ _id: string; orders: number; gmvPaise: number }>): Array<[string, { orders: number; gmvPaise: number }]> {
  return arr.map((x) => [String(x._id || ''), { orders: x.orders, gmvPaise: x.gmvPaise }]);
}

router.post(
  '/areas',
  requirePermission('pincodes.manage'),
  validate(areaSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const cityNode = await LocationNode.findOne({
      level: 'city',
      state: new RegExp(`^${escapeRegex(req.body.state.trim())}$`, 'i'),
      name: new RegExp(`^${escapeRegex(req.body.city.trim())}$`, 'i'),
    });
    if (!cityNode) {
      throw new AppError(400, `City "${req.body.city}" under state "${req.body.state}" not found`, 'INVALID_CITY_HIERARCHY');
    }

    const dup = await LocationNode.findOne({
      level: 'area',
      city: cityNode.name,
      $or: [{ name: new RegExp(`^${escapeRegex(req.body.name.trim())}$`, 'i') }, { code: req.body.code.toUpperCase() }],
    });
    if (dup) throw new AppError(409, 'Area already exists within this city', 'DUPLICATE_AREA');

    const node = await LocationNode.create({
      ...req.body,
      level: 'area',
      code: req.body.code.toUpperCase().trim(),
      parentId: cityNode._id,
      country: cityNode.country,
      state: cityNode.state,
      city: cityNode.name,
      areaName: req.body.name.trim(),
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'AREA_CREATED',
      resourceType: 'LocationNode',
      resourceId: String(node._id),
      details: { updatedValue: node },
      req,
    });
    await broadcastLocationChange('AREA_CREATED', String(node._id), { area: node.name });
    return ok(res, node, 'Area created', 201);
  })
);

router.put(
  '/areas/:id',
  requirePermission('pincodes.manage'),
  validate(areaSchema.partial().extend({ reason: z.string().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await LocationNode.findOne({ _id: req.params.id, level: 'area' });
    if (!existing) throw new AppError(404, 'Area not found', 'NOT_FOUND');

    const prevSnap = existing.toObject();
    const { reason: _r, ...updates } = req.body;
    if (updates.name) updates.areaName = updates.name.trim();
    if (updates.code) updates.code = updates.code.toUpperCase();
    const updated = await LocationNode.findByIdAndUpdate(existing._id, updates, { new: true });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'AREA_UPDATED',
      resourceType: 'LocationNode',
      resourceId: String(existing._id),
      details: { previousValue: prevSnap, updatedValue: updates, reason: req.body.reason || 'Admin edit' },
      req,
    });
    await broadcastLocationChange('AREA_UPDATED', String(existing._id), { area: updated?.name });
    return ok(res, updated, 'Area updated');
  })
);

// ─── 6. PIN CODE MANAGEMENT (FULL CRUD + BULK IMPORT/EXPORT + DETAIL VIEW) ─────
const pincodeUpsertSchema = z.object({
  pincode: z.string().regex(/^\d{6}$/, 'PIN Code must contain exactly 6 digits'),
  areaName: z.string().min(2).max(120),
  district: z.string().optional(),
  city: z.string().min(2).max(80),
  state: z.string().min(2).max(80),
  country: z.string().default('India'),
  assignedZoneCode: z.string().optional(),
  zoneName: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  isServiceable: z.boolean().default(false),
  b2cServiceable: z.boolean().default(true),
  b2bServiceable: z.boolean().default(true),
  retailerAvailable: z.boolean().default(true),
  wholesalerAvailable: z.boolean().default(true),
  pickupAvailable: z.boolean().default(true),
  homeDeliveryAvailable: z.boolean().default(true),
  estimatedDeliveryMins: z.number().int().min(1).default(20),
  minOrderPaise: z.number().int().min(0).default(9900),
  deliveryChargePaise: z.number().int().min(0).default(1900),
  freeDeliveryAbovePaise: z.number().int().min(0).default(39900),
  codAvailable: z.boolean().default(true),
  onlinePaymentAvailable: z.boolean().default(true),
  deliveryRadiusKm: z.number().min(1).default(8),
  expiryDate: z.string().optional().nullable(),
});

router.get(
  '/pincodes',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const search = req.query.search ? String(req.query.search).trim() : '';
    const city = req.query.city ? String(req.query.city).trim() : '';
    const state = req.query.state ? String(req.query.state).trim() : '';
    const zoneCode = req.query.zoneCode ? String(req.query.zoneCode).trim().toUpperCase() : '';
    const serviceable = req.query.serviceable ? String(req.query.serviceable) : '';
    const portal = req.query.portal ? String(req.query.portal) : '';

    const filter: Record<string, unknown> = {};
    if (city) filter.city = new RegExp(`^${escapeRegex(city)}$`, 'i');
    if (state) filter.state = new RegExp(`^${escapeRegex(state)}$`, 'i');
    if (zoneCode) filter.assignedZoneCode = zoneCode;
    if (serviceable === 'true') filter.isServiceable = true;
    else if (serviceable === 'false') filter.isServiceable = false;
    if (portal === 'b2c') filter.b2cServiceable = true;
    else if (portal === 'b2b') filter.b2bServiceable = true;
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ pincode: rx }, { areaName: rx }, { city: rx }, { district: rx }, { zoneName: rx }];
    }

    const [items, total, shops, wholesalers] = await Promise.all([
      PincodeServiceArea.find(filter).sort({ pincode: 1 }).skip(skip).limit(limit).lean(),
      PincodeServiceArea.countDocuments(filter),
      Shop.find({ approvalStatus: 'approved' }).select('serviceablePincodes pincode').lean(),
      Wholesaler.find({ approvalStatus: 'approved' }).select('serviceablePincodes pincode').lean(),
    ]);

    const enriched = items.map((p) => ({
      ...p,
      retailerCount: shops.filter((s) => s.serviceablePincodes?.includes(p.pincode) || s.pincode === p.pincode).length,
      wholesalerCount: wholesalers.filter((w) => w.serviceablePincodes?.includes(p.pincode) || w.pincode === p.pincode).length,
    }));

    return ok(res, {
      items: enriched,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

router.get(
  '/pincodes/export',
  requirePermission('pincodes.manage'),
  asyncHandler(async (_req, res) => {
    const pins = await PincodeServiceArea.find().sort({ pincode: 1 }).lean();
    const header = 'pincode,areaName,district,city,state,country,assignedZoneCode,isServiceable,b2cServiceable,b2bServiceable,estimatedDeliveryMins,minOrderPaise,deliveryChargePaise,freeDeliveryAbovePaise,codAvailable,onlinePaymentAvailable\n';
    const body = pins
      .map((p) =>
        [
          p.pincode,
          `"${String(p.areaName || '').replace(/"/g, '""')}"`,
          `"${String(p.district || '').replace(/"/g, '""')}"`,
          `"${String(p.city || '').replace(/"/g, '""')}"`,
          `"${String(p.state || '').replace(/"/g, '""')}"`,
          `"${String(p.country || 'India').replace(/"/g, '""')}"`,
          p.assignedZoneCode || '',
          p.isServiceable,
          p.b2cServiceable ?? true,
          p.b2bServiceable ?? true,
          p.estimatedDeliveryMins ?? 20,
          p.minOrderPaise ?? 9900,
          p.deliveryChargePaise ?? 1900,
          p.freeDeliveryAbovePaise ?? 39900,
          p.codAvailable ?? true,
          p.onlinePaymentAvailable ?? true,
        ].join(',')
      )
      .join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="rashanhub-pincodes-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.status(200).send(`\uFEFF${header}${body}\n`);
  })
);

router.post(
  '/pincodes/bulk-import',
  requirePermission('pincodes.manage'),
  validate(
    z.object({
      rows: z.array(pincodeUpsertSchema).min(1).max(500),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    let created = 0;
    let updated = 0;
    const errors: Array<{ pincode: string; error: string }> = [];

    for (const row of req.body.rows) {
      try {
        const existing = await PincodeServiceArea.findOne({ pincode: row.pincode });
        const payload = {
          ...row,
          location: {
            type: 'Point' as const,
            coordinates: [row.lng ?? 77.4126, row.lat ?? 23.2599] as [number, number],
          },
          expiryDate: row.expiryDate ? new Date(row.expiryDate) : undefined,
        };
        if (existing) {
          await PincodeServiceArea.updateOne({ _id: existing._id }, { $set: payload });
          updated += 1;
        } else {
          await PincodeServiceArea.create(payload);
          created += 1;
        }
        if (row.assignedZoneCode) {
          await LocationNode.updateOne(
            { level: 'zone', code: row.assignedZoneCode.toUpperCase() },
            { $addToSet: { pincodes: row.pincode } }
          );
        }
      } catch (e) {
        errors.push({ pincode: row.pincode, error: e instanceof Error ? e.message : 'Invalid row' });
      }
    }

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'PINCODE_BULK_IMPORT',
      resourceType: 'PincodeServiceArea',
      details: { created, updated, errorsCount: errors.length },
      req,
    });
    await broadcastLocationChange('PINCODE_BULK_IMPORT', 'bulk', { created, updated });
    return ok(res, { created, updated, errors }, 'Bulk PIN code import completed');
  })
);

router.patch(
  '/pincodes/bulk-status',
  requirePermission('pincodes.manage'),
  validate(
    z.object({
      pincodes: z.array(z.string().regex(/^\d{6}$/)).min(1),
      isServiceable: z.boolean(),
      reason: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const result = await PincodeServiceArea.updateMany(
      { pincode: { $in: req.body.pincodes } },
      { $set: { isServiceable: req.body.isServiceable } }
    );
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'PINCODE_BULK_STATUS',
      resourceType: 'PincodeServiceArea',
      details: { pincodes: req.body.pincodes, isServiceable: req.body.isServiceable, reason: req.body.reason },
      req,
    });
    await broadcastLocationChange('PINCODE_BULK_STATUS', 'bulk', { isServiceable: req.body.isServiceable });
    return ok(res, { matched: result.matchedCount, modified: result.modifiedCount }, 'Bulk PIN code status updated');
  })
);

router.post(
  '/pincodes',
  requirePermission('pincodes.manage'),
  validate(pincodeUpsertSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await PincodeServiceArea.findOne({ pincode: req.body.pincode });
    if (existing) {
      throw new AppError(409, `PIN Code ${req.body.pincode} already exists in ${existing.city}`, 'DUPLICATE_PINCODE');
    }

    // Validate country/state/city if hierarchy nodes exist
    const cityExists = await LocationNode.findOne({ level: 'city' });
    if (cityExists) {
      const matchingCity = await LocationNode.findOne({
        level: 'city',
        country: new RegExp(`^${escapeRegex(req.body.country)}$`, 'i'),
        state: new RegExp(`^${escapeRegex(req.body.state)}$`, 'i'),
        name: new RegExp(`^${escapeRegex(req.body.city)}$`, 'i'),
      });
      if (!matchingCity) {
        throw new AppError(
          400,
          `Invalid geographical combination: "${req.body.city}, ${req.body.state}, ${req.body.country}" not registered in hierarchy`,
          'INVALID_GEOGRAPHY_COMBINATION'
        );
      }
    }

    let resolvedZoneName = req.body.zoneName;
    if (req.body.assignedZoneCode) {
      const zone = await LocationNode.findOne({ level: 'zone', code: req.body.assignedZoneCode.toUpperCase() });
      if (!zone) throw new AppError(400, `Delivery Zone ${req.body.assignedZoneCode} not found`, 'INVALID_ZONE');
      resolvedZoneName = zone.name;
      await LocationNode.updateOne({ _id: zone._id }, { $addToSet: { pincodes: req.body.pincode } });
    }

    const doc = await PincodeServiceArea.create({
      ...req.body,
      assignedZoneCode: req.body.assignedZoneCode?.toUpperCase(),
      zoneName: resolvedZoneName || 'Unassigned',
      location: {
        type: 'Point',
        coordinates: [req.body.lng ?? 77.4126, req.body.lat ?? 23.2599],
      },
      expiryDate: req.body.expiryDate ? new Date(req.body.expiryDate) : undefined,
    });

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'PINCODE_CREATED',
      resourceType: 'PincodeServiceArea',
      resourceId: doc.pincode,
      details: { updatedValue: doc },
      req,
    });
    await broadcastLocationChange('PINCODE_CREATED', String(doc._id), { pincode: doc.pincode });
    return ok(res, doc, 'PIN code added', 201);
  })
);

router.put(
  '/pincodes/:id',
  requirePermission('pincodes.manage'),
  validate(pincodeUpsertSchema.partial().extend({ reason: z.string().optional(), forceConfirmed: z.boolean().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await PincodeServiceArea.findById(req.params.id);
    if (!existing) throw new AppError(404, 'PIN code not found', 'NOT_FOUND');

    if (req.body.isServiceable === false && existing.isServiceable) {
      const [activeSellers, activeOrders] = await Promise.all([
        Shop.countDocuments({ approvalStatus: 'approved', serviceablePincodes: existing.pincode }),
        Order.countDocuments({
          'deliveryAddress.pincode': existing.pincode,
          status: { $in: ['pending', 'accepted', 'processing', 'packed', 'dispatched'] },
        }),
      ]);
      if ((activeSellers > 0 || activeOrders > 0) && !req.body.forceConfirmed) {
        throw new AppError(
          409,
          `Confirmation required: ${activeSellers} active retailers & ${activeOrders} active orders exist for ${existing.pincode}. Confirm deactivation?`,
          'CONFIRMATION_REQUIRED'
        );
      }
    }

    const prevSnap = existing.toObject();
    const { reason: _r, forceConfirmed: _fc, lat, lng, ...updates } = req.body;
    if (lat !== undefined && lng !== undefined) {
      (updates as Record<string, unknown>).location = { type: 'Point', coordinates: [lng, lat] };
    }
    if (updates.assignedZoneCode) {
      const zCode = updates.assignedZoneCode.toUpperCase();
      const zone = await LocationNode.findOne({ level: 'zone', code: zCode });
      if (!zone) throw new AppError(400, `Delivery Zone ${zCode} not found`, 'INVALID_ZONE');
      updates.assignedZoneCode = zCode;
      updates.zoneName = zone.name;
      await LocationNode.updateOne({ _id: zone._id }, { $addToSet: { pincodes: existing.pincode } });
    }

    const updated = await PincodeServiceArea.findByIdAndUpdate(existing._id, updates, { new: true });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'PINCODE_UPDATED',
      resourceType: 'PincodeServiceArea',
      resourceId: existing.pincode,
      details: { previousValue: prevSnap, updatedValue: updates, reason: req.body.reason || 'Admin edit' },
      req,
    });
    await broadcastLocationChange('PINCODE_UPDATED', String(existing._id), { pincode: existing.pincode });
    return ok(res, updated, 'PIN code updated');
  })
);

router.delete(
  '/pincodes/:id',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await PincodeServiceArea.findById(req.params.id);
    if (!existing) throw new AppError(404, 'PIN code not found', 'NOT_FOUND');

    const [shopsCount, wsCount, ordersCount] = await Promise.all([
      Shop.countDocuments({ $or: [{ pincode: existing.pincode }, { serviceablePincodes: existing.pincode }] }),
      Wholesaler.countDocuments({ $or: [{ pincode: existing.pincode }, { serviceablePincodes: existing.pincode }] }),
      Order.countDocuments({ 'deliveryAddress.pincode': existing.pincode }),
    ]);

    if (shopsCount > 0 || wsCount > 0 || ordersCount > 0) {
      throw new AppError(
        409,
        `Cannot delete PIN ${existing.pincode}: referenced by ${shopsCount} shops, ${wsCount} wholesalers, ${ordersCount} orders. Deactivate instead.`,
        'REFERENCED_RECORD'
      );
    }

    await PincodeServiceArea.deleteOne({ _id: existing._id });
    await LocationNode.updateMany({ level: 'zone' }, { $pull: { pincodes: existing.pincode } });
    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'PINCODE_DELETED',
      resourceType: 'PincodeServiceArea',
      resourceId: existing.pincode,
      details: { previousValue: existing.toObject() },
      req,
    });
    await broadcastLocationChange('PINCODE_DELETED', String(existing._id), { pincode: existing.pincode });
    return ok(res, { deleted: true }, 'PIN code deleted safely');
  })
);

router.get(
  '/pincodes/:pincodeOrId/detail',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    return ok(res, await getPincodeDetailData(String(req.params.pincodeOrId)));
  })
);

// ─── 7. DELIVERY ZONE MANAGEMENT & VISUAL COVERAGE MAP ─────────────────────────
const zoneSchema = z.object({
  code: z.string().min(2).max(32),
  name: z.string().min(2).max(100),
  nameHi: z.string().optional(),
  description: z.string().optional(),
  country: z.string().default('India'),
  state: z.string().min(2),
  city: z.string().min(2),
  areaName: z.string().optional(),
  pincodes: z.array(z.string().regex(/^\d{6}$/)).default([]),
  radiusKm: z.number().min(1).default(8),
  lat: z.number().optional(),
  lng: z.number().optional(),
  polygonGeoJson: z.any().optional(),
  estimatedDeliveryMins: z.number().int().min(1).default(25),
  deliveryChargePaise: z.number().int().min(0).default(1900),
  expressDeliveryChargePaise: z.number().int().min(0).default(3900),
  minOrderPaise: z.number().int().min(0).default(9900),
  freeDeliveryAbovePaise: z.number().int().min(0).default(39900),
  operatingDays: z.array(z.string()).default(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']),
  operatingHours: z.object({ open: z.string(), close: z.string() }).default({ open: '06:00', close: '23:00' }),
  b2cAvailable: z.boolean().default(true),
  b2bAvailable: z.boolean().default(true),
  priority: z.number().int().min(1).max(100).default(10),
  assignedDeliveryPartnerIds: z.array(z.string()).default([]),
  assignedShopIds: z.array(z.string()).default([]),
  assignedWholesalerIds: z.array(z.string()).default([]),
  isActive: z.boolean().default(true),
});

router.get(
  '/zones/coverage-map',
  requirePermission('pincodes.manage'),
  asyncHandler(async (_req, res) => {
    const [zones, pincodes, areas, shops, wholesalers, deliveryPartners] = await Promise.all([
      LocationNode.find({ level: 'zone' }).sort({ priority: 1, name: 1 }).lean(),
      PincodeServiceArea.find().sort({ pincode: 1 }).lean(),
      LocationNode.find({ level: 'area' }).lean(),
      Shop.find({ approvalStatus: 'approved' }).select('name pincode serviceablePincodes city address').lean(),
      Wholesaler.find({ approvalStatus: 'approved' }).select('companyName pincode serviceablePincodes city address').lean(),
      DeliveryPartner.find().populate('userId', 'fullName mobile').select('vehicleType vehicleNumber serviceablePincodes assignedZoneCodes isAvailable verificationStatus').lean(),
    ]);

    const pinZoneMap = new Map<string, Array<{ code: string; name: string; priority: number }>>();
    for (const z of zones) {
      for (const p of z.pincodes || []) {
        const list = pinZoneMap.get(p) || [];
        list.push({ code: z.code, name: z.name, priority: z.priority ?? 10 });
        pinZoneMap.set(p, list);
      }
    }

    const overlappingPincodes = Array.from(pinZoneMap.entries())
      .filter(([, list]) => list.length > 1)
      .map(([pincode, zonesList]) => ({
        pincode,
        zones: zonesList.sort((a, b) => a.priority - b.priority),
      }));

    const unassignedPincodes = pincodes.filter((p) => !pinZoneMap.has(p.pincode));

    return ok(res, {
      zones,
      pincodes,
      areas,
      shops,
      wholesalers,
      deliveryPartners,
      overlappingPincodes,
      unassignedPincodes,
    });
  })
);

router.get(
  '/zones',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    const search = req.query.search ? String(req.query.search).trim() : '';
    const city = req.query.city ? String(req.query.city).trim() : '';
    const filter: Record<string, unknown> = { level: 'zone' };
    if (city) filter.city = new RegExp(`^${escapeRegex(city)}$`, 'i');
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: rx }, { code: rx }, { pincodes: rx }, { city: rx }];
    }

    const zones = await LocationNode.find(filter)
      .populate({ path: 'assignedDeliveryPartnerIds', populate: { path: 'userId', select: 'fullName mobile' } })
      .populate('assignedShopIds', 'name pincode')
      .populate('assignedWholesalerIds', 'companyName pincode')
      .sort({ priority: 1, name: 1 })
      .lean();

    return ok(res, zones);
  })
);

router.post(
  '/zones',
  requirePermission('pincodes.manage'),
  validate(zoneSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const code = req.body.code.toUpperCase().trim();
    const dup = await LocationNode.findOne({ level: 'zone', code });
    if (dup) throw new AppError(409, `Zone code ${code} already exists`, 'DUPLICATE_ZONE');

    const node = await LocationNode.create({
      ...req.body,
      level: 'zone',
      code,
      zoneName: req.body.name.trim(),
    });

    if (req.body.pincodes.length > 0) {
      await PincodeServiceArea.updateMany(
        { pincode: { $in: req.body.pincodes }, $or: [{ assignedZoneCode: { $exists: false } }, { assignedZoneCode: '' }] },
        { $set: { assignedZoneCode: code, zoneName: node.name } }
      );
    }

    if (req.body.assignedDeliveryPartnerIds.length > 0) {
      await DeliveryPartner.updateMany(
        { _id: { $in: req.body.assignedDeliveryPartnerIds } },
        { $addToSet: { assignedZoneCodes: code, serviceablePincodes: { $each: req.body.pincodes } } }
      );
    }

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'ZONE_CREATED',
      resourceType: 'LocationNode',
      resourceId: String(node._id),
      details: { updatedValue: node },
      req,
    });
    await broadcastLocationChange('ZONE_CREATED', String(node._id), { zoneCode: code });
    return ok(res, node, 'Delivery zone created', 201);
  })
);

router.put(
  '/zones/:id',
  requirePermission('pincodes.manage'),
  validate(zoneSchema.partial().extend({ reason: z.string().optional(), forceConfirmed: z.boolean().optional() })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await LocationNode.findOne({ _id: req.params.id, level: 'zone' });
    if (!existing) throw new AppError(404, 'Delivery zone not found', 'NOT_FOUND');

    const prevSnap = existing.toObject();
    const { reason: _r, forceConfirmed: _fc, ...updates } = req.body;
    if (updates.name) updates.zoneName = updates.name.trim();
    if (updates.code) updates.code = updates.code.toUpperCase();

    const updated = await LocationNode.findByIdAndUpdate(existing._id, updates, { new: true });

    if (updates.assignedDeliveryPartnerIds && updated) {
      await DeliveryPartner.updateMany(
        { _id: { $in: updates.assignedDeliveryPartnerIds } },
        { $addToSet: { assignedZoneCodes: updated.code, serviceablePincodes: { $each: updated.pincodes || [] } } }
      );
    }

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'ZONE_UPDATED',
      resourceType: 'LocationNode',
      resourceId: String(existing._id),
      details: { previousValue: prevSnap, updatedValue: updates, reason: req.body.reason || 'Admin edit' },
      req,
    });
    await broadcastLocationChange('ZONE_UPDATED', String(existing._id), { zoneCode: updated?.code });
    return ok(res, updated, 'Delivery zone updated');
  })
);

router.post(
  '/zones/:id/assign-pincodes',
  requirePermission('pincodes.manage'),
  validate(
    z.object({
      pincodes: z.array(z.string().regex(/^\d{6}$/)).min(1),
      setAsPrimary: z.boolean().default(true),
      mode: z.enum(['add', 'remove', 'replace']).default('add'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const zone = await LocationNode.findOne({ _id: req.params.id, level: 'zone' });
    if (!zone) throw new AppError(404, 'Delivery zone not found', 'NOT_FOUND');

    const nextPins =
      req.body.mode === 'replace'
        ? req.body.pincodes
        : req.body.mode === 'remove'
        ? zone.pincodes.filter((p) => !req.body.pincodes.includes(p))
        : Array.from(new Set([...(zone.pincodes || []), ...req.body.pincodes]));

    zone.pincodes = nextPins;
    await zone.save();

    if (req.body.setAsPrimary && req.body.mode !== 'remove') {
      await PincodeServiceArea.updateMany(
        { pincode: { $in: req.body.pincodes } },
        { $set: { assignedZoneCode: zone.code, zoneName: zone.name } }
      );
    }

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'ZONE_PINCODES_UPDATED',
      resourceType: 'LocationNode',
      resourceId: String(zone._id),
      details: { mode: req.body.mode, pincodes: req.body.pincodes },
      req,
    });
    await broadcastLocationChange('ZONE_PINCODES_UPDATED', String(zone._id), { zoneCode: zone.code });
    return ok(res, zone, 'Delivery zone PIN codes updated');
  })
);

// ─── 8. SERVICEABLE LOCATIONS & CENTRAL CHECK ENGINE ───────────────────────────
router.get(
  '/serviceability',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    const search = req.query.search ? String(req.query.search).trim() : '';
    const portal = req.query.portal ? String(req.query.portal) : 'all';
    const filter: Record<string, unknown> = {};
    if (portal === 'b2c') filter.b2cServiceable = true;
    else if (portal === 'b2b') filter.b2bServiceable = true;
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ pincode: rx }, { areaName: rx }, { city: rx }, { state: rx }, { zoneName: rx }];
    }

    const [pincodes, shops, wholesalers, partners] = await Promise.all([
      PincodeServiceArea.find(filter).sort({ pincode: 1 }).lean(),
      Shop.find({ approvalStatus: 'approved', isOpen: true }).select('serviceablePincodes pincode').lean(),
      Wholesaler.find({ approvalStatus: 'approved' }).select('serviceablePincodes pincode').lean(),
      DeliveryPartner.find({ verificationStatus: 'approved', isAvailable: true }).select('serviceablePincodes').lean(),
    ]);

    const items = pincodes.map((p) => ({
      ...p,
      retailersAvailableCount: shops.filter((s) => s.serviceablePincodes?.includes(p.pincode) || s.pincode === p.pincode).length,
      wholesalersAvailableCount: wholesalers.filter((w) => w.serviceablePincodes?.includes(p.pincode) || w.pincode === p.pincode).length,
      deliveryPartnersAvailableCount: partners.filter((dp) => dp.serviceablePincodes?.includes(p.pincode)).length,
    }));
    return ok(res, items);
  })
);

router.get(
  '/serviceability/check',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    const result = await checkLocationServiceability({
      pincode: String(req.query.pincode || ''),
      portal: (req.query.portal as 'b2c' | 'b2b' | 'all') || 'all',
      fulfillmentType: req.query.fulfillmentType ? String(req.query.fulfillmentType) : undefined,
    });
    return ok(res, result);
  })
);

// ─── 9. RETAILER & WHOLESALER MULTI-WAREHOUSE LOCATION MAPPING ─────────────────
router.patch(
  '/retailers/:id/mapping',
  requirePermission('shops.manage'),
  validate(
    z.object({
      country: z.string().optional(),
      state: z.string().optional(),
      city: z.string().optional(),
      areaName: z.string().optional(),
      pincode: z.string().regex(/^\d{6}$/).optional(),
      address: z.string().optional(),
      primaryZoneCode: z.string().optional(),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1),
      deliveryAvailable: z.boolean().optional(),
      isOpen: z.boolean().optional(),
      reason: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await Shop.findById(req.params.id);
    if (!shop) throw new AppError(404, 'Retail shop not found', 'NOT_FOUND');

    const prevSnap = {
      address: shop.address,
      pincode: shop.pincode,
      city: shop.city,
      state: shop.state,
      areaName: shop.areaName,
      zoneCode: shop.primaryZoneCode,
      changedAt: new Date(),
      changedBy: req.user!._id,
    };

    if (req.body.address || req.body.pincode || req.body.city) {
      shop.locationHistory = [...(shop.locationHistory || []), prevSnap];
    }
    if (req.body.country) shop.country = req.body.country;
    if (req.body.state) shop.state = req.body.state;
    if (req.body.city) shop.city = req.body.city;
    if (req.body.areaName) shop.areaName = req.body.areaName;
    if (req.body.pincode) shop.pincode = req.body.pincode;
    if (req.body.address) shop.address = req.body.address;
    if (req.body.primaryZoneCode !== undefined) shop.primaryZoneCode = req.body.primaryZoneCode.toUpperCase();
    shop.serviceablePincodes = Array.from(new Set(req.body.serviceablePincodes));
    if (req.body.deliveryAvailable !== undefined) shop.deliveryAvailable = req.body.deliveryAvailable;
    if (req.body.isOpen !== undefined) shop.isOpen = req.body.isOpen;

    await shop.save();

    if (shop.primaryZoneCode) {
      await LocationNode.updateOne(
        { level: 'zone', code: shop.primaryZoneCode },
        { $addToSet: { assignedShopIds: shop._id } }
      );
    }

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'RETAILER_LOCATION_MAPPED',
      resourceType: 'Shop',
      resourceId: String(shop._id),
      details: { previousValue: prevSnap, updatedValue: req.body, reason: req.body.reason },
      req,
    });
    await broadcastLocationChange('RETAILER_LOCATION_MAPPED', String(shop._id), { shopId: String(shop._id) });
    return ok(res, shop, 'Retailer location mapping updated');
  })
);

router.get(
  '/wholesalers/:id/warehouses',
  requirePermission('wholesalers.manage'),
  asyncHandler(async (req, res) => {
    const ws = await Wholesaler.findById(req.params.id).select('companyName country state city areaName address pincode primaryZoneCode serviceablePincodes locationHistory').lean();
    if (!ws) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');
    const warehouses = await WholesalerWarehouse.find({ wholesalerId: ws._id }).sort({ isPrimary: -1, name: 1 }).lean();
    return ok(res, { wholesaler: ws, warehouses });
  })
);

router.post(
  '/wholesalers/:id/warehouses',
  requirePermission('wholesalers.manage'),
  validate(
    z.object({
      code: z.string().min(2).max(24).optional(),
      name: z.string().min(2).max(120),
      address: z.string().min(4),
      city: z.string().min(2),
      state: z.string().min(2),
      pincode: z.string().regex(/^\d{6}$/),
      lat: z.number().optional(),
      lng: z.number().optional(),
      assignedZoneCode: z.string().optional(),
      serviceablePincodes: z.array(z.string().regex(/^\d{6}$/)).default([]),
      managerName: z.string().optional(),
      managerMobile: z.string().optional(),
      isPrimary: z.boolean().default(false),
      isActive: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ws = await Wholesaler.findById(req.params.id);
    if (!ws) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');

    const code = (req.body.code || `WH-${Date.now().toString().slice(-5)}`).toUpperCase();
    const whPins = Array.from(new Set([req.body.pincode, ...(req.body.serviceablePincodes || [])]));
    const wh = await WholesalerWarehouse.create({
      wholesalerId: ws._id,
      code,
      name: req.body.name,
      address: req.body.address,
      city: req.body.city,
      state: req.body.state,
      pincode: req.body.pincode,
      lat: req.body.lat,
      lng: req.body.lng,
      assignedZoneCode: req.body.assignedZoneCode?.toUpperCase(),
      serviceablePincodes: whPins,
      managerName: req.body.managerName,
      managerMobile: req.body.managerMobile,
      isPrimary: req.body.isPrimary,
      isActive: req.body.isActive,
    });

    // Sync coverage cleanly without erasing historical wholesaler coordinates
    ws.serviceablePincodes = Array.from(new Set([...(ws.serviceablePincodes || []), ...whPins]));
    ws.warehouseLocations = Array.from(new Set([...(ws.warehouseLocations || []), req.body.name]));
    await ws.save();

    if (req.body.assignedZoneCode) {
      await LocationNode.updateOne(
        { level: 'zone', code: req.body.assignedZoneCode.toUpperCase() },
        { $addToSet: { assignedWholesalerIds: ws._id } }
      );
    }

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.adminStaffRoleCode,
      action: 'WHOLESALER_WAREHOUSE_ADDED',
      resourceType: 'WholesalerWarehouse',
      resourceId: String(wh._id),
      details: { wholesalerId: String(ws._id), warehouse: wh },
      req,
    });
    await broadcastLocationChange('WHOLESALER_WAREHOUSE_ADDED', String(ws._id), { warehouseId: String(wh._id) });
    return ok(res, wh, 'Wholesaler warehouse added', 201);
  })
);

// ─── 10. LOCATION PERFORMANCE ANALYTICS ────────────────────────────────────────
router.get(
  '/performance',
  requirePermission('pincodes.manage'),
  asyncHandler(async (req, res) => {
    const data = await getLocationPerformanceAnalytics({
      country: req.query.country ? String(req.query.country) : undefined,
      state: req.query.state ? String(req.query.state) : undefined,
      city: req.query.city ? String(req.query.city) : undefined,
      pincode: req.query.pincode ? String(req.query.pincode) : undefined,
      portal: (req.query.portal as 'all' | 'b2c' | 'b2b') || 'all',
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
    });
    return ok(res, data, 'Location performance analytics fetched');
  })
);

export default router;
