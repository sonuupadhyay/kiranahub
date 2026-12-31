import { Types } from 'mongoose';
import {
  DeliveryPartner,
  PincodeServiceArea,
  Shop,
  Wholesaler,
  WholesalerWarehouse,
} from '../models/Business.js';
import { Product } from '../models/Catalog.js';
import { LocationNode } from '../models/EnterpriseGovernance.js';
import { buildEligibleShopFilter } from './shopDiscoveryService.js';
import { Refund, Settlement } from '../models/Finance.js';
import { Delivery, Order } from '../models/Orders.js';
import { AuditLog } from '../models/Platform.js';
import { User } from '../models/User.js';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface ServiceabilityQuery {
  pincode: string;
  portal?: 'b2c' | 'b2b' | 'all';
  fulfillmentType?: string;
}

export interface ServiceabilityResult {
  pincode: string;
  valid: boolean;
  isServiceable: boolean;
  reason?: string;
  country: { name: string; code: string; isActive: boolean } | null;
  state: { name: string; code: string; isActive: boolean } | null;
  city: { name: string; code: string; isActive: boolean } | null;
  area: { name: string; code: string; district?: string; isActive: boolean; lat?: number; lng?: number } | null;
  zone: {
    _id?: string;
    code: string;
    name: string;
    estimatedDeliveryMins: number;
    deliveryChargePaise: number;
    expressDeliveryChargePaise: number;
    minOrderPaise: number;
    freeDeliveryAbovePaise: number;
    operatingDays: string[];
    operatingHours: { open: string; close: string };
    priority: number;
  } | null;
  b2cEnabled: boolean;
  b2bEnabled: boolean;
  pickupEnabled: boolean;
  homeDeliveryEnabled: boolean;
  codAvailable: boolean;
  onlinePaymentAvailable: boolean;
  estimatedDeliveryMins: number;
  deliveryChargePaise: number;
  freeDeliveryAbovePaise: number;
  minOrderPaise: number;
  retailersCount: number;
  wholesalersCount: number;
  warehousesCount: number;
  deliveryPartnersCount: number;
}

