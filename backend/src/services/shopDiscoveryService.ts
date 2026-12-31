import { Types } from 'mongoose';
import { IShop, IShopHoliday, IShopWeeklyDaySchedule, Shop } from '../models/Business.js';
import { Inventory, MasterProduct, Product } from '../models/Catalog.js';
import { buildCustomerVisibleProductFilter, hasPurchasableVariantAndStock } from './retailerCataloguePricing.js';

export type ShopAvailabilityStatus =
  | 'open'
  | 'temporarily_closed'
  | 'not_accepting_orders'
  | 'out_of_range'
  | 'unavailable';

export interface PublicShopSource {
  _id?: unknown;
  name?: string;
  displayName?: string;
  ownerDisplayName?: string;
  businessName?: string;
  slug?: string;
  shopType?: string;
  description?: string;
  shopPhotoUrl?: string;
  bannerImage?: string;
  galleryPhotos?: Array<{
    id: string;
    url: string;
    caption?: string;
    isPrimary?: boolean;
    sortOrder?: number;
  }>;
  address?: string;
  shopNumber?: string;
  buildingName?: string;
  street?: string;
  landmark?: string;
  areaName?: string;
  city?: string;
  state?: string;
  pincode?: string;
  mobile?: string;
  showPublicContact?: boolean;
  serviceablePincodes?: string[];
  serviceAreaConfigs?: Array<{
    pincode: string;
    locality?: string;
    deliveryAvailable?: boolean;
    estimatedDeliveryMins?: number;
    minOrderPaise?: number;
    deliveryChargePaise?: number;
    freeDeliveryAbovePaise?: number;
    isActive?: boolean;
  }>;
  location?: { type?: string; coordinates?: number[] };
  operatingHours?: { open?: string; close?: string };
  weeklySchedule?: IShopWeeklyDaySchedule[];
  allowOvernightSchedule?: boolean;
  allowScheduledOutsideHours?: boolean;
  holidays?: IShopHoliday[];
  isOpen?: boolean;
  temporarilyClosed?: boolean;
  closureReason?: string;
  acceptingOrders?: boolean;
  deliveryAvailable?: boolean;
  pickupAvailable?: boolean;
  pickupSettings?: {
    enabled?: boolean;
    operatingHours?: { open?: string; close?: string };
    availableDays?: string[];
    prepTimeMins?: number;
    instructions?: string;
    maxCapacityPerSlot?: number;
  };
  discoveryVisible?: boolean;
  estimatedDeliveryMins?: number;
  minOrderPaise?: number;
  deliveryFeePaise?: number;
  freeDeliveryAbovePaise?: number;
  creditEnabled?: boolean;
  creditPolicyText?: string;
  creditMaxLimitPaise?: number;
  creditDefaultTenureDays?: number;
  creditRequireDocs?: boolean;
  acceptedPaymentModes?: string[];
  ratingAvg?: number;
  ratingCount?: number;
  approvalStatus?: string;
  accountStatus?: string;
  verificationStatus?: string;
  isFeatured?: boolean;
  weeklyOffDays?: string[];
  yearsInOperation?: number;
  gstRegistered?: boolean;
  fssaiNumber?: string;
  deliveryConfig?: {
    modes?: string[];
    baseFeePaise?: number;
    freeAbovePaise?: number;
    maxRadiusKm?: number;
  };
  distanceMeters?: number;
}

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const DAY_KEYS: Array<'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat'> = [
  'sun',
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
];

