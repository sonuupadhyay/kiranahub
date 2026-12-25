import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Clock,
  Copy,
  CreditCard,
  Flame,
  MapPin,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Store,
  Tag,
  Truck,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { ProductCard, ProductItem } from '../../components/ProductCard';
import { DynamicGradientBackground } from '../../components/gradient/MouseGradientSystem';
import { formatINR, getProductArt, getProductFallbackSvg } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeField } from '../../i18n/helpers';

interface StoreSummary {
  _id: string;
  name: string;
  slug: string;
  address?: string;
  city?: string;
  pincode?: string;
  estimatedDeliveryMins?: number;
  minOrderPaise?: number;
  ratingAvg?: number;
  ratingCount?: number;
}

interface PublicCoupon {
  code: string;
  title: string;
  discountType: 'percentage' | 'flat';
  discountValue: number;
  minOrderPaise?: number;
}

interface ReviewItem {
  _id: string;
  rating: number;
  comment?: string;
  userId?: { fullName?: string } | null;
  productId?: { name?: string } | null;
  createdAt?: string;
}

interface FaqItem {
  _id: string;
  question: string;
  questionI18n?: { en?: string; hi?: string };
  answer: string;
  answerI18n?: { en?: string; hi?: string };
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
    setLocation,
    setSelectedShop,
    setSearchDrawerOpen,
  } = useAppStore();

  const [activeCategoryFilter, setActiveCategoryFilter] = useState<string>('all');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string>('');

  const { data: shops = [], isLoading: shopsLoading } = useQuery<StoreSummary[]>({
    queryKey: ['shops', pincode],
    queryFn: async () => (await api.get(`/shops?pincode=${pincode}`)).data.data || [],
  });

  const { data: retailData, isLoading: productsLoading } = useQuery({
    queryKey: ['home-retail-products', pincode, selectedShopId || ''],
    queryFn: async () =>
      (
        await api.get(
          `/products?mode=b2c&pincode=${pincode}${selectedShopId ? `&shopId=${selectedShopId}` : ''}&limit=36`
        )
      ).data.data,
  });

  const { data: homepageFeed } = useQuery({
    queryKey: ['homepage-feed', pincode, selectedShopId || '', Boolean(user)],
    queryFn: async () =>
      (await api.get(`/homepage-feed?pincode=${pincode}${selectedShopId ? `&shopId=${selectedShopId}` : ''}`)).data.data,
  });

  const { data: cartData } = useQuery({
    queryKey: ['cart', 'b2c', Boolean(user), pincode],
    queryFn: async () => (await api.get(`/carts?mode=b2c&pincode=${pincode}`)).data.data,
    enabled: Boolean(user),
  });

  const { data: publicCoupons = [] } = useQuery<PublicCoupon[]>({
    queryKey: ['public-coupons'],
    queryFn: async () => (await api.get('/coupons/public')).data.data || [],
  });

  const { data: featuredReviews = [] } = useQuery<ReviewItem[]>({
    queryKey: ['featured-reviews'],
    queryFn: async () => (await api.get('/reviews/featured')).data.data || [],
  });

  const { data: faqs = [] } = useQuery<FaqItem[]>({
    queryKey: ['faqs'],
    queryFn: async () => (await api.get('/faqs')).data.data || [],
  });

  const retailProducts: ProductItem[] = retailData?.items || [];
  const activeCoupon = publicCoupons[0];
  const minEtaMins = shops
    .map((s) => Number(s.estimatedDeliveryMins || 0))
    .filter((m) => m > 0)
    .reduce((min, m) => (min === 0 || m < min ? m : min), 0);

  const wishlistSet = useMemo(
    () => new Set<string>((user?.wishlistProductIds || []).map(String)),
    [user?.wishlistProductIds]
  );

  const cartQtyMap = useMemo(
    () =>
      new Map<string, number>(
        (cartData?.items || []).map((i: { productId: { _id?: string } | string; quantity: number }) => [
          typeof i.productId === 'object' ? String(i.productId._id) : String(i.productId),
          i.quantity,
        ])
      ),
    [cartData?.items]
  );

  const dealProducts = useMemo(() => {
    const feedDeals = (homepageFeed?.flashDeals || []) as ProductItem[];
    if (feedDeals.length > 0) return feedDeals.slice(0, 8);
    return retailProducts
      .filter((p) => p.mrpPaise > p.sellingPricePaise)
      .sort((a, b) => (b.mrpPaise - b.sellingPricePaise) / b.mrpPaise - (a.mrpPaise - a.sellingPricePaise) / a.mrpPaise)
      .slice(0, 8);
  }, [homepageFeed?.flashDeals, retailProducts]);

  const liveCategoryTabs = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();
    for (const p of retailProducts) {
      if (typeof p.categoryId === 'object' && p.categoryId?._id && p.categoryId?.name) {
        const key = String(p.categoryId._id);
        const cur = map.get(key);
        if (cur) cur.count += 1;
        else map.set(key, { id: key, name: p.categoryId.name, count: 1 });
      }
    }
    return Array.from(map.values()).slice(0, 8);
  }, [retailProducts]);

  const filteredShelfProducts = useMemo(() => {
    if (activeCategoryFilter === 'all') return retailProducts.slice(0, 12);
    return retailProducts
      .filter((p) => typeof p.categoryId === 'object' && String(p.categoryId?._id) === activeCategoryFilter)
      .slice(0, 12);
  }, [activeCategoryFilter, retailProducts]);

  const heroSpotlight = dealProducts[0] || retailProducts[0];

  const handleAdd = async (productId: string, quantity: number) => {
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      await api.post('/carts/items', { mode: 'b2c', productId, quantity, pincode });
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (err) {
      setActionMsg(getApiError(err));
    }
  };

  const handleUpdateQty = async (productId: string, quantity: number) => {
    try {
      await api.patch(`/carts/items/${productId}`, { mode: 'b2c', quantity });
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
      await qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      setActionMsg(getApiError(err));
    }
  };

  const copyCoupon = (code: string) => {
    void navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    window.setTimeout(() => setCopiedCode(null), 2000);
  };

  return (
    <div className="space-y-12 pb-12">
      {/* 1. Atmospheric Hyperlocal Hero */}
      <DynamicGradientBackground variant="atmosphere" glowRole="hero" className="pt-8 sm:pt-12 pb-12 sm:pb-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center relative z-10">
          {/* Hero Left */}
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 bg-white/95 text-blue-800 border border-sky-200/80 px-3.5 py-1.5 rounded-full text-xs font-bold shadow-xs">
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <span>
                {isHindi
                  ? `पिनकोड ${pincode} (${areaName}) • लाइव किराना स्टोरफ्रंट`
                  : `Pincode ${pincode} (${areaName}) • Hyperlocal Grocery Delivery`}
              </span>
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-[3.35rem] font-black tracking-tight text-slate-900 leading-[1.06]">
              {t('customer:home.heroTitleLine1')}
              <span className="block bg-gradient-to-r from-sky-500 via-blue-600 to-indigo-600 bg-clip-text text-transparent">
                {minEtaMins > 0
                  ? isHindi
                    ? `${minEtaMins} मिनट में होम डिलीवरी।`
                    : `${minEtaMins}-Minute Store Delivery.`
                  : isHindi
                  ? 'तेज़ और ताज़ा किराना डिलीवरी।'
                  : 'Fast Neighborhood Delivery.'}
              </span>
            </h1>

            <p className="text-slate-600 text-base sm:text-lg max-w-2xl leading-relaxed">
              {t('customer:home.heroSubtitle')}
            </p>

            {/* Primary Actions */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                to="/marketplace"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-sm font-extrabold shadow-lg shadow-blue-600/25 transition-all"
              >
                {t('customer:home.shopHomeBtn')} <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/stores"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-white/95 hover:bg-white text-slate-800 border border-slate-200/90 text-sm font-bold shadow-xs transition-all"
              >
                <Store className="w-4 h-4 text-blue-600" />
                {isHindi ? 'नज़दीकी स्टोर देखें' : 'Explore Local Stores'}
              </Link>
              <button
                type="button"
                onClick={() => setSearchDrawerOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl bg-blue-50/80 hover:bg-blue-100 text-blue-700 border border-blue-200/80 text-sm font-bold transition-all"
              >
                <SlidersHorizontal className="w-4 h-4" />
                {isHindi ? 'खोज और फ़िल्टर' : 'Filter & Search'}
              </button>
            </div>

            {/* Active Offer Strip */}
            {activeCoupon && (
              <div className="inline-flex flex-wrap items-center gap-3 px-4 py-2.5 rounded-2xl bg-white/90 border border-amber-200/90 shadow-xs text-xs">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/90 text-slate-950 font-black">
                  <Tag className="w-3 h-3" /> {activeCoupon.code}
                </span>
                <span className="font-semibold text-slate-700">
                  {activeCoupon.title}
                  {activeCoupon.minOrderPaise ? ` • Min ${formatINR(activeCoupon.minOrderPaise)}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => copyCoupon(activeCoupon.code)}
                  className="inline-flex items-center gap-1 font-extrabold text-blue-600 hover:underline"
                >
                  {copiedCode === activeCoupon.code ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      {isHindi ? 'कॉपी हुआ' : 'Copied'}
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      {isHindi ? 'कोड कॉपी करें' : 'Copy Code'}
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Hero Right: Live Pincode Status & Featured Item Card */}
          <div className="lg:col-span-5">
            <div className="rounded-3xl bg-white/90 backdrop-blur-xl border border-blue-100/90 shadow-[0_20px_50px_rgba(37,99,235,0.12)] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-blue-700 uppercase tracking-wider">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  {isHindi ? 'लाइव क्षेत्र स्थिति' : 'Live Pincode Pulse'}
                </div>
                <span className="px-2.5 py-1 rounded-full bg-slate-900 text-white text-[11px] font-bold">
                  {pincode}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-2xl bg-blue-50/70 border border-blue-100 p-3 text-center">
                  <div className="text-xl font-black text-slate-900">{shops.length}</div>
                  <div className="text-[11px] font-semibold text-slate-600">
                    {isHindi ? 'स्थानीय स्टोर' : 'Kirana Stores'}
                  </div>
                </div>
                <div className="rounded-2xl bg-emerald-50/70 border border-emerald-100 p-3 text-center">
                  <div className="text-xl font-black text-slate-900">{retailProducts.length}</div>
                  <div className="text-[11px] font-semibold text-slate-600">
                    {isHindi ? 'उपलब्ध उत्पाद' : 'Live Items'}
                  </div>
                </div>
                <div className="rounded-2xl bg-amber-50/80 border border-amber-200/70 p-3 text-center">
                  <div className="text-xl font-black text-slate-900">
                    {minEtaMins > 0 ? `${minEtaMins}m` : '18m'}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-600">
                    {isHindi ? 'औसत डिलीवरी' : 'Fastest ETA'}
                  </div>
                </div>
              </div>

              {heroSpotlight ? (
                <div className="rounded-2xl border border-slate-200/80 bg-gradient-to-br from-white to-slate-50/90 p-3.5 flex items-center gap-3.5">
                  <img
                    src={heroSpotlight.images?.[0] || getProductArt(heroSpotlight.name)}
                    onError={(e) => {
                      e.currentTarget.onerror = null;
                      e.currentTarget.src = getProductFallbackSvg(heroSpotlight.name);
                    }}
                    alt={heroSpotlight.name}
                    className="w-16 h-16 rounded-xl object-cover border border-slate-200 bg-white shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="text-[10px] font-black uppercase tracking-wider text-blue-600">
                      {isHindi ? 'शीर्ष पसंद' : 'Top Spotlight'}
                    </div>
                    <Link
                      to={`/product/${heroSpotlight._id}`}
                      className="font-bold text-sm text-slate-900 hover:text-blue-600 truncate block"
                    >
                      {localizeField(heroSpotlight.name, heroSpotlight.nameI18n, language)}
                    </Link>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-sm font-black text-slate-900">
                        {formatINR(heroSpotlight.sellingPricePaise)}
                      </span>
                      {heroSpotlight.mrpPaise > heroSpotlight.sellingPricePaise && (
                        <span className="text-xs text-slate-400 line-through">
                          {formatINR(heroSpotlight.mrpPaise)}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500">{heroSpotlight.packSize}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAdd(heroSpotlight._id, 1)}
                    className="shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-xs transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" /> {isHindi ? 'जोड़ें' : 'Add'}
                  </button>
                </div>
              ) : (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-2.5 text-xs">
                  <div className="font-bold text-slate-900">
                    {isHindi
                      ? `पिनकोड ${pincode} में अभी कोई सक्रिय स्टोर नहीं मिला।`
                      : `No active kirana stores found in ${pincode} yet.`}
                  </div>
                  <p className="text-slate-600">
                    {isHindi
                      ? 'लाइव कैटलॉग देखने के लिए सक्रिय लॉन्च पिनकोड 462001 चुनें।'
                      : 'Switch to active launch pincode 462001 (Bhopal) to browse live verified stores and products.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setLocation('462001', 'MP Nagar & New Market, Bhopal')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold shadow-xs"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    {isHindi ? '462001 (भोपाल) पर जाएँ' : 'Switch to 462001 (Bhopal)'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </DynamicGradientBackground>

      {actionMsg && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center justify-between">
            <span>{actionMsg}</span>
            <button type="button" onClick={() => setActionMsg('')} className="underline ml-3">
              {isHindi ? 'बंद करें' : 'Dismiss'}
            </button>
          </div>
        </div>
      )}

      {/* Selected Store Filter Pill */}
      {selectedShopId && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-2xl bg-blue-50 border border-blue-200 text-xs">
            <span className="font-bold text-blue-900">
              {isHindi
                ? `फ़िल्टर सक्रिय स्टोर: ${selectedShopName || 'चयनित स्टोर'}`
                : `Showing items from store: ${selectedShopName || 'Selected Store'}`}
            </span>
            <button
              type="button"
              onClick={() => setSelectedShop('', '')}
              className="font-extrabold text-blue-700 hover:underline"
            >
              {isHindi ? 'सभी स्टोर दिखाएँ' : 'Show All Stores'}
            </button>
          </div>
        </div>
      )}

      {/* 2. Verified Kirana Stores Near You */}
      {(shopsLoading || shops.length > 0) && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                {t('customer:home.nearbyKirana')}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isHindi
                  ? `पिनकोड ${pincode} में सत्यापित किराना पार्टनर`
                  : `Verified neighborhood grocery stores serving ${pincode}`}
              </p>
            </div>
            <Link to="/stores" className="text-xs font-extrabold text-blue-600 hover:underline inline-flex items-center gap-1">
              {isHindi ? 'सभी स्टोर देखें' : 'All Stores'} <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {shopsLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-32 rounded-2xl bg-slate-100 animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {shops.slice(0, 6).map((shop) => (
                <div
                  key={shop._id}
                  className="rounded-2xl border border-slate-200/90 bg-white hover:border-blue-300 hover:shadow-lg transition-all p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center font-black text-base shrink-0 shadow-sm">
                        {shop.name.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-extrabold text-sm text-slate-900 truncate">{shop.name}</h3>
                        <p className="text-xs text-slate-500 truncate">
                          {shop.address || shop.city || pincode}
                        </p>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-200 shrink-0">
                      <Clock className="w-3 h-3" /> {shop.estimatedDeliveryMins || 18}m
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100">
                    <div className="flex items-center gap-3 text-slate-600">
                      {shop.ratingAvg ? (
                        <span className="inline-flex items-center gap-1 font-bold text-slate-800">
                          <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                          {shop.ratingAvg.toFixed(1)}
                        </span>
                      ) : (
                        <span className="text-emerald-700 font-bold">{t('customer:home.openNow')}</span>
                      )}
                      <span>
                        {t('customer:home.minOrder')}: {formatINR(shop.minOrderPaise || 0)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedShop(shop._id, shop.name)}
                        className="font-bold text-slate-600 hover:text-blue-600"
                      >
                        {isHindi ? 'फ़िल्टर' : 'Filter'}
                      </button>
                      <Link
                        to={`/shops/${shop.slug}`}
                        className="px-3 py-1 rounded-lg bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white font-bold transition-colors"
                      >
                        {t('customer:home.viewStore')}
                      </Link>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 3. Today's Flash Deals & Price Drops */}
      {dealProducts.length > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-amber-100 text-amber-700">
                <Flame className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                  {isHindi ? 'आज के फ़्लैश ऑफ़र और बचत' : 'Today’s Deals & Best Savings'}
                </h2>
                <p className="text-xs text-slate-500">
                  {isHindi ? 'सीधे स्थानीय दुकानों से ताज़ा छूट' : 'Live price drops from verified local kirana partners'}
                </p>
              </div>
            </div>
            <Link to="/marketplace" className="text-xs font-extrabold text-blue-600 hover:underline inline-flex items-center gap-1">
              {isHindi ? 'सभी ऑफ़र देखें' : 'View All Offers'} <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {dealProducts.slice(0, 8).map((prod) => (
              <ProductCard
                key={prod._id}
                product={prod}
                cartQty={cartQtyMap.get(String(prod._id)) || 0}
                isWishlisted={wishlistSet.has(String(prod._id))}
                onAdd={handleAdd}
                onUpdateQty={handleUpdateQty}
                onToggleWishlist={handleToggleWishlist}
              />
            ))}
          </div>
        </section>
      )}

      {/* 4. Interactive Live Grocery Catalog */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              {t('customer:home.bestSellers', { pincode })}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{t('customer:home.bestSellersSub')}</p>
          </div>
          <Link to="/marketplace" className="text-xs font-extrabold text-blue-600 hover:underline inline-flex items-center gap-1">
            {isHindi ? 'पूरा कैटलॉग खोलें' : 'Open Full Catalog'} <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* Clean Category Pills */}
        {liveCategoryTabs.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setActiveCategoryFilter('all')}
              className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold border transition-all ${
                activeCategoryFilter === 'all'
                  ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
              }`}
            >
              {isHindi ? `सभी (${retailProducts.length})` : `All (${retailProducts.length})`}
            </button>
            {liveCategoryTabs.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategoryFilter(cat.id)}
                className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold border transition-all ${
                  activeCategoryFilter === cat.id
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
                }`}
              >
                {cat.name} ({cat.count})
              </button>
            ))}
          </div>
        )}

        {productsLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-64 rounded-2xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : filteredShelfProducts.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {filteredShelfProducts.map((prod) => (
              <ProductCard
                key={prod._id}
                product={prod}
                cartQty={cartQtyMap.get(String(prod._id)) || 0}
                isWishlisted={wishlistSet.has(String(prod._id))}
                onAdd={handleAdd}
                onUpdateQty={handleUpdateQty}
                onToggleWishlist={handleToggleWishlist}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center space-y-3">
            <p className="text-sm font-bold text-slate-800">{t('customer:home.noPincodeProducts', { pincode })}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => setLocation('462001', 'MP Nagar & New Market, Bhopal')}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
              >
                {isHindi ? '462001 (भोपाल) आज़माएँ' : 'Try Active Pincode 462001'}
              </button>
              <button
                type="button"
                onClick={() => setSearchDrawerOpen(true)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold"
              >
                {isHindi ? 'फ़िल्टर से खोजें' : 'Search All Filters'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 5. Service Highlights */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50/70 to-white p-5 space-y-2">
            <Truck className="w-6 h-6 text-blue-600" />
            <h3 className="font-extrabold text-sm text-slate-900">
              {isHindi ? 'सीधे पास की दुकान से तेज़ डिलीवरी' : 'Express Local Delivery'}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isHindi
                ? 'आपके पिनकोड के सत्यापित किराना स्टोर से ताज़ा सामान और रीयल-टाइम ऑर्डर ट्रैकिंग।'
                : 'Fresh groceries fulfilled directly by verified neighborhood kirana stores with live status updates.'}
            </p>
          </div>
          <div className="rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50/70 to-white p-5 space-y-2">
            <CreditCard className="w-6 h-6 text-emerald-600" />
            <h3 className="font-extrabold text-sm text-slate-900">
              {isHindi ? 'डिजिटल खाता और आसान भुगतान' : 'Digital Khata & Flexible Pay'}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isHindi
                ? 'UPI, कार्ड, वॉलेट, COD या स्वीकृत किराना डिजिटल खाता क्रेडिट द्वारा सुरक्षित भुगतान।'
                : 'Pay via UPI, cards, wallet, Cash on Delivery, or approved Digital Kirana Khata credit.'}
            </p>
          </div>
          <div className="rounded-2xl border border-amber-100 bg-gradient-to-br from-amber-50/70 to-white p-5 space-y-2">
            <ShieldCheck className="w-6 h-6 text-amber-600" />
            <h3 className="font-extrabold text-sm text-slate-900">
              {isHindi ? 'सत्यापित बिल और ग्राहक सुरक्षा' : 'Verified Receipts & Support'}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isHindi
                ? 'प्रत्येक ऑर्डर के लिए पारदर्शी इनवॉइस, रिटर्न और त्वरित ग्राहक सहायता उपलब्ध।'
                : 'Downloadable tax invoices, transparent return policies, and dedicated customer support tickets.'}
            </p>
          </div>
        </div>
      </section>

      {/* 6. Verified Customer Reviews & Interactive FAQs */}
      {(featuredReviews.length > 0 || faqs.length > 0) && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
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