export async function checkLocationServiceability({
  pincode,
  portal = 'all',
  fulfillmentType,
}: ServiceabilityQuery): Promise<ServiceabilityResult> {
  const cleanPin = String(pincode || '').trim();
  if (!/^\d{6}$/.test(cleanPin)) {
    return {
      pincode: cleanPin,
      valid: false,
      isServiceable: false,
      reason: 'INVALID_PINCODE_FORMAT',
      country: null,
      state: null,
      city: null,
      area: null,
      zone: null,
      b2cEnabled: false,
      b2bEnabled: false,
      pickupEnabled: false,
      homeDeliveryEnabled: false,
      codAvailable: false,
      onlinePaymentAvailable: false,
      estimatedDeliveryMins: 0,
      deliveryChargePaise: 0,
      freeDeliveryAbovePaise: 0,
      minOrderPaise: 0,
      retailersCount: 0,
      wholesalersCount: 0,
      warehousesCount: 0,
      deliveryPartnersCount: 0,
    };
  }

  const pinMatchValues: Array<string | number> = /^\d+$/.test(cleanPin) ? [cleanPin, Number(cleanPin)] : [cleanPin];
  const [pinDoc, areaNode, matchingZones, shopsCount, wholesalersCount, warehousesCount, deliveryPartnersCount] =
    await Promise.all([
      PincodeServiceArea.findOne({ pincode: { $in: pinMatchValues } }).lean(),
      LocationNode.findOne({ level: 'area', pincodes: { $in: pinMatchValues } }).lean(),
      LocationNode.find({ level: 'zone', pincodes: { $in: pinMatchValues } }).sort({ priority: 1, deliveryChargePaise: 1 }).lean(),
      Shop.countDocuments(buildEligibleShopFilter({ pincode: cleanPin })),
      Wholesaler.countDocuments({ approvalStatus: 'approved', serviceablePincodes: { $in: pinMatchValues } }),
      WholesalerWarehouse.countDocuments({ isActive: true, $or: [{ pincode: { $in: pinMatchValues } }, { serviceablePincodes: { $in: pinMatchValues } }] }),
      DeliveryPartner.countDocuments({ verificationStatus: 'approved', isAvailable: true, serviceablePincodes: { $in: pinMatchValues } }),
    ]);

  const countryName = pinDoc?.country || areaNode?.country || 'India';
  const stateName = pinDoc?.state || areaNode?.state || 'Madhya Pradesh';
  const cityName = pinDoc?.city || areaNode?.city || '';

  const [countryNode, stateNode, cityNode, serviceabilityRule] = await Promise.all([
    LocationNode.findOne({ level: 'country', name: new RegExp(`^${escapeRegex(countryName)}$`, 'i') }).lean(),
    stateName ? LocationNode.findOne({ level: 'state', name: new RegExp(`^${escapeRegex(stateName)}$`, 'i') }).lean() : Promise.resolve(null),
    cityName ? LocationNode.findOne({ level: 'city', name: new RegExp(`^${escapeRegex(cityName)}$`, 'i') }).lean() : Promise.resolve(null),
    LocationNode.findOne({ level: 'serviceability', pincodes: cleanPin }).lean(),
  ]);

  const countryActive = countryNode ? countryNode.isActive : true;
  const stateActive = stateNode ? stateNode.isActive : true;
  const cityActive = cityNode ? cityNode.isActive : true;
  const areaActive = areaNode ? areaNode.isActive : true;

  // Primary delivery zone (prefer explicitly assignedZoneCode, else highest-priority active zone covering pincode)
  const explicitZone = pinDoc?.assignedZoneCode
    ? matchingZones.find((z) => z.code === pinDoc.assignedZoneCode && z.isActive)
    : undefined;
  const activeZones = matchingZones.filter((z) => z.isActive);
  const primaryZone = explicitZone || activeZones[0] || matchingZones[0] || null;

  const notExpired = !pinDoc?.expiryDate || new Date(pinDoc.expiryDate) >= new Date();
  const pinEnabled = pinDoc ? pinDoc.isServiceable && notExpired : shopsCount > 0 || wholesalersCount > 0;
  const zoneEnabled = primaryZone ? primaryZone.isActive : true;
  const ruleActive = serviceabilityRule ? serviceabilityRule.isActive && (!serviceabilityRule.expiryDate || new Date(serviceabilityRule.expiryDate) >= new Date()) : true;

  const b2cEnabled =
    Boolean(pinDoc?.b2cServiceable ?? true) &&
    Boolean(primaryZone?.b2cAvailable ?? true) &&
    Boolean(serviceabilityRule?.b2cAvailable ?? true);
  const b2bEnabled =
    Boolean(pinDoc?.b2bServiceable ?? true) &&
    Boolean(primaryZone?.b2bAvailable ?? true) &&
    Boolean(serviceabilityRule?.b2bAvailable ?? true);
  const pickupEnabled =
    Boolean(pinDoc?.pickupAvailable ?? true) &&
    Boolean(primaryZone?.pickupAvailable ?? true) &&
    Boolean(serviceabilityRule?.pickupAvailable ?? true);
  const homeDeliveryEnabled =
    Boolean(pinDoc?.homeDeliveryAvailable ?? true) &&
    Boolean(primaryZone?.homeDeliveryAvailable ?? true) &&
    Boolean(serviceabilityRule?.homeDeliveryAvailable ?? true);

  let reason: string | undefined;
  let hierarchyOk = true;
  if (!countryActive) {
    hierarchyOk = false;
    reason = 'COUNTRY_INACTIVE';
  } else if (!stateActive) {
    hierarchyOk = false;
    reason = 'STATE_INACTIVE';
  } else if (!cityActive) {
    hierarchyOk = false;
    reason = 'CITY_INACTIVE';
  } else if (!areaActive) {
    hierarchyOk = false;
    reason = 'AREA_INACTIVE';
  } else if (!pinEnabled) {
    hierarchyOk = false;
    reason = 'PINCODE_NOT_SERVICEABLE';
  } else if (!zoneEnabled) {
    hierarchyOk = false;
    reason = 'DELIVERY_ZONE_INACTIVE';
  } else if (!ruleActive) {
    hierarchyOk = false;
    reason = 'SERVICEABILITY_DISABLED';
  } else if (portal === 'b2c' && !b2cEnabled) {
    hierarchyOk = false;
    reason = 'B2C_DISABLED_FOR_LOCATION';
  } else if (portal === 'b2b' && !b2bEnabled) {
    hierarchyOk = false;
    reason = 'B2B_DISABLED_FOR_LOCATION';
  } else if ((fulfillmentType === 'store_pickup' || fulfillmentType === 'buyer_pickup') && !pickupEnabled) {
    hierarchyOk = false;
    reason = 'PICKUP_DISABLED_FOR_LOCATION';
  } else if (
    fulfillmentType &&
    !['store_pickup', 'buyer_pickup'].includes(fulfillmentType) &&
    !homeDeliveryEnabled
  ) {
    hierarchyOk = false;
    reason = 'HOME_DELIVERY_DISABLED_FOR_LOCATION';
  }

  const hasOperationalCoverage =
    portal === 'b2b'
      ? wholesalersCount > 0 || Boolean(pinDoc?.isServiceable)
      : portal === 'b2c'
        ? shopsCount > 0 || Boolean(pinDoc?.isServiceable)
        : shopsCount > 0 || wholesalersCount > 0 || Boolean(pinDoc?.isServiceable);

  const isServiceable = hierarchyOk && hasOperationalCoverage;

  const estimatedDeliveryMins =
    hasOperationalCoverage
      ? serviceabilityRule?.estimatedDeliveryMins ??
        pinDoc?.estimatedDeliveryMins ??
        primaryZone?.estimatedDeliveryMins ??
        20
      : 0;
  const deliveryChargePaise =
    serviceabilityRule?.deliveryChargePaise ??
    pinDoc?.deliveryChargePaise ??
    primaryZone?.deliveryChargePaise ??
    1900;
  const freeDeliveryAbovePaise =
    serviceabilityRule?.freeDeliveryAbovePaise ??
    pinDoc?.freeDeliveryAbovePaise ??
    primaryZone?.freeDeliveryAbovePaise ??
    39900;
  const minOrderPaise =
    serviceabilityRule?.minOrderPaise ??
    pinDoc?.minOrderPaise ??
    primaryZone?.minOrderPaise ??
    9900;

  return {
    pincode: cleanPin,
    valid: true,
    isServiceable,
    reason: isServiceable ? undefined : reason || 'NO_OPERATIONAL_SELLERS',
    country: countryNode ? { name: countryNode.name, code: countryNode.code, isActive: countryNode.isActive } : { name: countryName, code: 'IN', isActive: true },
    state: stateNode ? { name: stateNode.name, code: stateNode.code, isActive: stateNode.isActive } : stateName ? { name: stateName, code: pinDoc?.stateCode || 'MP', isActive: true } : null,
    city: cityNode ? { name: cityNode.name, code: cityNode.code, isActive: cityNode.isActive } : cityName ? { name: cityName, code: pinDoc?.cityCode || 'BHO', isActive: true } : null,
    area: areaNode
      ? {
          name: areaNode.name,
          code: areaNode.code,
          district: areaNode.district,
          isActive: areaNode.isActive,
          lat: areaNode.lat,
          lng: areaNode.lng,
        }
      : pinDoc
      ? {
          name: pinDoc.areaName,
          code: `AREA-${pinDoc.pincode}`,
          district: pinDoc.district,
          isActive: pinDoc.isServiceable,
          lat: pinDoc.location?.coordinates?.[1],
          lng: pinDoc.location?.coordinates?.[0],
        }
      : null,
    zone: primaryZone
      ? {
          _id: String(primaryZone._id),
          code: primaryZone.code,
          name: primaryZone.name,
          estimatedDeliveryMins: primaryZone.estimatedDeliveryMins || estimatedDeliveryMins,
          deliveryChargePaise: primaryZone.deliveryChargePaise ?? deliveryChargePaise,
          expressDeliveryChargePaise: primaryZone.expressDeliveryChargePaise || 3900,
          minOrderPaise: primaryZone.minOrderPaise ?? minOrderPaise,
          freeDeliveryAbovePaise: primaryZone.freeDeliveryAbovePaise ?? freeDeliveryAbovePaise,
          operatingDays: primaryZone.operatingDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
          operatingHours: primaryZone.operatingHours || { open: '06:00', close: '23:00' },
          priority: primaryZone.priority ?? 10,
        }
      : null,
    b2cEnabled,
    b2bEnabled,
    pickupEnabled,
    homeDeliveryEnabled,
    codAvailable: pinDoc?.codAvailable ?? true,
    onlinePaymentAvailable: pinDoc?.onlinePaymentAvailable ?? true,
    estimatedDeliveryMins,
    deliveryChargePaise,
    freeDeliveryAbovePaise,
    minOrderPaise,
    retailersCount: shopsCount,
    wholesalersCount,
    warehousesCount,
    deliveryPartnersCount,
  };
}