function parseHhMmToMins(hhmm?: string): number | null {
  if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function getIstClock(now = new Date()) {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return {
    dateStr: ist.toISOString().slice(0, 10),
    mmDd: ist.toISOString().slice(5, 10),
    dayKey: DAY_KEYS[ist.getUTCDay()],
    dayIndex: ist.getUTCDay(),
    minsNow: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
  };
}

function doesHolidayCoverDate(h: IShopHoliday, dateStr: string, mmDd: string): boolean {
  if (h.isActive === false) return false;
  if (dateStr >= h.startDate && dateStr <= h.endDate) return true;
  if (h.isRecurringAnnual) {
    const startMmDd = h.startDate.slice(5, 10);
    const endMmDd = h.endDate.slice(5, 10);
    if (startMmDd <= endMmDd) {
      return mmDd >= startMmDd && mmDd <= endMmDd;
    }
    return mmDd >= startMmDd || mmDd <= endMmDd;
  }
  return false;
}

export interface StoreOperatingEvaluation {
  openNow: boolean;
  isWeeklyOffToday: boolean;
  holidayClosedToday: boolean;
  specialHoursToday: boolean;
  opensAt: string | null;
  closesAt: string | null;
  nextOpeningTime: string | null;
  reopensAt: string | null;
  activeHoliday: { name: string; closureType: string; endDate: string; description?: string } | null;
}

export function evaluateStoreOperatingStatus(
  shop: PublicShopSource | Partial<IShop>,
  now = new Date()
): StoreOperatingEvaluation {
  const { dateStr, mmDd, dayIndex, minsNow } = getIstClock(now);
  const holidays = Array.isArray(shop.holidays) ? shop.holidays : [];
  const activeHolidayDoc = holidays.find((h) => doesHolidayCoverDate(h, dateStr, mmDd));

  if (activeHolidayDoc && activeHolidayDoc.closureType !== 'special_hours') {
    const endParts = activeHolidayDoc.endDate.split('-').map(Number);
    const reopenDt = new Date(Date.UTC(endParts[0], endParts[1] - 1, endParts[2] + 1));
    const reopensDateStr = reopenDt.toISOString().slice(0, 10);
    const defaultOpen = shop.operatingHours?.open || '07:00';
    return {
      openNow: false,
      isWeeklyOffToday: false,
      holidayClosedToday: true,
      specialHoursToday: false,
      opensAt: defaultOpen,
      closesAt: null,
      nextOpeningTime: `${reopensDateStr} ${defaultOpen}`,
      reopensAt: `${reopensDateStr} ${defaultOpen}`,
      activeHoliday: {
        name: activeHolidayDoc.name,
        closureType: activeHolidayDoc.closureType,
        endDate: activeHolidayDoc.endDate,
        description: activeHolidayDoc.description,
      },
    };
  }

  if (activeHolidayDoc && activeHolidayDoc.closureType === 'special_hours' && activeHolidayDoc.specialOpen && activeHolidayDoc.specialClose) {
    const openM = parseHhMmToMins(activeHolidayDoc.specialOpen) ?? 420;
    const closeM = parseHhMmToMins(activeHolidayDoc.specialClose) ?? 1320;
    const within =
      closeM >= openM
        ? minsNow >= openM && minsNow < closeM
        : shop.allowOvernightSchedule
          ? minsNow >= openM || minsNow < closeM
          : false;
    return {
      openNow: within && shop.isOpen !== false && !shop.temporarilyClosed,
      isWeeklyOffToday: false,
      holidayClosedToday: false,
      specialHoursToday: true,
      opensAt: activeHolidayDoc.specialOpen,
      closesAt: activeHolidayDoc.specialClose,
      nextOpeningTime: within ? null : `${dateStr} ${activeHolidayDoc.specialOpen}`,
      reopensAt: null,
      activeHoliday: {
        name: activeHolidayDoc.name,
        closureType: activeHolidayDoc.closureType,
        endDate: activeHolidayDoc.endDate,
        description: activeHolidayDoc.description,
      },
    };
  }

  const weekly = Array.isArray(shop.weeklySchedule) && shop.weeklySchedule.length > 0 ? shop.weeklySchedule : null;
  if (weekly) {
    const dayKey = DAY_KEYS[dayIndex];
    const todayCfg = weekly.find((d) => d.day === dayKey);

    const findNextDayOpening = (): string | null => {
      for (let offset = 1; offset <= 7; offset++) {
        const nextKey = DAY_KEYS[(dayIndex + offset) % 7];
        const nextCfg = weekly.find((d) => d.day === nextKey);
        if (nextCfg?.isOpen && nextCfg.sessions?.length > 0) {
          return `${nextKey.toUpperCase()} ${nextCfg.sessions[0].open}`;
        }
      }
      return null;
    };

    if (todayCfg && !todayCfg.isOpen) {
      return {
        openNow: false,
        isWeeklyOffToday: true,
        holidayClosedToday: false,
        specialHoursToday: false,
        opensAt: null,
        closesAt: null,
        nextOpeningTime: findNextDayOpening(),
        reopensAt: null,
        activeHoliday: null,
      };
    }

    if (todayCfg && todayCfg.isOpen && todayCfg.sessions.length > 0) {
      let currentSession: { open: string; close: string } | null = null;
      let upcomingSessionToday: { open: string; close: string } | null = null;

      for (const s of todayCfg.sessions) {
        const oM = parseHhMmToMins(s.open);
        const cM = parseHhMmToMins(s.close);
        if (oM === null || cM === null) continue;
        const active = cM >= oM ? minsNow >= oM && minsNow < cM : Boolean(shop.allowOvernightSchedule) && (minsNow >= oM || minsNow < cM);
        if (active) {
          currentSession = s;
          break;
        }
        if (oM > minsNow && !upcomingSessionToday) {
          upcomingSessionToday = s;
        }
      }

      return {
        openNow: Boolean(currentSession) && shop.isOpen !== false && !shop.temporarilyClosed,
        isWeeklyOffToday: false,
        holidayClosedToday: false,
        specialHoursToday: false,
        opensAt: currentSession?.open || upcomingSessionToday?.open || todayCfg.sessions[0].open,
        closesAt: currentSession?.close || todayCfg.sessions[todayCfg.sessions.length - 1].close,
        nextOpeningTime: currentSession
          ? null
          : upcomingSessionToday
            ? `Today ${upcomingSessionToday.open}`
            : findNextDayOpening(),
        reopensAt: null,
        activeHoliday: null,
      };
    }
  }

  // Fallback to default operatingHours
  const defOpen = shop.operatingHours?.open || '07:00';
  const defClose = shop.operatingHours?.close || '22:00';
  const oM = parseHhMmToMins(defOpen) ?? 420;
  const cM = parseHhMmToMins(defClose) ?? 1320;
  const within = cM >= oM ? minsNow >= oM && minsNow < cM : Boolean(shop.allowOvernightSchedule) && (minsNow >= oM || minsNow < cM);

  return {
    openNow: within && shop.isOpen !== false && !shop.temporarilyClosed,
    isWeeklyOffToday: false,
    holidayClosedToday: false,
    specialHoursToday: false,
    opensAt: defOpen,
    closesAt: defClose,
    nextOpeningTime: within ? null : defOpen,
    reopensAt: null,
    activeHoliday: null,
  };
}

export function computeDistanceKm(
  coords?: number[],
  customerLat?: number,
  customerLng?: number
): number | null {
  if (
    customerLat === undefined ||
    customerLng === undefined ||
    Number.isNaN(customerLat) ||
    Number.isNaN(customerLng) ||
    !Array.isArray(coords) ||
    coords.length < 2
  ) {
    return null;
  }
  const [lng2, lat2] = coords;
  if (typeof lat2 !== 'number' || typeof lng2 !== 'number') return null;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - customerLat);
  const dLng = toRad(lng2 - customerLng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(customerLat)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(1));
}

