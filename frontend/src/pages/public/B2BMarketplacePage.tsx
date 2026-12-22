import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BadgePercent,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock,
  HelpCircle,
  Layers,
  Package,
  Scale,
  Search,
  ShieldCheck,
  ShoppingCart,
  Star,
  Truck,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Button, Card } from '../../components/ui/Primitives';
import { DynamicGradientBackground } from '../../components/gradient/MouseGradientSystem';
import { formatINR, getCategoryImage, getProductArt, getProductFallbackSvg } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeCatalogText, localizeField, translateUnit } from '../../i18n/helpers';

interface WholesaleSlab {
  minQty: number;
  maxQty?: number;
  pricePaise: number;
}

interface WholesaleProductItem {
  _id: string;
  name: string;
  brand: string;
  sku: string;
  unit: string;
  packSize: string;
  cartonQuantity?: number;
  images?: string[];
  mrpPaise: number;
  wholesalePricePaise?: number;
  bulkPricePaise?: number;
  gstBps?: number;
  moq?: number;
  maxOrderQty?: number;
  dispatchTimeHours?: number;
  returnPolicy?: string;
  availableStock: number;
  categoryId?: { _id: string; name: string };
  wholesaler?: {
    _id: string;
    companyName: string;
    category: string;
    pincode: string;
    ratingAvg?: number;
    dispatchTimeHours?: number;
    deliveryChargePaise?: number;
    freeDeliveryAbovePaise?: number;
  };
  pricing: {
    unitPricePaise: number;
    appliedPricingTier: string;
    contractPricePaise: number | null;
    slabs: WholesaleSlab[];
    currentSlab: WholesaleSlab | null;
    nextSlab: { minQty: number; pricePaise: number; qtyNeeded: number; savingsPerUnitPaise: number } | null;
  };
}