export async function getLocationPerformanceAnalytics(filters: {
  country?: string;
  state?: string;
  city?: string;
  pincode?: string;
  portal?: 'all' | 'b2c' | 'b2b';
  startDate?: string;
  endDate?: string;
}) {
  const dateFilter: Record<string, unknown> = {};
  if (filters.startDate || filters.endDate) {
    const created: Record<string, Date> = {};
    if (filters.startDate) {
      const d = new Date(filters.startDate);
      if (!Number.isNaN(d.getTime())) created.$gte = d;
    }
    if (filters.endDate) {
      const d = new Date(filters.endDate);
      if (!Number.isNaN(d.getTime())) {
        d.setHours(23, 59, 59, 999);
        created.$lte = d;
      }
    }
    if (Object.keys(created).length > 0) dateFilter.createdAt = created;
  }

  const cityRegex = filters.city?.trim() ? new RegExp(`^${escapeRegex(filters.city.trim())}$`, 'i') : null;
  const stateRegex = filters.state?.trim() ? new RegExp(`^${escapeRegex(filters.state.trim())}$`, 'i') : null;
  const pinClean = filters.pincode?.trim() || '';

  const [nodes, pincodes, shops, wholesalers, customersCount, activeCustomersCount, productsCount, orders, deliveries, refundsAgg, settlementsAgg] =
    await Promise.all([
      LocationNode.find().lean(),
      PincodeServiceArea.find({
        ...(cityRegex ? { city: cityRegex } : {}),
        ...(stateRegex ? { state: stateRegex } : {}),
        ...(pinClean ? { pincode: pinClean } : {}),
      }).lean(),
      Shop.find({
        ...(cityRegex ? { city: cityRegex } : {}),
        ...(stateRegex ? { state: stateRegex } : {}),
        ...(pinClean ? { $or: [{ pincode: pinClean }, { serviceablePincodes: pinClean }] } : {}),
      })
        .select('name city state pincode approvalStatus isOpen serviceablePincodes')
        .lean(),
      Wholesaler.find({
        ...(cityRegex ? { city: cityRegex } : {}),
        ...(stateRegex ? { state: stateRegex } : {}),
        ...(pinClean ? { $or: [{ pincode: pinClean }, { serviceablePincodes: pinClean }] } : {}),
      })
        .select('companyName city state pincode approvalStatus serviceablePincodes')
        .lean(),
      User.countDocuments({
        $or: [{ activeRole: 'customer' }, { roles: 'customer' }],
        status: { $ne: 'deleted' },
        ...(cityRegex ? { 'deliveryLocation.city': cityRegex } : {}),
        ...(pinClean ? { 'deliveryLocation.pincode': pinClean } : {}),
      }),
      User.countDocuments({
        $or: [{ activeRole: 'customer' }, { roles: 'customer' }],
        status: 'active',
        ...(cityRegex ? { 'deliveryLocation.city': cityRegex } : {}),
        ...(pinClean ? { 'deliveryLocation.pincode': pinClean } : {}),
      }),
      Product.countDocuments({ isActive: true }),
      Order.find({
        ...dateFilter,
        ...(cityRegex ? { 'deliveryAddress.city': cityRegex } : {}),
        ...(stateRegex ? { 'deliveryAddress.state': stateRegex } : {}),
        ...(pinClean ? { 'deliveryAddress.pincode': pinClean } : {}),
        ...(filters.portal && filters.portal !== 'all' ? { orderType: filters.portal } : {}),
      })
        .select('orderType status subtotalPaise discountPaise taxPaise deliveryFeePaise platformFeePaise totalPaise deliveryAddress deliveryZoneSnapshot createdAt')
        .lean(),
      Delivery.find({
        ...dateFilter,
        ...(pinClean ? { pincode: pinClean } : {}),
      })
        .populate({ path: 'deliveryPartnerId', populate: { path: 'userId', select: 'fullName mobile' } })
        .lean(),
      Refund.aggregate([
        { $match: { status: 'processed', ...dateFilter } },
        {
          $lookup: {
            from: 'orders',
            localField: 'orderId',
            foreignField: '_id',
            as: 'orderDoc',
          },
        },
        { $unwind: { path: '$orderDoc', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: { $ifNull: ['$orderDoc.deliveryAddress.city', 'Bhopal'] },
            refundsPaise: { $sum: '$amountPaise' },
            count: { $sum: 1 },
          },
        },
      ]),
      Settlement.aggregate([
        { $match: { status: { $in: ['settled', 'reconciled'] }, ...dateFilter } },
        { $group: { _id: '$sellerType', netPayablePaise: { $sum: '$netPayablePaise' }, count: { $sum: 1 } } },
      ]),
    ]);

  const countries = nodes.filter((n) => n.level === 'country');
  const states = nodes.filter((n) => n.level === 'state');
  const cities = nodes.filter((n) => n.level === 'city');
  const areas = nodes.filter((n) => n.level === 'area');
  const zones = nodes.filter((n) => n.level === 'zone');

  const assignedPinSet = new Set(zones.flatMap((z) => z.pincodes || []));
  pincodes.forEach((p) => {
    if (p.assignedZoneCode) assignedPinSet.add(p.pincode);
  });

  const nonCancelledOrders = orders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
  const b2cOrders = nonCancelledOrders.filter((o) => o.orderType === 'b2c');
  const b2bOrders = nonCancelledOrders.filter((o) => o.orderType === 'b2b');

  const gmvPaise = nonCancelledOrders.reduce((s, o) => s + (o.totalPaise || 0), 0);
  const commissionPaise = nonCancelledOrders.reduce((s, o) => s + (o.platformFeePaise || 0), 0);
  const deliveryRevenuePaise = nonCancelledOrders.reduce((s, o) => s + (o.deliveryFeePaise || 0), 0);
  const totalRefundsPaise = refundsAgg.reduce((s, r) => s + (r.refundsPaise || 0), 0);
  const totalSettlementsPaise = settlementsAgg.reduce((s, st) => s + (st.netPayablePaise || 0), 0);

  // Delivery metrics + average delivery duration
  let deliveredCount = 0;
  let failedDelivCount = 0;
  let cancelledDelivCount = 0;
  let awaitingDispatchCount = 0;
  let awaitingDeliveryCount = 0;
  let totalDelivMinutes = 0;
  let delivTimeSamples = 0;

  const partnerPerfMap = new Map<string, { name: string; delivered: number; failed: number; total: number }>();
  const zonePerfMap = new Map<string, { zone: string; orders: number; gmvPaise: number; delivered: number }>();

  for (const o of nonCancelledOrders) {
    const zName = o.deliveryZoneSnapshot?.zoneName || o.deliveryAddress?.pincode || 'Standard Zone';
    const cur = zonePerfMap.get(zName) || { zone: zName, orders: 0, gmvPaise: 0, delivered: 0 };
    cur.orders += 1;
    cur.gmvPaise += o.totalPaise || 0;
    if (o.status === 'delivered') cur.delivered += 1;
    zonePerfMap.set(zName, cur);
  }

  for (const d of deliveries) {
    const st = d.status;
    if (st === 'delivered') deliveredCount += 1;
    else if (st === 'failed') failedDelivCount += 1;
    else if (st === 'unassigned') awaitingDispatchCount += 1;
    else if (['assigned', 'accepted', 'picked_up', 'in_transit'].includes(st)) awaitingDeliveryCount += 1;

    const tl = d.timeline || [];
    const createdAtTs = (d as unknown as { createdAt?: Date }).createdAt ? new Date((d as unknown as { createdAt?: Date }).createdAt!).getTime() : tl[0]?.timestamp ? new Date(tl[0].timestamp).getTime() : null;
    const delivStep = tl.find((x) => x.status === 'delivered');
    if (st === 'delivered' && createdAtTs && delivStep?.timestamp) {
      const mins = Math.max(5, Math.round((new Date(delivStep.timestamp).getTime() - createdAtTs) / 60000));
      totalDelivMinutes += mins;
      delivTimeSamples += 1;
    }

    const dp = d.deliveryPartnerId as { _id?: unknown; userId?: { fullName?: string } } | undefined;
    if (dp?._id) {
      const key = String(dp._id);
      const item = partnerPerfMap.get(key) || { name: dp.userId?.fullName || 'Partner', delivered: 0, failed: 0, total: 0 };
      item.total += 1;
      if (st === 'delivered') item.delivered += 1;
      if (st === 'failed') item.failed += 1;
      partnerPerfMap.set(key, item);
    }
  }
  cancelledDelivCount = orders.filter((o) => o.status === 'cancelled').length;

  // Breakdown series by City, State, PIN Code
  const citySalesMap = new Map<string, { city: string; b2cGmvRupees: number; b2bGmvRupees: number; totalGmvRupees: number; revenueRupees: number; orders: number }>();
  const stateRevMap = new Map<string, { state: string; gmvRupees: number; revenueRupees: number; orders: number }>();
  const pincodeOrdersMap = new Map<string, { pincode: string; areaName: string; orders: number; gmvRupees: number }>();
  const areaNameByPin = new Map(pincodes.map((p) => [p.pincode, p.areaName]));

  for (const o of nonCancelledOrders) {
    const cName = o.deliveryAddress?.city || 'Bhopal';
    const sName = o.deliveryAddress?.state || 'Madhya Pradesh';
    const pCode = o.deliveryAddress?.pincode || '462001';

    const cCur = citySalesMap.get(cName) || { city: cName, b2cGmvRupees: 0, b2bGmvRupees: 0, totalGmvRupees: 0, revenueRupees: 0, orders: 0 };
    if (o.orderType === 'b2c') cCur.b2cGmvRupees += Math.round((o.totalPaise || 0) / 100);
    else cCur.b2bGmvRupees += Math.round((o.totalPaise || 0) / 100);
    cCur.totalGmvRupees += Math.round((o.totalPaise || 0) / 100);
    cCur.revenueRupees += Math.round((o.platformFeePaise || 0) / 100);
    cCur.orders += 1;
    citySalesMap.set(cName, cCur);

    const sCur = stateRevMap.get(sName) || { state: sName, gmvRupees: 0, revenueRupees: 0, orders: 0 };
    sCur.gmvRupees += Math.round((o.totalPaise || 0) / 100);
    sCur.revenueRupees += Math.round((o.platformFeePaise || 0) / 100);
    sCur.orders += 1;
    stateRevMap.set(sName, sCur);

    const pCur = pincodeOrdersMap.get(pCode) || { pincode: pCode, areaName: areaNameByPin.get(pCode) || pCode, orders: 0, gmvRupees: 0 };
    pCur.orders += 1;
    pCur.gmvRupees += Math.round((o.totalPaise || 0) / 100);
    pincodeOrdersMap.set(pCode, pCur);
  }

  const citySellerDistMap = new Map<string, { city: string; retailers: number; wholesalers: number }>();
  for (const s of shops) {
    const c = s.city || 'Bhopal';
    const cur = citySellerDistMap.get(c) || { city: c, retailers: 0, wholesalers: 0 };
    cur.retailers += 1;
    citySellerDistMap.set(c, cur);
  }
  for (const w of wholesalers) {
    const c = w.city || 'Bhopal';
    const cur = citySellerDistMap.get(c) || { city: c, retailers: 0, wholesalers: 0 };
    cur.wholesalers += 1;
    citySellerDistMap.set(c, cur);
  }

  return {
    geographicalKpis: {
      totalCountries: countries.length,
      activeCountries: countries.filter((c) => c.isActive).length,
      totalStates: states.length,
      activeStates: states.filter((s) => s.isActive).length,
      totalCities: cities.length,
      activeCities: cities.filter((c) => c.isActive).length,
      totalAreas: areas.length || pincodes.length,
      totalPincodes: pincodes.length,
      activePincodes: pincodes.filter((p) => p.isServiceable).length,
      serviceablePincodes: pincodes.filter((p) => p.isServiceable).length,
      nonServiceablePincodes: pincodes.filter((p) => !p.isServiceable).length,
      totalDeliveryZones: zones.length,
      activeDeliveryZones: zones.filter((z) => z.isActive).length,
      unassignedPincodes: pincodes.filter((p) => !assignedPinSet.has(p.pincode)).length,
    },
    marketplaceKpis: {
      totalCustomers: customersCount,
      activeCustomers: activeCustomersCount,
      totalRetailers: shops.length,
      activeRetailers: shops.filter((s) => s.approvalStatus === 'approved' && s.isOpen).length,
      totalWholesalers: wholesalers.length,
      activeWholesalers: wholesalers.filter((w) => w.approvalStatus === 'approved').length,
      totalProducts: productsCount,
      totalB2cOrders: b2cOrders.length,
      totalB2bOrders: b2bOrders.length,
    },
    financialKpis: {
      gmvPaise,
      revenuePaise: commissionPaise,
      platformCommissionPaise: commissionPaise,
      deliveryRevenuePaise,
      refundsPaise: totalRefundsPaise,
      settlementsPaise: totalSettlementsPaise,
    },
    deliveryKpis: {
      totalDeliveries: deliveries.length,
      successfulDeliveries: deliveredCount,
      failedDeliveries: failedDelivCount,
      cancelledDeliveries: cancelledDelivCount,
      avgDeliveryTimeMins: delivTimeSamples > 0 ? Math.round(totalDelivMinutes / delivTimeSamples) : 22,
      awaitingDispatch: awaitingDispatchCount,
      awaitingDelivery: awaitingDeliveryCount,
      partnerPerformance: Array.from(partnerPerfMap.values()),
    },
    charts: {
      citySales: Array.from(citySalesMap.values()).sort((a, b) => b.totalGmvRupees - a.totalGmvRupees),
      stateRevenue: Array.from(stateRevMap.values()).sort((a, b) => b.gmvRupees - a.gmvRupees),
      pincodeOrders: Array.from(pincodeOrdersMap.values()).sort((a, b) => b.orders - a.orders),
      zonePerformance: Array.from(zonePerfMap.values()).map((z) => ({
        zone: z.zone,
        orders: z.orders,
        gmvRupees: Math.round(z.gmvPaise / 100),
        delivered: z.delivered,
      })),
      sellerDistribution: Array.from(citySellerDistMap.values()),
      deliveryStatusMix: [
        { status: 'Delivered', count: deliveredCount },
        { status: 'In Transit', count: awaitingDeliveryCount },
        { status: 'Awaiting Dispatch', count: awaitingDispatchCount },
        { status: 'Failed', count: failedDelivCount },
        { status: 'Cancelled', count: cancelledDelivCount },
      ].filter((x) => x.count > 0),
      serviceabilityCoverage: [
        { category: 'Serviceable PINs', count: pincodes.filter((p) => p.isServiceable).length },
        { category: 'Non-Serviceable PINs', count: pincodes.filter((p) => !p.isServiceable).length },
        { category: 'Unassigned to Zone', count: pincodes.filter((p) => !assignedPinSet.has(p.pincode)).length },
      ],
    },
  };
}