export interface ShopEligibilityEvaluation {
  isApprovedAndActive: boolean;
  isServiceableForPincode: boolean;
  availabilityStatus: ShopAvailabilityStatus;
  canSelect: boolean;
  canOrder: boolean;
  effectiveDeliveryFeePaise: number;
  effectiveMinOrderPaise: number;
  effectiveFreeDeliveryAbovePaise: number;
  effectiveEstimatedMins: number;
  pickupEnabled: boolean;
  schedule: StoreOperatingEvaluation;
  unavailableReason?: string;
}

export function normalizePincodeValue(pincode?: string | number | null): string {
  if (pincode === null || pincode === undefined) return '';
  return String(pincode).trim();
}

export function doesShopServePincode(shop: PublicShopSource | Partial<IShop>, pincode?: string | number): boolean {
  const cleanPin = normalizePincodeValue(pincode);
  if (!cleanPin) return true;
  const pinConfigs = Array.isArray(shop.serviceAreaConfigs) ? shop.serviceAreaConfigs : [];
  const pinCfg = pinConfigs.find((c) => normalizePincodeValue(c.pincode) === cleanPin);
  if (pinCfg) {
    return pinCfg.isActive !== false && pinCfg.deliveryAvailable !== false;
  }
  const pincodes = Array.isArray(shop.serviceablePincodes) ? shop.serviceablePincodes : [];
  return (
    pincodes.some((p) => normalizePincodeValue(p) === cleanPin) ||
    normalizePincodeValue(shop.pincode) === cleanPin
  );
}

