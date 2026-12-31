import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Award,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Flame,
  History,
  MapPin,
  Percent,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Store,
  Tag,
  Truck,
  Zap,
} from 'lucide-react';
import { api, API_BASE_URL, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { ProductCard, ProductItem } from '../../components/ProductCard';
import { DynamicGradientBackground } from '../../components/gradient/MouseGradientSystem';
import { formatINR, getProductArt, getProductFallbackSvg } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeField } from '../../i18n/helpers';

interface HomepageSectionMeta {
  key: string;
  order: number;
  isEnabled: boolean;
  isVisibleNow: boolean;
  title: string;
  titleHi?: string;
  subtitle?: string;
  subtitleHi?: string;
  itemLimit?: number;
}

interface HeroBannerItem {
  id: string;
  code?: string;
  title: string;
  titleHi?: string;
  subtitle?: string;
  subtitleHi?: string;
  badge?: string;
  imageUrl?: string;
  mobileImageUrl?: string;
  ctaText?: string;
  ctaTextHi?: string;
  targetPath: string;
}

interface CategoryItem {
  _id: string;
  name: string;
  nameI18n?: { en?: string; hi?: string };
  slug: string;
  icon?: string;
  imageUrl?: string;
  productCount?: number;
  subcategories?: Array<{ _id: string; name: string; nameI18n?: { en?: string; hi?: string }; slug: string }>;
}

interface PopularBrandItem {
  _id: string;
  name: string;
  slug: string;
  logoUrl?: string;
  productCount?: number;
  isFeatured?: boolean;
}

interface StoreSummary {
  _id: string;
  name: string;
  slug: string;
  shopType?: string;
  address?: string;
  city?: string;
  pincode?: string;
  shopPhotoUrl?: string;
  bannerImage?: string;
  ratingAvg?: number;
  ratingCount?: number;
  isOpen?: boolean;
  operatingHours?: { open?: string; close?: string };
  deliveryAvailable?: boolean;
  estimatedDeliveryMins?: number;
  minOrderPaise?: number;
  deliveryChargePaise?: number;
  freeDeliveryAbovePaise?: number;
  distanceKm?: number | null;
}

interface SpecialOfferItem {
  id: string;
  source: 'coupon' | 'discount_rule';
  code?: string;
  title: string;
  titleHi?: string;
  description?: string;
  discountType: string;
  discountValue: number;
  minOrderPaise?: number;
  endsAt?: string;
}

interface FlashSaleProductCardItem {
  _id: string;
  flashSaleId: string;
  flashSaleName: string;
  flashSaleEndsAt?: string | null;
  product: ProductItem;
  originalPricePaise: number;
  promotionalPricePaise: number;
  discountPct: number;
  remainingPromoQty: number;
  totalPromoQty: number;
}

interface ReviewItem {
  _id: string;
  rating: number;
  comment?: string;
  userId?: { fullName?: string } | null;
  createdAt?: string;
}

interface FaqItem {
  _id: string;
  question: string;
  questionI18n?: { en?: string; hi?: string };
  answer: string;
  answerI18n?: { en?: string; hi?: string };
}