export function B2BMarketplacePage({ initialFocus }: { initialFocus?: 'landing' | 'products' }) {
  const { t, isHindi, language } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const { user, pincode } = useAppStore();

  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedWholesaler, setSelectedWholesaler] = useState('');
  const [selectedBrand, setSelectedBrand] = useState('');
  const [compareQty, setCompareQty] = useState(25);
  const [cardQtys, setCardQtys] = useState<Record<string, number>>({});
  const [cartFeedback, setCartFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);

  const catsQ = useQuery({
    queryKey: ['b2b-public-categories'],
    queryFn: async () => (await api.get('/b2b/categories')).data.data,
  });

  const wholesalersQ = useQuery({
    queryKey: ['b2b-wholesalers', pincode],
    queryFn: async () => (await api.get(`/b2b/wholesalers?pincode=${pincode}`)).data.data,
  });

  const productsQ = useQuery({
    queryKey: ['b2b-products-browse', pincode, search, selectedCategory, selectedWholesaler, selectedBrand],
    queryFn: async () =>
      (
        await api.get('/b2b/products', {
          params: {
            pincode,
            q: search || undefined,
            categoryId: selectedCategory || undefined,
            wholesalerId: selectedWholesaler || undefined,
            brand: selectedBrand || undefined,
            limit: 18,
          },
        })
      ).data.data,
  });

  const compareQ = useQuery({
    queryKey: ['b2b-compare', pincode, search, compareQty],
    queryFn: async () =>
      (
        await api.get('/b2b/compare', {
          params: { pincode, ...(search.trim() ? { q: search.trim() } : {}), qty: compareQty },
        })
      ).data.data,
  });

  const eligiblePromosQ = useQuery({
    queryKey: ['b2b-eligible-promos', pincode],
    queryFn: async () =>
      (await api.get('/b2b/promotions/retailer-eligible', { params: { pincode, portal: 'retailer' } })).data.data,
  });

  const faqsQ = useQuery({
    queryKey: ['public-faqs'],
    queryFn: async () => (await api.get('/faqs')).data.data,
  });

  const products: WholesaleProductItem[] = productsQ.data?.items || [];
  const wholesalers: {
    _id: string;
    companyName: string;
    category: string;
    pincode: string;
    ratingAvg?: number;
    ratingCount?: number;
    dispatchTimeHours?: number;
    minOrderPaise?: number;
    deliveryChargePaise?: number;
    freeDeliveryAbovePaise?: number;
    supplierCreditEnabled?: boolean;
  }[] = wholesalersQ.data || [];

  const wholesalerCategories: { _id: string; name: string }[] = catsQ.data?.wholesalerCategories || [];
  const productCategories: { _id: string; name: string }[] = catsQ.data?.productCategories || [];

  const distinctBrands = useMemo(
    () => [...new Set(products.map((p) => p.brand).filter(Boolean))],
    [products]
  );

  const computeCardPrice = (p: WholesaleProductItem, qty: number) => {
    const slabs = p.pricing.slabs || [];
    let activePrice = p.pricing.unitPricePaise;
    let currentSlab: WholesaleSlab | null = null;
    for (const s of slabs) {
      if (qty >= s.minQty && (!s.maxQty || qty <= s.maxQty)) {
        currentSlab = s;
        activePrice = s.pricePaise;
        break;
      }
    }
    if (!currentSlab && slabs.length > 0) {
      const lower = slabs.filter((s) => qty >= s.minQty);
      if (lower.length > 0) {
        currentSlab = lower[lower.length - 1];
        activePrice = currentSlab.pricePaise;
      }
    }
    if (p.pricing.contractPricePaise && p.pricing.contractPricePaise < activePrice) {
      activePrice = p.pricing.contractPricePaise;
    }
    const nextSlab = slabs.find((s) => s.minQty > qty) || null;
    return { activePrice, nextSlab };
  };

  const handleAddToBulkCart = async (p: WholesaleProductItem) => {
    setCartFeedback(null);
    if (!user) {
      navigate('/b2b/login');
      return;
    }
    const qty = cardQtys[p._id] || p.moq || 1;
    try {
      setAddingId(p._id);
      await api.post('/b2b/cart/items', { productId: p._id, quantity: qty, pincode });
      await qc.invalidateQueries({ queryKey: ['b2b-cart'] });
      setCartFeedback({
        type: 'ok',
        text: `Added ${qty} × ${p.name} to your Bulk Cart (${p.wholesaler?.companyName || 'Wholesaler'}).`,
      });
    } catch (e) {
      const errObj = e as { response?: { data?: { code?: string; details?: Record<string, unknown> } } };
      if (errObj?.response?.data?.code === 'B2B_ACCOUNT_NOT_APPROVED' && errObj.response.data.details) {
        sessionStorage.setItem('rashanhub_b2b_pending', JSON.stringify(errObj.response.data.details));
        navigate('/b2b/pending-approval');
        return;
      }
      setCartFeedback({ type: 'err', text: getApiError(e) });
    } finally {
      setAddingId(null);
    }
  };

  return (
    <div className="bg-white min-h-screen pb-14">
      {/* 1. FULL-WIDTH ATMOSPHERIC SKY-TO-WHITE B2B HERO (NO HARSH BOXES) */}
      {initialFocus !== 'products' && (
        <DynamicGradientBackground variant="atmosphere" glowRole="hero" className="pt-8 sm:pt-12 pb-14">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center relative z-10">
            <div className="lg:col-span-7 space-y-5">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/95 border border-sky-200/80 text-blue-800 text-[11px] font-black uppercase tracking-wider shadow-xs">
                <Building2 className="w-3.5 h-3.5 text-[#eab308]" /> {t('customer:b2b.heroBadge')}
              </div>

              <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-slate-950 leading-[1.08]">
                {t('customer:b2b.heroTitle')}
              </h1>

              <p className="text-sm sm:text-base text-slate-600 max-w-2xl leading-relaxed font-medium">
                {t('customer:b2b.heroDesc')}
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <a
                  href="#wholesale-catalog"
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-indigo-700 text-white text-xs sm:text-sm font-extrabold shadow-md shadow-blue-600/20 hover:-translate-y-0.5 transition-all"
                >
                  {t('customer:b2b.exploreProductsBtn')} <ArrowRight className="w-4 h-4" />
                </a>
                <Button
                  size="md"
                  variant="accent"
                  onClick={() => navigate('/b2b/register')}
                >
                  {t('customer:b2b.registerBusinessBtn')}
                </Button>
                <Button
                  size="md"
                  variant="outline"
                  onClick={() => navigate(user?.roles.includes('business_buyer') ? '/b2b/dashboard' : '/b2b/login')}
                >
                  {user?.roles.includes('business_buyer')
                    ? isHindi
                      ? 'B2B डैशबोर्ड खोलें'
                      : 'Open B2B Dashboard'
                    : t('customer:b2b.buyerLoginBtn')}
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 text-xs">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                  {isHindi ? 'त्वरित टूल्स:' : 'Quick Tools:'}
                </span>
                <a
                  href="#verified-wholesalers"
                  className="px-3.5 py-1.5 rounded-full bg-white/90 hover:bg-sky-50 border border-sky-200/80 text-slate-700 font-bold transition-colors"
                >
                  {t('customer:b2b.browseWholesalersBtn')}
                </a>
                <a
                  href="#supplier-comparison"
                  className="px-3.5 py-1.5 rounded-full bg-white/90 hover:bg-sky-50 border border-sky-200/80 text-slate-700 font-bold transition-colors"
                >
                  {isHindi ? 'थोक मूल्य तुलना' : 'Compare Bulk Prices'}
                </a>
                <button
                  type="button"
                  onClick={() => navigate(user ? '/b2b/rfq' : '/b2b/login')}
                  className="px-3.5 py-1.5 rounded-full bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 font-bold transition-colors"
                >
                  {t('customer:b2b.createRfqBtn')}
                </button>
              </div>
            </div>

            {/* Right Floating White B2B Showcase Card */}
            <div className="lg:col-span-5 relative">
              <div className="absolute -top-3 right-3 z-20 px-3 py-1 rounded-full bg-[#F8CB46] text-slate-950 text-[11px] font-black shadow-md rotate-2">
                {(() => {
                  const maxDiscount = products.reduce((max, p) => {
                    const effectivePrice = p.pricing?.unitPricePaise || p.wholesalePricePaise || p.bulkPricePaise || 0;
                    if (!p.mrpPaise || !effectivePrice || p.mrpPaise <= effectivePrice) return max;
                    const pct = Math.round(((p.mrpPaise - effectivePrice) / p.mrpPaise) * 100);
                    return pct > max ? pct : max;
                  }, 0);
                  if (maxDiscount > 0) {
                    return isHindi ? `${maxDiscount}% तक बचत • बल्क स्लैब` : `Save up to ${maxDiscount}% • Bulk Slabs`;
                  }
                  return isHindi ? 'थोक मात्रा स्लैब दरें' : 'Bulk Quantity Slab Rates';
                })()}
              </div>
              <div
                data-rh-glow="card"
                className="rh-card-interactive bg-white/95 rounded-3xl border border-sky-100 shadow-[0_24px_60px_-14px_rgba(14,116,144,0.18)] p-5 space-y-4"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-black text-blue-700 uppercase tracking-wider">
                    {isHindi ? 'B2B व्यापार लाभ' : 'B2B Trade Advantage'}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-sky-50 text-sky-700 font-bold">
                    {wholesalers.length} {isHindi ? 'सत्यापित मिलें' : 'Verified Mills'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {(isHindi
                    ? [
                        { icon: ShieldCheck, title: `${wholesalers.length} थोक विक्रेता`, sub: 'सत्यापित KYC' },
                        { icon: Layers, title: 'मात्रा स्लैब', sub: 'कम प्रति-यूनिट दर' },
                        { icon: ClipboardList, title: 'स्वतः PO विभाजन', sub: 'प्रति सप्लायर ऑर्डर' },
                        { icon: Truck, title: 'ट्रैक्ड डिस्पैच', sub: 'लाइव बल्क डिलीवरी' },
                      ]
                    : [
                        { icon: ShieldCheck, title: `${wholesalers.length} Wholesalers`, sub: 'Verified KYC' },
                        { icon: Layers, title: 'Quantity Slabs', sub: 'Lower unit rates' },
                        { icon: ClipboardList, title: 'Auto PO Split', sub: '1 supplier/order' },
                        { icon: Truck, title: 'Tracked Dispatch', sub: 'Live bulk delivery' },
                      ]
                  ).map((b) => {
                    const Icon = b.icon;
                    return (
                      <div
                        key={b.title}
                        className="p-3 rounded-2xl bg-sky-50/55 border border-sky-100 hover:bg-sky-50 transition-colors space-y-1"
                      >
                        <div className="w-7 h-7 rounded-lg bg-white text-blue-600 flex items-center justify-center shadow-2xs">
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="text-xs font-black text-slate-900">{b.title}</div>
                        <div className="text-[10px] font-medium text-slate-500">{b.sub}</div>
                      </div>
                    );
                  })}
                </div>

                <div className="p-3 rounded-2xl rh-promo-yellow-fade border border-yellow-300/70 flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold text-slate-900">
                    {isHindi
                      ? 'किराना स्टोर PAN + दुकान फ़ोटो से आसानी से पंजीकरण कर सकते हैं — GSTIN वैकल्पिक है!'
                      : 'Kirana stores can register cleanly with PAN + Shop photo — GSTIN optional!'}
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate(user ? '/b2b/cart' : '/b2b/register')}
                    className="shrink-0 text-[11px] font-black bg-blue-700 hover:bg-blue-800 text-white px-3 py-1.5 rounded-xl"
                  >
                    {user ? (isHindi ? 'बल्क कार्ट →' : 'Bulk Cart →') : isHindi ? 'KYC आवेदन →' : 'Apply KYC →'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </DynamicGradientBackground>
      )}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-8 space-y-10">
        {((eligiblePromosQ.data?.banners || []).length > 0 ||
          (eligiblePromosQ.data?.flashSales || []).length > 0 ||
          (eligiblePromosQ.data?.coupons || []).length > 0) && (
          <section className="space-y-4">
            {(eligiblePromosQ.data?.banners || []).length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(eligiblePromosQ.data.banners as {
                  _id: string; title: string; titleHi?: string; subtitle?: string; desktopImageUrl: string;
                  ctaText?: string; ctaTextHi?: string; ctaDestination: string;
                }[]).slice(0, 2).map((bn) => (
                  <a
                    key={bn._id}
                    href={bn.ctaDestination || '#wholesale-catalog'}
                    onClick={() => {
                      void api.post('/b2b/promotions/track-event', {
                        entityType: 'banner',
                        entityId: bn._id,
                        eventType: 'click',
                        portal: 'retailer',
                        pincode,
                      }).catch(() => undefined);
                    }}
                    className="group relative rounded-3xl overflow-hidden border border-sky-200 bg-white shadow-sm hover:shadow-md transition block"
                  >
                    <img src={bn.desktopImageUrl} alt={bn.title} className="w-full h-36 object-cover bg-slate-100" />
                    <div className="p-4 flex items-center justify-between gap-3">
                      <div>
                        <h3 className="font-black text-sm text-slate-900">{isHindi && bn.titleHi ? bn.titleHi : bn.title}</h3>
                        {bn.subtitle && <p className="text-xs text-slate-600">{bn.subtitle}</p>}
                      </div>
                      <span className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-extrabold shrink-0">
                        {isHindi && bn.ctaTextHi ? bn.ctaTextHi : bn.ctaText || (isHindi ? 'ऑफ़र देखें' : 'Explore')}
                      </span>
                    </div>
                  </a>
                ))}
              </div>
            )}

            {(eligiblePromosQ.data?.flashSales || []).length > 0 && (
              <div className="p-4 rounded-3xl bg-gradient-to-r from-amber-50 via-white to-sky-50 border border-amber-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-black text-slate-900">
                    <Clock className="w-4 h-4 text-amber-600" />
                    <span>{isHindi ? 'लाइव B2B थोक फ़्लैश सेल' : 'Live B2B Wholesale Flash Deals'}</span>
                  </div>
                  <span className="text-xs font-bold text-amber-800">{isHindi ? 'सीमित प्रचार स्टॉक' : 'Limited Promo Stock Allocation'}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(eligiblePromosQ.data.flashSales as {
                    _id: string; name: string; nameHi?: string;
                    products?: {
                      _id: string; remainingPromoQty: number; perRetailerLimit: number;
                      originalWholesalePricePaise: number; promotionalWholesalePricePaise: number;
                      productId?: { _id: string; name: string; unit?: string };
                    }[];
                  }[]).flatMap((fs) => fs.products || []).slice(0, 6).map((fp) => (
                    <div key={fp._id} className="p-3 rounded-2xl bg-white border border-amber-200/80 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-extrabold text-slate-900">{fp.productId?.name || 'Wholesale SKU'}</p>
                        <p>
                          <span className="line-through text-slate-400 mr-1.5">{formatINR(fp.originalWholesalePricePaise)}</span>
                          <span className="font-black text-emerald-700">{formatINR(fp.promotionalWholesalePricePaise)}</span>
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {isHindi ? 'शेष स्टॉक' : 'Left'}: {fp.remainingPromoQty} • Max {fp.perRetailerLimit}/buyer
                        </p>
                      </div>
                      {fp.productId?._id && (
                        <Button
                          size="sm"
                          onClick={async () => {
                            if (!user) return navigate('/b2b/login');
                            await api.post('/b2b/cart/items', { productId: fp.productId!._id, quantity: 1, pincode });
                            await qc.invalidateQueries({ queryKey: ['b2b-cart'] });
                            setCartFeedback({ type: 'ok', text: `Added flash deal ${fp.productId!.name} to Bulk Cart.` });
                          }}
                        >
                          {isHindi ? '+ जोड़ें' : '+ Add'}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(eligiblePromosQ.data?.coupons || []).length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-black text-slate-700 flex items-center gap-1">
                  <BadgePercent className="w-4 h-4 text-blue-600" />
                  {isHindi ? 'थोक कूपन:' : 'Wholesale Coupons:'}
                </span>
                {(eligiblePromosQ.data.coupons as { _id: string; code: string; name: string }[]).slice(0, 5).map((cp) => (
                  <span key={cp._id} className="px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-900 font-bold">
                    {cp.code} — {cp.name}
                  </span>
                ))}
              </div>
            )}
          </section>
        )}

        {cartFeedback && (
          <div
            className={`p-3.5 rounded-2xl border text-xs font-bold flex flex-wrap items-center justify-between gap-2 ${
              cartFeedback.type === 'ok'
                ? 'bg-blue-50 border-blue-200 text-blue-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span>{cartFeedback.text}</span>
            {cartFeedback.type === 'ok' && (
              <Link to="/b2b/cart" className="underline text-blue-700 font-black">
                View Bulk Cart &amp; Split Checkout →
              </Link>
            )}
          </div>
        )}

        {/* SECTION 1: WHOLESALE PRODUCT & SUPPLIER CATEGORIES */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-black text-slate-900">
                {isHindi ? 'थोक श्रेणियाँ' : 'Wholesale Categories'}
              </h2>
              <p className="text-xs text-slate-500">
                {isHindi
                  ? 'अनाज मिल, FMCG डिस्ट्रीब्यूटर और श्रेणियों के अनुसार इन्वेंटरी फ़िल्टर करें'
                  : 'Filter inventory across Grocery Mills, FMCG Distributors & Categories'}
              </p>
            </div>
            {user && (
              <Link
                to="/b2b/cart"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 shadow-sm"
              >
                <ShoppingCart className="w-4 h-4" /> {isHindi ? 'बल्क कार्ट खोलें' : 'Open Bulk Cart'}
              </Link>
            )}
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-7 gap-2.5">
            <button
              type="button"
              onClick={() => setSelectedCategory('')}
              className={`p-3 rounded-2xl border text-left transition-all flex flex-col justify-between gap-1 ${
                !selectedCategory
                  ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/15'
                  : 'bg-white text-slate-800 border-slate-200 hover:border-blue-300'
              }`}
            >
              <span className="text-[10px] font-bold uppercase opacity-80">{isHindi ? 'कैटलॉग' : 'Catalog'}</span>
              <span className="text-xs font-black">{t('common:nav.allCategories')}</span>
            </button>
            {productCategories.slice(0, 13).map((c) => {
              const active = selectedCategory === c._id;
              return (
                <button
                  key={c._id}
                  type="button"
                  onClick={() => setSelectedCategory(c._id)}
                  className={`p-2.5 rounded-2xl border text-center transition-all flex flex-col items-center gap-1.5 ${
                    active
                      ? 'bg-blue-50 border-blue-500 ring-2 ring-blue-500/20 text-blue-900'
                      : 'bg-white border-slate-200 hover:border-blue-300 hover:shadow-sm text-slate-800'
                  }`}
                >
                  <img
                    src={getCategoryImage(c.name)}
                    alt={localizeCatalogText(c.name, language)}
                    className="w-10 h-10 rounded-xl object-cover bg-slate-50 border border-slate-100"
                  />
                  <span className="text-[11px] font-bold leading-tight line-clamp-1">
                    {localizeCatalogText(c.name, language)}
                  </span>
                </button>
              );
            })}
          </div>

          {wholesalerCategories.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] font-bold text-slate-400 mr-1">
                {isHindi ? 'सप्लायर श्रेणियाँ:' : 'Supplier Verticals:'}
              </span>
              {wholesalerCategories.map((wc) => (
                <span
                  key={wc._id}
                  className="px-3 py-1 rounded-full bg-[#F8CB46]/25 border border-yellow-400/60 text-slate-900 text-[11px] font-bold"
                >
                  {localizeCatalogText(wc.name, language)}
                </span>
              ))}
            </div>
          )}
        </section>

        {/* SECTION 2: TRENDING BULK PRODUCTS & BEST WHOLESALE OFFERS */}
        <section id="wholesale-catalog" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-black text-slate-900">{t('customer:marketplace.titleWholesale')}</h2>
              <p className="text-xs text-slate-500">
                {isHindi
                  ? 'सत्यापित डिस्ट्रीब्यूटर्स से रीयल-टाइम स्लैब दरें • अगली स्लैब बचत देखने के लिए मात्रा बदलें'
                  : 'Real-time slab pricing from verified distributors • Adjust quantity to see next slab savings'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('common:nav.searchWholesalePlaceholder')}
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <select
                value={selectedWholesaler}
                onChange={(e) => setSelectedWholesaler(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-semibold"
              >
                <option value="">{isHindi ? 'सभी सप्लायर' : 'All Suppliers'}</option>
                {wholesalers.map((w) => (
                  <option key={w._id} value={w._id}>
                    {w.companyName}
                  </option>
                ))}
              </select>
              {distinctBrands.length > 0 && (
                <select
                  value={selectedBrand}
                  onChange={(e) => setSelectedBrand(e.target.value)}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-semibold"
                >
                  <option value="">{t('customer:marketplace.allBrands')}</option>
                  {distinctBrands.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {productsQ.isLoading ? (
            <Card className="p-10 text-center text-xs font-semibold text-slate-500">{t('common:states.loading')}</Card>
          ) : products.length === 0 ? (
            <Card className="p-10 text-center text-xs text-slate-500">
              {t('customer:marketplace.emptyTitle', { pincode })}
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {products.map((p) => {
                const moq = p.moq || 1;
                const qty = cardQtys[p._id] || moq;
                const { activePrice, nextSlab } = computeCardPrice(p, qty);
                const discountPct =
                  p.mrpPaise > activePrice ? Math.round(((p.mrpPaise - activePrice) / p.mrpPaise) * 100) : 0;

                return (
                  <Card key={p._id} className="p-4 flex flex-col justify-between gap-3 border-slate-200/90 hover:shadow-md transition-all">
                    <div className="space-y-2.5">
                      <div className="flex gap-3">
                        <img
                          src={p.images?.[0] || getProductArt(p.name, p.categoryId?.name)}
                          alt={p.name}
                          loading="lazy"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).src = getProductFallbackSvg(
                              p.name,
                              p.categoryId?.name
                            );
                          }}
                          className="w-24 h-24 rounded-2xl object-cover border border-slate-200/80 bg-white shadow-sm shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[10px] font-black uppercase text-blue-700 truncate">
                              {p.brand}
                            </span>
                            {discountPct > 0 && (
                              <span className="px-2 py-0.5 rounded-full bg-yellow-300 text-slate-950 text-[10px] font-black shrink-0">
                                {discountPct}% OFF MRP
                              </span>
                            )}
                          </div>
                          <h3 className="text-sm font-black text-slate-900 line-clamp-2">{p.name}</h3>
                          <p className="text-[11px] text-slate-500">
                            {p.packSize} • {p.unit} • Stock: <strong className="text-slate-700">{p.availableStock}</strong>
                          </p>
                          <p className="text-[11px] text-blue-700 font-semibold truncate">
                            {p.wholesaler?.companyName} • Dispatch {p.dispatchTimeHours || p.wholesaler?.dispatchTimeHours || 24}h
                          </p>
                        </div>
                      </div>

                      {/* Quantity Price Slabs Visualization */}
                      {p.pricing.slabs.length > 0 && (
                        <div className="grid grid-cols-3 gap-1.5 bg-slate-50 p-2 rounded-xl border border-slate-200/70">
                          {p.pricing.slabs.slice(0, 3).map((s, idx) => {
                            const isCurrent =
                              qty >= s.minQty && (!s.maxQty || qty <= s.maxQty);
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => setCardQtys((prev) => ({ ...prev, [p._id]: s.minQty }))}
                                className={`p-1.5 rounded-lg text-center border transition-all ${
                                  isCurrent
                                    ? 'bg-blue-600 text-white border-blue-600'
                                    : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
                                }`}
                              >
                                <div className="text-[10px] font-bold">
                                  {s.minQty}
                                  {s.maxQty ? `–${s.maxQty}` : '+'} {p.unit}
                                </div>
                                <div className="text-xs font-black">{formatINR(s.pricePaise)}</div>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {nextSlab && (
                        <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-900 px-2.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5">
                          <BadgePercent className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          Order {nextSlab.minQty}+ ({nextSlab.minQty - qty} more) to drop rate to{' '}
                          <strong>{formatINR(nextSlab.pricePaise)}</strong>/{p.unit}
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-lg font-black text-slate-900">
                          {formatINR(activePrice)}
                          <span className="text-[11px] font-semibold text-slate-500">/{p.unit}</span>
                        </div>
                        <div className="text-[10px] text-slate-500">
                          MRP <span className="line-through">{formatINR(p.mrpPaise)}</span> • MOQ {moq}
                          {p.gstBps ? ` • GST ${(p.gstBps / 100).toFixed(0)}%` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={moq}
                          max={p.maxOrderQty || p.availableStock}
                          value={qty}
                          onChange={(e) =>
                            setCardQtys((prev) => ({
                              ...prev,
                              [p._id]: Math.max(moq, Number(e.target.value) || moq),
                            }))
                          }
                          className="w-16 px-2 py-1.5 text-xs font-bold rounded-lg border border-slate-300 text-center"
                        />
                        <Button
                          size="sm"
                          disabled={addingId === p._id || p.availableStock < moq}
                          onClick={() => handleAddToBulkCart(p)}
                        >
                          {addingId === p._id
                            ? isHindi
                              ? 'जुड़ रहा है...'
                              : 'Adding...'
                            : isHindi
                              ? 'थोक जोड़ें'
                              : 'Add Bulk'}
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        {/* SECTION 3: SUPPLIER PRICE & SLA COMPARISON TABLE */}
        <section id="supplier-comparison" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-black text-slate-900">
                {isHindi ? 'थोक विक्रेताओं की तुलना करें' : 'Compare Wholesale Suppliers Side-by-Side'}
              </h2>
              <p className="text-xs text-slate-500">
                {isHindi
                  ? 'स्लैब दर, MOQ, डिस्पैच समय, डिलीवरी शुल्क और रेटिंग की तुलना करें'
                  : 'Compare effective slab price, MOQ, dispatch SLA, delivery charges & ratings'}
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold text-slate-600">{isHindi ? 'जांच मात्रा:' : 'Test Quantity:'}</span>
              <input
                type="number"
                min={1}
                value={compareQty}
                onChange={(e) => setCompareQty(Math.max(1, Number(e.target.value) || 1))}
                className="w-20 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white font-bold"
              />
            </div>
          </div>

          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2 pr-3">{isHindi ? 'उत्पाद' : 'Product'}</th>
                  <th className="pr-3">{isHindi ? 'थोक विक्रेता' : 'Wholesaler'}</th>
                  <th className="pr-3">
                    {isHindi ? `प्रति यूनिट दर (मात्रा ${compareQty})` : `Unit Rate (Qty ${compareQty})`}
                  </th>
                  <th className="pr-3">MOQ</th>
                  <th className="pr-3">{isHindi ? 'डिलीवरी शुल्क' : 'Delivery Charge'}</th>
                  <th className="pr-3">{isHindi ? 'डिस्पैच SLA' : 'Dispatch SLA'}</th>
                  <th>{isHindi ? 'रेटिंग' : 'Rating'}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(compareQ.data || []).slice(0, 8).map(
                  (row: {
                    productId: string;
                    name: string;
                    wholesalerName: string;
                    effectiveUnitPricePaise: number;
                    moq: number;
                    deliveryChargePaise: number;
                    dispatchTimeHours: number;
                    ratingAvg: number;
                  }) => (
                    <tr key={`${row.productId}-${row.wholesalerName}`}>
                      <td className="py-2.5 pr-3 font-bold text-slate-900">{localizeField(row.name, null, language)}</td>
                      <td className="pr-3 text-blue-700 font-semibold">{row.wholesalerName}</td>
                      <td className="pr-3 font-black text-blue-700">{formatINR(row.effectiveUnitPricePaise)}</td>
                      <td className="pr-3">{row.moq} {translateUnit('pack', t)}</td>
                      <td className="pr-3">{formatINR(row.deliveryChargePaise)}</td>
                      <td className="pr-3">{row.dispatchTimeHours} {isHindi ? 'घंटे' : 'hrs'}</td>
                      <td className="flex items-center gap-1 py-2.5 font-bold text-amber-600">
                        <Star className="w-3.5 h-3.5 fill-amber-400" />{' '}
                        {Number(row.ratingAvg || 0) > 0 ? Number(row.ratingAvg).toFixed(1) : isHindi ? 'नया' : 'New'}
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </Card>
        </section>

        {/* SECTION 4: VERIFIED WHOLESALERS DIRECTORY */}
        <section id="verified-wholesalers" className="space-y-3">
          <div>
            <h2 className="text-xl font-black text-slate-900">{t('customer:b2b.verifiedWholesalersTitle')}</h2>
            <p className="text-xs text-slate-500">
              {isHindi
                ? 'सभी सप्लायर मार्केटप्लेस ऑनबोर्डिंग से पहले GST/KYC सत्यापन पूर्ण करते हैं'
                : 'All suppliers complete GST/KYC checks prior to marketplace onboarding'}
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {wholesalers.map((w) => (
              <Card key={w._id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-black text-sm text-slate-900">{w.companyName}</h3>
                    <span className="text-[11px] font-bold text-blue-700">{localizeCatalogText(w.category, language)}</span>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-xs font-bold">
                    <Star className="w-3 h-3 fill-amber-400" />{' '}
                    {Number(w.ratingAvg || 0) > 0 ? Number(w.ratingAvg).toFixed(1) : isHindi ? 'नया' : 'New'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px] bg-slate-50 p-2.5 rounded-xl">
                  <div>{t('customer:home.minOrder')}: <strong>{formatINR(w.minOrderPaise || 200000)}</strong></div>
                  <div>{isHindi ? 'डिस्पैच:' : 'Dispatch:'} <strong>{w.dispatchTimeHours || 24} {isHindi ? 'घंटे' : 'hrs'}</strong></div>
                  <div>{isHindi ? 'डिलीवरी:' : 'Delivery:'} <strong>{formatINR(w.deliveryChargePaise || 15000)}</strong></div>
                  <div>
                    {isHindi ? 'क्रेडिट:' : 'Credit:'}{' '}
                    <strong>{w.supplierCreditEnabled ? (isHindi ? 'उपलब्ध' : 'Supported') : isHindi ? 'अग्रिम' : 'Advance'}</strong>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    setSelectedWholesaler(w._id);
                    document.getElementById('wholesale-catalog')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                >
                  {isHindi ? `${w.companyName} कैटलॉग देखें →` : `Browse ${w.companyName} Catalog →`}
                </Button>
              </Card>
            ))}
          </div>
        </section>

        {/* SECTION 5: MOQ, UNITS, DISPATCH GUARANTEES & BUYER BENEFITS */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className="p-5 space-y-2">
            <Scale className="w-6 h-6 text-blue-600" />
            <h3 className="font-black text-sm text-slate-900">
              {isHindi ? 'न्यूनतम ऑर्डर मात्रा और इकाइयाँ' : 'Minimum Order Quantities & Units'}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isHindi
                ? 'हर SKU सप्लायर-सत्यापित MOQ व पैक/बोरी/कार्टन सीमाओं का पालन करता है।'
                : 'Every SKU enforces supplier-verified MOQ & maximum order limits across Piece, KG, Gram, Litre, ML, Pack, Box, and Carton packaging.'}
            </p>
          </Card>
          <Card className="p-5 space-y-2">
            <Clock className="w-6 h-6 text-blue-600" />
            <h3 className="font-black text-sm text-slate-900">
              {isHindi ? 'डिलीवरी व डिस्पैच SLA' : 'Delivery & Dispatch SLAs'}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isHindi
                ? 'मल्टी-सप्लायर कार्ट स्वतः स्वतंत्र सप्लायर ऑर्डर व पारदर्शी भाड़े में विभाजित होते हैं।'
                : 'Multi-supplier carts automatically split into independent supplier orders with transparent freight charges and free-delivery thresholds.'}
            </p>
          </Card>
          <Card className="p-5 space-y-2">
            <Package className="w-6 h-6 text-blue-600" />
            <h3 className="font-black text-sm text-slate-900">{t('customer:b2b.benefitsTitle')}</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isHindi
                ? 'GST टैक्स इनवॉइस, अनुबंध दरें, RFQ से PO रूपांतरण व सप्लायर क्रेडिट लेज़र।'
                : 'GST-compliant tax invoices, private contract rates, RFQ reverse quotes to POs, buyer approval on supplier edits, and supplier credit ledgers.'}
            </p>
          </Card>
        </section>

        {/* SECTION 6: FAQs */}
        <section className="space-y-3">
          <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <HelpCircle className="w-5 h-5 text-blue-600" /> {t('customer:b2b.faqsTitle')}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(faqsQ.data || []).length === 0 ? (
              <Card className="p-4 text-xs text-slate-500">
                {isHindi ? 'कोई FAQ अभी उपलब्ध नहीं है।' : 'No FAQs published yet.'}
              </Card>
            ) : (
              (faqsQ.data || []).map((f: { _id?: string; question: string; questionI18n?: { en?: string; hi?: string }; answer: string; answerI18n?: { en?: string; hi?: string } }, idx: number) => (
                <Card key={f._id || idx} className="p-4 space-y-1">
                  <div className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" /> {localizeField(f.question, f.questionI18n, language)}
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed pl-5">{localizeField(f.answer, f.answerI18n, language)}</p>
                </Card>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