export function buildEligibleShopFilter(params: {
  pincode?: string;
  openNow?: boolean;
  deliverable?: boolean;
  khataOnly?: boolean;
  minRating?: number;
  maxDeliveryFeePaise?: number;
  maxMinOrderPaise?: number;
} = {}): Record<string, unknown> {
  const andClauses: Record<string, unknown>[] = [
    { $or: [{ accountStatus: 'active' }, { accountStatus: { $exists: false } }] },
  ];

  const cleanPin = normalizePincodeValue(params.pincode);
  if (cleanPin) {
    const pinMatchValues: Array<string | number> = /^\d+$/.test(cleanPin)
      ? [cleanPin, Number(cleanPin)]
      : [cleanPin];
    andClauses.push({
      $or: [
        { serviceablePincodes: { $in: pinMatchValues } },
        { pincode: { $in: pinMatchValues } },
        {
          serviceAreaConfigs: {
            $elemMatch: {
              pincode: { $in: pinMatchValues },
              isActive: { $ne: false },
              deliveryAvailable: { $ne: false },
            },
          },
        },
      ],
    });
    andClauses.push({
      serviceAreaConfigs: {
        $not: {
          $elemMatch: {
            pincode: { $in: pinMatchValues },
            $or: [{ isActive: false }, { deliveryAvailable: false }],
          },
        },
      },
    });
  }

  const filter: Record<string, unknown> = {
    approvalStatus: 'approved',
    discoveryVisible: { $ne: false },
    verificationStatus: { $ne: 'rejected' },
    $and: andClauses,
  };

  if (params.openNow) {
    filter.isOpen = { $ne: false };
    filter.temporarilyClosed = { $ne: true };
    filter.acceptingOrders = { $ne: false };
  }
  if (params.deliverable) {
    filter.deliveryAvailable = { $ne: false };
    filter.temporarilyClosed = { $ne: true };
    filter.isOpen = { $ne: false };
  }
  if (params.khataOnly) {
    filter.creditEnabled = true;
  }
  if (params.minRating && !Number.isNaN(params.minRating) && params.minRating > 0) {
    filter.ratingAvg = { $gte: params.minRating };
  }
  if (params.maxDeliveryFeePaise !== undefined && !Number.isNaN(params.maxDeliveryFeePaise)) {
    filter.deliveryFeePaise = { $lte: params.maxDeliveryFeePaise };
  }
  if (params.maxMinOrderPaise !== undefined && !Number.isNaN(params.maxMinOrderPaise)) {
    filter.minOrderPaise = { $lte: params.maxMinOrderPaise };
  }
  return filter;
}

export function evaluateShopEligibility(
  shop: PublicShopSource | Partial<IShop>,
  pincode?: string
): ShopEligibilityEvaluation {
  const cleanPin = normalizePincodeValue(pincode);
  const isApproved = shop.approvalStatus === 'approved';
  const isActive = (shop.accountStatus || 'active') === 'active';
  const isVerified = shop.verificationStatus !== 'rejected';
  const isDiscoverable = shop.discoveryVisible !== false;
  const isApprovedAndActive = isApproved && isActive && isVerified && isDiscoverable;

  const pinConfigs = Array.isArray(shop.serviceAreaConfigs) ? shop.serviceAreaConfigs : [];
  const pinCfg = cleanPin ? pinConfigs.find((c) => normalizePincodeValue(c.pincode) === cleanPin) : undefined;
  const isServiceableForPincode = doesShopServePincode(shop, cleanPin || undefined);

  const effectiveDeliveryFeePaise = pinCfg?.deliveryChargePaise ?? shop.deliveryFeePaise ?? 0;
  const effectiveMinOrderPaise = pinCfg?.minOrderPaise ?? shop.minOrderPaise ?? 0;
  const effectiveFreeDeliveryAbovePaise = pinCfg?.freeDeliveryAbovePaise ?? shop.freeDeliveryAbovePaise ?? 49900;
  const effectiveEstimatedMins = pinCfg?.estimatedDeliveryMins ?? shop.estimatedDeliveryMins ?? 25;
  const pickupEnabled = shop.pickupAvailable !== false && shop.pickupSettings?.enabled !== false;

  const schedule = evaluateStoreOperatingStatus(shop);

  let availabilityStatus: ShopAvailabilityStatus = 'open';
  let unavailableReason: string | undefined;

  if (!isApproved || !isActive || !isVerified || !isDiscoverable) {
    availabilityStatus = 'unavailable';
    unavailableReason = !isApproved
      ? 'Store approval pending or revoked'
      : !isActive
        ? 'Store account is suspended or inactive'
        : 'Store is currently not visible for discovery';
  } else if (pincode && !isServiceableForPincode) {
    availabilityStatus = 'out_of_range';
    unavailableReason = `Store does not deliver to pincode ${pincode}`;
  } else if (schedule.holidayClosedToday) {
    availabilityStatus = 'temporarily_closed';
    unavailableReason = `Closed for holiday (${schedule.activeHoliday?.name || 'Holiday'})${
      schedule.reopensAt ? ` • Reopens ${schedule.reopensAt}` : ''
    }`;
  } else if (schedule.isWeeklyOffToday) {
    availabilityStatus = 'temporarily_closed';
    unavailableReason = `Closed today per weekly schedule${
      schedule.nextOpeningTime ? ` • Next opening: ${schedule.nextOpeningTime}` : ''
    }`;
  } else if (shop.temporarilyClosed || shop.isOpen === false) {
    availabilityStatus = 'temporarily_closed';
    unavailableReason = shop.closureReason || 'Store is temporarily closed';
  } else if (shop.acceptingOrders === false || (shop.deliveryAvailable === false && !pickupEnabled)) {
    availabilityStatus = 'not_accepting_orders';
    unavailableReason = 'Store is currently not accepting new online orders';
  }

  const canOrder = availabilityStatus === 'open';
  return {
    isApprovedAndActive,
    isServiceableForPincode,
    availabilityStatus,
    canSelect: canOrder,
    canOrder,
    effectiveDeliveryFeePaise,
    effectiveMinOrderPaise,
    effectiveFreeDeliveryAbovePaise,
    effectiveEstimatedMins,
    pickupEnabled,
    schedule,
    unavailableReason,
  };
}

