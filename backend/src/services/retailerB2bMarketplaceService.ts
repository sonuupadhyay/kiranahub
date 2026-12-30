import { Types } from 'mongoose';
import { withTransactionOrFallback } from '../config/db.js';
import { B2BCategoryOffer, B2BFlashSale, B2BFlashSaleProduct, B2BProductPromotion, BulkDiscountRule, RetailerSpecificOffer } from '../models/B2BPromotions.js';
import { IShop, Shop, Wholesaler, WholesalerWarehouse } from '../models/Business.js';
import { Category, ContractPrice, Inventory, IProduct, Product, QuantityPriceSlab } from '../models/Catalog.js';
import { CreditRequest, SupplierCreditRepayment } from '../models/CreditManagement.js';
import { Payment, SupplierCreditAccount, SupplierCreditTransaction } from '../models/Finance.js';
import { B2BDispute, B2BReturn, Cart, Delivery, Order, PurchaseOrder } from '../models/Orders.js';
import {
  RetailerB2BPurchaseReceipt,
  RetailerMarketplaceSettings,
} from '../models/RetailerErp.js';
import { Address } from '../models/User.js';
import { RetailerRelationship, WholesaleInvoice } from '../models/WholesalerErp.js';
import { releaseInventoryAtomic, reserveInventoryAtomic } from '../modules/orders/b2c.routes.js';
import {
  evaluateB2BCartPromotions,
  releaseB2BPromoStockAtomic,
  reserveB2BPromoStockAtomic,
} from './b2bPromotionEngine.js';
import { calculateOrderCommission, linkOrderToCommissionRecord } from './commissions.js';
import { DomainEventType, publishDomainEvent } from './events.js';
import { notificationService } from './notifications.js';
import { assertRetailerEligibleForWholesaler, recordRetailerActivity } from './retailerCrmService.js';
import { receiveB2BOrderIntoRetailerInventory } from './retailerInventoryService.js';
import {
  creditSupplierCreditAtomic,
  debitSupplierCreditAtomic,
  recordCreditAudit,
  releaseSupplierCreditReservationAtomic,
  reserveSupplierCreditAtomic,
} from './supplierCreditService.js';
import { resolveAuthoritativeWholesaleQuote } from './wholesalePricingEngine.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { calculateGstPaise } from '../utils/money.js';

export type MarketplaceDatePreset = 'today' | 'last_7_days' | 'last_30_days' | 'this_month' | 'previous_month' | 'custom';

export function resolveDateWindow(preset?: string, startDate?: string, endDate?: string): { from: Date; to: Date; preset: MarketplaceDatePreset } {
  const now = new Date();
  const istOffsetMs = 5.5 * 3600000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const y = istNow.getUTCFullYear();
  const m = istNow.getUTCMonth();
  const d = istNow.getUTCDate();
  const startOfDay = (yr: number, mo: number, dy: number) => new Date(Date.UTC(yr, mo, dy) - istOffsetMs);
  const endOfDay = (yr: number, mo: number, dy: number) => new Date(Date.UTC(yr, mo, dy, 23, 59, 59, 999) - istOffsetMs);

  switch (preset) {
    case 'today':
      return { preset: 'today', from: startOfDay(y, m, d), to: now };
    case 'last_7_days':
      return { preset: 'last_7_days', from: new Date(startOfDay(y, m, d).getTime() - 6 * 86400000), to: now };
    case 'this_month':
      return { preset: 'this_month', from: startOfDay(y, m, 1), to: now };
    case 'previous_month': {
      const prevStart = startOfDay(m === 0 ? y - 1 : y, m === 0 ? 11 : m - 1, 1);
      const prevEnd = new Date(startOfDay(y, m, 1).getTime() - 1);
      return { preset: 'previous_month', from: prevStart, to: prevEnd };
    }
    case 'custom': {
      const parsedFrom = startDate ? new Date(startDate) : new Date(now.getTime() - 30 * 86400000);
      const parsedTo = endDate ? endOfDay(new Date(endDate).getUTCFullYear(), new Date(endDate).getUTCMonth(), new Date(endDate).getUTCDate()) : now;
      return {
        preset: 'custom',
        from: Number.isNaN(parsedFrom.getTime()) ? new Date(now.getTime() - 30 * 86400000) : parsedFrom,
        to: Number.isNaN(parsedTo.getTime()) ? now : parsedTo,
      };
    }
    case 'last_30_days':
    default:
      return { preset: 'last_30_days', from: new Date(startOfDay(y, m, d).getTime() - 29 * 86400000), to: now };
  }
}