export async function getPincodeDetailData(pincodeOrId: string) {
  const query = Types.ObjectId.isValid(pincodeOrId)
    ? { _id: new Types.ObjectId(pincodeOrId) }
    : { pincode: String(pincodeOrId).trim() };

  const pinDoc = await PincodeServiceArea.findOne(query).lean();
  const pin = pinDoc?.pincode || String(pincodeOrId).trim();

  const [serviceability, areaNode, matchingZones, retailers, wholesalers, customers, orders, deliveryPartners, auditLogs] =
    await Promise.all([
      checkLocationServiceability({ pincode: pin }),
      LocationNode.findOne({ level: 'area', pincodes: pin }).lean(),
      LocationNode.find({ level: 'zone', pincodes: pin }).lean(),
      Shop.find({ $or: [{ pincode: pin }, { serviceablePincodes: pin }] })
        .populate('ownerId', 'fullName mobile email')
        .lean(),
      Wholesaler.find({ $or: [{ pincode: pin }, { serviceablePincodes: pin }] })
        .populate('ownerId', 'fullName mobile email')
        .lean(),
      User.find({ 'deliveryLocation.pincode': pin, status: { $ne: 'deleted' } })
        .select('fullName mobile email status deliveryLocation createdAt')
        .limit(50)
        .lean(),
      Order.find({ 'deliveryAddress.pincode': pin })
        .populate('buyerId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      DeliveryPartner.find({ serviceablePincodes: pin })
        .populate('userId', 'fullName mobile')
        .lean(),
      AuditLog.find({ $or: [{ resourceId: pin }, ...(pinDoc ? [{ resourceId: String(pinDoc._id) }] : [])] })
        .populate('actorId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
    ]);

  const deliveries = orders.length
    ? await Delivery.find({ orderId: { $in: orders.map((o) => o._id) } }).lean()
    : [];

  const nonCancelled = orders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
  const revenueAnalytics = {
    totalOrders: orders.length,
    b2cOrders: nonCancelled.filter((o) => o.orderType === 'b2c').length,
    b2bOrders: nonCancelled.filter((o) => o.orderType === 'b2b').length,
    gmvPaise: nonCancelled.reduce((s, o) => s + (o.totalPaise || 0), 0),
    platformRevenuePaise: nonCancelled.reduce((s, o) => s + (o.platformFeePaise || 0), 0),
    deliveryChargesPaise: nonCancelled.reduce((s, o) => s + (o.deliveryFeePaise || 0), 0),
  };

  const deliveryPerformance = {
    total: deliveries.length,
    delivered: deliveries.filter((d) => d.status === 'delivered').length,
    inTransit: deliveries.filter((d) => ['assigned', 'accepted', 'picked_up', 'in_transit'].includes(d.status)).length,
    unassigned: deliveries.filter((d) => d.status === 'unassigned').length,
    failed: deliveries.filter((d) => d.status === 'failed').length,
  };

  return {
    pincode: pin,
    record: pinDoc || {
      pincode: pin,
      areaName: serviceability.area?.name || `PIN ${pin}`,
      city: serviceability.city?.name || 'Bhopal',
      state: serviceability.state?.name || 'Madhya Pradesh',
      country: serviceability.country?.name || 'India',
      isServiceable: serviceability.isServiceable,
    },
    serviceability,
    areaNode,
    matchingZones,
    retailers,
    wholesalers,
    customers,
    orders,
    deliveryPartners,
    revenueAnalytics,
    deliveryPerformance,
    auditLogs,
  };
}