export async function getEligibleProductCountsByShop(shopIds: Types.ObjectId[]): Promise<Map<string, number>> {
  if (shopIds.length === 0) return new Map();
  const inactiveMasterIds = await MasterProduct.distinct('_id', {
    $or: [
      { isActive: false },
      { status: { $in: ['rejected', 'inactive', 'discontinued', 'draft', 'pending_approval', 'suspended', 'archived'] } },
    ],
  });
  const prodFilter = buildCustomerVisibleProductFilter({
    sellerType: 'shop',
    sellerIds: shopIds,
    inactiveMasterIds,
  });
  const prods = await Product.find(prodFilter)
    .select('_id sellerId variants')
    .lean();

  if (prods.length === 0) return new Map();
  const invRows = await Inventory.find({
    sellerType: 'shop',
    sellerId: { $in: shopIds },
    productId: { $in: prods.map((p) => p._id) },
    availableStock: { $gt: 0 },
  })
    .select('sellerId productId availableStock')
    .lean();

  const stockMap = new Map(invRows.map((i) => [`${i.sellerId}:${i.productId}`, Number(i.availableStock || 0)]));
  const counts = new Map<string, number>();
  for (const p of prods) {
    const sid = String(p.sellerId);
    const stock = stockMap.get(`${sid}:${p._id}`) ?? 0;
    if (hasPurchasableVariantAndStock(p, stock)) {
      counts.set(sid, (counts.get(sid) || 0) + 1);
    }
  }
  return counts;
}