function resolveMediaUrl(url?: string): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('/images/')) {
    return url;
  }
  return url.startsWith('/api/') ? `${API_BASE_URL.replace(/\/api$/, '')}${url}` : `${API_BASE_URL}${url}`;
}

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return '00:00:00';
  const totalSec = Math.floor(msRemaining / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export function HomePage() {
  const { t, isHindi, language } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const {
    user,
    pincode,
    areaName,
    selectedShopId,
    selectedShopName,
    guestCart,
    addToGuestCart,
    updateGuestCartQty,
    setLocation,
    setSelectedShop,
    setSearchDrawerOpen,
    setCartDrawerOpen,
  } = useAppStore();

  const [bannerIdx, setBannerIdx] = useState(0);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string>('');
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());
  const [reordering, setReordering] = useState(false);

  const { data: homepageFeed, isLoading: feedLoading } = useQuery({
    queryKey: ['homepage-feed', pincode, selectedShopId || '', Boolean(user)],
    queryFn: async () =>
      (await api.get(`/homepage-feed?pincode=${pincode}${selectedShopId ? `&shopId=${selectedShopId}` : ''}`)).data.data,
    refetchInterval: 60_000,
  });

  const { data: cartData } = useQuery({
    queryKey: ['cart', 'b2c', Boolean(user), pincode],
    queryFn: async () => (await api.get(`/carts?mode=b2c&pincode=${pincode}`)).data.data,
    enabled: Boolean(user),
  });

  const { data: wishlist = [] } = useQuery({
    queryKey: ['wishlist', Boolean(user)],
    queryFn: async () => (await api.get('/users/wishlist')).data.data || [],
    enabled: Boolean(user),
    staleTime: 60_000,
  });

  const { data: featuredReviews = [] } = useQuery<ReviewItem[]>({
    queryKey: ['featured-reviews'],
    queryFn: async () => (await api.get('/reviews/featured')).data.data || [],
  });

  const { data: faqs = [] } = useQuery<FaqItem[]>({
    queryKey: ['faqs'],
    queryFn: async () => (await api.get('/faqs')).data.data || [],
  });

  const { data: serviceablePincodes = [] } = useQuery<
    Array<{ pincode: string; areaName: string; city?: string }>
  >({
    queryKey: ['pincodes'],
    queryFn: async () => (await api.get('/pincodes')).data.data || [],
    staleTime: 5 * 60_000,
  });

  const banners: HeroBannerItem[] = homepageFeed?.banners || [];
  const categories: CategoryItem[] = homepageFeed?.categories || [];
  const popularBrands: PopularBrandItem[] = homepageFeed?.popularBrands || [];
  const featuredProducts: ProductItem[] = homepageFeed?.featuredProducts || [];
  const nearbyShops: StoreSummary[] = homepageFeed?.nearbyShops || [];
  const bestSellers: Array<ProductItem & { unitsSold?: number }> = homepageFeed?.bestSellingProducts || [];
  const specialOffers: SpecialOfferItem[] = homepageFeed?.specialOffers || [];
  const flashSaleProducts: FlashSaleProductCardItem[] = homepageFeed?.activeFlashSaleProducts || [];
  const fallbackFlashItems: ProductItem[] = homepageFeed?.flashSales || [];
  const recentlyPurchased: Array<ProductItem & { lastOrderId?: string; previousQty?: number }> =
    homepageFeed?.recentlyPurchased || [];
  const recommendedProducts: ProductItem[] = homepageFeed?.recommendedProducts || [];
  const sections: HomepageSectionMeta[] = homepageFeed?.sections || [];

  const serverOffsetMs = useMemo(() => {
    if (!homepageFeed?.serverTime) return 0;
    const srv = new Date(homepageFeed.serverTime).getTime();
    return Number.isFinite(srv) ? srv - Date.now() : 0;
  }, [homepageFeed?.serverTime]);

  const earliestFlashEndMs = useMemo(() => {
    const ends = flashSaleProducts
      .map((f) => (f.flashSaleEndsAt ? new Date(f.flashSaleEndsAt).getTime() : 0))
      .filter((tMs) => tMs > 0);
    return ends.length > 0 ? Math.min(...ends) : 0;
  }, [flashSaleProducts]);

  useEffect(() => {
    if (earliestFlashEndMs <= 0) return;
    const timer = window.setInterval(() => setNowTickMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [earliestFlashEndMs]);

  useEffect(() => {
    if (banners.length <= 1) return;
    const rotateMs = Math.max(3000, Number(homepageFeed?.settings?.heroAutoRotateMs || 5500));
    const timer = window.setInterval(() => {
      setBannerIdx((prev) => (prev + 1) % banners.length);
    }, rotateMs);
    return () => window.clearInterval(timer);
  }, [banners.length, homepageFeed?.settings?.heroAutoRotateMs]);

  useEffect(() => {
    if (bannerIdx >= banners.length && banners.length > 0) {
      setBannerIdx(0);
    }
  }, [bannerIdx, banners.length]);

  const minEtaMins = useMemo(() => {
    if (typeof homepageFeed?.storeStats?.avgEtaMins === 'number' && homepageFeed.storeStats.avgEtaMins > 0) {
      return Number(homepageFeed.storeStats.avgEtaMins);
    }
    const etas = nearbyShops.map((s) => Number(s.estimatedDeliveryMins || 0)).filter((m) => m > 0);
    return etas.length > 0 ? Math.round(etas.reduce((a, b) => a + b, 0) / etas.length) : 0;
  }, [homepageFeed?.storeStats?.avgEtaMins, nearbyShops]);

  const wishlistSet = useMemo(() => {
    const ids = new Set<string>((user?.wishlistProductIds || []).map(String));
    for (const w of wishlist as Array<{ _id?: string }>) {
      if (w?._id) ids.add(String(w._id));
    }
    return ids;
  }, [user?.wishlistProductIds, wishlist]);

  const cartQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    if (user) {
      for (const i of cartData?.items || []) {
        const pid = typeof i.productId === 'object' ? String(i.productId._id) : String(i.productId);
        map.set(pid, i.quantity);
      }
    } else {
      for (const g of guestCart) {
        map.set(g.productId, g.quantity);
      }
    }
    return map;
  }, [user, cartData?.items, guestCart]);

  const trackEvent = (
    eventType: 'homepage_view' | 'banner_impression' | 'banner_click' | 'product_click' | 'add_to_cart' | 'shop_click',
    payload: {
      sectionKey?: string;
      entityType?: 'banner' | 'product' | 'category' | 'brand' | 'shop' | 'flash_sale' | 'offer';
      entityId?: string;
    } = {}
  ) => {
    if (homepageFeed?.settings?.enableAnalyticsTracking === false) return;
    void api.post('/homepage-events', { eventType, pincode, ...payload }).catch(() => undefined);
  };

  useEffect(() => {
    if (!homepageFeed?.pincode) return;
    trackEvent('homepage_view');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homepageFeed?.pincode, Boolean(user)]);

  const findProductById = (productId: string): ProductItem | undefined => {
    const pools = [
      featuredProducts,
      bestSellers,
      recommendedProducts,
      recentlyPurchased,
      fallbackFlashItems,
      flashSaleProducts.map((f) => f.product),
    ];
    for (const list of pools) {
      const hit = list.find((p) => p._id === productId);
      if (hit) return hit;
    }
    return undefined;
  };

  const handleAdd = async (productId: string, quantity: number, sectionKey?: string, variantId?: string) => {
    trackEvent('add_to_cart', { sectionKey, entityType: 'product', entityId: productId });
    if (!user) {
      if (homepageFeed?.settings?.enableGuestCart === false) {
        navigate('/login');
        return;
      }
      const p = findProductById(productId);
      if (!p) return;
      const v = variantId ? (p.variants || []).find((vx) => vx.variantId === variantId) : undefined;
      addToGuestCart({
        productId: p._id,
        variantId: v?.variantId,
        variantLabel: v?.label || v?.packSize,
        name: p.name,
        nameHi: p.nameI18n?.hi,
        brand: p.brand,
        packSize: v?.packSize || p.packSize,
        unit: v?.unit || p.unit,
        image: v?.imageUrl || p.images?.[0],
        sellerId: p.sellerId,
        sellerName: p.sellerInfo?.name,
        sellingPricePaise: v?.sellingPricePaise ?? v?.wholesalePricePaise ?? p.sellingPricePaise,
        mrpPaise: v?.mrpPaise ?? p.mrpPaise,
        quantity,
      });
      setActionMsg(t('customer:home.guestCartAdded'));
      window.setTimeout(() => setActionMsg(''), 2200);
      return;
    }
    try {
      await api.post('/carts/items', { mode: 'b2c', productId, quantity, pincode, ...(variantId ? { variantId } : {}) });
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (err) {
      setActionMsg(getApiError(err));
    }
  };

  const handleUpdateQty = async (productId: string, quantity: number, variantId?: string) => {
    if (!user) {
      updateGuestCartQty(productId, quantity, variantId);
      return;
    }
    try {
      await api.patch(`/carts/items/${productId}`, { mode: 'b2c', quantity, ...(variantId ? { variantId } : {}) });
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (err) {
      setActionMsg(getApiError(err));
    }
  };

  const handleToggleWishlist = async (productId: string) => {
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      await api.post(`/users/wishlist/${productId}`);
      await Promise.all([qc.invalidateQueries({ queryKey: ['me'] }), qc.invalidateQueries({ queryKey: ['wishlist'] })]);
    } catch (err) {
      setActionMsg(getApiError(err));
    }
  };

  const handleReorderLast = async (orderId: string) => {
    if (!user || !orderId || reordering) return;
    setReordering(true);
    try {
      await api.post(`/carts/reorder/${orderId}`, { pincode });
      await qc.invalidateQueries({ queryKey: ['cart'] });
      setCartDrawerOpen(true);
    } catch (err) {
      setActionMsg(getApiError(err));
    } finally {
      setReordering(false);
    }
  };

  const copyCoupon = (code: string) => {
    void navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    window.setTimeout(() => setCopiedCode(null), 2000);
  };

  const secTitle = (sec: HomepageSectionMeta, fallbackEn: string, fallbackHi: string) =>
    isHindi ? sec.titleHi || sec.title || fallbackHi : sec.title || fallbackEn;

  const secSubtitle = (sec: HomepageSectionMeta) =>
    isHindi ? sec.subtitleHi || sec.subtitle || '' : sec.subtitle || '';

  const renderSectionHeader = (
    sec: HomepageSectionMeta,
    fallbackEn: string,
    fallbackHi: string,
    viewAllTo?: string,
    icon?: React.ReactNode
  ) => (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <div className="flex items-center gap-2">
          {icon}
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            {secTitle(sec, fallbackEn, fallbackHi)}
          </h2>
        </div>
        {secSubtitle(sec) && <p className="text-xs sm:text-sm text-slate-500 mt-0.5">{secSubtitle(sec)}</p>}
      </div>
      {viewAllTo && (
        <Link
          to={viewAllTo}
          className="inline-flex items-center gap-1 text-xs font-extrabold text-blue-600 hover:text-blue-700"
        >
          {t('common:actions.viewAll')} <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      )}
    </div>
  );

  const renderSection = (sec: HomepageSectionMeta) => {
    if (!sec.isVisibleNow) return null;

    switch (sec.key) {
      case 'hero_banners': {
        const activeBanner = banners[bannerIdx] || banners[0];
        const primaryCoupon = specialOffers.find((o) => Boolean(o.code));
        const hasStores = nearbyShops.length > 0;
        const primarySuggestedPin = serviceablePincodes.find((p) => p.pincode !== pincode) || serviceablePincodes[0];
        return (
          <DynamicGradientBackground key={sec.key} variant="atmosphere" glowRole="hero" className="pt-5 sm:pt-8 pb-6 sm:pb-8">
            <div className="max-w-7xl mx-auto px-3 sm:px-6 space-y-5 relative z-10">
              {activeBanner ? (
                <div className="relative rounded-3xl overflow-hidden border border-slate-200/80 shadow-lg bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-900 text-white min-h-[250px] sm:min-h-[320px] flex items-center">
                  {activeBanner.imageUrl && (
                    <picture>
                      {activeBanner.mobileImageUrl && (
                        <source media="(max-width: 640px)" srcSet={resolveMediaUrl(activeBanner.mobileImageUrl)} />
                      )}
                      <img
                        src={resolveMediaUrl(activeBanner.imageUrl)}
                        alt={isHindi ? activeBanner.titleHi || activeBanner.title : activeBanner.title}
                        fetchPriority="high"
                        decoding="async"
                        className="absolute inset-0 w-full h-full object-cover opacity-35"
                      />
                    </picture>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-r from-slate-950/90 via-slate-900/70 to-transparent" />
                  <div className="relative z-10 p-6 sm:p-10 max-w-2xl space-y-4">
                    <div className="inline-flex items-center gap-2 bg-white/15 backdrop-blur-md border border-white/25 px-3 py-1 rounded-full text-xs font-bold">
                      <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                      <span>{activeBanner.badge || t('customer:home.badge', { pincode })}</span>
                    </div>
                    <h1 className="text-3xl sm:text-5xl font-black tracking-tight leading-tight">
                      {isHindi ? activeBanner.titleHi || activeBanner.title : activeBanner.title}
                    </h1>
                    {(activeBanner.subtitle || activeBanner.subtitleHi) && (
                      <p className="text-sm sm:text-base text-slate-200 max-w-xl">
                        {isHindi ? activeBanner.subtitleHi || activeBanner.subtitle : activeBanner.subtitle}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <Link
                        to={activeBanner.targetPath || '/marketplace'}
                        onClick={() =>
                          trackEvent('banner_click', {
                            sectionKey: 'hero_banners',
                            entityType: 'banner',
                            entityId: activeBanner.id,
                          })
                        }
                        className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm shadow-lg transition-transform hover:-translate-y-0.5"
                      >
                        {isHindi ? activeBanner.ctaTextHi || activeBanner.ctaText : activeBanner.ctaText}
                        <ArrowRight className="w-4 h-4" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => setSearchDrawerOpen(true)}
                        className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/25 text-white font-bold text-sm backdrop-blur-md"
                      >
                        <SlidersHorizontal className="w-4 h-4" />
                        {isHindi ? 'उत्पाद खोजें' : 'Search Groceries'}
                      </button>
                    </div>
                  </div>
                  {banners.length > 1 && (
                    <>
                      <button
                        type="button"
                        aria-label="Previous banner"
                        onClick={() => setBannerIdx((prev) => (prev - 1 + banners.length) % banners.length)}
                        className="hidden sm:flex absolute right-14 bottom-5 z-20 p-2 rounded-full bg-white/20 hover:bg-white/35 text-white backdrop-blur"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Next banner"
                        onClick={() => setBannerIdx((prev) => (prev + 1) % banners.length)}
                        className="hidden sm:flex absolute right-4 bottom-5 z-20 p-2 rounded-full bg-white/20 hover:bg-white/35 text-white backdrop-blur"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                      <div className="absolute left-6 sm:left-10 bottom-4 z-20 flex items-center gap-1.5">
                        {banners.map((b, i) => (
                          <button
                            key={b.id}
                            type="button"
                            aria-label={`Banner ${i + 1}`}
                            onClick={() => setBannerIdx(i)}
                            className={`h-2 rounded-full transition-all ${
                              i === bannerIdx ? 'w-7 bg-amber-400' : 'w-2 bg-white/45 hover:bg-white/75'
                            }`}
                          />
                        ))}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-7 items-center py-1">
                  <div className="lg:col-span-7 min-w-0 space-y-4">
                    <div className="inline-flex max-w-full items-center gap-2 bg-white text-blue-800 border border-sky-200 px-3 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs font-bold shadow-xs">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span className="truncate min-w-0">
                        {isHindi
                          ? `पिनकोड ${pincode} (${areaName}) • ताज़ा किराना होम डिलीवरी`
                          : `Pincode ${pincode} (${areaName}) • Hyperlocal Grocery Delivery`}
                      </span>
                    </div>
                    <h1 className="text-[1.75rem] sm:text-4xl lg:text-5xl font-black tracking-tight text-slate-900 leading-[1.12] break-words">
                      {t('customer:home.heroTitleLine1')}
                      <span className="block bg-gradient-to-r from-blue-600 via-sky-500 to-emerald-600 bg-clip-text text-transparent">
                        {hasStores && minEtaMins > 0
                          ? isHindi
                            ? `${minEtaMins} मिनट में डिलीवरी।`
                            : `Delivered in ${minEtaMins} mins.`
                          : isHindi
                            ? 'तेज़ व भरोसेमंद डिलीवरी।'
                            : 'Fast Local Delivery.'}
                      </span>
                    </h1>
                    <p className="text-sm sm:text-base text-slate-600 max-w-xl leading-relaxed">
                      {hasStores
                        ? t('customer:home.heroSubtitle')
                        : isHindi
                          ? 'ताज़ा फल, सब्ज़ियाँ, डेयरी और रोज़मर्रा का किराना अपने नज़दीकी सत्यापित किराना स्टोर व डिजिटल खाता के साथ ऑर्डर करें।'
                          : 'Order fresh staples, fruits, dairy, and household essentials from verified neighborhood kirana stores with transparent pricing & Digital Khata.'}
                    </p>
                    <div className="flex flex-wrap gap-2 sm:gap-2.5 pt-0.5">
                      <Link
                        to="/marketplace"
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm shadow-md shadow-blue-600/20 transition-all hover:-translate-y-0.5"
                      >
                        {t('customer:home.shopHomeBtn')} <ArrowRight className="w-4 h-4" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => setSearchDrawerOpen(true)}
                        className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-3.5 sm:px-5 py-2.5 sm:py-3 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 font-bold text-xs sm:text-sm shadow-xs transition-colors"
                      >
                        <SlidersHorizontal className="w-4 h-4 text-blue-600 shrink-0" />
                        <span className="truncate">{isHindi ? 'उत्पाद व ऑफर्स खोजें' : 'Search & Filter Products'}</span>
                      </button>
                      <Link
                        to="/stores"
                        className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-4 py-2.5 sm:py-3 rounded-2xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-bold text-xs sm:text-sm transition-colors"
                      >
                        <Store className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span className="truncate">{isHindi ? 'नज़दीकी स्टोर' : 'Browse Stores'}</span>
                      </Link>
                    </div>
                  </div>
                  <div className="lg:col-span-5 min-w-0 bg-white rounded-3xl border border-slate-200/90 p-4 sm:p-5 shadow-md space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                      <span className={`inline-flex items-center gap-1.5 min-w-0 ${hasStores ? 'text-emerald-700' : 'text-amber-700'}`}>
                        <Truck className="w-4 h-4 shrink-0" />
                        <span className="truncate">
                          {homepageFeed?.serviceable
                            ? t('customer:home.deliveryAvailableIn', { pincode })
                            : t('customer:home.deliveryUnavailableIn', { pincode })}
                        </span>
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-extrabold uppercase shrink-0">
                        PIN {pincode}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:gap-2.5 text-center">
                      <div className="min-w-0 rounded-2xl bg-blue-50/80 border border-blue-100/70 p-2 sm:p-3">
                        <div className="text-lg sm:text-xl font-black text-blue-700 tabular-nums">{nearbyShops.length}</div>
                        <div className="text-[10px] sm:text-[11px] font-bold text-slate-600 leading-tight">{t('customer:home.nearbyStores')}</div>
                      </div>
                      <div className="min-w-0 rounded-2xl bg-emerald-50/80 border border-emerald-100/70 p-2 sm:p-3">
                        <div className="text-lg sm:text-xl font-black text-emerald-700 tabular-nums">
                          {hasStores && minEtaMins > 0 ? `${minEtaMins}m` : '—'}
                        </div>
                        <div className="text-[10px] sm:text-[11px] font-bold text-slate-600 leading-tight">{isHindi ? 'औसत समय' : 'Avg ETA'}</div>
                      </div>
                      <div className="min-w-0 rounded-2xl bg-amber-50/80 border border-amber-100/70 p-2 sm:p-3">
                        <div className="text-lg sm:text-xl font-black text-amber-700 tabular-nums">{specialOffers.length}</div>
                        <div className="text-[10px] sm:text-[11px] font-bold text-slate-600 leading-tight">{isHindi ? 'लाइव ऑफर्स' : 'Live Offers'}</div>
                      </div>
                    </div>
                    {!hasStores && primarySuggestedPin ? (
                      <div className="rounded-2xl bg-amber-50/90 border border-amber-200 p-3 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-amber-950">
                          {isHindi
                            ? `${primarySuggestedPin.areaName} (${primarySuggestedPin.pincode}) में लाइव स्टोर उपलब्ध हैं`
                            : `Live stores available in ${primarySuggestedPin.areaName}`}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setLocation(
                              primarySuggestedPin.pincode,
                              [primarySuggestedPin.areaName, primarySuggestedPin.city].filter(Boolean).join(', ')
                            )
                          }
                          className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold transition-colors"
                        >
                          {isHindi ? `${primarySuggestedPin.pincode} चुनें` : `Switch to ${primarySuggestedPin.pincode}`}
                        </button>
                      </div>
                    ) : primaryCoupon?.code ? (
                      <button
                        type="button"
                        onClick={() => copyCoupon(primaryCoupon.code!)}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 hover:bg-amber-100 transition-colors"
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <Tag className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span className="truncate">{primaryCoupon.code} • {isHindi ? primaryCoupon.titleHi || primaryCoupon.title : primaryCoupon.title}</span>
                        </span>
                        {copiedCode === primaryCoupon.code ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    ) : null}
                  </div>
                </div>
              )}

              {/* Delivery Status Bar + Live Serviceability Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-white/90 backdrop-blur border border-slate-200/80 rounded-2xl px-4 py-3 shadow-xs">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span
                    className={`inline-flex items-center gap-1.5 font-extrabold px-2.5 py-1 rounded-full ${
                      homepageFeed?.serviceable
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    {homepageFeed?.serviceable
                      ? t('customer:home.deliveryAvailableIn', { pincode })
                      : t('customer:home.deliveryUnavailableIn', { pincode })}
                  </span>
                  <span className="text-slate-600 font-semibold">
                    {nearbyShops.length} {isHindi ? 'सक्रिय किराना स्टोर' : 'Active Kirana Stores'}
                  </span>
                  {selectedShopId && (
                    <button
                      type="button"
                      onClick={() => setSelectedShop(null, '')}
                      className="text-xs font-bold text-rose-600 bg-rose-50 px-2.5 py-1 rounded-full hover:bg-rose-100"
                    >
                      {isHindi ? `स्टोर फ़िल्टर हटाएँ (${selectedShopName})` : `Clear store filter (${selectedShopName})`} ×
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 text-xs">
                  {!homepageFeed?.serviceable && pincode !== '462001' && (
                    <button
                      type="button"
                      onClick={() => setLocation('462001', 'MP Nagar & New Market, Bhopal')}
                      className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold hover:bg-blue-700"
                    >
                      {isHindi ? '462001 (भोपाल) देखें' : 'Switch to 462001 (Bhopal)'}
                    </button>
                  )}
                  <span className="inline-flex items-center gap-1 text-slate-500 font-semibold">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    {isHindi ? 'सत्यापित ताज़ा स्टॉक' : 'Verified Fresh Stock'}
                  </span>
                </div>
              </div>
            </div>
          </DynamicGradientBackground>
        );
      }

      case 'categories': {
        if (categories.length === 0) return null;
        return (
          <section key={sec.key} className="max-w-7xl mx-auto px-3 sm:px-6 space-y-4 sm:space-y-5">
            {renderSectionHeader(sec, t('customer:home.shopByCategory'), t('customer:home.shopByCategory'), '/marketplace')}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 sm:gap-3.5">
              {categories.slice(0, sec.itemLimit || 12).map((cat) => (
                <div
                  key={cat._id}
                  className="min-w-0 group bg-white rounded-2xl border border-slate-200/80 p-3 sm:p-3.5 hover:border-blue-400 hover:shadow-md transition-all flex flex-col justify-between"
                >
                  <Link
                    to={`/marketplace?categorySlug=${cat.slug}`}
                    className="flex flex-col items-center text-center gap-2"
                  >
                    {cat.imageUrl ? (
                      <img
                        src={resolveMediaUrl(cat.imageUrl)}
                        alt={localizeField(cat.name, cat.nameI18n, language)}
                        width={64}
                        height={64}
                        loading="lazy"
                        decoding="async"
                        className="w-16 h-16 rounded-2xl object-cover bg-slate-50"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-50 to-sky-100 flex items-center justify-center text-2xl">
                        {cat.icon || '🛒'}
                      </div>
                    )}
                    <div className="text-xs font-extrabold text-slate-900 group-hover:text-blue-700 line-clamp-2">
                      {localizeField(cat.name, cat.nameI18n, language)}
                    </div>
                    {typeof cat.productCount === 'number' && (
                      <span className="text-[10px] font-bold text-slate-500">
                        {cat.productCount} {isHindi ? 'उत्पाद' : 'items'}
                      </span>
                    )}
                  </Link>
                  {cat.subcategories && cat.subcategories.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap gap-1 justify-center">
                      {cat.subcategories.slice(0, 2).map((sub) => (
                        <Link
                          key={sub._id}
                          to={`/marketplace?categorySlug=${sub.slug}`}
                          className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-blue-700 font-semibold truncate max-w-[90px]"
                        >
                          {localizeField(sub.name, sub.nameI18n, language)}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        );
      }

      case 'popular_brands': {
        if (popularBrands.length === 0) return null;
        return (
          <section key={sec.key} className="max-w-7xl mx-auto px-4 sm:px-6 space-y-5">
            {renderSectionHeader(
              sec,
              t('customer:home.popularBrandsTitle'),
              t('customer:home.popularBrandsTitle'),
              '/marketplace',
              <Award className="w-5 h-5 text-blue-600" />
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3.5">
              {popularBrands.slice(0, sec.itemLimit || 10).map((b) => (
                <Link
                  key={b._id}
                  to={`/marketplace?brand=${encodeURIComponent(b.name)}`}
                  className="bg-white rounded-2xl border border-slate-200/80 p-4 flex items-center gap-3 hover:border-blue-400 hover:shadow-sm transition-all"
                >
                  {b.logoUrl ? (
                    <img
                      src={resolveMediaUrl(b.logoUrl)}
                      alt={b.name}
                      width={40}
                      height={40}
                      loading="lazy"
                      decoding="async"
                      className="w-10 h-10 rounded-xl object-contain bg-slate-50 p-1"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 font-black text-sm flex items-center justify-center shrink-0">
                      {b.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-slate-900 truncate">{b.name}</div>
                    <div className="text-[10px] font-semibold text-slate-500">
                      {b.productCount || 0} {isHindi ? 'उत्पाद' : 'products'}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        );
      }

      case 'featured_products': {
        if (featuredProducts.length === 0) return null;
        return (
          <section key={sec.key} className="rh-cv-section max-w-7xl mx-auto px-3 sm:px-6 space-y-5">
            {renderSectionHeader(
              sec,
              t('customer:home.featuredTitle'),
              t('customer:home.featuredTitle'),
              '/marketplace',
              <Sparkles className="w-5 h-5 text-amber-500" />
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
              {featuredProducts.slice(0, sec.itemLimit || 8).map((p) => (
                <ProductCard
                  key={p._id}
                  product={p}
                  cartQty={cartQtyMap.get(p._id) || 0}
                  isWishlisted={wishlistSet.has(p._id)}
                  onAdd={(id, qty, vId) => handleAdd(id, qty, 'featured_products', vId)}
                  onUpdateQty={handleUpdateQty}
                  onToggleWishlist={handleToggleWishlist}
                />
              ))}
            </div>
          </section>
        );
      }

      case 'nearby_shops': {
        if (nearbyShops.length === 0) {
          const suggested = serviceablePincodes.filter((sp) => sp.pincode !== pincode).slice(0, 4);
          return (
            <section key={sec.key} className="rh-cv-section max-w-7xl mx-auto px-3 sm:px-6 space-y-4">
              {renderSectionHeader(
                sec,
                t('customer:home.nearbyKirana'),
                t('customer:home.nearbyKirana'),
                '/stores',
                <Store className="w-5 h-5 text-blue-600" />
              )}
              <div className="bg-white rounded-2xl border border-amber-200 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h3 className="text-sm font-black text-slate-900">
                    {isHindi
                      ? `पिनकोड ${pincode} के लिए अभी कोई सक्रिय किराना स्टोर नहीं मिला`
                      : `No verified stores serving ${pincode} yet`}
                  </h3>
                  <p className="text-xs text-slate-600">
                    {isHindi
                      ? 'अपने आस-पास के सक्रिय स्टोर व उत्पाद देखने के लिए अपना डिलीवरी पिनकोड बदलें।'
                      : 'Switch your delivery PIN code to view active neighborhood kirana stores and live grocery listings.'}
                  </p>
                  {suggested.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-2">
                      {suggested.map((sp) => (
                        <button
                          key={sp.pincode}
                          type="button"
                          onClick={() => setLocation(sp.pincode, [sp.areaName, sp.city].filter(Boolean).join(', '))}
                          className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-bold border border-blue-200"
                        >
                          {sp.pincode} ({sp.areaName})
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <Link
                  to="/stores"
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shrink-0 text-center"
                >
                  {isHindi ? 'सभी स्टोर देखें' : 'Browse Stores'}
                </Link>
              </div>
            </section>
          );
        }
        return (
          <section key={sec.key} className="rh-cv-section max-w-7xl mx-auto px-3 sm:px-6 space-y-5">
            {renderSectionHeader(
              sec,
              t('customer:home.nearbyKirana'),
              t('customer:home.nearbyKirana'),
              '/stores',
              <Store className="w-5 h-5 text-blue-600" />
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {nearbyShops.slice(0, sec.itemLimit || 6).map((shop) => (
                <div
                  key={shop._id}
                  className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs hover:shadow-md transition-all flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start gap-3">
                    {shop.shopPhotoUrl ? (
                      <img
                        src={resolveMediaUrl(shop.shopPhotoUrl)}
                        alt={shop.name}
                        width={56}
                        height={56}
                        loading="lazy"
                        decoding="async"
                        className="w-14 h-14 rounded-2xl object-cover border border-slate-100 shrink-0"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-600 to-sky-500 text-white font-black text-lg flex items-center justify-center shrink-0">
                        {shop.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-extrabold text-slate-900 truncate">{shop.name}</h3>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                            shop.isOpen !== false ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {shop.isOpen !== false ? t('customer:home.openNow') : t('customer:home.closedNow')}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                        {shop.address || `${shop.city || ''} ${shop.pincode || ''}`}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px] font-bold text-slate-700">
                        {(shop.ratingCount || 0) > 0 && shop.ratingAvg ? (
                          <span className="inline-flex items-center gap-1 text-amber-600">
                            <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                            {Number(shop.ratingAvg).toFixed(1)} ({shop.ratingCount})
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px]">
                            {isHindi ? 'सत्यापित' : 'Verified'}
                          </span>
                        )}
                        {shop.estimatedDeliveryMins ? (
                          <span className="inline-flex items-center gap-1 text-blue-700">
                            <Clock className="w-3 h-3" />
                            {t('customer:home.deliveryMins', { mins: shop.estimatedDeliveryMins })}
                          </span>
                        ) : null}
                        {shop.deliveryAvailable !== false && (
                          <span className="text-emerald-700">
                            {isHindi ? 'डिलीवरी उपलब्ध' : 'Delivery Available'}
                          </span>
                        )}
                        {typeof shop.distanceKm === 'number' && (
                          <span className="text-slate-500">{shop.distanceKm} km</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                    <div className="text-slate-500 font-semibold">
                      {t('customer:home.minOrder')}: <span className="text-slate-800 font-bold">{formatINR(shop.minOrderPaise || 0)}</span>
                      {shop.freeDeliveryAbovePaise ? ` • ${t('customer:home.freeDeliveryAbove', { amount: formatINR(shop.freeDeliveryAbovePaise) })}` : ''}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        trackEvent('shop_click', { sectionKey: 'nearby_shops', entityType: 'shop', entityId: shop._id });
                        navigate(`/stores/${shop.slug}`);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold shrink-0"
                    >
                      {t('customer:home.viewStore')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      }

      case 'best_selling': {
        if (bestSellers.length === 0) return null;
        return (
          <section key={sec.key} className="rh-cv-section max-w-7xl mx-auto px-3 sm:px-6 space-y-5">
            {renderSectionHeader(
              sec,
              t('customer:home.bestSellers', { pincode }),
              t('customer:home.bestSellers', { pincode }),
              '/marketplace',
              <Flame className="w-5 h-5 text-orange-500" />
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
              {bestSellers.slice(0, sec.itemLimit || 8).map((p) => (
                <div key={p._id} className="relative">
                  {Number(p.unitsSold || 0) > 0 && (
                    <span className="absolute -top-2 left-3 z-20 px-2 py-0.5 rounded-full bg-orange-600 text-white text-[10px] font-black shadow">
                      {t('customer:home.unitsSoldBadge', { count: p.unitsSold })}
                    </span>
                  )}
                  <ProductCard
                    product={p}
                    cartQty={cartQtyMap.get(p._id) || 0}
                    isWishlisted={wishlistSet.has(p._id)}
                    onAdd={(id, qty, vId) => handleAdd(id, qty, 'best_selling', vId)}
                    onUpdateQty={handleUpdateQty}
                    onToggleWishlist={handleToggleWishlist}
                  />
                </div>
              ))}
            </div>
          </section>
        );
      }

      case 'special_offers': {
        if (specialOffers.length === 0) return null;
        return (
          <section key={sec.key} className="max-w-7xl mx-auto px-4 sm:px-6 space-y-5">
            {renderSectionHeader(
              sec,
              t('customer:home.specialOffersTitle'),
              t('customer:home.specialOffersTitle'),
              '/marketplace',
              <Percent className="w-5 h-5 text-emerald-600" />
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {specialOffers.slice(0, sec.itemLimit || 6).map((offer) => (
                <div
                  key={offer.id}
                  className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50/90 via-white to-orange-50/60 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-400 text-slate-950">
                        {offer.discountType === 'percentage' ? `${offer.discountValue}% OFF` : `${formatINR(offer.discountValue * 100)} OFF`}
                      </span>
                      <h3 className="text-sm font-black text-slate-900 mt-1.5">
                        {isHindi ? offer.titleHi || offer.title : offer.title}
                      </h3>
                      {offer.description && <p className="text-xs text-slate-600 mt-0.5">{offer.description}</p>}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-amber-200/70">
                    {offer.code ? (
                      <button
                        type="button"
                        onClick={() => copyCoupon(offer.code!)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-xs font-extrabold text-amber-950 hover:bg-amber-100"
                      >
                        <Tag className="w-3.5 h-3.5 text-amber-600" />
                        {offer.code}
                        {copiedCode === offer.code ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    ) : (
                      <span className="text-[11px] font-bold text-emerald-700">
                        {isHindi ? 'कार्ट में स्वतः लागू' : 'Auto-applied in cart'}
                      </span>
                    )}
                    <Link to="/marketplace" className="text-xs font-extrabold text-blue-700 hover:underline">
                      {isHindi ? 'ऑर्डर करें →' : 'Shop Now →'}
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      }

      case 'flash_sales': {
        if (flashSaleProducts.length === 0 && fallbackFlashItems.length === 0) return null;
        const correctedNow = nowTickMs + serverOffsetMs;
        const msLeft = earliestFlashEndMs > 0 ? Math.max(0, earliestFlashEndMs - correctedNow) : 0;
        return (
          <section key={sec.key} className="max-w-7xl mx-auto px-4 sm:px-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-rose-600 via-orange-600 to-amber-500 text-white rounded-2xl p-4 shadow-md">
              <div className="flex items-center gap-2.5">
                <Zap className="w-6 h-6 text-amber-200 fill-amber-200" />
                <div>
                  <h2 className="text-lg sm:text-xl font-black">{secTitle(sec, t('customer:home.flashSalesTitle'), t('customer:home.flashSalesTitle'))}</h2>
                  {secSubtitle(sec) && <p className="text-xs text-white/90">{secSubtitle(sec)}</p>}
                </div>
              </div>
              {msLeft > 0 && (
                <div className="inline-flex items-center gap-2 bg-slate-950/35 px-3.5 py-2 rounded-xl border border-white/25">
                  <Clock className="w-4 h-4 text-amber-300" />
                  <span className="text-xs font-bold uppercase tracking-wider">{t('customer:home.endsIn')}</span>
                  <span className="text-sm font-black tabular-nums">{formatCountdown(msLeft)}</span>
                </div>
              )}
            </div>
            {flashSaleProducts.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {flashSaleProducts.slice(0, sec.itemLimit || 8).map((fp) => {
                  const p = fp.product;
                  const pctSold = fp.totalPromoQty > 0 ? Math.round(((fp.totalPromoQty - fp.remainingPromoQty) / fp.totalPromoQty) * 100) : 0;
                  return (
                    <div key={fp._id} className="bg-white rounded-2xl border border-rose-200 p-3 flex flex-col justify-between gap-2.5 shadow-card">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-rose-600 text-white">
                            {fp.discountPct}% OFF
                          </span>
                          <span className="text-[10px] font-bold text-rose-600">
                            {fp.remainingPromoQty} {isHindi ? 'शेष' : 'left'}
                          </span>
                        </div>
                        <Link to={`/product/${p._id}`} className="block">
                          <img
                            src={p.images?.[0] || getProductArt(p.name)}
                            width={320}
                            height={240}
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.src = getProductFallbackSvg(p.name);
                            }}
                            alt={localizeField(p.name, p.nameI18n, language)}
                            className="w-full aspect-[4/3] object-contain rounded-xl bg-slate-50 p-1"
                          />
                          <h3 className="text-xs font-extrabold text-slate-900 mt-2 line-clamp-2">
                            {localizeField(p.name, p.nameI18n, language)}
                          </h3>
                        </Link>
                        <p className="text-[11px] text-slate-500">{p.packSize}</p>
                        <div className="w-full h-1.5 rounded-full bg-rose-100 mt-2 overflow-hidden">
                          <div className="h-full bg-rose-500 rounded-full" style={{ width: `${Math.max(12, pctSold)}%` }} />
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <div>
                          <div className="text-sm font-black text-slate-900">{formatINR(fp.promotionalPricePaise)}</div>
                          <div className="text-[10px] line-through text-slate-400">{formatINR(fp.originalPricePaise)}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleAdd(p._id, 1, 'flash_sales')}
                          className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold"
                        >
                          {cartQtyMap.get(p._id) ? `+ (${cartQtyMap.get(p._id)})` : t('common:actions.add')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {fallbackFlashItems.slice(0, sec.itemLimit || 8).map((p) => (
                  <ProductCard
                    key={p._id}
                    product={p}
                    cartQty={cartQtyMap.get(p._id) || 0}
                    isWishlisted={wishlistSet.has(p._id)}
                    onAdd={(id, qty, vId) => handleAdd(id, qty, 'flash_sales', vId)}
                    onUpdateQty={handleUpdateQty}
                    onToggleWishlist={handleToggleWishlist}
                  />
                ))}
              </div>
            )}
          </section>
        );
      }

      case 'recently_purchased': {
        if (!user || recentlyPurchased.length === 0) return null;
        const latestOrderId = recentlyPurchased.find((r) => r.lastOrderId)?.lastOrderId;
        return (
          <section key={sec.key} className="max-w-7xl mx-auto px-4 sm:px-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <History className="w-5 h-5 text-blue-600" />
                <h2 className="text-xl sm:text-2xl font-black text-slate-900">
                  {secTitle(sec, t('customer:home.recentlyPurchasedTitle'), t('customer:home.recentlyPurchasedTitle'))}
                </h2>
              </div>
              {latestOrderId && (
                <button
                  type="button"
                  disabled={reordering}
                  onClick={() => handleReorderLast(latestOrderId)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold disabled:opacity-60"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {t('customer:home.reorderAll')}
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {recentlyPurchased.slice(0, sec.itemLimit || 8).map((p) => (
                <ProductCard
                  key={p._id}
                  product={p}
                  cartQty={cartQtyMap.get(p._id) || 0}
                  isWishlisted={wishlistSet.has(p._id)}
                  onAdd={(id, qty, vId) => handleAdd(id, qty, 'recently_purchased', vId)}
                  onUpdateQty={handleUpdateQty}
                  onToggleWishlist={handleToggleWishlist}
                />
              ))}
            </div>
          </section>
        );
      }

      case 'recommended': {
        if (recommendedProducts.length === 0) return null;
        return (
          <section key={sec.key} className="max-w-7xl mx-auto px-4 sm:px-6 space-y-5">
            {renderSectionHeader(
              sec,
              t('customer:home.recommendedTitle'),
              t('customer:home.recommendedTitle'),
              '/marketplace',
              <Sparkles className="w-5 h-5 text-indigo-600" />
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {recommendedProducts.slice(0, sec.itemLimit || 8).map((p) => (
                <ProductCard
                  key={p._id}
                  product={p}
                  cartQty={cartQtyMap.get(p._id) || 0}
                  isWishlisted={wishlistSet.has(p._id)}
                  onAdd={(id, qty, vId) => handleAdd(id, qty, 'recommended', vId)}
                  onUpdateQty={handleUpdateQty}
                  onToggleWishlist={handleToggleWishlist}
                />
              ))}
            </div>
          </section>
        );
      }

      default:
        return null;
    }
  };

  return (
    <div className="space-y-10 pb-14">
      {actionMsg && (
        <div className="fixed bottom-20 right-6 z-40 px-4 py-2.5 rounded-2xl bg-slate-900 text-white text-xs font-bold shadow-xl">
          {actionMsg}
        </div>
      )}

      {feedLoading && !homepageFeed ? (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 space-y-4">
          <div className="h-56 rounded-3xl bg-slate-200/70 animate-pulse" />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-48 rounded-2xl bg-slate-200/70 animate-pulse" />
            ))}
          </div>
        </div>
      ) : (
        sections.map((sec) => renderSection(sec))
      )}

      {/* Empty area fallback when no local stores or products match pincode */}
      {!feedLoading && nearbyShops.length === 0 && featuredProducts.length === 0 && (
        <div className="max-w-4xl mx-auto px-4 sm:px-6">
          <div className="bg-white rounded-3xl border border-amber-200/80 shadow-sm p-6 sm:p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
              <MapPin className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-lg font-extrabold text-slate-900">{t('customer:home.noPincodeProducts', { pincode })}</h3>
              <p className="text-xs sm:text-sm text-slate-500 max-w-lg mx-auto">
                {isHindi
                  ? 'नीचे से किसी सक्रिय सेवायोग्य क्षेत्र का चयन करें ताकि ताज़ा उत्पाद और नज़दीकी किराना स्टोर तुरंत दिखाई दें।'
                  : 'Select an active serviceable area below to browse live inventory, prices, and neighborhood kirana stores.'}
              </p>
            </div>
            {serviceablePincodes.length > 0 && (
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {serviceablePincodes.slice(0, 8).map((area) => (
                  <button
                    key={area.pincode}
                    type="button"
                    onClick={() =>
                      setLocation(area.pincode, [area.areaName, area.city].filter(Boolean).join(', '))
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-600 hover:text-white text-blue-700 text-xs font-extrabold border border-blue-200 transition-colors"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    {area.pincode} • {area.areaName}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Verified Customer Reviews & Interactive FAQs */}
      {(featuredReviews.length > 0 || faqs.length > 0) && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
          <div className="space-y-3">
            <h2 className="text-lg font-black text-slate-900">
              {isHindi ? 'ग्राहकों के सत्यापित अनुभव' : 'Verified Customer Reviews'}
            </h2>
            {featuredReviews.length > 0 ? (
              <div className="space-y-2.5">
                {featuredReviews.slice(0, 4).map((rv) => (
                  <div key={rv._id} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-900">{rv.userId?.fullName || 'Verified Shopper'}</span>
                      <span className="inline-flex items-center gap-1 font-bold text-amber-600">
                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" /> {rv.rating}/5
                      </span>
                    </div>
                    {rv.comment && <p className="text-xs text-slate-600">{rv.comment}</p>}
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-500">
                {isHindi
                  ? 'जैसे ही ग्राहक समीक्षाएँ सबमिट करेंगे, सत्यापित प्रतिक्रिया यहाँ लाइव दिखाई देगी।'
                  : 'Verified customer reviews will appear here as orders are reviewed.'}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-black text-slate-900">{t('customer:home.faqHeading')}</h2>
              <Link to="/faq" className="text-xs font-extrabold text-blue-600 hover:underline">
                {t('common:actions.viewAll')}
              </Link>
            </div>
            <div className="space-y-2">
              {faqs.slice(0, 5).map((f) => {
                const open = openFaqId === f._id;
                return (
                  <div key={f._id} className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setOpenFaqId(open ? null : f._id)}
                      className="w-full px-4 py-3 text-left flex items-center justify-between gap-2 text-xs font-bold text-slate-900 hover:bg-slate-50"
                    >
                      <span>{localizeField(f.question, f.questionI18n, language)}</span>
                      <ChevronDown className={`w-4 h-4 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
                    </button>
                    {open && (
                      <div className="px-4 pb-3 text-xs text-slate-600 leading-relaxed border-t border-slate-100 pt-2">
                        {localizeField(f.answer, f.answerI18n, language)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
