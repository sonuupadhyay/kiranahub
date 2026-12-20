import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  CreditCard,
  MapPin,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  Truck,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { ProductCard, ProductItem } from '../../components/ProductCard';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { DynamicGradientBackground, GradientSection } from '../../components/gradient/MouseGradientSystem';
import { formatINR, getCategoryImage, getProductArt } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeField } from '../../i18n/helpers';

export function HomePage() {
  const { t, isHindi, language } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode, selectedShopId, selectedShopName, setSelectedShop, setShoppingMode, setCartDrawerOpen } = useAppStore();

  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await api.get('/categories')).data.data,
  });

  const { data: shops = [] } = useQuery({
    queryKey: ['shops', pincode],
    queryFn: async () => (await api.get(`/shops?pincode=${pincode}`)).data.data,
  });

  const { data: homepageFeed } = useQuery({
    queryKey: ['homepage-feed', pincode, selectedShopId, Boolean(user)],
    queryFn: async () =>
      (await api.get(`/homepage-feed?pincode=${pincode}${selectedShopId ? `&shopId=${selectedShopId}` : ''}`)).data.data,
  });

  const { data: retailData } = useQuery({
    queryKey: ['home-retail-products', pincode, selectedShopId],
    queryFn: async () =>
      (await api.get(`/products?mode=b2c&pincode=${pincode}${selectedShopId ? `&shopId=${selectedShopId}` : ''}&limit=24`)).data.data,
  });

  const { data: cartData } = useQuery({
    queryKey: ['cart', 'b2c', Boolean(user), pincode],
    queryFn: async () => (await api.get(`/carts?mode=b2c&pincode=${pincode}`)).data.data,
    enabled: Boolean(user),
  });

  const { data: faqs = [] } = useQuery({
    queryKey: ['faqs'],
    queryFn: async () => (await api.get('/faqs')).data.data,
  });

  const { data: publicCoupons = [] } = useQuery({
    queryKey: ['public-coupons'],
    queryFn: async () => (await api.get('/coupons/public')).data.data,
  });

  const { data: featuredReviews = [] } = useQuery({
    queryKey: ['featured-reviews'],
    queryFn: async () => (await api.get('/reviews/featured')).data.data,
  });

  const activeCoupon = (publicCoupons as Array<{
    code: string;
    title: string;
    discountType: 'percentage' | 'flat';
    discountValue: number;
    minOrderPaise?: number;
  }>)[0];
  const minEtaMins = (shops as Array<{ estimatedDeliveryMins?: number }>)
    .map((s) => Number(s.estimatedDeliveryMins || 0))
    .filter((m) => m > 0)
    .reduce((min, m) => (min === 0 || m < min ? m : min), 0);

  const cartQtyMap = new Map<string, number>(
    (cartData?.items || []).map((i: { productId: { _id?: string } | string; quantity: number }) => [
      typeof i.productId === 'object' ? String(i.productId._id) : String(i.productId),
      i.quantity,
    ])
  );

  const handleAdd = async (productId: string, quantity: number) => {
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      await api.post('/carts/items', { mode: 'b2c', productId, quantity, pincode });
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (err) {
      alert(getApiError(err));
    }
  };

  const handleUpdateQty = async (productId: string, quantity: number) => {
    await api.patch(`/carts/items/${productId}`, { mode: 'b2c', quantity });
    await qc.invalidateQueries({ queryKey: ['cart'] });
  };

  const handleToggleWishlist = async (productId: string) => {
    if (!user) return navigate('/login');
    await api.post(`/users/wishlist/${productId}`);
    await qc.invalidateQueries({ queryKey: ['me'] });
  };

  const retailProducts: ProductItem[] = retailData?.items || [];
  const bestSellers = retailProducts.filter((p) => (p as unknown as { isBestSeller?: boolean }).isBestSeller).slice(0, 10);
  const heroSpotlight = bestSellers[0] || retailProducts[0];
  const heroMiniPicks = bestSellers.length > 2 ? bestSellers.slice(1, 3) : retailProducts.slice(1, 3);
  const dailyEssentials = retailProducts.slice(0, 10);
  const dairyAndSnacks = retailProducts
    .filter((p) =>
      typeof p.categoryId === 'object' &&
      ['Dairy Products', 'Snacks & Biscuits', 'Beverages'].includes(p.categoryId?.name || '')
    )
    .slice(0, 8);
  const freshAndStaples = retailProducts
    .filter((p) =>
      typeof p.categoryId === 'object' &&
      ['Vegetables', 'Fruits', 'Atta & Flour', 'Rice', 'Pulses & Dal'].includes(p.categoryId?.name || '')
    )
    .slice(0, 8);

  return (
    <div className="space-y-12 pb-6">
      {/* Full-Width Ethereal Sky-to-White Atmospheric Hero Section (No Hard Edges) */}
      <DynamicGradientBackground variant="atmosphere" glowRole="hero" className="pt-8 sm:pt-12 pb-14 sm:pb-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center relative z-10">
          {/* Left Hero Copy & Action Dock directly over air-soft white->sky wash */}
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 bg-white/95 text-blue-800 border border-sky-200/80 px-3.5 py-1.5 rounded-full text-xs font-bold shadow-xs">
              <Sparkles className="w-3.5 h-3.5 text-[#eab308]" />
              <span>{t('customer:home.badge', { pincode })}</span>
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-[3.35rem] font-black tracking-tight text-slate-900 leading-[1.06]">
              {t('customer:home.heroTitleLine1')}
              <span className="block bg-gradient-to-r from-sky-500 via-blue-600 to-blue-700 bg-clip-text text-transparent">
                {minEtaMins > 0
                  ? isHindi
                    ? `${minEtaMins} मिनट में डिलीवरी।`
                    : `Delivered in ${minEtaMins} Mins.`
                  : isHindi
                  ? 'स्थानीय किराना से तेज़ डिलीवरी।'
                  : 'Fast Local Store Delivery.'}
              </span>
            </h1>

            <p className="text-sm sm:text-base text-slate-600 max-w-xl leading-relaxed font-medium">
              {t('customer:home.heroSubtitle')}
            </p>

            {/* Primary Retail CTA */}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShoppingMode('b2c');
                  navigate('/marketplace');
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-indigo-700 text-white text-xs sm:text-sm font-bold shadow-md shadow-blue-600/20 hover:-translate-y-0.5 transition-all"
              >
                <Store className="w-4 h-4" /> {t('customer:home.shopHomeBtn')}
              </button>
            </div>

            {/* Clean White Elevated Launch Offer & Trade Dock */}
            <div
              data-rh-glow="card"
              className="rh-card-interactive bg-white/95 rounded-2xl border border-sky-100/90 shadow-[0_14px_38px_-10px_rgba(14,116,144,0.14)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  {activeCoupon ? (
                    <>
                      <span className="px-2.5 py-1 rounded-lg bg-[#F8CB46] text-slate-950 text-[11px] font-black tracking-wide">
                        {activeCoupon.discountType === 'flat'
                          ? isHindi
                            ? `सीधे ₹${Math.round(activeCoupon.discountValue / 100)} छूट`
                            : `FLAT ₹${Math.round(activeCoupon.discountValue / 100)} OFF`
                          : `${activeCoupon.discountValue}% OFF`}
                      </span>
                      <div className="text-xs">
                        {isHindi ? (
                          <>
                            <span className="font-bold text-slate-900">कोड इस्तेमाल करें </span>
                            <span className="font-black text-blue-700">{activeCoupon.code}</span>
                            {activeCoupon.minOrderPaise ? (
                              <span className="text-slate-500"> {formatINR(activeCoupon.minOrderPaise)}+ के ऑर्डर पर</span>
                            ) : null}
                          </>
                        ) : (
                          <>
                            <span className="font-bold text-slate-900">Use Code </span>
                            <span className="font-black text-blue-700">{activeCoupon.code}</span>
                            {activeCoupon.minOrderPaise ? (
                              <span className="text-slate-500"> on orders {formatINR(activeCoupon.minOrderPaise)}+</span>
                            ) : null}
                          </>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="px-2.5 py-1 rounded-lg bg-[#F8CB46] text-slate-950 text-[11px] font-black tracking-wide">
                        {isHindi ? 'लाइव स्टॉक' : 'LIVE CATALOG'}
                      </span>
                      <div className="text-xs">
                        {isHindi ? (
                          <span className="font-semibold text-slate-700">
                            पिनकोड <strong>{pincode}</strong> में {shops.length} स्थानीय स्टोर व {retailProducts.length} ताज़ा उत्पाद उपलब्ध
                          </span>
                        ) : (
                          <span className="font-semibold text-slate-700">
                            <strong>{shops.length}</strong> local stores &amp; <strong>{retailProducts.length}</strong> live products in {pincode}
                          </span>
                        )}
                      </div>
                    </>
                  )}
                </div>
                <Link
                  to="/marketplace"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 text-white text-xs font-extrabold shadow-sm hover:shadow-md transition-all"
                >
                  {t('customer:home.orderNow')} <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-[11px]">
                <span className="font-bold uppercase tracking-wider text-slate-400 mr-1">
                  {isHindi ? 'इकोसिस्टम:' : 'Ecosystem:'}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 font-bold">⚡ {t('customer:home.pillFast')}</span>
                <span className="px-2.5 py-1 rounded-full bg-sky-50 text-sky-700 font-bold">🧺 {t('customer:home.pillSlab')}</span>
                <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 font-bold">📒 {t('customer:home.pillKhata')}</span>
              </div>
            </div>

            {/* Clean Footer Check Strip */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-semibold text-slate-600 pt-1">
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" /> {isHindi ? 'सत्यापित भोपाल किराना स्टोर' : 'Verified Bhopal Kiranas'}
              </span>
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" /> {isHindi ? 'तुरंत डिजिटल बिल' : 'Instant Digital Receipts'}
              </span>
              <span className="inline-flex items-center gap-1">
                <Star className="w-3.5 h-3.5 fill-[#F8CB46] text-[#F8CB46]" /> {isHindi ? 'विनियमित ऋणदाता KFS तैयार' : 'Regulated Lender KFS Ready'}
              </span>
            </div>
          </div>

          {/* Right Floating White Showcase Card */}
          <div className="lg:col-span-5 relative">
            <div className="absolute -top-3 right-3 z-20 px-3 py-1 rounded-full bg-gradient-to-r from-blue-600 to-sky-500 text-white text-[11px] font-black shadow-md rotate-2">
              {isHindi
                ? `${shops.length} सक्रिय किराना स्टोर`
                : `${shops.length} Live Kirana Stores`}
            </div>

            <div
              data-rh-glow="card"
              className="rh-card-interactive bg-white/95 rounded-3xl border border-sky-100 shadow-[0_24px_60px_-14px_rgba(14,116,144,0.18)] p-4 sm:p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <span className="text-blue-700 flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-[#eab308]" /> {isHindi ? 'शीर्ष पसंद अभी उपलब्ध' : 'Top Picks Ready Now'}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-100">
                  {pincode} {isHindi ? 'एक्सप्रेस' : 'Express'}
                </span>
              </div>

              {heroSpotlight && (
                <div className="rounded-2xl overflow-hidden border border-slate-100 bg-slate-50/70">
                  <Link to={`/product/${heroSpotlight._id}`} className="block relative h-44 bg-white">
                    <img
                      src={heroSpotlight.images?.[0] || getProductArt(heroSpotlight.name)}
                      alt={localizeField(heroSpotlight.name, (heroSpotlight as { nameI18n?: { en?: string; hi?: string } }).nameI18n, language)}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-black shadow-sm">
                      {isHindi ? 'सर्वाधिक ऑर्डर' : 'MOST ORDERED'}
                    </span>
                    {(heroSpotlight.ratingCount || 0) > 0 && heroSpotlight.ratingAvg ? (
                      <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-[#F8CB46] text-slate-950 text-[10px] font-black shadow-sm">
                        ★ {Number(heroSpotlight.ratingAvg).toFixed(1)}
                      </span>
                    ) : null}
                  </Link>
                  <div className="p-3 bg-white flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-blue-700 truncate">{heroSpotlight.brand}</p>
                      <h3 className="text-sm font-black text-slate-900 truncate">
                        {localizeField(heroSpotlight.name, (heroSpotlight as { nameI18n?: { en?: string; hi?: string } }).nameI18n, language)}
                      </h3>
                      <p className="text-xs font-bold text-slate-600">
                        {formatINR(heroSpotlight.sellingPricePaise)} • {heroSpotlight.packSize}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleAdd(heroSpotlight._id, 1)}
                    >
                      + {t('common:actions.add')}
                    </Button>
                  </div>
                </div>
              )}

              {heroMiniPicks.length > 0 && (
                <div className="grid grid-cols-2 gap-2.5">
                  {heroMiniPicks.map((item) => (
                    <div
                      key={item._id}
                      className="p-2.5 rounded-2xl bg-slate-50/80 border border-slate-100 flex items-center gap-2.5 hover:bg-sky-50/60 transition-colors"
                    >
                      <img
                        src={item.images?.[0] || getProductArt(item.name)}
                        alt={localizeField(item.name, (item as { nameI18n?: { en?: string; hi?: string } }).nameI18n, language)}
                        className="w-11 h-11 rounded-xl object-cover bg-white border border-slate-200/70 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold text-slate-900 truncate">
                          {localizeField(item.name, (item as { nameI18n?: { en?: string; hi?: string } }).nameI18n, language)}
                        </p>
                        <div className="flex items-center justify-between mt-1">
                          <span className="text-xs font-black text-blue-700">{formatINR(item.sellingPricePaise)}</span>
                          <button
                            type="button"
                            onClick={() => handleAdd(item._id, 1)}
                            className="text-[10px] font-black text-blue-700 bg-white px-2 py-0.5 rounded-lg border border-blue-200 hover:bg-blue-600 hover:text-white transition-colors"
                          >
                            + {t('common:actions.add')}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                <div className="p-2 rounded-xl bg-sky-50/80 border border-sky-100">
                  <div className="text-[11px] font-black text-slate-900">{t('customer:home.activeCount', { count: shops.length })}</div>
                  <div className="text-[10px] text-slate-500">{isHindi ? 'किराना स्टोर' : 'Kirana Stores'}</div>
                </div>
                <div className="p-2 rounded-xl bg-blue-50/80 border border-blue-100">
                  <div className="text-[11px] font-black text-slate-900">{retailProducts.length} {isHindi ? 'उत्पाद' : 'Products'}</div>
                  <div className="text-[10px] text-slate-500">{isHindi ? 'ताज़ा स्टॉक' : 'Fresh Catalog'}</div>
                </div>
                <div className="p-2 rounded-xl bg-amber-50/80 border border-amber-100">
                  <div className="text-[11px] font-black text-slate-900">{isHindi ? '0% छिपा शुल्क' : '0% Hidden'}</div>
                  <div className="text-[10px] text-slate-500">{isHindi ? 'खाता बही' : 'Khata Ledger'}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </DynamicGradientBackground>

      {/* Shop by Category — Responsive Clean Grid */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">{t('customer:home.shopByCategory')}</h2>
            <p className="text-xs text-slate-500">{t('customer:home.categorySub')}</p>
          </div>
          <Link to="/categories" className="text-xs font-bold text-blue-600 hover:underline flex items-center gap-1">
            {t('common:actions.viewAll')} <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-9 gap-3">
          {categories.map((cat: { _id: string; name: string; nameI18n?: { en?: string; hi?: string }; slug: string; imageUrl?: string }, idx: number) => (
            <Link
              key={cat._id}
              to={`/marketplace?categorySlug=${cat.slug}`}
              data-rh-glow="card"
              className="rh-card-interactive bg-gradient-to-b from-white to-slate-50/80 hover:from-blue-50/40 hover:to-yellow-50/60 border border-slate-200/75 hover:-translate-y-0.5 rounded-2xl p-2.5 text-center group"
            >
              <div
                className={`w-16 h-16 sm:w-20 sm:h-20 mx-auto rounded-2xl overflow-hidden shadow-sm flex items-center justify-center mb-2 bg-white border ${
                  idx % 2 === 0 ? 'border-[#F8CB46]/70' : 'border-blue-100'
                }`}
              >
                <img
                  src={cat.imageUrl || getCategoryImage(cat.slug)}
                  alt={localizeField(cat.name, cat.nameI18n, language)}
                  loading="lazy"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                />
              </div>
              <p className="text-[11px] sm:text-xs font-bold text-slate-800 line-clamp-2 leading-tight">
                {localizeField(cat.name, cat.nameI18n, language)}
              </p>
            </Link>
          ))}
        </div>
      </section>

      {/* Admin-Managed Promotional Banners, Flash Sales & Popular Brands */}
      {((homepageFeed?.banners?.length || 0) > 0 || (homepageFeed?.activeFlashSaleProducts?.length || 0) > 0 || (homepageFeed?.brands?.length || 0) > 0) && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
          {homepageFeed?.banners?.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {homepageFeed.banners.slice(0, 6).map((b: { id: string; title: string; titleHi?: string; subtitle: string; subtitleHi?: string; badge: string; imageUrl?: string; ctaText?: string; ctaTextHi?: string; targetPath: string }) => (
                <Link
                  key={b.id}
                  to={b.targetPath || '/marketplace'}
                  onClick={() => {
                    void api.post('/promotions/track-event', { entityType: 'banner', entityId: b.id, eventType: 'click', pincode }).catch(() => {});
                  }}
                  className="rounded-2xl overflow-hidden bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-800 text-white shadow-md hover:-translate-y-0.5 transition-all flex flex-col justify-between"
                >
                  {b.imageUrl && (
                    <img src={b.imageUrl} alt={isHindi && b.titleHi ? b.titleHi : b.title} className="w-full h-36 object-cover" />
                  )}
                  <div className="p-5 flex-1 flex flex-col justify-between">
                    <div>
                      <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#F8CB46] text-slate-950 text-[10px] font-black uppercase">
                        {b.badge}
                      </span>
                      <h3 className="text-lg font-black mt-2">{isHindi && b.titleHi ? b.titleHi : b.title}</h3>
                      <p className="text-xs text-blue-100 mt-1">{isHindi && b.subtitleHi ? b.subtitleHi : b.subtitle}</p>
                    </div>
                    <span className="text-xs font-bold mt-4 inline-flex items-center gap-1 text-[#F8CB46]">
                      {isHindi ? (b.ctaTextHi || 'ऑफ़र देखें') : (b.ctaText || 'Shop Offer')} <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}

          {(homepageFeed?.activeFlashSaleProducts?.length || 0) > 0 && (
            <div className="p-5 rounded-3xl bg-gradient-to-r from-amber-50 via-yellow-50/70 to-blue-50 border border-amber-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="px-2.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black uppercase">
                    ⚡ {isHindi ? 'लाइव फ़्लैश सेल' : 'LIVE FLASH SALE'}
                  </span>
                  <h3 className="text-lg font-black text-slate-900 mt-1">
                    {homepageFeed.activeFlashSaleProducts[0]?.flashSaleName || (isHindi ? 'सीमित समय के ऑफ़र' : 'Limited-Time Flash Deals')}
                  </h3>
                </div>
                <span className="text-xs font-bold text-rose-700">
                  {isHindi ? 'लाइव स्टॉक शेष' : 'Live promotional inventory'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {homepageFeed.activeFlashSaleProducts.slice(0, 4).map((fp: { _id: string; originalPricePaise: number; promotionalPricePaise: number; remainingPromoQty: number; perCustomerLimit: number; product: { _id: string; name: string; nameI18n?: { en?: string; hi?: string }; brand: string; images?: string[] } }) => (
                  <div key={fp._id} className="p-3 rounded-2xl bg-white border border-amber-200/80 shadow-xs flex flex-col justify-between gap-2">
                    <Link to={`/product/${fp.product._id}`} className="flex items-center gap-3">
                      <img src={fp.product.images?.[0] || getProductArt(fp.product.name)} alt={fp.product.name} className="w-14 h-14 rounded-xl object-cover shrink-0 border" />
                      <div className="min-w-0">
                        <p className="text-[10px] font-bold text-blue-700 truncate">{fp.product.brand}</p>
                        <p className="text-xs font-extrabold text-slate-900 truncate">{localizeField(fp.product.name, fp.product.nameI18n, language)}</p>
                        <p className="text-[11px] font-bold text-amber-700">
                          {isHindi ? `केवल ${fp.remainingPromoQty} शेष` : `Only ${fp.remainingPromoQty} left`} • Max {fp.perCustomerLimit}/user
                        </p>
                      </div>
                    </Link>
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                      <div>
                        <span className="text-sm font-black text-slate-900">{formatINR(fp.promotionalPricePaise)}</span>
                        <span className="text-[11px] line-through text-slate-400 ml-1.5">{formatINR(fp.originalPricePaise)}</span>
                      </div>
                      <Button size="sm" onClick={() => void handleAdd(fp.product._id, 1)}>
                        {isHindi ? 'जोड़ें' : 'Add'}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {homepageFeed?.brands?.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold text-slate-500 uppercase mr-1">
                {isHindi ? 'लोकप्रिय ब्रांड:' : 'Popular Brands:'}
              </span>
              {homepageFeed.brands.slice(0, 10).map((brand: string) => (
                <Link
                  key={brand}
                  to={`/marketplace?brand=${encodeURIComponent(brand)}`}
                  className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:border-blue-400 hover:bg-blue-50/60 text-xs font-bold text-slate-800 transition"
                >
                  {brand}
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Nearby Kirana Stores */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">
              {t('customer:home.nearbyKirana')} ({pincode})
            </h2>
            <p className="text-xs text-slate-500">
              {selectedShopName
                ? isHindi
                  ? `सक्रिय चयनित स्टोर: ${selectedShopName} (स्टोर बदलने या हटाने के लिए क्लिक करें)`
                  : `Active Selected Retailer: ${selectedShopName}`
                : isHindi
                  ? 'किसी स्टोर के उत्पाद देखने के लिए स्टोर चुनें या स्टोरफ्रंट खोलें'
                  : 'Select a retailer to shop its inventory or open its storefront'}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {selectedShopId && (
              <button
                type="button"
                onClick={() => setSelectedShop(null, '')}
                className="text-xs font-bold text-rose-600 hover:underline"
              >
                {isHindi ? 'सभी स्टोर दिखाएँ' : 'Show All Stores'}
              </button>
            )}
            <Link to="/stores" className="text-sm font-bold text-blue-600 hover:underline">
              {t('common:actions.viewAll')} →
            </Link>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {shops.map(
            (shop: {
              _id: string;
              slug: string;
              name: string;
              address: string;
              estimatedDeliveryMins: number;
              minOrderPaise: number;
              ratingAvg: number;
              creditEnabled: boolean;
            }) => {
              const isSelected = selectedShopId === shop._id;
              return (
                <Card
                  key={shop._id}
                  className={`p-4 hover:shadow-hover hover:border-[#F8CB46] hover:-translate-y-0.5 transition-all duration-200 h-full flex flex-col justify-between ${
                    isSelected ? 'ring-2 ring-blue-600 border-blue-400 bg-blue-50/30' : ''
                  }`}
                >
                  <Link to={`/shops/${shop.slug}`} className="block">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 text-blue-700 font-black text-sm flex items-center justify-center shrink-0">
                          {shop.name.slice(0, 2).toUpperCase()}
                        </div>
                        <h3 className="font-extrabold text-slate-900 text-base leading-snug">{shop.name}</h3>
                      </div>
                      <span className="inline-flex items-center gap-1 bg-[#FEF9C3] text-amber-950 border border-[#F8CB46] px-2 py-0.5 rounded-lg text-xs font-extrabold shrink-0">
                        <Star className="w-3 h-3 fill-amber-500 text-amber-600" /> {shop.ratingAvg?.toFixed(1)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-2.5 flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-blue-500 shrink-0" /> {shop.address}
                    </p>
                  </Link>
                  <div className="mt-4 pt-3 border-t border-slate-100 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-blue-700 inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                        {t('customer:home.deliveryMins', { mins: shop.estimatedDeliveryMins })}
                      </span>
                      <span className="text-slate-500 font-medium">
                        {t('customer:home.minOrder')} {formatINR(shop.minOrderPaise)}
                      </span>
                      {shop.creditEnabled && <Badge tone="green">{isHindi ? 'खाता' : 'Khata'}</Badge>}
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedShop(isSelected ? null : shop._id, isSelected ? '' : shop.name)}
                        className={`flex-1 py-1.5 px-2.5 rounded-xl text-[11px] font-bold transition ${
                          isSelected
                            ? 'bg-blue-600 text-white'
                            : 'bg-surface hover:bg-blue-50 text-slate-800 border border-slate-200'
                        }`}
                      >
                        {isSelected ? (isHindi ? 'चयनित ✓' : 'Selected ✓') : isHindi ? 'स्टोर चुनें' : 'Select Store'}
                      </button>
                      <Link
                        to={`/shops/${shop.slug}`}
                        className="py-1.5 px-2.5 rounded-xl text-[11px] font-bold border border-slate-200 hover:bg-surface text-blue-700"
                      >
                        {t('customer:home.viewStore')}
                      </Link>
                    </div>
                  </div>
                </Card>
              );
            }
          )}
        </div>
      </section>

      {/* Best-Selling Products */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-extrabold text-slate-900">{t('customer:home.bestSellers', { pincode })}</h2>
          <Link to="/marketplace" className="text-sm font-bold text-blue-600 hover:underline">
            {t('common:actions.viewAll')}
          </Link>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
          {(bestSellers.length ? bestSellers : dailyEssentials).map((p) => (
            <ProductCard
              key={p._id}
              product={p}
              cartQty={cartQtyMap.get(p._id) || 0}
              onAdd={handleAdd}
              onUpdateQty={handleUpdateQty}
              onToggleWishlist={handleToggleWishlist}
            />
          ))}
        </div>
      </section>

      {/* Fresh Staples, Fruits & Vegetables */}
      {freshAndStaples.length > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">{t('customer:home.freshProduce')}</h2>
              <p className="text-xs text-slate-500">{t('customer:home.bestSellersSub')}</p>
            </div>
            <Link to="/marketplace?categorySlug=vegetables" className="text-sm font-bold text-blue-600 hover:underline">
              {t('common:actions.viewAll')} →
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
            {freshAndStaples.slice(0, 5).map((p) => (
              <ProductCard
                key={p._id}
                product={p}
                cartQty={cartQtyMap.get(p._id) || 0}
                onAdd={handleAdd}
                onUpdateQty={handleUpdateQty}
              />
            ))}
          </div>
        </section>
      )}

      {/* Flash Sales & Special Offers */}
      {(homepageFeed?.flashSales?.length || 0) > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">
                ⚡ {isHindi ? 'फ़्लैश सेल और विशेष छूट' : 'Flash Sales & Special Offers'}
              </h2>
              <p className="text-xs text-slate-500">
                {isHindi ? 'पिनकोड में अधिकतम छूट वाले उत्पाद' : `Top discounted grocery deals in ${pincode}`}
              </p>
            </div>
            <Link to="/marketplace?minDiscountPct=10" className="text-sm font-bold text-blue-600 hover:underline">
              {t('common:actions.viewAll')} →
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
            {homepageFeed.flashSales.slice(0, 5).map((p: ProductItem) => (
              <ProductCard
                key={p._id}
                product={p}
                cartQty={cartQtyMap.get(p._id) || 0}
                onAdd={handleAdd}
                onUpdateQty={handleUpdateQty}
              />
            ))}
          </div>
        </section>
      )}

      {/* Recently Purchased (When Signed In) & Recommended Products */}
      {(homepageFeed?.recentlyPurchased?.length || 0) > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">
                {isHindi ? 'हाल ही में खरीदे गए उत्पाद' : 'Buy Again (Recently Purchased)'}
              </h2>
              <p className="text-xs text-slate-500">
                {isHindi ? 'एक टैप में अपने पिछली खरीदारी के उत्पाद दोबारा जोड़ें' : 'Quickly re-order your household favorites'}
              </p>
            </div>
            <Link to="/dashboard/customer?tab=orders" className="text-sm font-bold text-blue-600 hover:underline">
              {t('common:actions.viewAll')} →
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
            {homepageFeed.recentlyPurchased.slice(0, 5).map((p: ProductItem) => (
              <ProductCard
                key={p._id}
                product={p}
                cartQty={cartQtyMap.get(p._id) || 0}
                onAdd={handleAdd}
                onUpdateQty={handleUpdateQty}
              />
            ))}
          </div>
        </section>
      )}

      {(homepageFeed?.featuredProducts?.length || 0) > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">
                {isHindi ? 'फीचर्ड और अनुशंसित उत्पाद' : 'Featured & Recommended Groceries'}
              </h2>
              <p className="text-xs text-slate-500">
                {isHindi ? 'लोकप्रिय ग्राहक पसंद व सत्यापित गुणवत्ता' : 'Handpicked top-rated essentials in your area'}
              </p>
            </div>
            <Link to="/marketplace" className="text-sm font-bold text-blue-600 hover:underline">
              {t('common:actions.viewAll')} →
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
            {homepageFeed.featuredProducts.slice(0, 5).map((p: ProductItem) => (
              <ProductCard
                key={p._id}
                product={p}
                cartQty={cartQtyMap.get(p._id) || 0}
                onAdd={handleAdd}
                onUpdateQty={handleUpdateQty}
              />
            ))}
          </div>
        </section>
      )}

      {/* Dairy, Snacks & Beverages */}
      {dairyAndSnacks.length > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">{t('customer:home.snacksPersonalCare')}</h2>
              <p className="text-xs text-slate-500">{t('customer:home.categorySub')}</p>
            </div>
            <Link to="/marketplace?categorySlug=dairy-products" className="text-sm font-bold text-blue-600 hover:underline">
              {t('common:actions.viewAll')} →
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
            {dairyAndSnacks.slice(0, 5).map((p) => (
              <ProductCard
                key={p._id}
                product={p}
                cartQty={cartQtyMap.get(p._id) || 0}
                onAdd={handleAdd}
                onUpdateQty={handleUpdateQty}
              />
            ))}
          </div>
        </section>
      )}

      {/* How RashanHub Works */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <GradientSection variant="soft-blue" className="border border-blue-100/70 p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">
                {isHindi ? 'रशनहब कैसे काम करता है' : 'How RashanHub Works'}
              </h2>
              <p className="text-xs text-slate-500">
                {isHindi
                  ? 'परिवारों और भरोसेमंद स्थानीय किराना दुकानों के लिए निर्मित'
                  : 'Built for Bhopal households & trusted neighborhood kirana stores'}
              </p>
            </div>
            <Link to="/page/how-it-works" className="text-xs font-bold text-blue-600 hover:underline">
              {isHindi ? 'और जानें →' : 'Learn More →'}
            </Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {(isHindi
              ? [
                  ['01', 'अपना पिनकोड चुनें', 'लाइव स्टोर और डिलीवरी समय देखने के लिए अपना पिनकोड या GPS चुनें।'],
                  ['02', 'नज़दीकी किराना देखें', 'स्थानीय स्टोर से ताज़ा किराना, डेयरी और दैनिक आवश्यक सामग्री चुनें।'],
                  ['03', 'लचीला भुगतान व खाता', 'UPI, नकद, दुकानदार डिजिटल खाता या आसान पर्सनल क्रेडिट से भुगतान करें।'],
                  ['04', 'तेज़ डिलीवरी व ट्रैकिंग', 'सत्यापित स्टॉक और डिजिटल बिल के साथ हर ऑर्डर चरण को लाइव ट्रैक करें।'],
                ]
              : [
                  ['01', 'Pick Your Pincode', 'Select your Bhopal area or GPS to see live serviceable stores & ETA.'],
                  ['02', 'Browse Local Kiranas', 'Explore fresh groceries, dairy, staples & daily essentials at retail prices.'],
                  ['03', 'Flexible Payments & Khata', 'Pay via UPI, Cash, Shopkeeper Digital Khata, or personal financing.'],
                  ['04', 'Fast Delivery & Tracking', 'Track every order step live with verified stock & digital invoices.'],
                ]
            ).map(([num, title, desc]) => (
              <div
                key={num}
                data-rh-glow="card"
                className="rh-card-interactive bg-gradient-to-b from-white to-blue-50/25 rounded-2xl p-4 border border-slate-200/70 shadow-card"
              >
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-[#F8CB46] text-slate-950 font-black text-xs mb-2.5">
                  {num}
                </span>
                <h3 className="font-extrabold text-sm text-slate-900">{title}</h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{desc}</p>
              </div>
            ))}
          </div>
        </GradientSection>
      </section>

      {/* Digital Khata & Credit Facility Introduction */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="p-6 bg-blue-50/60 border-blue-200">
          <BookOpenCheck className="w-8 h-8 text-blue-600 mb-3" />
          <h3 className="text-lg font-extrabold text-slate-900">
            {isHindi ? 'डिजिटल खाता व दुकानदार क्रेडिट' : 'Digital Khata & Shopkeeper Credit'}
          </h3>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            {isHindi
              ? 'दुकानदार अपने भरोसेमंद ग्राहकों को 7, 15 या 30 दिनों के लिए डिजिटल बही-खाता क्रेडिट स्वीकृत कर सकते हैं।'
              : 'Shopkeepers independently approve trusted neighborhood customers for 7, 15, or 30-day credit with immutable, tamper-proof digital ledger entries.'}
          </p>
        </Card>
        <Card className="p-6 bg-sky-50/60 border-sky-200">
          <CreditCard className="w-8 h-8 text-sky-600 mb-3" />
          <h3 className="text-lg font-extrabold text-slate-900">
            {isHindi ? 'तुरंत UPI एवं पारदर्शी ऋण सुविधा' : 'Instant UPI & Regulated Financing'}
          </h3>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            {isHindi
              ? 'UPI, कार्ड, कैश ऑन डिलीवरी या पारदर्शी KFS एवं APR शर्तों वाले पार्टनर पर्सनल क्रेडिट से आसानी से भुगतान करें।'
              : 'Pay smoothly via UPI, cards, Cash on Delivery, or partner personal financing with upfront KFS & APR disclosures.'}
          </p>
        </Card>
        <Card className="p-6 bg-amber-50/60 border-amber-200">
          <ShieldCheck className="w-8 h-8 text-amber-600 mb-3" />
          <h3 className="text-lg font-extrabold text-slate-900">
            {isHindi ? 'POS बिलिंग और रीयल-टाइम स्टॉक' : 'POS Billing & Atomic Inventory'}
          </h3>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            {isHindi
              ? 'किराना मालिक ऑफ़लाइन-सुरक्षित POS काउंटर बिलिंग चलाते हैं जो सीधे ऑनलाइन इन्वेंटरी से सिंक रहती है।'
              : 'Local kirana owners run offline-resilient POS counter billing synced to the same inventory pool, preventing overselling across walk-ins and online orders.'}
          </p>
        </Card>
      </section>

      {/* Become Kirana Store & Delivery Partner CTAs */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="p-6 flex flex-col justify-between bg-surface">
          <div>
            <Badge tone="green">{isHindi ? 'स्थानीय किराना के लिए' : 'FOR LOCAL KIRANAS'}</Badge>
            <h3 className="text-xl font-extrabold text-slate-900 mt-2">
              {isHindi ? 'अपनी किराना दुकान को डिजिटल बनाएँ' : 'Digitize Your Kirana Store in Bhopal'}
            </h3>
            <p className="text-sm text-slate-600 mt-1">
              {isHindi
                ? 'पिनकोड ऑर्डर स्वीकार करें, POS बिलिंग चलाएँ और ग्राहकों का डिजिटल खाता प्रबंधित करें।'
                : 'Accept online pincode orders, run POS billing, track batch expiry & manage customer Digital Khata.'}
            </p>
          </div>
          <div className="mt-4">
            <Link to="/register?role=retail_shopkeeper">
              <Button>{isHindi ? 'अपना किराना स्टोर पंजीकृत करें' : 'Register Your Kirana Store'}</Button>
            </Link>
          </div>
        </Card>
        <Card className="p-6 flex flex-col justify-between bg-surface">
          <div>
            <Badge tone="blue">{isHindi ? 'स्थानीय डिलीवरी पार्टनर' : 'FAST NEIGHBORHOOD DELIVERY'}</Badge>
            <h3 className="text-xl font-extrabold text-slate-900 mt-2">
              {isHindi ? 'भोपाल में राशन डिलीवर करके कमाएँ' : 'Deliver Fresh Groceries & Earn Daily'}
            </h3>
            <p className="text-sm text-slate-600 mt-1">
              {isHindi
                ? 'अपने पिनकोड के आसपास किराना ऑर्डर डिलीवर करें, लाइव रूट देखें और पारदर्शी भुगतान पाएँ।'
                : 'Fulfill nearby kirana orders in your locality with live route tracking and instant payout summaries.'}
            </p>
          </div>
          <div className="mt-4">
            <Link to="/register?role=delivery_partner">
              <Button variant="secondary">{isHindi ? 'डिलीवरी पार्टनर बनें' : 'Join as Delivery Partner'}</Button>
            </Link>
          </div>
        </Card>
      </section>

      {/* Testimonials & FAQ */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 mb-4">
            {isHindi ? 'ग्राहक व व्यापारिक समीक्षाएँ' : 'Verified Reviews & Network Highlights'}
          </h2>
          <div className="space-y-3">
            {(featuredReviews as Array<{ _id: string; rating: number; comment: string; authorId?: { fullName?: string; activeRole?: string } }>).length > 0 ? (
              (featuredReviews as Array<{ _id: string; rating: number; comment: string; authorId?: { fullName?: string; activeRole?: string } }>).map((rev) => (
                <Card key={rev._id} className="p-4">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-600">
                      <Star className="w-3.5 h-3.5 fill-amber-400" /> {rev.rating}/5
                    </span>
                  </div>
                  <p className="text-sm text-slate-700 italic">&ldquo;{rev.comment}&rdquo;</p>
                  <p className="text-xs font-extrabold text-blue-700 mt-2 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> {rev.authorId?.fullName || (isHindi ? 'सत्यापित उपयोगकर्ता' : 'Verified User')}
                  </p>
                </Card>
              ))
            ) : shops.length > 0 ? (
              (shops as Array<{ _id: string; name: string; locality?: string; estimatedDeliveryMins?: number }>).slice(0, 3).map((s) => (
                <Card key={s._id} className="p-4">
                  <p className="text-sm text-slate-700 font-medium">
                    {isHindi
                      ? `${s.name} (${s.locality || pincode}) अभी पिनकोड ${pincode} में सक्रिय ऑर्डर स्वीकार कर रहा है।`
                      : `${s.name} (${s.locality || pincode}) is actively fulfilling orders in ${pincode}${s.estimatedDeliveryMins ? ` (${s.estimatedDeliveryMins} mins avg ETA)` : ''}.`}
                  </p>
                  <p className="text-xs font-extrabold text-blue-700 mt-2 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> {s.name}
                  </p>
                </Card>
              ))
            ) : (
              <Card className="p-4">
                <p className="text-sm text-slate-500">
                  {isHindi
                    ? 'जैसे ही ग्राहक समीक्षाएँ सबमिट करेंगे, सत्यापित प्रतिक्रिया यहाँ लाइव दिखाई देगी।'
                    : 'Verified customer reviews will appear here as orders are reviewed.'}
                </p>
              </Card>
            )}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-extrabold text-slate-900">{t('customer:home.faqHeading')}</h2>
            <Link to="/faq" className="text-xs font-bold text-blue-600 hover:underline">
              {t('common:actions.viewAll')}
            </Link>
          </div>
          <div className="space-y-3">
            {faqs.map((f: { _id: string; question: string; questionI18n?: { en?: string; hi?: string }; answer: string; answerI18n?: { en?: string; hi?: string } }) => (
              <Card key={f._id} className="p-4">
                <h4 className="text-sm font-bold text-slate-900">{localizeField(f.question, f.questionI18n, language)}</h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{localizeField(f.answer, f.answerI18n, language)}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