export function sanitizePublicShop(
  shop: PublicShopSource,
  opts: {
    pincode?: string;
    lat?: number;
    lng?: number;
    eligibleProductCount?: number;
  } = {}
) {
  const evalRes = evaluateShopEligibility(shop, opts.pincode);
  const coords = (shop.location as { coordinates?: number[] } | undefined)?.coordinates;
  const distanceKm =
    typeof shop.distanceMeters === 'number'
      ? Number((shop.distanceMeters / 1000).toFixed(1))
      : computeDistanceKm(coords, opts.lat, opts.lng);

  return {
    _id: String(shop._id),
    name: shop.displayName || shop.name,
    legalName: shop.name,
    displayName: shop.displayName || shop.name,
    ownerDisplayName: shop.ownerDisplayName || '',
    businessName: shop.businessName || shop.name,
    slug: shop.slug,
    shopType: shop.shopType || 'Kirana / General Store',
    description: shop.description || '',
    shopPhotoUrl: shop.shopPhotoUrl || '',
    bannerImage: shop.bannerImage || '',
    galleryPhotos: shop.galleryPhotos || [],
    address: shop.address,
    shopNumber: shop.shopNumber || '',
    buildingName: shop.buildingName || '',
    street: shop.street || '',
    landmark: shop.landmark || '',
    areaName: shop.areaName || '',
    city: shop.city,
    state: shop.state,
    pincode: shop.pincode,
    serviceablePincodes: shop.serviceablePincodes || [],
    mobile: shop.showPublicContact ? shop.mobile : undefined,
    operatingHours: shop.operatingHours || { open: '07:00', close: '22:00' },
    weeklySchedule: shop.weeklySchedule || [],
    openNow: evalRes.schedule.openNow,
    opensAt: evalRes.schedule.opensAt,
    closesAt: evalRes.schedule.closesAt,
    nextOpeningTime: evalRes.schedule.nextOpeningTime,
    reopensAt: evalRes.schedule.reopensAt,
    activeHoliday: evalRes.schedule.activeHoliday,
    isOpen: shop.isOpen !== false && !shop.temporarilyClosed && !evalRes.schedule.holidayClosedToday && !evalRes.schedule.isWeeklyOffToday,
    temporarilyClosed: Boolean(shop.temporarilyClosed || evalRes.schedule.holidayClosedToday || evalRes.schedule.isWeeklyOffToday),
    closureReason: shop.closureReason || evalRes.schedule.activeHoliday?.name || '',
    acceptingOrders: shop.acceptingOrders !== false,
    deliveryAvailable: shop.deliveryAvailable !== false,
    pickupAvailable: evalRes.pickupEnabled,
    pickupSettings: shop.pickupSettings || null,
    estimatedDeliveryMins: evalRes.effectiveEstimatedMins,
    minOrderPaise: evalRes.effectiveMinOrderPaise,
    deliveryFeePaise: evalRes.effectiveDeliveryFeePaise,
    freeDeliveryAbovePaise: evalRes.effectiveFreeDeliveryAbovePaise,
    creditEnabled: Boolean(shop.creditEnabled),
    creditPolicyText: shop.creditPolicyText || undefined,
    creditMaxLimitPaise: shop.creditMaxLimitPaise ?? undefined,
    creditDefaultTenureDays: shop.creditDefaultTenureDays ?? undefined,
    creditRequireDocs: Boolean(shop.creditRequireDocs),
    acceptedPaymentModes: shop.acceptedPaymentModes || [],
    ratingAvg: Number(shop.ratingCount ?? 0) > 0 ? Number(shop.ratingAvg ?? 0) : 0,
    ratingCount: Number(shop.ratingCount ?? 0),
    approvalStatus: shop.approvalStatus || 'approved',
    verificationStatus: shop.verificationStatus || 'pending',
    weeklyOffDays: shop.weeklyOffDays || [],
    yearsInOperation: shop.yearsInOperation,
    gstRegistered: Boolean(shop.gstRegistered),
    fssaiNumber: shop.fssaiNumber || undefined,
    deliveryConfig: shop.deliveryConfig
      ? {
          modes: shop.deliveryConfig.modes || [],
          baseFeePaise: shop.deliveryConfig.baseFeePaise,
          freeAbovePaise: shop.deliveryConfig.freeAbovePaise,
          maxRadiusKm: shop.deliveryConfig.maxRadiusKm,
        }
      : null,
    serviceAreas: (Array.isArray(shop.serviceAreaConfigs) ? shop.serviceAreaConfigs : [])
      .filter((a) => a.isActive !== false && a.deliveryAvailable !== false)
      .map((a) => ({
        pincode: a.pincode,
        locality: a.locality || '',
        estimatedDeliveryMins: a.estimatedDeliveryMins,
        minOrderPaise: a.minOrderPaise,
        deliveryChargePaise: a.deliveryChargePaise,
        freeDeliveryAbovePaise: a.freeDeliveryAbovePaise,
      })),
    isFeatured: Boolean(shop.isFeatured),
    distanceKm,
    eligibleProductCount: opts.eligibleProductCount ?? 0,
    availabilityStatus: evalRes.availabilityStatus,
    canSelect: evalRes.canSelect,
    canOrder: evalRes.canOrder,
    unavailableReason: evalRes.unavailableReason,
  };
}

export async function findShopByIdOrSlug(idOrSlug: string) {
  const isId = Types.ObjectId.isValid(idOrSlug);
  return Shop.findOne(isId ? { _id: idOrSlug } : { slug: idOrSlug.toLowerCase() }).lean();
}
