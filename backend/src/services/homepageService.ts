import { Types } from 'mongoose';
import { Shop } from '../models/Business.js';
import { Category, Inventory, MasterProduct, Product } from '../models/Catalog.js';
import {
  DiscountRule,
  FlashSale,
  FlashSaleProduct,
  PromotionalBanner,
} from '../models/CustomerPromotions.js';
import { CatalogTaxonomy } from '../models/EnterpriseGovernance.js';
import {
  HOMEPAGE_SECTION_KEYS,
  HomepageConfig,
  HomepageSectionConfig,
  HomepageSectionKey,
  IHomepageSectionSnapshot,
} from '../models/HomepageManagement.js';
import { Order } from '../models/Orders.js';
import { Coupon } from '../models/Platform.js';
import { checkLocationServiceability } from './locationService.js';
import { syncPromotionLifecycles } from './promotionEngine.js';
import { calculateDiscountPct } from '../utils/money.js';
import { buildEligibleShopFilter } from './shopDiscoveryService.js';

const DEFAULT_SECTIONS: Array<{
  key: HomepageSectionKey;
  order: number;
  title: string;
  titleHi: string;
  subtitle: string;
  subtitleHi: string;
  itemLimit: number;
  visibilityRule: 'all' | 'authenticated' | 'guest';
  rankingMethod?: 'units_sold' | 'revenue' | 'rating' | 'featured' | 'personalized';
}> = [
  {
    key: 'hero_banners',
    order: 0,
    title: 'Promotional Spotlight & Offers',
    titleHi: 'विशेष ऑफ़र और बैनर',
    subtitle: 'Curated local grocery campaigns & seasonal savings',
    subtitleHi: 'स्थानीय किराना अभियान और मौसमी बचत',
    itemLimit: 8,
    visibilityRule: 'all',
  },
  {
    key: 'categories',
    order: 1,
    title: 'Shop by Category',
    titleHi: 'श्रेणी के अनुसार खरीदें',
    subtitle: 'Fresh produce, staples, dairy, beverages & daily essentials',
    subtitleHi: 'ताज़े फल-सब्ज़ियाँ, अनाज, डेयरी और दैनिक आवश्यकताएँ',
    itemLimit: 12,
    visibilityRule: 'all',
  },
  {
    key: 'popular_brands',
    order: 2,
    title: 'Popular Trusted Brands',
    titleHi: 'लोकप्रिय और विश्वसनीय ब्रांड',
    subtitle: 'Verified household brands in stock near you',
    subtitleHi: 'आपके क्षेत्र में उपलब्ध प्रमुख घरेलू ब्रांड',
    itemLimit: 12,
    visibilityRule: 'all',
    rankingMethod: 'featured',
  },
  {
    key: 'featured_products',
    order: 3,
    title: 'Featured Grocery Picks',
    titleHi: 'विशेष किराना उत्पाद',
    subtitle: 'Handpicked high-demand items from neighborhood stores',
    subtitleHi: 'पास के किराना स्टोर से चुनिंदा लोकप्रिय उत्पाद',
    itemLimit: 8,
    visibilityRule: 'all',
    rankingMethod: 'featured',
  },
  {
    key: 'nearby_shops',
    order: 4,
    title: 'Nearby Grocery Shops',
    titleHi: 'नज़दीकी किराना स्टोर',
    subtitle: 'Approved local stores delivering to your pincode',
    subtitleHi: 'आपके पिनकोड पर डिलीवरी करने वाले सत्यापित स्थानीय स्टोर',
    itemLimit: 6,
    visibilityRule: 'all',
  },
  {
    key: 'best_selling',
    order: 5,
    title: 'Best-Selling Essentials',
    titleHi: 'सबसे ज़्यादा बिकने वाले उत्पाद',
    subtitle: 'Most ordered items backed by real customer purchases',
    subtitleHi: 'ग्राहकों द्वारा सबसे अधिक ऑर्डर किए गए उत्पाद',
    itemLimit: 8,
    visibilityRule: 'all',
    rankingMethod: 'units_sold',
  },
  {
    key: 'special_offers',
    order: 6,
    title: 'Special Offers & Coupons',
    titleHi: 'विशेष ऑफ़र और कूपन',
    subtitle: 'Active store discounts and redeemable promo codes',
    subtitleHi: 'सक्रिय छूट नियम और प्रोमो कोड',
    itemLimit: 6,
    visibilityRule: 'all',
  },
  {
    key: 'flash_sales',
    order: 7,
    title: 'Live Flash Sales',
    titleHi: 'लाइव फ़्लैश सेल',
    subtitle: 'Limited-quantity time-bound savings with live inventory',
    subtitleHi: 'सीमित स्टॉक और सीमित समय की विशेष छूट',
    itemLimit: 8,
    visibilityRule: 'all',
  },
  {
    key: 'recently_purchased',
    order: 8,
    title: 'Buy Again — Recently Purchased',
    titleHi: 'दोबारा खरीदें — पिछली खरीदारी',
    subtitle: 'Quickly reorder essentials from your past orders',
    subtitleHi: 'अपने पिछले ऑर्डर से आसानी से दोबारा ऑर्डर करें',
    itemLimit: 8,
    visibilityRule: 'authenticated',
  },
  {
    key: 'recommended',
    order: 9,
    title: 'Recommended For You',
    titleHi: 'आपके लिए अनुशंसित',
    subtitle: 'Matched to your local availability and preferences',
    subtitleHi: 'आपके क्षेत्र और पसंद के अनुसार चुने गए उत्पाद',
    itemLimit: 8,
    visibilityRule: 'all',
    rankingMethod: 'personalized',
  },
];

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Number((2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

export async function ensureDefaultHomepageConfigAndSections() {
  let config = await HomepageConfig.findOneAndUpdate(
    { configKey: 'default' },
    {
      $setOnInsert: {
        configKey: 'default',
        sectionLayoutOrder: [...HOMEPAGE_SECTION_KEYS],
        draftLayoutOrder: [...HOMEPAGE_SECTION_KEYS],
        hasUnpublishedChanges: false,
        lastPublishedAt: new Date(),
      },
    },
    { upsert: true, new: true }
  );

  for (const s of DEFAULT_SECTIONS) {
    const snap: IHomepageSectionSnapshot = {
      isEnabled: true,
      title: s.title,
      titleHi: s.titleHi,
      subtitle: s.subtitle,
      subtitleHi: s.subtitleHi,
      itemLimit: s.itemLimit,
      rankingMethod: s.rankingMethod || 'featured',
      bestSellerDays: 30,
      visibilityRule: s.visibilityRule,
      targetPincodes: [],
      targetCities: [],
      startsAt: null,
      endsAt: null,
      customConfig: {},
    };
    await HomepageSectionConfig.findOneAndUpdate(
      { key: s.key },
      {
        $setOnInsert: {
          key: s.key,
          displayOrder: s.order,
          draftOrder: s.order,
          isPublished: true,
          ...snap,
          draft: snap,
        },
      },
      { upsert: true, new: true }
    );
  }

  return config!;
}

export async function buildPublicCustomerHomepagePayload(params: {
  pincode?: string;
  shopId?: string;
  lat?: number;
  lng?: number;
  userId?: Types.ObjectId | string;
  preview?: boolean;
}) {
  await syncPromotionLifecycles();
  const config = await ensureDefaultHomepageConfigAndSections();
  const now = new Date();
  const preview = Boolean(params.preview);
  const pincode = params.pincode?.trim() || config.defaultGuestPincode || '462001';
  const validPin = /^\d{6}$/.test(pincode) ? pincode : undefined;

  const pinFilter = validPin
    ? { $or: [{ targetPincodes: { $size: 0 } }, { targetPincodes: validPin }] }
    : {};

  // 1. Serviceability & Shops in pincode
  const shopQueryFilter = buildEligibleShopFilter({ pincode: validPin });
  if (params.shopId && /^[0-9a-fA-F]{24}$/.test(params.shopId)) {
    shopQueryFilter._id = new Types.ObjectId(params.shopId);
  }
  const [serviceability, allSectionDocs, shopsRaw] = await Promise.all([
    validPin
      ? checkLocationServiceability({ pincode: validPin, portal: 'b2c' }).catch(() => null)
      : Promise.resolve(null),
    HomepageSectionConfig.find().sort({ displayOrder: 1 }).lean(),
    Shop.find(shopQueryFilter)
      .sort({ isFeatured: -1, ratingAvg: -1 })
      .limit(30)
      .lean(),
  ]);

  const nearbyShops = shopsRaw.map((s) => {
    const coords = s.location?.coordinates;
    const distanceKm =
      params.lat !== undefined &&
      params.lng !== undefined &&
      !Number.isNaN(params.lat) &&
      !Number.isNaN(params.lng) &&
      Array.isArray(coords) &&
      coords.length === 2
        ? haversineKm(params.lat, params.lng, coords[1], coords[0])
        : null;
    const pinCfg = Array.isArray(s.serviceAreaConfigs)
      ? s.serviceAreaConfigs.find((c) => c.pincode === validPin && c.isActive !== false)
      : undefined;

    return {
      _id: String(s._id),
      name: s.name,
      slug: s.slug,
      shopType: s.shopType || 'Kirana / General Store',
      address: s.address,
      city: s.city,
      pincode: s.pincode,
      shopPhotoUrl: s.shopPhotoUrl || '',
      bannerImage: s.bannerImage || '',
      ratingAvg: Number(s.ratingCount || 0) > 0 ? Number(s.ratingAvg || 0) : 0,
      ratingCount: Number(s.ratingCount || 0),
      isFeatured: Boolean(s.isFeatured),
      isOpen: s.isOpen !== false,
      operatingHours: s.operatingHours || { open: '07:00', close: '22:00' },
      deliveryAvailable: pinCfg ? pinCfg.deliveryAvailable !== false : s.deliveryAvailable !== false,
      estimatedDeliveryMins: s.estimatedDeliveryMins || 25,
      minOrderPaise: pinCfg?.minOrderPaise ?? s.minOrderPaise ?? 0,
      deliveryChargePaise: pinCfg?.deliveryChargePaise ?? s.deliveryFeePaise ?? 0,
      freeDeliveryAbovePaise: s.freeDeliveryAbovePaise ?? 49900,
      distanceKm,
    };
  });

  const shopById = new Map(nearbyShops.map((s) => [s._id, s]));
  const eligibleShopIds = nearbyShops.map((s) => new Types.ObjectId(s._id));

  // 2. Eligible B2C products in customer's serviceable shops
  const productsRaw =
    eligibleShopIds.length > 0
      ? await Product.find({
          sellerType: 'shop',
          sellerId: { $in: eligibleShopIds },
          isActive: true,
          moderationStatus: 'approved',
          approvalStatus: { $nin: ['rejected', 'draft', 'pending', 'pending_approval', 'submitted'] },
          status: { $nin: ['rejected', 'inactive', 'discontinued', 'suspended', 'archived', 'draft', 'pending', 'pending_approval'] },
        })
          .populate('categoryId', 'name nameI18n slug imageUrl icon')
          .sort({ isFeatured: -1, ratingAvg: -1, createdAt: -1 })
          .limit(120)
          .lean()
      : [];

  const prodIds = productsRaw.map((p) => p._id);
  const masterIds = productsRaw.map((p) => p.masterProductId).filter(Boolean);

  const [invRows, masterRows, categoriesRaw, brandTaxRaw, promoBanners, activeFlashSales, couponsRaw, rulesRaw] =
    await Promise.all([
      prodIds.length > 0 ? Inventory.find({ productId: { $in: prodIds } }).lean() : Promise.resolve([]),
      masterIds.length > 0
        ? MasterProduct.find({ _id: { $in: masterIds } }).select('isActive status').lean()
        : Promise.resolve([]),
      Category.find({ isActive: true, isVisible: { $ne: false } }).sort({ displayOrder: 1, name: 1 }).lean(),
      CatalogTaxonomy.find({ kind: 'brand', isActive: true }).sort({ isFeatured: -1, displayOrder: 1, name: 1 }).lean(),
      PromotionalBanner.find({
        isActive: true,
        ...(preview ? {} : { lifecycleStatus: 'active', startsAt: { $lte: now }, endsAt: { $gt: now } }),
        ...pinFilter,
      })
        .sort({ displayPriority: 1, createdAt: -1 })
        .limit(16)
        .lean(),
      FlashSale.find({
        isActive: true,
        lifecycleStatus: 'active',
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        ...pinFilter,
      })
        .sort({ priority: 1, endsAt: 1 })
        .limit(6)
        .lean(),
      Coupon.find({
        isActive: true,
        targetChannel: { $in: ['b2c', 'both'] },
        validFrom: { $lte: now },
        validUntil: { $gte: now },
        $expr: { $lt: ['$usedCount', '$usageLimit'] },
        ...pinFilter,
      })
        .sort({ priority: 1, createdAt: -1 })
        .limit(12)
        .lean(),
      DiscountRule.find({
        isActive: true,
        lifecycleStatus: 'active',
        startsAt: { $lte: now },
        endsAt: { $gt: now },
        ...pinFilter,
      })
        .sort({ priority: 1, createdAt: -1 })
        .limit(12)
        .lean(),
    ]);

  const invByProd = new Map(invRows.map((i) => [String(i.productId), i]));
  const masterMap = new Map(masterRows.map((m) => [String(m._id), m]));

  // Flash sale pricing overlay map
  const activeFsIds = activeFlashSales.map((fs) => fs._id);
  const fsProdRows =
    activeFsIds.length > 0
      ? await FlashSaleProduct.find({
          flashSaleId: { $in: activeFsIds },
          isActive: true,
          remainingPromoQty: { $gt: 0 },
        })
          .populate('productId', 'name nameI18n brand unit packSize images mrpPaise sellingPricePaise sellerId categoryId isActive moderationStatus')
          .lean()
      : [];
  const fsById = new Map(activeFlashSales.map((f) => [String(f._id), f]));
  const flashPriceByProdId = new Map<string, { promoPaise: number; flashSaleEndsAt?: Date; remainingQty: number }>();
  for (const fp of fsProdRows) {
    const prodObj = fp.productId as unknown as { _id?: Types.ObjectId } | null;
    if (!prodObj?._id) continue;
    const pid = String(prodObj._id);
    const fs = fsById.get(String(fp.flashSaleId));
    flashPriceByProdId.set(pid, {
      promoPaise: fp.promotionalPricePaise,
      flashSaleEndsAt: fs?.endsAt,
      remainingQty: fp.remainingPromoQty,
    });
  }

  const eligibleProducts = productsRaw
    .filter((p) => {
      if (p.masterProductId) {
        const mp = masterMap.get(String(p.masterProductId));
        if (mp && (!mp.isActive || ['rejected', 'inactive', 'discontinued', 'suspended', 'archived'].includes(String(mp.status)))) {
          return false;
        }
      }
      const inv = invByProd.get(String(p._id));
      return (inv?.availableStock ?? 0) > 0;
    })
    .map((p) => {
      const pid = String(p._id);
      const shop = shopById.get(String(p.sellerId));
      const inv = invByProd.get(pid);
      const fsInfo = flashPriceByProdId.get(pid);
      const effectiveSellingPaise = fsInfo ? Math.min(p.sellingPricePaise, fsInfo.promoPaise) : p.sellingPricePaise;
      return {
        ...p,
        _id: pid,
        sellerId: String(p.sellerId),
        sellingPricePaise: effectiveSellingPaise,
        promotionalPricePaise: fsInfo?.promoPaise,
        flashSaleEndsAt: fsInfo?.flashSaleEndsAt,
        availableStock: inv?.availableStock ?? 0,
        discountPct: calculateDiscountPct(p.mrpPaise, effectiveSellingPaise),
        sellerInfo: shop
          ? {
              name: shop.name,
              slug: shop.slug,
              estimatedDeliveryMins: shop.estimatedDeliveryMins,
            }
          : null,
      };
    });

  const prodMap = new Map(eligibleProducts.map((p) => [p._id, p]));

  // 3. Build section metadata (published vs preview draft)
  const rawSecByKey = new Map(allSectionDocs.map((s) => [s.key, s]));
  const rawOrder = (preview ? config.draftLayoutOrder : config.sectionLayoutOrder) || [...HOMEPAGE_SECTION_KEYS];
  const layoutOrder: HomepageSectionKey[] = Array.from(
    new Set([...rawOrder, ...HOMEPAGE_SECTION_KEYS])
  ).filter((k): k is HomepageSectionKey => (HOMEPAGE_SECTION_KEYS as readonly string[]).includes(k));

  const sections = layoutOrder
    .map((key, idx) => {
      const doc = rawSecByKey.get(key);
      const snap = preview && doc?.draft ? doc.draft : doc;
      if (!snap) return null;
      const inSchedule =
        (!snap.startsAt || new Date(snap.startsAt) <= now) &&
        (!snap.endsAt || new Date(snap.endsAt) > now);
      const targetPins = Array.isArray(snap.targetPincodes) ? snap.targetPincodes : [];
      const matchesPin = targetPins.length === 0 || !validPin || targetPins.includes(validPin);
      const matchesAuth =
        snap.visibilityRule === 'all' ||
        (snap.visibilityRule === 'authenticated' && Boolean(params.userId)) ||
        (snap.visibilityRule === 'guest' && !params.userId);
      const isVisibleNow = Boolean(snap.isEnabled) && inSchedule && matchesPin && matchesAuth;

      return {
        key,
        order: idx,
        isEnabled: Boolean(snap.isEnabled),
        isVisibleNow,
        scheduledOutOfWindow: !inSchedule,
        title: snap.title,
        titleHi: snap.titleHi || snap.title,
        subtitle: snap.subtitle || '',
        subtitleHi: snap.subtitleHi || snap.subtitle || '',
        itemLimit: snap.itemLimit || 8,
        rankingMethod: snap.rankingMethod || 'featured',
        bestSellerDays: snap.bestSellerDays || 30,
        visibilityRule: snap.visibilityRule || 'all',
        targetPincodes: targetPins,
        startsAt: snap.startsAt || null,
        endsAt: snap.endsAt || null,
        customConfig: snap.customConfig || {},
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .filter((s) => (preview ? true : s.isVisibleNow));

  const secMap = new Map(sections.map((s) => [s.key, s]));

  // 4. Categories & Subcategories (with live location product counts)
  const catCountMap = new Map<string, number>();
  for (const p of eligibleProducts) {
    const cObj = p.categoryId as unknown as { _id?: Types.ObjectId | string } | string;
    const cid = typeof cObj === 'object' && cObj?._id ? String(cObj._id) : typeof cObj === 'string' ? cObj : '';
    if (cid) catCountMap.set(cid, (catCountMap.get(cid) || 0) + 1);
  }
  const childCatsByParent = new Map<string, Array<{ _id: string; name: string; slug: string }>>();
  for (const c of categoriesRaw) {
    if (c.parentCategoryId) {
      const pk = String(c.parentCategoryId);
      const list = childCatsByParent.get(pk) || [];
      list.push({ _id: String(c._id), name: c.name, slug: c.slug });
      childCatsByParent.set(pk, list);
    }
  }
  const catLimit = secMap.get('categories')?.itemLimit ?? 12;
  const categories = categoriesRaw
    .filter((c) => !c.parentCategoryId)
    .map((c) => ({
      _id: String(c._id),
      name: c.name,
      nameI18n: c.nameI18n,
      slug: c.slug,
      description: c.description || '',
      imageUrl: c.imageUrl || '',
      bannerUrl: c.bannerUrl || '',
      icon: c.icon || '',
      displayOrder: c.displayOrder || 0,
      productCount: catCountMap.get(String(c._id)) || 0,
      subcategories: childCatsByParent.get(String(c._id)) || [],
    }))
    .slice(0, catLimit);

  // 5. Location-Aware Popular Brands
  const brandCountMap = new Map<string, number>();
  const brandSampleProdMap = new Map<string, string>();
  for (const p of eligibleProducts) {
    const bKey = String(p.brand || '').trim().toLowerCase();
    if (!bKey) continue;
    brandCountMap.set(bKey, (brandCountMap.get(bKey) || 0) + 1);
    if (!brandSampleProdMap.has(bKey)) brandSampleProdMap.set(bKey, p._id);
  }
  const brandLimit = secMap.get('popular_brands')?.itemLimit ?? 12;
  const popularBrands = brandTaxRaw
    .map((b) => {
      const bKey = b.name.trim().toLowerCase();
      return {
        _id: String(b._id),
        name: b.name,
        nameHi: b.nameHi || b.name,
        description: b.description || '',
        logoUrl: b.logoUrl || b.imageUrl || '',
        isFeatured: Boolean(b.isFeatured),
        displayOrder: b.displayOrder || 0,
        productCount: brandCountMap.get(bKey) || 0,
        sampleProductId: brandSampleProdMap.get(bKey),
      };
    })
    .filter((b) => b.productCount > 0)
    .slice(0, brandLimit);

  // 6. Featured Products
  const featSec = secMap.get('featured_products');
  const explicitFeatIds = Array.isArray(featSec?.customConfig?.productIds)
    ? (featSec!.customConfig!.productIds as string[]).map(String)
    : [];
  const featLimit = featSec?.itemLimit ?? 8;
  let featuredProducts =
    explicitFeatIds.length > 0
      ? explicitFeatIds.map((id) => prodMap.get(id)).filter((x): x is NonNullable<typeof x> => Boolean(x))
      : eligibleProducts.filter((p) => p.isFeatured);
  if (featuredProducts.length === 0) {
    featuredProducts = eligibleProducts.slice(0, featLimit);
  }
  featuredProducts = featuredProducts.slice(0, featLimit);

  // 7. Best-Selling Products (Real Order Aggregation)
  const bestSec = secMap.get('best_selling');
  const bestLimit = bestSec?.itemLimit ?? 8;
  const bestDays = bestSec?.bestSellerDays || config.defaultRankingWindowDays || 30;
  const bestSince = new Date(now.getTime() - bestDays * 24 * 60 * 60 * 1000);
  const bestAgg = await Order.aggregate([
    {
      $match: {
        orderType: 'b2c',
        status: { $nin: ['cancelled', 'rejected'] },
        createdAt: { $gte: bestSince },
        ...(prodIds.length > 0 ? { 'items.productId': { $in: prodIds } } : {}),
      },
    },
    { $unwind: '$items' },
    {
      $group: {
        _id: '$items.productId',
        unitsSold: { $sum: '$items.quantity' },
        revenuePaise: { $sum: '$items.totalPaise' },
      },
    },
    {
      $sort:
        bestSec?.rankingMethod === 'revenue'
          ? { revenuePaise: -1, unitsSold: -1 }
          : { unitsSold: -1, revenuePaise: -1 },
    },
    { $limit: 40 },
  ]);

  let bestSellingProducts = bestAgg
    .map((row) => {
      const p = prodMap.get(String(row._id));
      if (!p) return null;
      return {
        ...p,
        unitsSold: Number(row.unitsSold || 0),
        revenuePaise: Number(row.revenuePaise || 0),
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, bestLimit);

  if (bestSellingProducts.length === 0) {
    bestSellingProducts = eligibleProducts
      .filter((p) => p.isBestSeller)
      .slice(0, bestLimit)
      .map((p) => ({ ...p, unitsSold: 0, revenuePaise: 0 }));
  }

  // 8. Special Offers (Coupons + Discount Rules)
  const offerLimit = secMap.get('special_offers')?.itemLimit ?? 6;
  const specialOffers = [
    ...couponsRaw.map((c) => ({
      id: String(c._id),
      source: 'coupon' as const,
      code: c.code,
      title: c.title,
      titleHi: c.title,
      description: `Min order ${formatMinINR(c.minOrderPaise || 0)}`,
      discountType: c.discountType,
      discountValue: c.discountValue,
      minOrderPaise: c.minOrderPaise || 0,
      endsAt: c.validUntil,
    })),
    ...rulesRaw.map((r) => ({
      id: String(r._id),
      source: 'discount_rule' as const,
      code: r.code,
      title: r.name,
      titleHi: r.nameHi || r.name,
      description: r.description || `Min cart ${formatMinINR(r.minCartPaise || 0)}`,
      discountType: r.discountType,
      discountValue: r.discountValue,
      minOrderPaise: r.minCartPaise || 0,
      endsAt: r.endsAt,
    })),
  ].slice(0, offerLimit);

  // 9. Flash Sales Products filtered by local eligibility
  const flashLimit = secMap.get('flash_sales')?.itemLimit ?? 8;
  const activeFlashSaleProducts = fsProdRows
    .map((fp) => {
      const rawP = fp.productId as unknown as { _id?: Types.ObjectId } | null;
      if (!rawP?._id) return null;
      const eligible = prodMap.get(String(rawP._id));
      if (!eligible) return null;
      const fs = fsById.get(String(fp.flashSaleId));
      return {
        _id: String(fp._id),
        flashSaleId: String(fp.flashSaleId),
        flashSaleName: fs?.name || 'Flash Sale',
        flashSaleEndsAt: fs?.endsAt || null,
        product: eligible,
        originalPricePaise: fp.originalPricePaise,
        promotionalPricePaise: fp.promotionalPricePaise,
        discountPct: calculateDiscountPct(fp.originalPricePaise, fp.promotionalPricePaise),
        remainingPromoQty: fp.remainingPromoQty,
        totalPromoQty: fp.totalPromoQty,
        perCustomerLimit: fp.perCustomerLimit,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, flashLimit);

  // 10. Recently Purchased Products (strictly scoped to authenticated user's own B2C orders)
  const recBoughtLimit = secMap.get('recently_purchased')?.itemLimit ?? 8;
  let recentlyPurchased: Array<
    (typeof eligibleProducts)[number] & {
      lastOrderId: string;
      lastPurchasedAt: Date;
      previousQty: number;
    }
  > = [];

  if (params.userId) {
    const userOrders = await Order.find({
      buyerId: new Types.ObjectId(String(params.userId)),
      orderType: 'b2c',
      status: { $nin: ['cancelled', 'rejected'] },
    })
      .sort({ createdAt: -1 })
      .limit(10)
      .select('_id createdAt items')
      .lean();

    const seenProd = new Set<string>();
    for (const ord of userOrders) {
      for (const item of ord.items || []) {
        const pid = String(item.productId);
        if (seenProd.has(pid)) continue;
        const curProd = prodMap.get(pid);
        if (!curProd) continue;
        seenProd.add(pid);
        recentlyPurchased.push({
          ...curProd,
          lastOrderId: String(ord._id),
          lastPurchasedAt: ord.createdAt || new Date(),
          previousQty: item.quantity || 1,
        });
        if (recentlyPurchased.length >= recBoughtLimit) break;
      }
      if (recentlyPurchased.length >= recBoughtLimit) break;
    }
  }

  // 11. Recommended Products (purchased categories boost -> popular fallback)
  const recoLimit = secMap.get('recommended')?.itemLimit ?? 8;
  const preferredCatIds = new Set<string>();
  for (const rp of recentlyPurchased) {
    const cObj = rp.categoryId as unknown as { _id?: Types.ObjectId | string } | string;
    const cid = typeof cObj === 'object' && cObj?._id ? String(cObj._id) : typeof cObj === 'string' ? cObj : '';
    if (cid) preferredCatIds.add(cid);
  }
  const recommendedProducts = [...eligibleProducts]
    .sort((a, b) => {
      const aCat = typeof a.categoryId === 'object' && (a.categoryId as { _id?: Types.ObjectId })?._id ? String((a.categoryId as { _id?: Types.ObjectId })._id) : '';
      const bCat = typeof b.categoryId === 'object' && (b.categoryId as { _id?: Types.ObjectId })?._id ? String((b.categoryId as { _id?: Types.ObjectId })._id) : '';
      const aBoost = preferredCatIds.has(aCat) ? 1 : 0;
      const bBoost = preferredCatIds.has(bCat) ? 1 : 0;
      if (aBoost !== bBoost) return bBoost - aBoost;
      return (b.ratingAvg || 0) - (a.ratingAvg || 0);
    })
    .slice(0, recoLimit);

  // 12. Hero Banners formatted for carousel
  const bannerLimit = secMap.get('hero_banners')?.itemLimit ?? 8;
  const banners = promoBanners.slice(0, bannerLimit).map((b) => ({
    id: String(b._id),
    code: b.code,
    title: b.title,
    titleHi: b.titleHi || b.title,
    subtitle: b.subtitle || b.description || '',
    subtitleHi: b.subtitleHi || b.subtitle || b.description || '',
    badge: b.linkedCouponCode || b.displayPosition.replace(/_/g, ' ').toUpperCase(),
    imageUrl: b.desktopImageUrl,
    mobileImageUrl: b.mobileImageUrl || b.desktopImageUrl,
    ctaText: b.ctaText || 'Shop Now',
    ctaTextHi: b.ctaTextHi || 'अभी खरीदें',
    targetPath:
      b.ctaDestination ||
      (b.linkedProductId ? `/product/${String(b.linkedProductId)}` : '/marketplace'),
    displayPosition: b.displayPosition,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
  }));

  const shopLimit = secMap.get('nearby_shops')?.itemLimit ?? 6;
  const openShopsCount = nearbyShops.filter((s) => s.isOpen !== false).length;
  const etaValues = nearbyShops.map((s) => Number(s.estimatedDeliveryMins || 0)).filter((m) => m > 0);
  const avgEtaMins = etaValues.length > 0 ? Math.round(etaValues.reduce((a, b) => a + b, 0) / etaValues.length) : null;

  return {
    preview,
    serverTime: now.toISOString(),
    pincode: validPin || config.defaultGuestPincode,
    serviceable: Boolean(serviceability?.isServiceable && nearbyShops.length > 0),
    serviceability,
    storeStats: {
      totalStores: nearbyShops.length,
      activeStores: nearbyShops.length,
      openStores: openShopsCount,
      avgEtaMins,
    },
    settings: {
      enableGuestCart: config.enableGuestCart,
      enableAnalyticsTracking: config.enableAnalyticsTracking,
      autoRefreshSeconds: config.autoRefreshSeconds,
      heroAutoRotateMs: config.heroAutoRotateMs,
      lastPublishedAt: config.lastPublishedAt,
    },
    layout: sections.map((s) => s.key),
    sections,
    banners,
    categories,
    popularBrands,
    brands: popularBrands.map((b) => b.name),
    featuredProducts,
    nearbyShops: nearbyShops.slice(0, shopLimit),
    bestSellingProducts,
    specialOffers,
    activeCoupons: couponsRaw,
    activeFlashSales,
    activeFlashSaleProducts,
    flashSales: eligibleProducts.filter((p) => p.discountPct >= 5).slice(0, flashLimit),
    recentlyPurchased,
    recommendedProducts,
  };
}

function formatMinINR(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
}
