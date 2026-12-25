import { Types } from 'mongoose';
import { IShop, Shop } from '../models/Business.js';
import { Inventory, Product } from '../models/Catalog.js';

export type ShopAvailabilityStatus =
  | 'open'
  | 'temporarily_closed'
  | 'not_accepting_orders'
  | 'out_of_range'
  | 'unavailable';

export interface PublicShopSource {
  _id?: unknown;
  name?: string;
  businessName?: string;
  slug?: string;
  shopType?: string;
  description?: string;
  shopPhotoUrl?: string;
  bannerImage?: string;
  address?: string;
  areaName?: string;
  city?: string;
  state?: string;
  pincode?: string;
  mobile?: string;
  showPublicContact?: boolean;
  serviceablePincodes?: string[];
  serviceAreaConfigs?: Array<{
    pincode: string;
    deliveryAvailable?: boolean;
    minOrderPaise?: number;
    deliveryChargePaise?: number;
    isActive?: boolean;
  }>;
  location?: { type?: string; coordinates?: number[] };
  operatingHours?: { open?: string; close?: string };
  isOpen?: boolean;
  temporarilyClosed?: boolean;
  closureReason?: string;
  acceptingOrders?: boolean;
  deliveryAvailable?: boolean;
  pickupAvailable?: boolean;
  discoveryVisible?: boolean;
  estimatedDeliveryMins?: number;
  minOrderPaise?: number;
  deliveryFeePaise?: number;
  freeDeliveryAbovePaise?: number;
  creditEnabled?: boolean;
  acceptedPaymentModes?: string[];
  ratingAvg?: number;
  ratingCount?: number;
  approvalStatus?: string;
  accountStatus?: string;
  verificationStatus?: string;
  isFeatured?: boolean;
  distanceMeters?: number;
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
  unavailableReason?: string;
}

export function evaluateShopEligibility(
  shop: PublicShopSource | Partial<IShop>,
  pincode?: string
): ShopEligibilityEvaluation {
  const isApproved = shop.approvalStatus === 'approved';
  const isActive = (shop.accountStatus || 'active') === 'active';
  const isVerified = shop.verificationStatus !== 'rejected';
  const isDiscoverable = shop.discoveryVisible !== false;
  const isApprovedAndActive = isApproved && isActive && isVerified && isDiscoverable;

  const pinConfigs = Array.isArray(shop.serviceAreaConfigs) ? shop.serviceAreaConfigs : [];
  const pinCfg = pincode ? pinConfigs.find((c) => c.pincode === pincode) : undefined;
  const pincodes = Array.isArray(shop.serviceablePincodes) ? shop.serviceablePincodes : [];
  const isServiceableForPincode =
    !pincode || (pincodes.includes(pincode) && (!pinCfg || (pinCfg.isActive !== false && pinCfg.deliveryAvailable !== false)));

  const effectiveDeliveryFeePaise = pinCfg?.deliveryChargePaise ?? shop.deliveryFeePaise ?? 0;
  const effectiveMinOrderPaise = pinCfg?.minOrderPaise ?? shop.minOrderPaise ?? 0;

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
  } else if (shop.temporarilyClosed || shop.isOpen === false) {
    availabilityStatus = 'temporarily_closed';
    unavailableReason = shop.closureReason || 'Store is temporarily closed';
  } else if (shop.acceptingOrders === false || (!shop.deliveryAvailable && !shop.pickupAvailable)) {
    availabilityStatus = 'not_accepting_orders';
    unavailableReason = 'Store is currently not accepting new orders';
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
    unavailableReason,
  };
}

export async function getEligibleProductCountsByShop(shopIds: Types.ObjectId[]): Promise<Map<string, number>> {
  if (shopIds.length === 0) return new Map();
  const prods = await Product.find({
    sellerType: 'shop',
    sellerId: { $in: shopIds },
    isActive: true,
    moderationStatus: 'approved',
    approvalStatus: { $nin: ['rejected', 'draft'] },
  })
    .select('_id sellerId')
    .lean();

  if (prods.length === 0) return new Map();
  const invRows = await Inventory.find({
    sellerType: 'shop',
    sellerId: { $in: shopIds },
    productId: { $in: prods.map((p) => p._id) },
    availableStock: { $gt: 0 },
  })
    .select('sellerId productId')
    .lean();

  const inStockSet = new Set(invRows.map((i) => `${i.sellerId}:${i.productId}`));
  const counts = new Map<string, number>();
  for (const p of prods) {
    const sid = String(p.sellerId);
    if (inStockSet.has(`${sid}:${p._id}`)) {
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
    name: shop.name,
    businessName: shop.businessName || shop.name,
    slug: shop.slug,
    shopType: shop.shopType || 'Kirana / General Store',
    description: shop.description || '',
    shopPhotoUrl: shop.shopPhotoUrl || '',
    bannerImage: shop.bannerImage || '',
    address: shop.address,
    areaName: shop.areaName || '',
    city: shop.city,
    state: shop.state,
    pincode: shop.pincode,
    serviceablePincodes: shop.serviceablePincodes || [],
    mobile: shop.showPublicContact ? shop.mobile : undefined,
    operatingHours: shop.operatingHours || { open: '07:00', close: '22:00' },
    isOpen: shop.isOpen !== false && !shop.temporarilyClosed,
    temporarilyClosed: Boolean(shop.temporarilyClosed),
    closureReason: shop.closureReason || '',
    acceptingOrders: shop.acceptingOrders !== false,
    deliveryAvailable: shop.deliveryAvailable !== false,
    pickupAvailable: shop.pickupAvailable !== false,
    estimatedDeliveryMins: shop.estimatedDeliveryMins ?? 25,
    minOrderPaise: evalRes.effectiveMinOrderPaise,
    deliveryFeePaise: evalRes.effectiveDeliveryFeePaise,
    freeDeliveryAbovePaise: shop.freeDeliveryAbovePaise ?? 49900,
    creditEnabled: Boolean(shop.creditEnabled),
    acceptedPaymentModes: shop.acceptedPaymentModes || [],
    ratingAvg: Number(shop.ratingAvg ?? 0),
    ratingCount: Number(shop.ratingCount ?? 0),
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