export function haversineKm(lat1?: number, lng1?: number, lat2?: number, lng2?: number): number | null {
  if (
    typeof lat1 !== 'number' || typeof lng1 !== 'number' ||
    typeof lat2 !== 'number' || typeof lng2 !== 'number' ||
    (lat1 === 0 && lng1 === 0) || (lat2 === 0 && lng2 === 0)
  ) {
    return null;
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function getShopLatLng(shop: Pick<IShop, 'location'>): { lat?: number; lng?: number } {
  const coords = shop.location?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return {};
  const [lng, lat] = coords;
  if (typeof lat !== 'number' || typeof lng !== 'number' || (lat === 0 && lng === 0)) return {};
  return { lat, lng };
}

export function checkWholesalerServiceabilityForPincode(
  wholesaler: {
    deliveryAvailable?: boolean;
    temporarilyClosed?: boolean;
    acceptingOrders?: boolean;
    pincode?: string;
    serviceablePincodes?: string[];
    serviceAreaConfigs?: Array<{
      pincode: string;
      deliveryAvailable: boolean;
      warehouseId?: Types.ObjectId;
      estimatedDeliveryHours?: number;
      minOrderPaise?: number;
      deliveryChargePaise?: number;
      isActive: boolean;
    }>;
    minOrderPaise?: number;
    deliveryChargePaise?: number;
    dispatchTimeHours?: number;
  },
  warehouses: Array<{ _id: Types.ObjectId; serviceablePincodes?: string[]; pincode?: string; isActive?: boolean; lat?: number; lng?: number }>,
  targetPincode: string
) {
  const pin = String(targetPincode || '').trim();
  const cfg = (wholesaler.serviceAreaConfigs || []).find((c) => c.pincode === pin && c.isActive !== false);
  const inPinList = (wholesaler.serviceablePincodes || []).includes(pin);
  const whMatches = warehouses.some((wh) => wh.isActive !== false && ((wh.serviceablePincodes || []).includes(pin) || wh.pincode === pin));

  const serviceable =
    wholesaler.deliveryAvailable !== false &&
    wholesaler.temporarilyClosed !== true &&
    wholesaler.acceptingOrders !== false &&
    (cfg ? cfg.deliveryAvailable !== false : inPinList || whMatches);

  return {
    serviceable,
    estimatedDeliveryHours: cfg?.estimatedDeliveryHours ?? wholesaler.dispatchTimeHours ?? 24,
    minOrderPaise: cfg?.minOrderPaise ?? wholesaler.minOrderPaise ?? 0,
    deliveryChargePaise: cfg?.deliveryChargePaise ?? wholesaler.deliveryChargePaise ?? 0,
    assignedWarehouseId: cfg?.warehouseId ? String(cfg.warehouseId) : warehouses.find((wh) => wh.isActive !== false)?._id ? String(warehouses.find((wh) => wh.isActive !== false)!._id) : undefined,
  };
}

export async function emitB2bMarketplaceEvent(params: {
  eventType: DomainEventType;
  shop: Pick<IShop, '_id' | 'ownerId'>;
  wholesalerOwnerId?: Types.ObjectId | string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}) {
  const targets = [String(params.shop.ownerId)];
  if (params.wholesalerOwnerId) targets.push(String(params.wholesalerOwnerId));
  await publishDomainEvent({
    eventType: params.eventType,
    aggregateType: params.aggregateType,
    aggregateId: params.aggregateId,
    targetUserIds: Array.from(new Set(targets)),
    targetRoles: ['super_admin', 'operations_manager'],
    payload: {
      shopId: String(params.shop._id),
      ...params.payload,
    },
  }).catch(() => {});
}

export async function getOrCreateMarketplaceSettings(shopId: Types.ObjectId | string) {
  return RetailerMarketplaceSettings.findOneAndUpdate(
    { shopId },
    { $setOnInsert: { shopId } },
    { upsert: true, new: true }
  );
}

export async function listMarketplaceWholesalers(params: {
  shop: IShop;
  q?: string;
  pincode?: string;
  city?: string;
  district?: string;
  state?: string;
  category?: string;
  onlyServiceable?: boolean;
  creditEnabledOnly?: boolean;
  maxDistanceKm?: number;
  sort?: string;
}) {
  const targetPin = (params.pincode || params.shop.pincode || '').trim();
  const filter: Record<string, unknown> = {
    approvalStatus: 'approved',
    accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
    discoveryVisible: { $ne: false },
  };
  if (params.city?.trim()) filter.city = new RegExp(params.city.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  if (params.district?.trim()) filter.district = new RegExp(params.district.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  if (params.state?.trim()) filter.state = new RegExp(params.state.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  if (params.category?.trim()) {
    const catRx = new RegExp(params.category.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ category: catRx }, { wholesaleCategories: catRx }];
  }
  if (params.creditEnabledOnly) filter.supplierCreditEnabled = true;

  if (params.q?.trim()) {
    const rx = new RegExp(params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const matchingProductWholesalers = await Product.distinct('sellerId', {
      sellerType: 'wholesaler',
      isActive: true,
      $or: [{ name: rx }, { brand: rx }, { sku: rx }],
    });
    const matchingWarehouses = await WholesalerWarehouse.distinct('wholesalerId', {
      isActive: true,
      $or: [{ name: rx }, { city: rx }, { pincode: rx }, { address: rx }],
    });
    filter.$and = [
      {
        $or: [
          { companyName: rx },
          { businessName: rx },
          { category: rx },
          { city: rx },
          { district: rx },
          { state: rx },
          { pincode: rx },
          { wholesaleCategories: rx },
          { productsSupplied: rx },
          { brandsDistributed: rx },
          { _id: { $in: [...matchingProductWholesalers, ...matchingWarehouses] } },
        ],
      },
    ];
  }

  const wholesalers = await Wholesaler.find(filter)
    .select('-bankDetails.accountNumberEncrypted -documents -approvalHistory -statusHistory')
    .sort({ isFeatured: -1, ratingAvg: -1 })
    .lean();

  const wsIds = wholesalers.map((w) => w._id);
  const [warehouses, prodAgg, slabAgg, creditAccounts, relationships, pastOrderStats] = await Promise.all([
    WholesalerWarehouse.find({ wholesalerId: { $in: wsIds }, isActive: true }).lean(),
    Product.aggregate([
      { $match: { sellerType: 'wholesaler', sellerId: { $in: wsIds }, isActive: true } },
      { $group: { _id: '$sellerId', count: { $sum: 1 } } },
    ]),
    QuantityPriceSlab.aggregate([
      { $match: { wholesalerId: { $in: wsIds } } },
      { $group: { _id: '$wholesalerId', count: { $sum: 1 } } },
    ]),
    SupplierCreditAccount.find({ wholesalerId: { $in: wsIds }, buyerId: params.shop.ownerId }).lean(),
    RetailerRelationship.find({ wholesalerId: { $in: wsIds }, buyerId: params.shop.ownerId }).lean(),
    Order.aggregate([
      { $match: { orderType: 'b2b', buyerId: params.shop.ownerId, sellerId: { $in: wsIds } } },
      { $group: { _id: '$sellerId', orderCount: { $sum: 1 }, totalSpentPaise: { $sum: '$totalPaise' } } },
    ]),
  ]);

  const prodCountMap = new Map(prodAgg.map((r: { _id: Types.ObjectId; count: number }) => [String(r._id), r.count]));
  const slabCountMap = new Map(slabAgg.map((r: { _id: Types.ObjectId; count: number }) => [String(r._id), r.count]));
  const creditMap = new Map(creditAccounts.map((c) => [String(c.wholesalerId), c]));
  const relMap = new Map(relationships.map((r) => [String(r.wholesalerId), r]));
  const poMap = new Map(pastOrderStats.map((p: { _id: Types.ObjectId; orderCount: number; totalSpentPaise: number }) => [String(p._id), p]));

  const shopCoords = getShopLatLng(params.shop);

  let enriched = wholesalers.map((w) => {
    const wsWarehouses = warehouses.filter((wh) => String(wh.wholesalerId) === String(w._id));
    const primaryWh = wsWarehouses.find((wh) => wh.isPrimary) || wsWarehouses[0];
    const svc = checkWholesalerServiceabilityForPincode(w, wsWarehouses, targetPin);

    // Distance only computed cleanly when both shop coordinates & warehouse lat/lng exist
    let nearestDistanceKm: number | null = null;
    for (const wh of wsWarehouses) {
      const dist = haversineKm(shopCoords.lat, shopCoords.lng, wh.lat, wh.lng);
      if (dist !== null && (nearestDistanceKm === null || dist < nearestDistanceKm)) {
        nearestDistanceKm = dist;
      }
    }

    const credit = creditMap.get(String(w._id)) || null;
    const rel = relMap.get(String(w._id)) || null;
    const poStat = poMap.get(String(w._id));

    return {
      ...w,
      gstinVerified: Boolean(w.gstin),
      productCount: prodCountMap.get(String(w._id)) || 0,
      slabCount: slabCountMap.get(String(w._id)) || 0,
      warehouses: wsWarehouses,
      primaryWarehouse: primaryWh || null,
      targetPincode: targetPin,
      servesTargetPincode: svc.serviceable,
      effectiveMinOrderPaise: svc.minOrderPaise,
      effectiveDeliveryChargePaise: svc.deliveryChargePaise,
      estimatedDispatchHours: svc.estimatedDeliveryHours,
      distanceKm: nearestDistanceKm,
      supplierCreditAccount: credit,
      retailerRelationshipStatus: rel?.status || null,
      pastOrdersCount: poStat?.orderCount || 0,
      pastSpendPaise: poStat?.totalSpentPaise || 0,
    };
  });

  if (params.onlyServiceable) {
    enriched = enriched.filter((w) => w.servesTargetPincode);
  }
  if (typeof params.maxDistanceKm === 'number' && params.maxDistanceKm > 0) {
    enriched = enriched.filter((w) => w.distanceKm === null || w.distanceKm <= params.maxDistanceKm!);
  }

  switch (params.sort) {
    case 'nearest':
      enriched.sort((a, b) => (a.distanceKm ?? 99999) - (b.distanceKm ?? 99999));
      break;
    case 'rating':
      enriched.sort((a, b) => (b.ratingAvg || 0) - (a.ratingAvg || 0));
      break;
    case 'lowest_min_order':
      enriched.sort((a, b) => (a.effectiveMinOrderPaise || 0) - (b.effectiveMinOrderPaise || 0));
      break;
    case 'fastest_dispatch':
      enriched.sort((a, b) => (a.estimatedDispatchHours || 24) - (b.estimatedDispatchHours || 24));
      break;
    case 'most_products':
      enriched.sort((a, b) => b.productCount - a.productCount);
      break;
    default:
      enriched.sort((a, b) => Number(b.servesTargetPincode) - Number(a.servesTargetPincode) || (b.ratingAvg || 0) - (a.ratingAvg || 0));
      break;
  }

  return enriched;
}

export async function getWholesalerFullProfile(shop: IShop, wholesalerId: string) {
  if (!Types.ObjectId.isValid(wholesalerId)) throw new AppError(400, 'Invalid wholesaler ID', 'INVALID_ID');
  const wholesaler = await Wholesaler.findOne({ _id: wholesalerId, approvalStatus: 'approved' })
    .select('-bankDetails.accountNumberEncrypted -documents -approvalHistory -statusHistory')
    .lean();
  if (!wholesaler) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');

  const [warehouses, products, slabs, creditAcct, rel, activeBulkRules, activeCategoryOffers, pastOrders] = await Promise.all([
    WholesalerWarehouse.find({ wholesalerId: wholesaler._id, isActive: true }).lean(),
    Product.find({ sellerType: 'wholesaler', sellerId: wholesaler._id, isActive: true })
      .populate('categoryId', 'name slug')
      .lean(),
    QuantityPriceSlab.find({ wholesalerId: wholesaler._id }).sort({ minQty: 1 }).lean(),
    SupplierCreditAccount.findOne({ wholesalerId: wholesaler._id, buyerId: shop.ownerId }).lean(),
    RetailerRelationship.findOne({ wholesalerId: wholesaler._id, buyerId: shop.ownerId }).lean(),
    BulkDiscountRule.find({ wholesalerId: wholesaler._id, isActive: true }).lean(),
    B2BCategoryOffer.find({ wholesalerId: wholesaler._id, isActive: true }).lean(),
    Order.find({ orderType: 'b2b', buyerId: shop.ownerId, sellerId: wholesaler._id })
      .sort({ createdAt: -1 })
      .limit(10)
      .select('orderNumber status totalPaise createdAt paymentStatus')
      .lean(),
  ]);

  const pIds = products.map((p) => p._id);
  const [inventories, contracts] = await Promise.all([
    Inventory.find({ sellerId: wholesaler._id, productId: { $in: pIds } }).lean(),
    ContractPrice.find({ wholesalerId: wholesaler._id, buyerId: shop.ownerId, isActive: true }).lean(),
  ]);
  const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
  const contractMap = new Map(contracts.map((c) => [String(c.productId), c]));
  const svc = checkWholesalerServiceabilityForPincode(wholesaler, warehouses, shop.pincode);

  return {
    wholesaler: {
      ...wholesaler,
      servesTargetPincode: svc.serviceable,
      effectiveMinOrderPaise: svc.minOrderPaise,
      effectiveDeliveryChargePaise: svc.deliveryChargePaise,
      estimatedDispatchHours: svc.estimatedDeliveryHours,
    },
    warehouses,
    supplierCreditAccount: creditAcct,
    retailerRelationship: rel,
    activeBulkRules,
    activeCategoryOffers,
    pastOrders,
    products: products.map((p) => ({
      ...p,
      availableStock: invMap.get(String(p._id))?.availableStock ?? 0,
      slabs: slabs.filter((s) => String(s.productId) === String(p._id)),
      contractPricePaise: contractMap.get(String(p._id))?.contractPricePaise ?? null,
    })),
  };
}

export async function listWholesaleCatalogue(params: {
  shop: IShop;
  wholesalerId?: string;
  categoryId?: string;
  brand?: string;
  q?: string;
  onlyServiceable?: boolean;
  inStockOnly?: boolean;
  creditEligibleOnly?: boolean;
  minMoq?: number;
  maxMoq?: number;
  minPricePaise?: number;
  maxPricePaise?: number;
  sort?: string;
  page?: number;
  limit?: number;
}) {
  const wsList = await listMarketplaceWholesalers({
    shop: params.shop,
    onlyServiceable: params.onlyServiceable,
    creditEnabledOnly: params.creditEligibleOnly,
  });
  const allowedWsIds = params.wholesalerId && Types.ObjectId.isValid(params.wholesalerId)
    ? wsList.filter((w) => String(w._id) === params.wholesalerId).map((w) => w._id)
    : wsList.map((w) => w._id);

  if (allowedWsIds.length === 0) {
    return { items: [], total: 0, categories: [] };
  }

  const pFilter: Record<string, unknown> = {
    sellerType: 'wholesaler',
    sellerId: { $in: allowedWsIds },
    isActive: true,
    moderationStatus: { $in: ['approved', 'pending'] },
  };
  if (params.categoryId && Types.ObjectId.isValid(params.categoryId)) {
    pFilter.categoryId = new Types.ObjectId(params.categoryId);
  }
  if (params.brand?.trim()) {
    pFilter.brand = new RegExp(params.brand.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  }
  if (params.q?.trim()) {
    const rx = new RegExp(params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    pFilter.$or = [{ name: rx }, { sku: rx }, { brand: rx }, { description: rx }];
  }
  if (typeof params.minMoq === 'number') pFilter.moq = { ...(pFilter.moq as object || {}), $gte: params.minMoq };
  if (typeof params.maxMoq === 'number') pFilter.moq = { ...(pFilter.moq as object || {}), $lte: params.maxMoq };

  const products = await Product.find(pFilter).populate('categoryId', 'name slug').lean();
  const pIds = products.map((p) => p._id);

  const [inventories, slabs, contracts, categories, shopProducts] = await Promise.all([
    Inventory.find({ sellerType: 'wholesaler', productId: { $in: pIds } }).lean(),
    QuantityPriceSlab.find({ productId: { $in: pIds } }).sort({ minQty: 1 }).lean(),
    ContractPrice.find({ buyerId: params.shop.ownerId, isActive: true, productId: { $in: pIds } }).lean(),
    Category.find({ isActive: true }).select('name slug').sort({ name: 1 }).lean(),
    Product.find({ sellerType: 'shop', sellerId: params.shop._id }).select('_id masterProductId sku name').lean(),
  ]);

  const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
  const contractMap = new Map(contracts.map((c) => [String(c.productId), c]));
  const wsMap = new Map(wsList.map((w) => [String(w._id), w]));

  const shopInvDocs = await Inventory.find({
    sellerId: params.shop._id,
    productId: { $in: shopProducts.map((sp) => sp._id) },
  }).lean();
  const shopInvById = new Map(shopInvDocs.map((si) => [String(si.productId), si]));

  let items = products.map((p) => {
    const inv = invMap.get(String(p._id));
    const availableStock = inv?.availableStock ?? 0;
    const prodSlabs = slabs.filter((s) => String(s.productId) === String(p._id));
    const contract = contractMap.get(String(p._id));
    const ws = wsMap.get(String(p.sellerId));
    const baseUnitPricePaise = contract?.contractPricePaise ?? p.wholesalePricePaise ?? p.sellingPricePaise;
    const gstPaisePerUnit = calculateGstPaise(baseUnitPricePaise, p.gstBps || 0);

    const matchedShopProd = shopProducts.find(
      (sp) =>
        (p.masterProductId && sp.masterProductId && String(sp.masterProductId) === String(p.masterProductId)) ||
        sp.name.toLowerCase() === p.name.toLowerCase()
    );
    const shopInv = matchedShopProd ? shopInvById.get(String(matchedShopProd._id)) : undefined;

    return {
      ...p,
      wholesaler: ws
        ? {
            _id: ws._id,
            companyName: ws.companyName,
            city: ws.city,
            state: ws.state,
            pincode: ws.pincode,
            ratingAvg: ws.ratingAvg,
            supplierCreditEnabled: ws.supplierCreditEnabled,
            servesTargetPincode: ws.servesTargetPincode,
            effectiveMinOrderPaise: ws.effectiveMinOrderPaise,
            effectiveDeliveryChargePaise: ws.effectiveDeliveryChargePaise,
            estimatedDispatchHours: ws.estimatedDispatchHours,
            distanceKm: ws.distanceKm,
          }
        : null,
      availableStock,
      slabs: prodSlabs,
      contractPricePaise: contract?.contractPricePaise ?? null,
      effectiveUnitPricePaise: baseUnitPricePaise,
      gstAmountPerUnitPaise: gstPaisePerUnit,
      gstInclusivePerUnitPaise: baseUnitPricePaise + gstPaisePerUnit,
      retailerShopStock: shopInv ? { availableStock: shopInv.availableStock, lowStockThreshold: shopInv.lowStockThreshold, isLowStock: shopInv.availableStock <= shopInv.lowStockThreshold } : null,
    };
  });

  if (params.inStockOnly) items = items.filter((i) => i.availableStock > 0);
  if (typeof params.minPricePaise === 'number') items = items.filter((i) => i.effectiveUnitPricePaise >= params.minPricePaise!);
  if (typeof params.maxPricePaise === 'number') items = items.filter((i) => i.effectiveUnitPricePaise <= params.maxPricePaise!);

  switch (params.sort) {
    case 'price_asc':
      items.sort((a, b) => a.effectiveUnitPricePaise - b.effectiveUnitPricePaise);
      break;
    case 'price_desc':
      items.sort((a, b) => b.effectiveUnitPricePaise - a.effectiveUnitPricePaise);
      break;
    case 'lowest_moq':
      items.sort((a, b) => (a.moq || 1) - (b.moq || 1));
      break;
    case 'fastest_dispatch':
      items.sort((a, b) => (a.wholesaler?.estimatedDispatchHours ?? 24) - (b.wholesaler?.estimatedDispatchHours ?? 24));
      break;
    default:
      items.sort((a, b) => Number(b.availableStock > 0) - Number(a.availableStock > 0) || a.effectiveUnitPricePaise - b.effectiveUnitPricePaise);
      break;
  }

  const page = Math.max(1, params.page || 1);
  const limit = Math.min(100, Math.max(1, params.limit || 40));
  const total = items.length;
  const paged = items.slice((page - 1) * limit, page * limit);

  return { items: paged, total, page, limit, categories };
}

export async function compareWholesalePrices(params: {
  shop: IShop;
  productId?: string;
  q?: string;
  qty?: number;
  sort?: string;
}) {
  const qty = Math.max(1, params.qty || 10);
  const wsList = await listMarketplaceWholesalers({ shop: params.shop });
  const wsMap = new Map(wsList.map((w) => [String(w._id), w]));

  let seedProduct: {
    _id: Types.ObjectId;
    masterProductId?: Types.ObjectId;
    name: string;
    barcode?: string;
  } | null = null;
  if (params.productId && Types.ObjectId.isValid(params.productId)) {
    seedProduct = await Product.findOne({ _id: params.productId, sellerType: 'wholesaler' })
      .select('_id masterProductId name barcode')
      .lean();
  }

  const matchOr: Record<string, unknown>[] = [];
  if (seedProduct) {
    if (seedProduct.masterProductId) matchOr.push({ masterProductId: seedProduct.masterProductId });
    matchOr.push({ name: new RegExp(`^${seedProduct.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
    if (seedProduct.barcode) matchOr.push({ barcode: seedProduct.barcode });
  } else if (params.q?.trim()) {
    const rx = new RegExp(params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    matchOr.push({ name: rx }, { sku: rx }, { brand: rx });
  } else {
    const topProducts = await Product.find({
      sellerType: 'wholesaler',
      sellerId: { $in: wsList.map((w) => w._id) },
      isActive: true,
    })
      .select('_id masterProductId name barcode')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    if (!topProducts.length) return { query: '', qty, groups: [], offers: [] };
    const firstProd = topProducts[0];
    seedProduct = firstProd;
    if (firstProd.masterProductId) matchOr.push({ masterProductId: firstProd.masterProductId });
    matchOr.push({ name: new RegExp(`^${firstProd.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
  }

  const candidates = await Product.find({
    sellerType: 'wholesaler',
    sellerId: { $in: wsList.map((w) => w._id) },
    isActive: true,
    $or: matchOr,
  }).lean();

  const invDocs = await Inventory.find({ sellerType: 'wholesaler', productId: { $in: candidates.map((c) => c._id) } }).lean();
  const invMap = new Map(invDocs.map((i) => [String(i.productId), i]));

  const offers = [];
  for (const prod of candidates) {
    const ws = wsMap.get(String(prod.sellerId));
    if (!ws) continue;
    const effectiveQty = Math.max(qty, prod.moq || 1);
    const quote = await resolveAuthoritativeWholesaleQuote({
      product: {
        ...prod,
        categoryId: prod.categoryId || prod.sellerId,
        gstBps: prod.gstBps || 0,
        moq: prod.moq || 1,
      },
      buyerId: params.shop.ownerId,
      quantity: effectiveQty,
      includePromoAndBulkRules: true,
    });

    const netSubtotalPaise = quote.finalUnitPricePaise * effectiveQty;
    const gstPaise = calculateGstPaise(netSubtotalPaise, prod.gstBps || 0);
    const freeAbove = ws.freeDeliveryAbovePaise || 0;
    const deliveryChargePaise = freeAbove > 0 && netSubtotalPaise >= freeAbove ? 0 : ws.effectiveDeliveryChargePaise;
    const finalLandedPaise = netSubtotalPaise + gstPaise + deliveryChargePaise;
    const effectivePerUnitLandedPaise = Math.round(finalLandedPaise / effectiveQty);
    const availableStock = invMap.get(String(prod._id))?.availableStock ?? 0;

    offers.push({
      productId: String(prod._id),
      masterProductId: prod.masterProductId ? String(prod.masterProductId) : null,
      productName: prod.name,
      sku: prod.sku,
      brand: prod.brand,
      unit: prod.unit,
      packSize: prod.packSize,
      gstBps: prod.gstBps || 0,
      moq: prod.moq || 1,
      requestedQty: qty,
      evaluatedQty: effectiveQty,
      moqSatisfied: qty >= (prod.moq || 1),
      minOrderMet: netSubtotalPaise >= ws.effectiveMinOrderPaise,
      availableStock,
      stockSufficient: availableStock >= effectiveQty,
      unitPricePaise: quote.finalUnitPricePaise,
      baseUnitPricePaise: quote.baseUnitPricePaise,
      appliedPricingTier: quote.appliedPricingTier,
      currentSlab: quote.currentSlab,
      nextSlab: quote.nextSlab,
      netSubtotalPaise,
      gstPaise,
      deliveryChargePaise,
      finalLandedPaise,
      effectivePerUnitLandedPaise,
      wholesaler: {
        _id: String(ws._id),
        companyName: ws.companyName,
        city: ws.city,
        state: ws.state,
        pincode: ws.pincode,
        ratingAvg: ws.ratingAvg,
        servesTargetPincode: ws.servesTargetPincode,
        estimatedDispatchHours: ws.estimatedDispatchHours,
        effectiveMinOrderPaise: ws.effectiveMinOrderPaise,
        supplierCreditEnabled: ws.supplierCreditEnabled,
        distanceKm: ws.distanceKm,
      },
    });
  }

  switch (params.sort) {
    case 'lowest_unit_price':
      offers.sort((a, b) => a.unitPricePaise - b.unitPricePaise);
      break;
    case 'fastest_dispatch':
      offers.sort((a, b) => a.wholesaler.estimatedDispatchHours - b.wholesaler.estimatedDispatchHours);
      break;
    case 'highest_rating':
      offers.sort((a, b) => (b.wholesaler.ratingAvg || 0) - (a.wholesaler.ratingAvg || 0));
      break;
    case 'nearest':
      offers.sort((a, b) => (a.wholesaler.distanceKm ?? 99999) - (b.wholesaler.distanceKm ?? 99999));
      break;
    case 'lowest_effective_cost':
    default:
      offers.sort((a, b) => a.finalLandedPaise - b.finalLandedPaise);
      break;
  }

  return {
    query: params.q || seedProduct?.name || '',
    qty,
    targetPincode: params.shop.pincode,
    offers,
    bestOffer: offers.find((o) => o.wholesaler.servesTargetPincode && o.stockSufficient) || offers[0] || null,
  };
}

export async function listBulkOffersAndSlabs(shop: IShop) {
  const now = new Date();
  const wsList = await listMarketplaceWholesalers({ shop });
  const wsIds = wsList.map((w) => w._id);
  const wsMap = new Map(wsList.map((w) => [String(w._id), w]));

  const [slabDocs, bulkRules, categoryOffers, productPromos, retailerOffers, flashSales] = await Promise.all([
    QuantityPriceSlab.find({ wholesalerId: { $in: wsIds } }).sort({ productId: 1, minQty: 1 }).lean(),
    BulkDiscountRule.find({ wholesalerId: { $in: wsIds }, isActive: true, startsAt: { $lte: now }, endsAt: { $gte: now } }).lean(),
    B2BCategoryOffer.find({ wholesalerId: { $in: wsIds }, isActive: true, startsAt: { $lte: now }, endsAt: { $gte: now } }).lean(),
    B2BProductPromotion.find({ wholesalerId: { $in: wsIds }, isActive: true, startsAt: { $lte: now }, endsAt: { $gte: now } }).lean(),
    RetailerSpecificOffer.find({ wholesalerId: { $in: wsIds }, buyerId: shop.ownerId, isActive: true, startsAt: { $lte: now }, endsAt: { $gte: now } }).lean(),
    B2BFlashSale.find({ wholesalerId: { $in: wsIds }, isActive: true, startsAt: { $lte: now }, endsAt: { $gte: now } }).lean(),
  ]);

  const slabProductIds = Array.from(new Set(slabDocs.map((s) => String(s.productId))));
  const products = await Product.find({ _id: { $in: slabProductIds }, isActive: true }).lean();
  const pMap = new Map(products.map((p) => [String(p._id), p]));

  const productSlabs = slabProductIds
    .map((pid) => {
      const p = pMap.get(pid);
      if (!p) return null;
      const ws = wsMap.get(String(p.sellerId));
      return {
        product: p,
        wholesaler: ws ? { _id: ws._id, companyName: ws.companyName, city: ws.city, servesTargetPincode: ws.servesTargetPincode } : null,
        slabs: slabDocs.filter((s) => String(s.productId) === pid),
      };
    })
    .filter(Boolean);

  const flashSaleProducts = flashSales.length
    ? await B2BFlashSaleProduct.find({ flashSaleId: { $in: flashSales.map((f) => f._id) } })
        .populate('productId', 'name sku unit packSize wholesalePricePaise')
        .lean()
    : [];

  return {
    productSlabs,
    bulkRules,
    categoryOffers,
    productPromos,
    retailerOffers,
    flashSales: flashSales.map((fs) => ({
      ...fs,
      wholesalerName: wsMap.get(String(fs.wholesalerId))?.companyName || 'Wholesaler',
      items: flashSaleProducts.filter((fsp) => String(fsp.flashSaleId) === String(fs._id)),
    })),
  };
}

export async function getMarketplaceCartSummary(shop: IShop, fulfillmentType = 'wholesaler_delivery', couponCode?: string) {
  const cart = await Cart.findOne({ userId: shop.ownerId, mode: 'b2b' }).lean();
  if (!cart || !cart.items.length) {
    return {
      items: [],
      wholesaler: null,
      wholesalerGroupCount: 0,
      summary: {
        subtotalPaise: 0,
        discountPaise: 0,
        taxablePaise: 0,
        gstPaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        deliveryChargePaise: 0,
        totalPaise: 0,
        minOrderPaise: 0,
        minOrderMet: true,
        shortfallToMinOrderPaise: 0,
        supplyType: 'intra_state',
      },
      creditAccount: null,
    };
  }

  const pIds = cart.items.map((i) => i.productId);
  const products = await Product.find({ _id: { $in: pIds }, sellerType: 'wholesaler', isActive: true }).lean();
  const pMap = new Map(products.map((p) => [String(p._id), p]));

  const sellerIds = Array.from(new Set(products.map((p) => String(p.sellerId))));
  const primarySellerId = sellerIds[0];
  const wholesaler = primarySellerId ? await Wholesaler.findById(primarySellerId).lean() : null;
  const warehouses = wholesaler ? await WholesalerWarehouse.find({ wholesalerId: wholesaler._id, isActive: true }).lean() : [];
  const svc = wholesaler ? checkWholesalerServiceabilityForPincode(wholesaler, warehouses, shop.pincode) : null;
  const inventories = await Inventory.find({ sellerType: 'wholesaler', productId: { $in: pIds } }).lean();
  const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
  const creditAccount = wholesaler
    ? await SupplierCreditAccount.findOne({ wholesalerId: wholesaler._id, buyerId: shop.ownerId }).lean()
    : null;

  const evalInputs = [];
  const itemRows = [];
  for (const ci of cart.items) {
    const prod = pMap.get(String(ci.productId));
    if (!prod) continue;
    const quote = await resolveAuthoritativeWholesaleQuote({
      product: {
        ...prod,
        categoryId: prod.categoryId || prod.sellerId,
        gstBps: prod.gstBps || 0,
        moq: prod.moq || 1,
      },
      buyerId: shop.ownerId,
      quantity: ci.quantity,
      includePromoAndBulkRules: false,
    });
    const avail = invMap.get(String(prod._id))?.availableStock ?? 0;
    evalInputs.push({
      product: prod,
      quote,
      quantity: ci.quantity,
      availableStock: avail,
    });
  }

  const promoEval =
    wholesaler && evalInputs.length > 0
      ? await evaluateB2BCartPromotions({
          buyerId: shop.ownerId,
          wholesalerId: wholesaler._id,
          items: evalInputs.map((ei) => ({
            productId: ei.product._id,
            categoryId: ei.product.categoryId || ei.product.sellerId,
            subcategoryId: ei.product.subcategoryId,
            brand: ei.product.brand,
            name: ei.product.name,
            quantity: ei.quantity,
            baseUnitPricePaise: ei.quote.baseUnitPricePaise,
            appliedPricingTier: ei.quote.appliedPricingTier,
          })),
          pincode: shop.pincode,
          couponCode,
          strictCoupon: false,
        })
      : null;

  const isInterState = Boolean(
    wholesaler?.state && shop.state && wholesaler.state.trim().toLowerCase() !== shop.state.trim().toLowerCase()
  );
  const supplyType = isInterState ? 'inter_state' : 'intra_state';

  let subtotalPaise = 0;
  let gstPaise = 0;
  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;

  for (let idx = 0; idx < evalInputs.length; idx++) {
    const { product, quote, quantity, availableStock } = evalInputs[idx];
    const pe = promoEval?.items[idx];
    const unitPricePaise = pe ? pe.effectiveUnitPricePaise : quote.baseUnitPricePaise;
    const baseLine = quote.baseUnitPricePaise * quantity;
    const netLine = unitPricePaise * quantity;
    const tax = calculateGstPaise(netLine, product.gstBps || 0);
    const cgst = isInterState ? 0 : Math.floor(tax / 2);
    const sgst = isInterState ? 0 : tax - cgst;
    const igst = isInterState ? tax : 0;

    subtotalPaise += baseLine;
    gstPaise += tax;
    cgstPaise += cgst;
    sgstPaise += sgst;
    igstPaise += igst;

    itemRows.push({
      productId: String(product._id),
      wholesalerId: String(product.sellerId),
      name: product.name,
      sku: product.sku,
      brand: product.brand,
      unit: product.unit,
      packSize: product.packSize,
      moq: product.moq || 1,
      quantity,
      availableStock,
      moqValid: quantity >= (product.moq || 1),
      stockValid: availableStock >= quantity,
      baseUnitPricePaise: quote.baseUnitPricePaise,
      unitPricePaise,
      appliedPricingTier: quote.appliedPricingTier,
      slabs: quote.slabs,
      nextSlab: quote.nextSlab,
      gstBps: product.gstBps || 0,
      taxPaise: tax,
      cgstPaise: cgst,
      sgstPaise: sgst,
      igstPaise: igst,
      lineTotalPaise: netLine + tax,
    });
  }

  const discountPaise = promoEval?.totalDiscountPaise || 0;
  const taxablePaise = Math.max(0, subtotalPaise - discountPaise);
  const minOrderPaise = svc?.minOrderPaise ?? wholesaler?.minOrderPaise ?? 0;
  const freeAbove = wholesaler?.freeDeliveryAbovePaise || 0;
  const baseDelivery = svc?.deliveryChargePaise ?? wholesaler?.deliveryChargePaise ?? 0;
  const deliveryChargePaise =
    fulfillmentType === 'buyer_pickup' || (freeAbove > 0 && taxablePaise >= freeAbove) ? 0 : baseDelivery;

  return {
    items: itemRows,
    wholesaler: wholesaler
      ? {
          _id: wholesaler._id,
          companyName: wholesaler.companyName,
          city: wholesaler.city,
          state: wholesaler.state,
          pincode: wholesaler.pincode,
          gstin: wholesaler.gstin,
          supplierCreditEnabled: wholesaler.supplierCreditEnabled,
          servesTargetPincode: svc?.serviceable ?? false,
          estimatedDispatchHours: svc?.estimatedDeliveryHours ?? 24,
        }
      : null,
    wholesalerGroupCount: sellerIds.length,
    creditAccount,
    appliedPromotions: promoEval?.appliedPromotions || [],
    summary: {
      subtotalPaise,
      discountPaise,
      taxablePaise,
      gstPaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      deliveryChargePaise,
      totalPaise: taxablePaise + gstPaise + deliveryChargePaise,
      minOrderPaise,
      minOrderMet: subtotalPaise >= minOrderPaise,
      shortfallToMinOrderPaise: Math.max(0, minOrderPaise - subtotalPaise),
      supplyType,
    },
  };
}

export async function checkoutMarketplaceOrder(params: {
  shop: IShop;
  user: { _id: Types.ObjectId; fullName: string; mobile: string };
  wholesalerId: string;
  items?: Array<{ productId: string; quantity: number }>;
  paymentMode: 'upi' | 'card' | 'netbanking' | 'gateway' | 'supplier_credit';
  fulfillmentType: 'wholesaler_delivery' | 'third_party_transport' | 'buyer_pickup';
  deliveryAddressId?: string;
  notes?: string;
  couponCode?: string;
  idempotencyKey?: string;
}) {
  const { shop, user } = params;
  if (!Types.ObjectId.isValid(params.wholesalerId)) {
    throw new AppError(400, 'Invalid wholesaler ID', 'INVALID_WHOLESALER_ID');
  }

  if (params.idempotencyKey) {
    const existingOrder = await Order.findOne({
      orderType: 'b2b',
      buyerId: shop.ownerId,
      idempotencyKey: params.idempotencyKey,
    }).lean();
    if (existingOrder) {
      const existingInv = await WholesaleInvoice.findOne({ orderId: existingOrder._id }).lean();
      return { order: existingOrder, invoice: existingInv || null, idempotentReplay: true };
    }
  }

  const wholesaler = await Wholesaler.findOne({
    _id: params.wholesalerId,
    approvalStatus: 'approved',
    accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
  }).lean();
  if (!wholesaler) throw new AppError(404, 'Wholesaler not found or inactive', 'WHOLESALER_NOT_FOUND');
  if (wholesaler.temporarilyClosed || wholesaler.acceptingOrders === false) {
    throw new AppError(400, `${wholesaler.companyName} is currently not accepting new B2B orders`, 'WHOLESALER_CLOSED');
  }

  await assertRetailerEligibleForWholesaler({
    wholesalerId: wholesaler._id,
    buyerId: shop.ownerId,
    companyName: wholesaler.companyName,
    requireRetailerApproval: wholesaler.requireRetailerApproval,
  });

  const warehouses = await WholesalerWarehouse.find({ wholesalerId: wholesaler._id, isActive: true }).lean();
  const svc = checkWholesalerServiceabilityForPincode(wholesaler, warehouses, shop.pincode);
  if (params.fulfillmentType !== 'buyer_pickup' && !svc.serviceable) {
    throw new AppError(
      400,
      `${wholesaler.companyName} does not deliver to your store PIN code ${shop.pincode}. Choose store pickup or another serviceable wholesaler.`,
      'PINCODE_NOT_SERVICEABLE'
    );
  }

  let requestedItems = params.items;
  if (!requestedItems || requestedItems.length === 0) {
    const cart = await Cart.findOne({ userId: shop.ownerId, mode: 'b2b' }).lean();
    if (!cart || !cart.items.length) {
      throw new AppError(400, 'Wholesale cart is empty', 'EMPTY_CART');
    }
    requestedItems = cart.items.map((ci) => ({ productId: String(ci.productId), quantity: ci.quantity }));
  }

  // Validate delivery address belonging to shop/owner if selected
  let deliveryAddress = {
    label: 'Retail Store',
    addressType: 'other',
    recipientName: shop.ownerDisplayName || user.fullName,
    mobile: shop.mobile,
    line1: shop.address,
    pincode: shop.pincode,
    city: shop.city,
    state: shop.state,
  };
  if (params.deliveryAddressId && Types.ObjectId.isValid(params.deliveryAddressId)) {
    const addr = await Address.findOne({ _id: params.deliveryAddressId, userId: shop.ownerId }).lean();
    if (addr) {
      deliveryAddress = {
        label: addr.label || 'Store Warehouse',
        addressType: addr.addressType || 'other',
        recipientName: addr.recipientName || user.fullName,
        mobile: addr.mobile || shop.mobile,
        line1: addr.line1,
        pincode: addr.pincode,
        city: addr.city,
        state: addr.state,
      };
    }
  }

  const orderNumber = generateRef('PO-MKT');
  const orderId = new Types.ObjectId();
  const reserved: { productId: Types.ObjectId; quantity: number }[] = [];
  const promoReserved: { flashSaleProductId?: string; productPromotionId?: string; qty: number }[] = [];
  let creditDebitedPaise = 0;
  let creditReservedOnOrder = false;

  try {
    const evalInputs = [];
    for (const item of requestedItems) {
      if (!Types.ObjectId.isValid(item.productId)) {
        throw new AppError(400, `Invalid product ID: ${item.productId}`, 'INVALID_PRODUCT');
      }
      const prod = await Product.findOne({
        _id: item.productId,
        sellerType: 'wholesaler',
        isActive: true,
      }).lean();
      if (!prod) throw new AppError(404, `Wholesale product not found: ${item.productId}`, 'PRODUCT_NOT_FOUND');
      if (String(prod.sellerId) !== String(wholesaler._id)) {
        throw new AppError(
          400,
          `Product "${prod.name}" belongs to a different wholesaler. Separate purchase orders are required per wholesaler.`,
          'MIXED_WHOLESALERS_DISALLOWED'
        );
      }
      if (!Number.isInteger(item.quantity) || item.quantity < (prod.moq || 1)) {
        throw new AppError(400, `Minimum order quantity (MOQ) for ${prod.name} is ${prod.moq || 1}`, 'MOQ_NOT_MET');
      }

      await reserveInventoryAtomic({
        sellerId: wholesaler._id,
        productId: prod._id,
        qty: item.quantity,
        actorId: user._id,
        referenceType: 'B2BOrder',
        referenceId: orderNumber,
      });
      reserved.push({ productId: prod._id, quantity: item.quantity });

      const quote = await resolveAuthoritativeWholesaleQuote({
        product: {
          ...prod,
          categoryId: prod.categoryId || prod.sellerId,
          gstBps: prod.gstBps || 0,
          moq: prod.moq || 1,
        },
        buyerId: shop.ownerId,
        quantity: item.quantity,
        includePromoAndBulkRules: false,
      });

      evalInputs.push({
        product: prod,
        quote,
        quantity: item.quantity,
      });
    }

    const promoEval = await evaluateB2BCartPromotions({
      buyerId: shop.ownerId,
      wholesalerId: wholesaler._id,
      items: evalInputs.map((ei) => ({
        productId: ei.product._id,
        categoryId: ei.product.categoryId || ei.product.sellerId,
        subcategoryId: ei.product.subcategoryId,
        brand: ei.product.brand,
        name: ei.product.name,
        quantity: ei.quantity,
        baseUnitPricePaise: ei.quote.baseUnitPricePaise,
        appliedPricingTier: ei.quote.appliedPricingTier,
      })),
      pincode: shop.pincode,
      couponCode: params.couponCode,
      strictCoupon: Boolean(params.couponCode),
    });

    const isInterState = Boolean(
      wholesaler.state && deliveryAddress.state && wholesaler.state.trim().toLowerCase() !== deliveryAddress.state.trim().toLowerCase()
    );
    const supplyType = isInterState ? 'inter_state' : 'intra_state';

    let subtotalPaise = 0;
    let taxPaise = 0;
    let cgstPaise = 0;
    let sgstPaise = 0;
    let igstPaise = 0;

    const lines: Array<Record<string, unknown>> = [];
    const invoiceLines: Array<Record<string, unknown>> = [];

    for (let idx = 0; idx < evalInputs.length; idx++) {
      const { product, quote, quantity } = evalInputs[idx];
      const pe = promoEval.items[idx];
      if (pe?.flashSaleProductId || pe?.productPromotionId) {
        await reserveB2BPromoStockAtomic({
          flashSaleProductId: pe.flashSaleProductId,
          productPromotionId: pe.productPromotionId,
          qty: quantity,
        });
        promoReserved.push({
          flashSaleProductId: pe.flashSaleProductId,
          productPromotionId: pe.productPromotionId,
          qty: quantity,
        });
      }

      const effectiveUnit = pe ? pe.effectiveUnitPricePaise : quote.baseUnitPricePaise;
      const baseLine = quote.baseUnitPricePaise * quantity;
      const netLine = effectiveUnit * quantity;
      const lineDiscount = Math.max(0, baseLine - netLine);
      const tax = calculateGstPaise(netLine, product.gstBps || 0);
      const cgst = isInterState ? 0 : Math.floor(tax / 2);
      const sgst = isInterState ? 0 : tax - cgst;
      const igst = isInterState ? tax : 0;

      subtotalPaise += baseLine;
      taxPaise += tax;
      cgstPaise += cgst;
      sgstPaise += sgst;
      igstPaise += igst;

      lines.push({
        productId: product._id,
        masterProductId: product.masterProductId,
        name: product.name,
        sku: product.sku,
        brand: product.brand,
        unit: product.unit,
        packSize: product.packSize,
        quantity,
        unitPricePaise: effectiveUnit,
        discountPaise: lineDiscount,
        gstBps: product.gstBps || 0,
        taxPaise: tax,
        cgstPaise: cgst,
        sgstPaise: sgst,
        igstPaise: igst,
        lineTotalPaise: netLine + tax,
        appliedPricingTier: quote.appliedPricingTier,
        pricingSnapshot: quote.snapshot,
      });

      invoiceLines.push({
        productId: product._id,
        name: product.name,
        sku: product.sku,
        unit: product.unit,
        quantity,
        unitPricePaise: effectiveUnit,
        taxablePaise: netLine,
        gstBps: product.gstBps || 0,
        cgstPaise: cgst,
        sgstPaise: sgst,
        igstPaise: igst,
        cessPaise: 0,
        lineTotalPaise: netLine + tax,
      });
    }

    const discountPaise = promoEval.totalDiscountPaise;
    const netSubtotalPaise = Math.max(0, subtotalPaise - discountPaise);
    if (subtotalPaise < svc.minOrderPaise) {
      throw new AppError(
        400,
        `Wholesaler minimum order value is ₹${(svc.minOrderPaise / 100).toFixed(2)} (current: ₹${(subtotalPaise / 100).toFixed(2)})`,
        'MIN_ORDER_NOT_MET'
      );
    }

    const freeAbove = wholesaler.freeDeliveryAbovePaise || 0;
    const deliveryFeePaise =
      params.fulfillmentType === 'buyer_pickup' || (freeAbove > 0 && netSubtotalPaise >= freeAbove) ? 0 : svc.deliveryChargePaise;

    const comm = await calculateOrderCommission({
      channel: 'b2b',
      sellerId: wholesaler._id,
      orderNumber,
      grossOrderPaise: subtotalPaise,
      discountPaise,
      taxPaise,
      deliveryChargesPaise: deliveryFeePaise,
    });
    const totalPaise = netSubtotalPaise + taxPaise + deliveryFeePaise;

    let paymentStatus: 'pending' | 'authorized' | 'paid' = 'pending';
    let creditTransactionRef: string | undefined;
    if (params.paymentMode === 'supplier_credit') {
      const triggerMode = wholesaler.creditSettings?.creditPostingTrigger || 'on_dispatch';
      if (triggerMode === 'on_confirmation') {
        const debitRes = await debitSupplierCreditAtomic({
          wholesalerId: wholesaler._id,
          buyerId: shop.ownerId,
          amountPaise: totalPaise,
          orderId,
          orderNumber,
          type: 'credit_sale',
          idempotencyKey: `ORDER_SALE_${orderNumber}`,
          notes: `Retailer B2B marketplace PO ${orderNumber}`,
          actorId: user._id,
          actorName: user.fullName,
        });
        creditDebitedPaise = totalPaise;
        creditTransactionRef = debitRes.transaction?.transactionRef;
      } else {
        const rsvRes = await reserveSupplierCreditAtomic({
          wholesalerId: wholesaler._id,
          buyerId: shop.ownerId,
          amountPaise: totalPaise,
          orderId,
          orderNumber,
          idempotencyKey: `ORDER_RSV_${orderNumber}`,
          notes: `Reserved supplier credit for PO ${orderNumber} (posts on dispatch)`,
          actorId: user._id,
          actorName: user.fullName,
        });
        creditReservedOnOrder = true;
        creditTransactionRef = rsvRes.transaction?.transactionRef;
      }
      paymentStatus = 'authorized';
    } else {
      paymentStatus = 'paid';
    }

    const invoiceNumber = generateRef('WINV');
    const createdOrder = await withTransactionOrFallback(async (session) => {
      const [ord] = await Order.create(
        [
          {
            _id: orderId,
            orderNumber,
            orderType: 'b2b',
            buyerId: shop.ownerId,
            sellerType: 'wholesaler',
            sellerId: wholesaler._id,
            items: lines,
            status: 'pending',
            statusHistory: [
              {
                status: 'pending',
                timestamp: new Date(),
                updatedBy: user._id,
                actorName: user.fullName,
                actorRole: 'retailer',
                note: params.notes || 'B2B marketplace purchase order created (stock awaits wholesaler dispatch & retailer GRN)',
              },
            ],
            paymentMode: params.paymentMode,
            paymentStatus,
            fulfillmentType: params.fulfillmentType,
            deliveryAddress,
            creditTransactionRef,
            couponCode: params.couponCode,
            b2bPromotions: {
              originalSubtotalPaise: promoEval.originalSubtotalPaise,
              productDiscountPaise: promoEval.productDiscountPaise,
              bulkDiscountPaise: promoEval.bulkDiscountPaise,
              categoryDiscountPaise: promoEval.categoryDiscountPaise,
              retailerOfferDiscountPaise: promoEval.retailerOfferDiscountPaise,
              flashSaleDiscountPaise: promoEval.flashSaleDiscountPaise,
              couponDiscountPaise: promoEval.couponDiscountPaise,
              couponCode: params.couponCode,
              appliedPromotions: promoEval.appliedPromotions,
            },
            subtotalPaise,
            discountPaise,
            taxPaise,
            deliveryFeePaise,
            platformFeePaise: comm.platformFeePaise,
            sellerPayablePaise: comm.sellerPayablePaise,
            totalPaise,
            idempotencyKey: params.idempotencyKey,
            invoiceNumber,
            invoiceGeneratedAt: new Date(),
          },
        ],
        { session: session ?? undefined }
      );

      await PurchaseOrder.create(
        [
          {
            poNumber: orderNumber,
            orderId: ord._id,
            buyerId: shop.ownerId,
            wholesalerId: wholesaler._id,
            items: invoiceLines.map((il) => ({
              productId: il.productId,
              productName: il.name,
              quantity: il.quantity,
              unit: il.unit,
              unitPricePaise: il.unitPricePaise,
              lineTotalPaise: il.lineTotalPaise,
            })),
            deliveryChargePaise: deliveryFeePaise,
            totalPaise,
            paymentTerms: params.paymentMode,
            status: 'converted_to_order',
          },
        ],
        { session: session ?? undefined }
      );

      await Delivery.create(
        [
          {
            deliveryRef: generateRef('DLV-B2B'),
            orderId: ord._id,
            orderType: 'b2b',
            sellerId: wholesaler._id,
            buyerId: shop.ownerId,
            status: 'unassigned',
            pickupAddress: `${wholesaler.companyName}, ${wholesaler.address}`,
            dropAddress: `${deliveryAddress.line1}, ${deliveryAddress.city} - ${deliveryAddress.pincode}`,
            pincode: deliveryAddress.pincode,
            deliveryChargePaise: deliveryFeePaise,
            partnerEarningPaise: Math.max(10000, Math.round(deliveryFeePaise * 0.7)),
            timeline: [{ status: 'unassigned', timestamp: new Date(), note: 'B2B shipment queued' }],
          },
        ],
        { session: session ?? undefined }
      );

      await Payment.create(
        [
          {
            paymentRef: generateRef('PAY-B2B'),
            idempotencyKey: `pay_${params.idempotencyKey || orderNumber}`,
            orderId: ord._id,
            payerId: shop.ownerId,
            mode: params.paymentMode,
            amountPaise: totalPaise,
            status: paymentStatus === 'paid' ? 'verified' : 'pending',
            gatewayOrderId: `b2b_${orderNumber}`,
            gatewayPaymentId: paymentStatus === 'paid' ? generateRef('TXN') : undefined,
            isSandbox: true,
          },
        ],
        { session: session ?? undefined }
      );

      await WholesaleInvoice.create(
        [
          {
            invoiceNumber,
            invoiceSeries: 'RH-INV',
            documentType: 'tax_invoice',
            wholesalerId: wholesaler._id,
            orderId: ord._id,
            orderNumber,
            poNumber: orderNumber,
            buyerId: shop.ownerId,
            sellerTaxInfo: {
              companyName: wholesaler.companyName,
              gstin: wholesaler.gstin,
              address: wholesaler.address,
              state: wholesaler.state,
              pincode: wholesaler.pincode,
            },
            buyerTaxInfo: {
              name: shop.name,
              gstin: shop.gstin,
              mobile: shop.mobile,
              address: shop.address,
              state: shop.state,
              pincode: shop.pincode,
            },
            items: invoiceLines,
            subtotalPaise,
            discountPaise,
            cgstPaise,
            sgstPaise,
            igstPaise,
            taxPaise,
            deliveryPaise: deliveryFeePaise,
            totalPaise,
            amountPaidPaise: paymentStatus === 'paid' ? totalPaise : 0,
            outstandingPaise: paymentStatus === 'paid' ? 0 : totalPaise,
            creditAppliedPaise: params.paymentMode === 'supplier_credit' ? totalPaise : 0,
            paymentStatus: paymentStatus === 'paid' ? 'paid' : 'unpaid',
            dueDate: params.paymentMode === 'supplier_credit' ? new Date(Date.now() + 30 * 86400000) : new Date(),
            supplyType,
            placeOfSupply: `${deliveryAddress.city}, ${deliveryAddress.state}`,
            shippingAddress: `${deliveryAddress.line1}, ${deliveryAddress.city}, ${deliveryAddress.state} - ${deliveryAddress.pincode}`,
            status: 'issued',
            createdBy: user._id,
          },
        ],
        { session: session ?? undefined }
      );

      await Cart.updateOne(
        { userId: shop.ownerId, mode: 'b2b' },
        { $set: { items: [], updatedAt: new Date() } },
        { session: session ?? undefined }
      );

      return ord;
    });

    await linkOrderToCommissionRecord({
      orderId: createdOrder._id,
      orderNumber,
      city: deliveryAddress.city,
    }).catch(() => {});

    await recordRetailerActivity({
      wholesalerId: wholesaler._id,
      buyerId: shop.ownerId,
      eventType: 'order_placed',
      title: `Retailer PO ${orderNumber}`,
      description: `Retailer ${shop.name} placed B2B PO ${orderNumber} worth ₹${(totalPaise / 100).toFixed(2)}`,
      sourceType: 'Order',
      sourceRef: orderNumber,
      actorId: user._id,
      actorName: user.fullName,
      actorRole: 'retailer',
    }).catch(() => {});

    await notificationService.dispatch({
      userId: wholesaler.ownerId,
      event: 'NEW_B2B_ORDER',
      title: `New Retailer PO ${orderNumber}`,
      message: `${shop.name} placed a wholesale order of ₹${(totalPaise / 100).toFixed(2)}.`,
      metadata: { orderId: String(createdOrder._id), orderNumber },
    });

    await Promise.all([
      emitB2bMarketplaceEvent({
        eventType: 'b2b:order_created',
        shop,
        wholesalerOwnerId: wholesaler.ownerId,
        aggregateType: 'Order',
        aggregateId: String(createdOrder._id),
        payload: { orderNumber, wholesalerId: String(wholesaler._id), totalPaise, status: createdOrder.status },
      }),
      emitB2bMarketplaceEvent({
        eventType: 'b2b:invoice_generated',
        shop,
        wholesalerOwnerId: wholesaler.ownerId,
        aggregateType: 'WholesaleInvoice',
        aggregateId: invoiceNumber,
        payload: { orderNumber, invoiceNumber, totalPaise },
      }),
      emitB2bMarketplaceEvent({
        eventType: 'marketplace:cart_updated',
        shop,
        aggregateType: 'Cart',
        aggregateId: String(shop.ownerId),
        payload: { clearedAfterOrder: orderNumber },
      }),
    ]);

    const invoice = await WholesaleInvoice.findOne({ orderId: createdOrder._id }).lean();
    return { order: createdOrder.toObject(), invoice, idempotentReplay: false };
  } catch (err) {
    for (const r of reserved) {
      await releaseInventoryAtomic({
        sellerId: wholesaler._id,
        productId: r.productId,
        qty: r.quantity,
        actorId: user._id,
        referenceType: 'B2BOrderRollback',
        referenceId: orderNumber,
      }).catch(() => {});
    }
    for (const pr of promoReserved) {
      await releaseB2BPromoStockAtomic(pr).catch(() => {});
    }
    if (creditReservedOnOrder) {
      await releaseSupplierCreditReservationAtomic({
        orderId,
        orderNumber,
        reason: 'Rollback failed PO checkout',
        actorId: user._id,
        actorName: user.fullName,
      }).catch(() => {});
    }
    if (creditDebitedPaise > 0) {
      const acct = await SupplierCreditAccount.findOne({ wholesalerId: wholesaler._id, buyerId: shop.ownerId });
      if (acct) {
        await creditSupplierCreditAtomic({
          accountId: acct._id,
          amountPaise: creditDebitedPaise,
          type: 'reversal',
          idempotencyKey: `ORDER_ROLLBACK_${orderNumber}`,
          notes: `Rollback failed PO ${orderNumber}`,
          actorId: user._id,
          actorName: user.fullName,
        }).catch(() => {});
      }
    }
    throw err;
  }
}

export async function listRetailerB2bOrders(params: {
  shop: IShop;
  status?: string;
  wholesalerId?: string;
  q?: string;
  onlyPendingGrn?: boolean;
}) {
  const filter: Record<string, unknown> = { orderType: 'b2b', buyerId: params.shop.ownerId };
  if (params.wholesalerId && Types.ObjectId.isValid(params.wholesalerId)) {
    filter.sellerId = new Types.ObjectId(params.wholesalerId);
  }
  if (params.status && params.status !== 'all') {
    if (params.status === 'partially_received') {
      filter.status = { $in: ['partially_received', 'partially_delivered'] };
    } else if (params.status === 'received') {
      filter.status = { $in: ['received', 'delivered'] };
    } else {
      filter.status = params.status;
    }
  }
  if (params.onlyPendingGrn) {
    filter.status = { $in: ['pending', 'accepted', 'confirmed', 'processing', 'packed', 'ready_for_dispatch', 'dispatched', 'out_for_delivery', 'partially_delivered', 'partially_received', 'delivered'] };
  }
  if (params.q?.trim()) {
    const rx = new RegExp(params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ orderNumber: rx }, { invoiceNumber: rx }, { 'items.name': rx }, { 'items.sku': rx }];
  }

  const orders = await Order.find(filter)
    .populate('sellerId', 'companyName city state mobile gstin pincode supplierCreditEnabled dispatchTimeHours')
    .sort({ createdAt: -1 })
    .lean();

  const orderIds = orders.map((o) => o._id);
  const [grns, invoices, deliveries, returns, disputes] = await Promise.all([
    RetailerB2BPurchaseReceipt.find({ shopId: params.shop._id, orderId: { $in: orderIds } }).sort({ receivedAt: -1 }).lean(),
    WholesaleInvoice.find({ orderId: { $in: orderIds } }).lean(),
    Delivery.find({ orderId: { $in: orderIds } }).lean(),
    B2BReturn.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean(),
    B2BDispute.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean(),
  ]);

  return orders.map((o) => {
    const orderGrns = grns.filter((g) => String(g.orderId) === String(o._id));
    const receivedByProd = new Map<string, { accepted: number; damaged: number; missing: number; rejected: number }>();
    for (const g of orderGrns) {
      for (const gi of g.items) {
        const key = String(gi.wholesalerProductId);
        const cur = receivedByProd.get(key) || { accepted: 0, damaged: 0, missing: 0, rejected: 0 };
        cur.accepted += gi.acceptedIntoShopQty || 0;
        cur.damaged += gi.damagedQty || 0;
        cur.missing += gi.missingQty || 0;
        cur.rejected += gi.rejectedQty || 0;
        receivedByProd.set(key, cur);
      }
    }

    const grnItemsSummary = o.items.map((it) => {
      const rec = receivedByProd.get(String(it.productId)) || { accepted: 0, damaged: 0, missing: 0, rejected: 0 };
      const accounted = rec.accepted + rec.damaged + rec.rejected;
      return {
        productId: String(it.productId),
        name: it.name,
        sku: it.sku,
        orderedQty: it.quantity,
        acceptedQty: rec.accepted,
        damagedQty: rec.damaged,
        missingQty: rec.missing,
        rejectedQty: rec.rejected,
        remainingQty: Math.max(0, it.quantity - accounted),
      };
    });

    const totalOrdered = grnItemsSummary.reduce((s, r) => s + r.orderedQty, 0);
    const totalRemaining = grnItemsSummary.reduce((s, r) => s + r.remainingQty, 0);

    return {
      ...o,
      grns: orderGrns,
      grnReceipt: orderGrns[0] || null,
      grnItemsSummary,
      totalOrderedQty: totalOrdered,
      totalRemainingForGrnQty: totalRemaining,
      grnCompleted: totalRemaining === 0 && orderGrns.length > 0,
      invoice: invoices.find((inv) => String(inv.orderId) === String(o._id)) || null,
      delivery: deliveries.find((d) => String(d.orderId) === String(o._id)) || null,
      returns: returns.filter((ret) => String(ret.orderId) === String(o._id)),
      disputes: disputes.filter((d) => String(d.orderId) === String(o._id)),
    };
  });
}

export async function recordRetailerGrnWithEvents(params: {
  shop: IShop;
  orderId: string;
  createMissingShopProducts: boolean;
  notes?: string;
  warehouseId?: string;
  idempotencyKey?: string;
  items: Array<{
    wholesalerProductId: string;
    receivedQty?: number;
    acceptedQty?: number;
    damagedQty: number;
    missingQty?: number;
    rejectedQty?: number;
    batchNo?: string;
    expiryDate?: string;
  }>;
  actorId: Types.ObjectId;
  actorName: string;
  roleCode: string;
}) {
  if (!Types.ObjectId.isValid(params.orderId)) {
    throw new AppError(400, 'Invalid PO order ID', 'INVALID_ORDER_ID');
  }
  const order = await Order.findOne({ _id: params.orderId, orderType: 'b2b', buyerId: params.shop.ownerId });
  if (!order) throw new AppError(404, 'B2B Purchase Order not found', 'NOT_FOUND');

  const result = await receiveB2BOrderIntoRetailerInventory({
    shopId: params.shop._id,
    order,
    createMissingShopProducts: params.createMissingShopProducts,
    notes: params.notes,
    warehouseId: params.warehouseId,
    idempotencyKey: params.idempotencyKey,
    useMarketplaceStatuses: true,
    items: params.items,
    actorId: params.actorId,
    actorName: params.actorName,
    roleCode: params.roleCode,
  });

  const ws = await Wholesaler.findById(order.sellerId).select('ownerId companyName').lean();

  if (!result.idempotentReplay) {
    const grnEvtType: DomainEventType =
      order.status === 'received' || order.status === 'delivered' ? 'b2b:order_received' : 'b2b:order_partially_received';

    await Promise.all([
      emitB2bMarketplaceEvent({
        eventType: 'b2b:grn_created',
        shop: params.shop,
        wholesalerOwnerId: ws?.ownerId,
        aggregateType: 'RetailerB2BPurchaseReceipt',
        aggregateId: String(result.grn._id),
        payload: {
          grnNumber: result.grn.grnNumber,
          orderId: String(order._id),
          orderNumber: order.orderNumber,
          totalAcceptedQty: result.grn.totalAcceptedQty,
          totalDamagedQty: result.grn.totalDamagedQty,
          totalMissingQty: result.grn.totalMissingQty || 0,
          totalRejectedQty: result.grn.totalRejectedQty || 0,
          orderStatus: order.status,
        },
      }),
      emitB2bMarketplaceEvent({
        eventType: grnEvtType,
        shop: params.shop,
        wholesalerOwnerId: ws?.ownerId,
        aggregateType: 'Order',
        aggregateId: String(order._id),
        payload: { orderNumber: order.orderNumber, status: order.status, grnNumber: result.grn.grnNumber },
      }),
      emitB2bMarketplaceEvent({
        eventType: 'inventory:stock-in',
        shop: params.shop,
        aggregateType: 'RetailerB2BPurchaseReceipt',
        aggregateId: String(result.grn._id),
        payload: { grnNumber: result.grn.grnNumber, totalAcceptedQty: result.grn.totalAcceptedQty },
      }),
    ]);
  }

  return { grn: result.grn, order: order.toObject(), idempotentReplay: result.idempotentReplay };
}

export async function createRetailerB2bReturn(params: {
  shop: IShop;
  user: { _id: Types.ObjectId; fullName: string };
  orderId: string;
  type: 'short_qty' | 'damaged' | 'replacement' | 'return';
  notes: string;
  items?: Array<{ productId: string; returnQty: number; reason?: string }>;
}) {
  if (!Types.ObjectId.isValid(params.orderId)) throw new AppError(400, 'Invalid order ID', 'INVALID_ID');
  const order = await Order.findOne({ _id: params.orderId, orderType: 'b2b', buyerId: params.shop.ownerId });
  if (!order) throw new AppError(404, 'B2B Purchase Order not found', 'NOT_FOUND');

  const returnItems = (params.items && params.items.length > 0 ? params.items : order.items.map((i) => ({ productId: String(i.productId), returnQty: i.quantity, reason: params.notes })))
    .map((ri) => {
      const oi = order.items.find((o) => String(o.productId) === String(ri.productId));
      if (!oi) throw new AppError(400, `Product ${ri.productId} not found in PO`, 'INVALID_RETURN_ITEM');
      if (ri.returnQty <= 0 || ri.returnQty > oi.quantity) {
        throw new AppError(400, `Return quantity for ${oi.name} must be between 1 and ${oi.quantity}`, 'INVALID_RETURN_QTY');
      }
      return {
        productId: oi.productId,
        name: oi.name,
        sku: oi.sku,
        orderedQty: oi.quantity,
        deliveredQty: oi.deliveredQty ?? oi.quantity,
        returnQty: ri.returnQty,
        unitPricePaise: oi.unitPricePaise,
        reason: ri.reason || params.notes,
        conditionVerified: 'unchecked' as const,
        restockable: params.type === 'return',
      };
    });

  const requestedAmountPaise = returnItems.reduce((s, r) => s + r.returnQty * r.unitPricePaise, 0);

  const ret = await B2BReturn.create({
    returnNumber: generateRef('B2B-RET'),
    orderId: order._id,
    orderNumber: order.orderNumber,
    buyerId: params.shop.ownerId,
    wholesalerId: order.sellerId,
    type: params.type,
    notes: params.notes,
    status: 'requested',
    items: returnItems,
    requestedAmountPaise,
    stockRestored: false,
    history: [{ status: 'requested', actorId: params.user._id, actorName: params.user.fullName, notes: params.notes, timestamp: new Date() }],
  });

  const prevStatus = order.status;
  order.status = 'return_requested';
  order.statusHistory.push({
    previousStatus: prevStatus,
    status: 'return_requested',
    timestamp: new Date(),
    updatedBy: params.user._id,
    actorName: params.user.fullName,
    actorRole: 'retailer',
    note: `Return ${ret.returnNumber} requested (${params.type}): ${params.notes}`,
  });
  await order.save();

  const ws = await Wholesaler.findById(order.sellerId).select('ownerId companyName').lean();
  if (ws) {
    await notificationService.dispatch({
      userId: ws.ownerId,
      event: 'RETURN_REQUEST',
      title: `Retailer B2B Return ${ret.returnNumber}`,
      message: `${params.shop.name} requested return on ${order.orderNumber}: ${params.notes}`,
      metadata: { returnId: String(ret._id), orderId: String(order._id) },
    });
  }

  await emitB2bMarketplaceEvent({
    eventType: 'b2b:return_requested',
    shop: params.shop,
    wholesalerOwnerId: ws?.ownerId,
    aggregateType: 'B2BReturn',
    aggregateId: String(ret._id),
    payload: { returnNumber: ret.returnNumber, orderNumber: order.orderNumber, requestedAmountPaise },
  });

  return ret;
}

export async function payWholesaleInvoice(params: {
  shop: IShop;
  user: { _id: Types.ObjectId; fullName: string };
  invoiceId: string;
  amountPaise?: number;
  method: 'upi' | 'card' | 'netbanking' | 'bank_transfer' | 'cash';
  transactionRef?: string;
}) {
  if (!Types.ObjectId.isValid(params.invoiceId)) throw new AppError(400, 'Invalid invoice ID', 'INVALID_ID');
  const invoice = await WholesaleInvoice.findOne({ _id: params.invoiceId, buyerId: params.shop.ownerId });
  if (!invoice) throw new AppError(404, 'Purchase invoice not found', 'INVOICE_NOT_FOUND');
  const currentOutstanding = invoice.outstandingPaise ?? 0;
  if (invoice.paymentStatus === 'paid' || currentOutstanding <= 0) {
    throw new AppError(400, 'Invoice is already fully paid', 'ALREADY_PAID');
  }

  const payAmount = params.amountPaise ? Math.min(params.amountPaise, currentOutstanding) : currentOutstanding;
  if (payAmount <= 0) throw new AppError(400, 'Payment amount must be positive', 'INVALID_AMOUNT');

  const paymentRef = generateRef('PAY-WINV');
  const payment = await Payment.create({
    paymentRef,
    idempotencyKey: `winv_${paymentRef}`,
    orderId: invoice.orderId || invoice._id,
    payerId: params.shop.ownerId,
    mode: params.method === 'bank_transfer' ? 'netbanking' : params.method,
    amountPaise: payAmount,
    status: 'verified',
    gatewayOrderId: `inv_${invoice.invoiceNumber}`,
    gatewayPaymentId: params.transactionRef?.trim() || generateRef('UTR'),
    isSandbox: true,
  });

  invoice.amountPaidPaise = (invoice.amountPaidPaise || 0) + payAmount;
  invoice.outstandingPaise = Math.max(0, invoice.totalPaise - invoice.amountPaidPaise);
  invoice.paymentStatus = invoice.outstandingPaise === 0 ? 'paid' : 'partially_paid';
  await invoice.save();

  if (invoice.orderId) {
    await Order.updateOne(
      { _id: invoice.orderId, buyerId: params.shop.ownerId },
      { $set: { paymentStatus: invoice.outstandingPaise === 0 ? 'paid' : 'authorized' } }
    );
  }

  // If invoice utilized Supplier Credit, reflect repayment cleanly on SupplierCreditAccount
  if ((invoice.creditAppliedPaise || 0) > 0) {
    const acct = await SupplierCreditAccount.findOne({ wholesalerId: invoice.wholesalerId, buyerId: params.shop.ownerId });
    if (acct && acct.outstandingPaise > 0) {
      const creditRepayAmt = Math.min(payAmount, acct.outstandingPaise);
      await creditSupplierCreditAtomic({
        accountId: acct._id,
        amountPaise: creditRepayAmt,
        type: payAmount >= acct.outstandingPaise ? 'full_repayment' : 'partial_repayment',
        invoiceNumber: invoice.invoiceNumber,
        idempotencyKey: `INV_PAY_${payment.paymentRef}`,
        notes: `Invoice payment ${invoice.invoiceNumber} via ${params.method}`,
        actorId: params.user._id,
        actorName: params.user.fullName,
      });
    }
  }

  const ws = await Wholesaler.findById(invoice.wholesalerId).select('ownerId companyName').lean();
  await Promise.all([
    emitB2bMarketplaceEvent({
      eventType: 'b2b:payment_updated',
      shop: params.shop,
      wholesalerOwnerId: ws?.ownerId,
      aggregateType: 'WholesaleInvoice',
      aggregateId: String(invoice._id),
      payload: { invoiceNumber: invoice.invoiceNumber, amountPaidPaise: payAmount, paymentStatus: invoice.paymentStatus },
    }),
    emitB2bMarketplaceEvent({
      eventType: 'b2b:credit_updated',
      shop: params.shop,
      wholesalerOwnerId: ws?.ownerId,
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(params.shop.ownerId),
      payload: { invoiceNumber: invoice.invoiceNumber },
    }),
  ]);

  return { invoice: invoice.toObject(), payment: payment.toObject() };
}

export async function buildMarketplaceDashboard(params: {
  shop: IShop;
  preset?: string;
  startDate?: string;
  endDate?: string;
}) {
  const { from, to, preset } = resolveDateWindow(params.preset, params.startDate, params.endDate);
  const now = new Date();
  const istOffsetMs = 5.5 * 3600000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const monthStart = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), 1) - istOffsetMs);

  const [
    allWholesalers,
    allOrders,
    windowOrders,
    monthOrders,
    grns,
    supplierCredits,
    returns,
    disputes,
    shopInventories,
  ] = await Promise.all([
    Wholesaler.find({ approvalStatus: 'approved', accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] } })
      .select('companyName pincode serviceablePincodes city state serviceAreaConfigs deliveryAvailable temporarilyClosed acceptingOrders category')
      .lean(),
    Order.find({ orderType: 'b2b', buyerId: params.shop.ownerId }).populate('sellerId', 'companyName city').lean(),
    Order.find({ orderType: 'b2b', buyerId: params.shop.ownerId, createdAt: { $gte: from, $lte: to } })
      .populate('sellerId', 'companyName category')
      .lean(),
    Order.find({ orderType: 'b2b', buyerId: params.shop.ownerId, createdAt: { $gte: monthStart, $lte: now }, status: { $nin: ['cancelled', 'rejected'] } })
      .select('totalPaise')
      .lean(),
    RetailerB2BPurchaseReceipt.find({ shopId: params.shop._id, receivedAt: { $gte: from, $lte: to } }).lean(),
    SupplierCreditAccount.find({ buyerId: params.shop.ownerId }).populate('wholesalerId', 'companyName').lean(),
    B2BReturn.find({ buyerId: params.shop.ownerId, createdAt: { $gte: from, $lte: to } }).lean(),
    B2BDispute.find({ buyerId: params.shop.ownerId, createdAt: { $gte: from, $lte: to } }).lean(),
    Inventory.find({ sellerId: params.shop._id }).lean(),
  ]);

  const serviceableWholesalers = allWholesalers.filter((w) =>
    checkWholesalerServiceabilityForPincode(w, [], params.shop.pincode).serviceable
  );

  const validWindowOrders = windowOrders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
  const pendingOrdersCount = allOrders.filter((o) => ['pending', 'pending_acceptance', 'accepted', 'confirmed', 'processing', 'packed'].includes(o.status)).length;
  const inTransitOrdersCount = allOrders.filter((o) => ['ready_for_dispatch', 'dispatched', 'out_for_delivery'].includes(o.status)).length;
  const completedGrnCount = grns.filter((g) => g.grnType !== 'partial').length;

  const grnOrderIdsWithFullReceipt = new Set(
    (await RetailerB2BPurchaseReceipt.find({ shopId: params.shop._id, grnType: 'full' }).select('orderId').lean()).map((g) => String(g.orderId))
  );
  const deliveredGrnPendingCount = allOrders.filter(
    (o) => !['cancelled', 'rejected'].includes(o.status) && !grnOrderIdsWithFullReceipt.has(String(o._id))
  ).length;

  const totalWholesaleSpendPaise = validWindowOrders.reduce((s, o) => s + (o.totalPaise || 0), 0);
  const thisMonthPurchaseValuePaise = monthOrders.reduce((s, o) => s + (o.totalPaise || 0), 0);

  const activeCreditAccts = supplierCredits.filter((c) => c.status === 'active');
  const wholesalerCreditLimitPaise = activeCreditAccts.reduce((s, c) => s + (c.creditLimitPaise || 0), 0);
  const wholesalerCreditUsedPaise = supplierCredits.reduce((s, c) => s + (c.outstandingPaise || 0), 0);
  const availableWholesalerCreditPaise = Math.max(0, wholesalerCreditLimitPaise - wholesalerCreditUsedPaise);
  const overdueSupplierBalancePaise = supplierCredits
    .filter((c) => c.outstandingPaise > 0 && c.nextDueDate && new Date(c.nextDueDate) < now)
    .reduce((s, c) => s + (c.outstandingPaise || 0), 0);

  const pendingReturnsCount = returns.filter((r) => ['requested', 'approved'].includes(r.status)).length;
  const avgOrderValuePaise = validWindowOrders.length ? Math.round(totalWholesaleSpendPaise / validWindowOrders.length) : 0;
  const lowStockReorderCandidatesCount = shopInventories.filter((inv) => inv.availableStock <= (inv.lowStockThreshold || 10)).length;

  // Chart 1: Monthly purchase trend
  const monthlyMap = new Map<string, { month: string; spendPaise: number; ordersCount: number }>();
  for (const o of validWindowOrders) {
    const dt = new Date(o.createdAt || now);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const cur = monthlyMap.get(key) || { month: key, spendPaise: 0, ordersCount: 0 };
    cur.spendPaise += o.totalPaise || 0;
    cur.ordersCount += 1;
    monthlyMap.set(key, cur);
  }
  const monthlyPurchaseTrend = Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));

  // Chart 2: Spend by wholesaler
  const wsSpendMap = new Map<string, { wholesalerName: string; spendPaise: number; orderCount: number }>();
  for (const o of validWindowOrders) {
    const wsObj = o.sellerId as unknown as { _id?: Types.ObjectId; companyName?: string } | undefined;
    const key = String(wsObj?._id || o.sellerId);
    const cur = wsSpendMap.get(key) || { wholesalerName: wsObj?.companyName || 'Wholesaler', spendPaise: 0, orderCount: 0 };
    cur.spendPaise += o.totalPaise || 0;
    cur.orderCount += 1;
    wsSpendMap.set(key, cur);
  }
  const spendByWholesaler = Array.from(wsSpendMap.values()).sort((a, b) => b.spendPaise - a.spendPaise).slice(0, 8);

  // Chart 3: Category-wise procurement
  const catSpendMap = new Map<string, { category: string; spendPaise: number; units: number }>();
  for (const o of validWindowOrders) {
    const wsObj = o.sellerId as unknown as { category?: string } | undefined;
    for (const it of o.items) {
      const catName = it.categoryName || wsObj?.category || 'Grocery Staples';
      const cur = catSpendMap.get(catName) || { category: catName, spendPaise: 0, units: 0 };
      cur.spendPaise += it.lineTotalPaise || 0;
      cur.units += it.quantity || 0;
      catSpendMap.set(catName, cur);
    }
  }
  const categoryWiseProcurement = Array.from(catSpendMap.values()).sort((a, b) => b.spendPaise - a.spendPaise);

  // Chart 4: Order status breakdown
  const statusMap = new Map<string, number>();
  for (const o of windowOrders) {
    statusMap.set(o.status, (statusMap.get(o.status) || 0) + 1);
  }
  const orderStatusBreakdown = Array.from(statusMap.entries()).map(([status, count]) => ({ status, count }));

  // Chart 5: GRN completion vs pending & damaged
  const totalGrnAccepted = grns.reduce((s, g) => s + (g.totalAcceptedQty || 0), 0);
  const totalGrnDamaged = grns.reduce((s, g) => s + (g.totalDamagedQty || 0), 0);
  const totalGrnMissing = grns.reduce((s, g) => s + (g.totalMissingQty || 0), 0);
  const totalGrnRejected = grns.reduce((s, g) => s + (g.totalRejectedQty || 0), 0);
  const grnCompletionRatio = [
    { label: 'Accepted into Stock', value: totalGrnAccepted },
    { label: 'Damaged Excluded', value: totalGrnDamaged },
    { label: 'Missing / Short', value: totalGrnMissing },
    { label: 'Rejected', value: totalGrnRejected },
  ];

  // Chart 6: Credit vs Prepaid purchase breakdown
  const creditPaidPaise = validWindowOrders
    .filter((o) => o.paymentMode === 'supplier_credit')
    .reduce((s, o) => s + (o.totalPaise || 0), 0);
  const prepaidPaidPaise = validWindowOrders
    .filter((o) => o.paymentMode !== 'supplier_credit')
    .reduce((s, o) => s + (o.totalPaise || 0), 0);
  const creditVsPrepaidBreakdown = [
    { mode: 'Wholesaler Credit', amountPaise: creditPaidPaise },
    { mode: 'Prepaid (UPI/Card/Netbanking)', amountPaise: prepaidPaidPaise },
  ];

  // Chart 7: Savings through bulk slabs & B2B promos
  const totalDiscountSavingsPaise = validWindowOrders.reduce((s, o) => s + (o.discountPaise || 0), 0);
  const priceSavingsThroughSlabs = validWindowOrders.map((o) => ({
    orderNumber: o.orderNumber,
    subtotalPaise: o.subtotalPaise || 0,
    discountPaise: o.discountPaise || 0,
  })).slice(0, 10);

  // Chart 8: Return & dispute trend
  const returnDisputeTrend = [
    { kind: 'Return Requests', count: returns.length, amountPaise: returns.reduce((s, r) => s + (r.requestedAmountPaise || 0), 0) },
    { kind: 'Disputes Raised', count: disputes.length, amountPaise: 0 },
  ];

  // Chart 9: Top ordered wholesale products
  const topProdMap = new Map<string, { name: string; sku: string; totalQty: number; spendPaise: number }>();
  for (const o of validWindowOrders) {
    for (const it of o.items) {
      const cur = topProdMap.get(it.sku) || { name: it.name, sku: it.sku, totalQty: 0, spendPaise: 0 };
      cur.totalQty += it.quantity || 0;
      cur.spendPaise += it.lineTotalPaise || 0;
      topProdMap.set(it.sku, cur);
    }
  }
  const topOrderedWholesaleProducts = Array.from(topProdMap.values()).sort((a, b) => b.spendPaise - a.spendPaise).slice(0, 10);

  return {
    window: { preset, from, to },
    kpis: {
      activeWholesalersInArea: allWholesalers.length,
      serviceableWholesalersCount: serviceableWholesalers.length,
      totalPurchaseOrdersCount: windowOrders.length,
      pendingOrdersCount,
      inTransitOrdersCount,
      deliveredGrnPendingCount,
      completedGrnCount,
      totalWholesaleSpendPaise,
      thisMonthPurchaseValuePaise,
      wholesalerCreditLimitPaise,
      wholesalerCreditUsedPaise,
      availableWholesalerCreditPaise,
      overdueSupplierBalancePaise,
      pendingReturnsCount,
      avgOrderValuePaise,
      lowStockReorderCandidatesCount,
      totalDiscountSavingsPaise,
    },
    charts: {
      monthlyPurchaseTrend,
      spendByWholesaler,
      categoryWiseProcurement,
      orderStatusBreakdown,
      grnCompletionRatio,
      creditVsPrepaidBreakdown,
      priceSavingsThroughSlabs,
      returnDisputeTrend,
      topOrderedWholesaleProducts,
    },
  };
}

export async function buildB2bReportsAndPayments(params: {
  shop: IShop;
  preset?: string;
  startDate?: string;
  endDate?: string;
}) {
  const dash = await buildMarketplaceDashboard(params);
  const { from, to } = dash.window;

  const b2bOrderIds = await Order.find({ orderType: 'b2b', buyerId: params.shop.ownerId }).distinct('_id');
  const [invoices, payments, creditRepayments, grns, orders] = await Promise.all([
    WholesaleInvoice.find({ buyerId: params.shop.ownerId, createdAt: { $gte: from, $lte: to } })
      .populate('wholesalerId', 'companyName gstin')
      .sort({ createdAt: -1 })
      .lean(),
    Payment.find({ payerId: params.shop.ownerId, orderId: { $in: b2bOrderIds }, createdAt: { $gte: from, $lte: to } })
      .sort({ createdAt: -1 })
      .lean(),
    SupplierCreditRepayment.find({ buyerId: params.shop.ownerId, createdAt: { $gte: from, $lte: to } })
      .sort({ createdAt: -1 })
      .lean(),
    RetailerB2BPurchaseReceipt.find({ shopId: params.shop._id, receivedAt: { $gte: from, $lte: to } }).lean(),
    Order.find({ orderType: 'b2b', buyerId: params.shop.ownerId, createdAt: { $gte: from, $lte: to } })
      .populate('sellerId', 'companyName city')
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const taxSummary = {
    totalTaxablePaise: invoices.reduce((s, i) => s + Math.max(0, (i.subtotalPaise || 0) - (i.discountPaise || 0)), 0),
    totalCgstPaise: invoices.reduce((s, i) => s + (i.cgstPaise || 0), 0),
    totalSgstPaise: invoices.reduce((s, i) => s + (i.sgstPaise || 0), 0),
    totalIgstPaise: invoices.reduce((s, i) => s + (i.igstPaise || 0), 0),
    totalGstInputCreditPaise: invoices.reduce((s, i) => s + (i.taxPaise || 0), 0),
  };

  const totalOrderedUnits = orders.reduce((s, o) => s + o.items.reduce((x, it) => x + it.quantity, 0), 0);
  const totalGrnAccepted = grns.reduce((s, g) => s + (g.totalAcceptedQty || 0), 0);
  const totalGrnDamaged = grns.reduce((s, g) => s + (g.totalDamagedQty || 0), 0);
  const grnAccuracyRate = totalOrderedUnits > 0 ? Math.round((totalGrnAccepted / totalOrderedUnits) * 1000) / 10 : 100;

  return {
    window: dash.window,
    kpis: dash.kpis,
    charts: dash.charts,
    taxSummary,
    grnMetrics: {
      totalGrnCount: grns.length,
      totalAcceptedUnits: totalGrnAccepted,
      totalDamagedUnits: totalGrnDamaged,
      grnAccuracyPercent: grnAccuracyRate,
    },
    invoices,
    payments,
    creditRepayments,
    purchaseHistory: orders,
  };
}
