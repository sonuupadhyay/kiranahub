import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpenCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Filter,
  Info,
  MapPin,
  Navigation,
  PackageCheck,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Star,
  Store,
  Tag,
  Truck,
} from 'lucide-react';
import { api, API_BASE_URL, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { ProductCard, ProductItem } from '../../components/ProductCard';
import { StoreSwitchModal } from '../../components/StoreSwitchModal';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeField } from '../../i18n/helpers';

function resolveMediaUrl(url?: string): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('/images/')) {
    return url;
  }
  return url.startsWith('/api/') ? `${API_BASE_URL.replace(/\/api$/, '')}${url}` : `${API_BASE_URL}${url}`;
}

interface StoreCategorySummary {
  _id: string;
  name: string;
  nameI18n?: { en?: string; hi?: string };
  slug: string;
  count: number;
  inStockCount?: number;
}

interface StoreOfferSummary {
  id: string;
  source: 'coupon' | 'discount_rule';
  code?: string;
  title: string;
  titleHi?: string;
  description?: string;
  discountType: 'percentage' | 'flat';
  discountValue: number;
  minOrderPaise: number;
  endsAt?: string;
}

const PAGE_SIZE = 24;

export function ShopDetailPage() {
  const { t, language, isHindi } = useLanguage();
  const { slug } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const {
    user,
    pincode,
    areaName,
    customerCoords,
    selectedShopId,
    selectedShopName,
    setSelectedShop,
    setLocationModalOpen,
    guestCart,
    addToGuestCart,
    updateGuestCartQty,
    clearGuestCart,
    addVisitedShop,
  } = useAppStore();

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedCatSlug, setSelectedCatSlug] = useState('');
  const [selectedSubcategory, setSelectedSubcategory] = useState('');
  const [selectedBrand, setSelectedBrand] = useState('');
  const [availability, setAvailability] = useState<'all' | 'in_stock' | 'out_of_stock'>('all');
  const [minDiscountPct, setMinDiscountPct] = useState('');
  const [selectedUnit, setSelectedUnit] = useState('');
  const [minPriceRs, setMinPriceRs] = useState('');
  const [maxPriceRs, setMaxPriceRs] = useState('');
  const [minRating, setMinRating] = useState('');
  const [sortBy, setSortBy] = useState<'popular' | 'price_asc' | 'price_desc' | 'newest' | 'discount'>('popular');
  const [page, setPage] = useState(1);
  const [accumulatedProducts, setAccumulatedProducts] = useState<ProductItem[]>([]);
  const [showStoreInfo, setShowStoreInfo] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [switching, setSwitching] = useState(false);

  const [conflictState, setConflictState] = useState<{
    open: boolean;
    currentStoreName: string;
    existingItemCount: number;
    pendingAction?: () => Promise<void>;
  }>({
    open: false,
    currentStoreName: '',
    existingItemCount: 0,
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 240);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Reset store filters & accumulated list cleanly when navigating to a different store
  useEffect(() => {
    setSearchInput('');
    setDebouncedSearch('');
    setSelectedCatSlug('');
    setSelectedSubcategory('');
    setSelectedBrand('');
    setAvailability('all');
    setMinDiscountPct('');
    setSelectedUnit('');
    setMinPriceRs('');
    setMaxPriceRs('');
    setMinRating('');
    setSortBy('popular');
    setPage(1);
    setAccumulatedProducts([]);
    setMsg('');
    setErrMsg('');
  }, [slug]);

  const filterKey = useMemo(
    () =>
      JSON.stringify({
        slug,
        pincode,
        debouncedSearch,
        selectedCatSlug,
        selectedSubcategory,
        selectedBrand,
        availability,
        minDiscountPct,
        selectedUnit,
        minPriceRs,
        maxPriceRs,
        minRating,
        sortBy,
      }),
    [
      slug,
      pincode,
      debouncedSearch,
      selectedCatSlug,
      selectedSubcategory,
      selectedBrand,
      availability,
      minDiscountPct,
      selectedUnit,
      minPriceRs,
      maxPriceRs,
      minRating,
      sortBy,
    ]
  );

  // Reset page to 1 whenever any filter changes
  useEffect(() => {
    setPage(1);
  }, [filterKey]);

  const {
    data: storeData,
    isLoading: storeLoading,
    isError: storeError,
    error: storeErrObj,
    refetch: refetchStore,
  } = useQuery({
    queryKey: ['shop-detail', slug, pincode, customerCoords?.lat ?? '', customerCoords?.lng ?? ''],
    queryFn: async () => {
      const qs = new URLSearchParams({ pincode, page: '1', limit: String(PAGE_SIZE) });
      if (customerCoords) {
        qs.set('lat', String(customerCoords.lat));
        qs.set('lng', String(customerCoords.lng));
      }
      return (await api.get(`/customer/stores/${slug}?${qs.toString()}`)).data.data;
    },
    enabled: Boolean(slug),
  });

  const shop = storeData?.shop;

  const {
    data: productsData,
    isLoading: productsLoading,
    isFetching: productsFetching,
    isError: productsError,
    refetch: refetchProducts,
  } = useQuery({
    queryKey: ['shop-products', slug, shop?._id || '', filterKey, page],
    queryFn: async () => {
      const qs = new URLSearchParams({
        pincode,
        page: String(page),
        limit: String(PAGE_SIZE),
        sort: sortBy,
      });
      if (debouncedSearch) qs.set('search', debouncedSearch);
      if (selectedCatSlug) qs.set('categorySlug', selectedCatSlug);
      if (selectedSubcategory) qs.set('subcategory', selectedSubcategory);
      if (selectedBrand) qs.set('brand', selectedBrand);
      if (availability !== 'all') qs.set('availability', availability);
      if (minDiscountPct) qs.set('minDiscountPct', minDiscountPct);
      if (selectedUnit) qs.set('units', selectedUnit);
      if (minPriceRs !== '' && !Number.isNaN(Number(minPriceRs))) {
        qs.set('minPricePaise', String(Math.round(Number(minPriceRs) * 100)));
      }
      if (maxPriceRs !== '' && !Number.isNaN(Number(maxPriceRs))) {
        qs.set('maxPricePaise', String(Math.round(Number(maxPriceRs) * 100)));
      }
      if (minRating) qs.set('minRating', minRating);

      const storeKey = shop?._id || slug;
      return (await api.get(`/customer/stores/${storeKey}/products?${qs.toString()}`)).data.data as {
        items: ProductItem[];
        pagination: { page: number; limit: number; total: number; pages: number };
        categories?: StoreCategorySummary[];
        storeStats?: {
          totalPublishedProducts: number;
          availableProducts: number;
          totalCategories: number;
          activeOffersCount: number;
          ratingAvg: number;
          ratingCount: number;
        };
      };
    },
    enabled: Boolean(slug && shop?._id),
  });

  useEffect(() => {
    if (!productsData?.items) return;
    if (page === 1) {
      setAccumulatedProducts(productsData.items);
    } else {
      setAccumulatedProducts((prev) => {
        const seen = new Set(prev.map((x) => x._id));
        const next = [...prev];
        for (const item of productsData.items) {
          if (!seen.has(item._id)) {
            seen.add(item._id);
            next.push(item);
          }
        }
        return next;
      });
    }
  }, [productsData, page]);

  useEffect(() => {
    if (shop?._id) {
      addVisitedShop(String(shop._id));
    }
  }, [shop?._id, addVisitedShop]);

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

  const wishlistSet = useMemo(() => {
    const ids = new Set<string>((user?.wishlistProductIds || []).map(String));
    for (const w of wishlist as Array<{ _id?: string }>) {
      if (w?._id) ids.add(String(w._id));
    }
    return ids;
  }, [user?.wishlistProductIds, wishlist]);

  const cartQtyByVariant = useMemo(() => {
    const map = new Map<string, number>();
    if (user) {
      for (const i of cartData?.items || []) {
        const pid = typeof i.productId === 'object' ? String(i.productId._id) : String(i.productId);
        const vKey = i.variantId ? String(i.variantId) : '';
        map.set(`${pid}:${vKey}`, i.quantity);
        if (!vKey) map.set(`${pid}:`, i.quantity);
      }
    } else {
      for (const g of guestCart) {
        map.set(`${g.productId}:${g.variantId || ''}`, g.quantity);
      }
    }
    return map;
  }, [user, cartData?.items, guestCart]);

  const handleSelectCurrentStore = async (conflictAction?: 'keep_current' | 'clear_and_switch') => {
    if (!shop) return;
    setErrMsg('');
    setMsg('');
    if (!shop.canSelect) {
      setErrMsg(shop.unavailableReason || t('customer:stores.statusUnavailable'));
      return;
    }

    if (!user) {
      const otherItems = guestCart.filter((i) => i.sellerId !== shop._id);
      if (otherItems.length > 0 && !conflictAction) {
        setConflictState({
          open: true,
          currentStoreName: otherItems[0].sellerName || selectedShopName || 'Previous Store',
          existingItemCount: otherItems.length,
          pendingAction: async () => {
            await handleSelectCurrentStore('clear_and_switch');
          },
        });
        return;
      }
      if (conflictAction === 'clear_and_switch') clearGuestCart();
      setSelectedShop(shop._id, shop.name, shop.slug);
      setConflictState({ open: false, currentStoreName: '', existingItemCount: 0 });
      setMsg(`${t('customer:stores.selectedStore')}: ${shop.name}`);
      return;
    }

    setSwitching(true);
    try {
      const res = await api.post('/customer/select-store', {
        shopId: shop._id,
        pincode,
        ...(conflictAction ? { conflictAction } : {}),
      });
      if (res.data?.data?.keptCurrent) {
        setConflictState({ open: false, currentStoreName: '', existingItemCount: 0 });
        return;
      }
      setSelectedShop(shop._id, shop.name, shop.slug);
      await Promise.all([qc.invalidateQueries({ queryKey: ['cart'] }), qc.invalidateQueries({ queryKey: ['selected-store'] })]);
      setConflictState({ open: false, currentStoreName: '', existingItemCount: 0 });
      setMsg(`${t('customer:stores.selectedStore')}: ${shop.name}`);
    } catch (err: unknown) {
      const e = err as { response?: { status?: number; data?: { code?: string; details?: { currentStore?: { name?: string }; existingItemCount?: number } } } };
      if (e.response?.status === 409 && e.response.data?.code === 'CART_STORE_CONFLICT') {
        setConflictState({
          open: true,
          currentStoreName: e.response.data.details?.currentStore?.name || selectedShopName || 'Current Store',
          existingItemCount: e.response.data.details?.existingItemCount || 1,
          pendingAction: async () => {
            await handleSelectCurrentStore('clear_and_switch');
          },
        });
        return;
      }
      setErrMsg(getApiError(err));
    } finally {
      setSwitching(false);
    }
  };

  const handleAdd = async (productId: string, quantity: number, variantId?: string, conflictAction?: 'clear_and_switch') => {
    setErrMsg('');
    if (!shop?.canOrder) {
      setErrMsg(shop?.unavailableReason || t('customer:stores.statusUnavailable'));
      return;
    }
    const p = accumulatedProducts.find((x) => x._id === productId);

    if (!user) {
      const otherItems = guestCart.filter((i) => i.sellerId !== String(shop._id));
      if (otherItems.length > 0 && !conflictAction) {
        setConflictState({
          open: true,
          currentStoreName: otherItems[0].sellerName || selectedShopName || 'Previous Store',
          existingItemCount: otherItems.length,
          pendingAction: async () => {
            await handleAdd(productId, quantity, variantId, 'clear_and_switch');
          },
        });
        return;
      }
      if (conflictAction === 'clear_and_switch') clearGuestCart();
      setSelectedShop(shop._id, shop.name, shop.slug);
      if (p) {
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
          sellerId: String(shop._id),
          sellerName: shop.name,
          sellingPricePaise: v?.sellingPricePaise ?? v?.wholesalePricePaise ?? p.sellingPricePaise,
          mrpPaise: v?.mrpPaise ?? p.mrpPaise,
          quantity,
        });
        setMsg(t('customer:marketplace.addedToCart'));
      }
      return;
    }

    try {
      await api.post('/carts/items', {
        mode: 'b2c',
        productId,
        quantity,
        pincode,
        enforceSingleStore: true,
        ...(variantId ? { variantId } : {}),
        ...(conflictAction ? { conflictAction } : {}),
      });
      setSelectedShop(shop._id, shop.name, shop.slug);
      await Promise.all([qc.invalidateQueries({ queryKey: ['cart'] }), qc.invalidateQueries({ queryKey: ['selected-store'] })]);
      setConflictState({ open: false, currentStoreName: '', existingItemCount: 0 });
    } catch (err: unknown) {
      const e = err as { response?: { status?: number; data?: { code?: string; details?: { currentStore?: { name?: string }; existingItemCount?: number } } } };
      if (e.response?.status === 409 && e.response.data?.code === 'CART_STORE_CONFLICT') {
        setConflictState({
          open: true,
          currentStoreName: e.response.data.details?.currentStore?.name || selectedShopName || 'Current Store',
          existingItemCount: e.response.data.details?.existingItemCount || 1,
          pendingAction: async () => {
            await handleAdd(productId, quantity, variantId, 'clear_and_switch');
          },
        });
        return;
      }
      setErrMsg(getApiError(err));
    }
  };

  const handleUpdateQty = async (productId: string, quantity: number, variantId?: string) => {
    if (!user) {
      updateGuestCartQty(productId, quantity, variantId);
      return;
    }
    try {
      await api.patch(`/carts/items/${productId}`, {
        mode: 'b2c',
        quantity,
        ...(variantId ? { variantId } : {}),
      });
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (err) {
      setErrMsg(getApiError(err));
    }
  };

  const handleToggleWishlist = async (productId: string) => {
    if (!user) return navigate('/login');
    await api.post(`/users/wishlist/${productId}`);
    await Promise.all([qc.invalidateQueries({ queryKey: ['me'] }), qc.invalidateQueries({ queryKey: ['wishlist'] })]);
  };

  const resetAllFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setSelectedCatSlug('');
    setSelectedSubcategory('');
    setSelectedBrand('');
    setAvailability('all');
    setMinDiscountPct('');
    setSelectedUnit('');
    setMinPriceRs('');
    setMaxPriceRs('');
    setMinRating('');
    setSortBy('popular');
    setPage(1);
  };

  if (storeLoading) {
    return (
      <div className="max-w-7xl mx-auto p-6 space-y-5">
        <div className="h-56 rounded-3xl bg-slate-100 animate-pulse" />
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-20 rounded-2xl bg-slate-100 animate-pulse" />
          ))}
        </div>
        <div className="flex gap-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-9 w-24 rounded-xl bg-slate-100 animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <div key={i} className="h-60 rounded-2xl bg-slate-100 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (storeError || !shop) {
    const httpStatus = (storeErrObj as { response?: { status?: number; data?: { message?: string } } } | null)?.response?.status;
    const serverMsg = (storeErrObj as { response?: { data?: { message?: string } } } | null)?.response?.data?.message;
    return (
      <div className="max-w-4xl mx-auto p-8">
        <Card className="p-8 text-center space-y-3 border-rose-200 bg-rose-50/30">
          <AlertTriangle className="w-10 h-10 text-rose-500 mx-auto" />
          <p className="text-base font-extrabold text-slate-900">
            {httpStatus === 404
              ? isHindi
                ? 'यह स्टोर उपलब्ध नहीं है या सक्रिय नहीं है।'
                : serverMsg || 'This retailer store does not exist or is currently unavailable.'
              : isHindi
                ? 'स्टोर विवरण लोड करने में समस्या आई।'
                : 'Unable to load store details right now.'}
          </p>
          <p className="text-xs text-slate-600">
            {serverMsg || (isHindi ? 'कृपया पुनः प्रयास करें या अन्य सक्रिय स्टोर देखें।' : 'Please retry or browse available stores in your area.')}
          </p>
          <div className="flex justify-center gap-2 pt-2">
            <Button variant="outline" onClick={() => refetchStore()}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'पुनः प्रयास करें' : 'Retry'}
            </Button>
            <Button onClick={() => navigate('/stores')}>{t('customer:stores.allStores')}</Button>
          </div>
        </Card>
      </div>
    );
  }

  const categories: StoreCategorySummary[] =
    (productsData as { categories?: StoreCategorySummary[] } | undefined)?.categories || storeData?.categories || [];
  const facets: { brands?: string[]; subcategories?: string[]; units?: string[]; priceBounds?: { minPaise: number; maxPaise: number } } =
    storeData?.facets || {};
  const offers: StoreOfferSummary[] = storeData?.offers || [];
  const rawStats = (productsData as { storeStats?: typeof storeData.storeStats } | undefined)?.storeStats || storeData?.storeStats;
  const fallbackTotal = productsData?.pagination?.total ?? storeData?.pagination?.total ?? 0;
  const storeStats = rawStats || {
    totalPublishedProducts: fallbackTotal,
    availableProducts: fallbackTotal,
    totalCategories: categories.length,
    activeOffersCount: offers.length,
    ratingAvg: shop.ratingAvg || 0,
    ratingCount: shop.ratingCount || 0,
  };
  const reviews: Array<{ _id: string; rating: number; comment: string; authorId?: { fullName?: string }; createdAt: string }> =
    storeData?.reviews || [];
  const totalMatching = productsData?.pagination?.total ?? storeStats.totalPublishedProducts;
  const totalPages = productsData?.pagination?.pages ?? 1;
  const hasMore = page < totalPages && accumulatedProducts.length < totalMatching;
  const hasActiveFilters = Boolean(
    debouncedSearch ||
      selectedCatSlug ||
      selectedSubcategory ||
      selectedBrand ||
      availability !== 'all' ||
      minDiscountPct ||
      selectedUnit ||
      minPriceRs ||
      maxPriceRs ||
      minRating
  );
  const isSelected = selectedShopId === shop._id;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <StoreSwitchModal
        open={conflictState.open}
        currentStoreName={conflictState.currentStoreName}
        targetStoreName={shop.name}
        existingItemCount={conflictState.existingItemCount}
        busy={switching}
        onKeepCurrent={() => setConflictState({ open: false, currentStoreName: '', existingItemCount: 0 })}
        onClearAndSwitch={async () => {
          if (conflictState.pendingAction) {
            await conflictState.pendingAction();
          }
          setConflictState({ open: false, currentStoreName: '', existingItemCount: 0 });
        }}
        onCancel={() => setConflictState({ open: false, currentStoreName: '', existingItemCount: 0 })}
      />

      {/* Top Navigation & Current Delivery PIN Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <Link to="/stores" className="inline-flex items-center gap-1 font-bold text-blue-700 hover:underline">
          <ArrowLeft className="w-3.5 h-3.5" /> {t('customer:stores.allStores')}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setLocationModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-800 font-bold hover:bg-blue-100"
          >
            <MapPin className="w-3.5 h-3.5" />
            {isHindi ? `डिलीवरी पिन: ${pincode}` : `Delivering to PIN ${pincode}`}
            {areaName ? ` (${areaName})` : ''} • {t('customer:stores.changeLocation')}
          </button>
          {isSelected && (
            <Link to="/stores" className="font-bold text-slate-600 hover:text-blue-700">
              {t('customer:stores.changeStore')} →
            </Link>
          )}
        </div>
      </div>

      {/* Storefront Header Card */}
      <Card className="overflow-hidden border-blue-100/80">
        {shop.bannerImage && (
          <div className="h-36 sm:h-52 w-full bg-slate-100 relative overflow-hidden">
            <img
              src={resolveMediaUrl(shop.bannerImage)}
              alt={shop.name}
              width={1200}
              height={208}
              decoding="async"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/60 to-transparent" />
          </div>
        )}
        <div className="p-5 sm:p-6 rh-hero-light-fade space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <div className="flex items-start gap-4 min-w-0">
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white border border-slate-200 shadow-sm flex items-center justify-center overflow-hidden shrink-0">
                {shop.shopPhotoUrl ? (
                  <img
                    src={resolveMediaUrl(shop.shopPhotoUrl)}
                    alt={shop.name}
                    width={80}
                    height={80}
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Store className="w-8 h-8 text-blue-600" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1.5">
                  <Badge tone={shop.canOrder ? 'green' : 'amber'}>
                    {shop.canOrder
                      ? t('customer:stores.statusOpen')
                      : shop.availabilityStatus === 'temporarily_closed'
                        ? t('customer:stores.statusTempClosed')
                        : shop.availabilityStatus === 'out_of_range'
                          ? t('customer:stores.statusOutOfRange')
                          : t('customer:stores.statusNotAccepting')}
                  </Badge>
                  <Badge tone="blue">
                    <ShieldCheck className="w-3 h-3 inline mr-1" />
                    {shop.verificationStatus === 'verified'
                      ? isHindi
                        ? 'सत्यापित विक्रेता'
                        : 'Verified Store'
                      : isHindi
                        ? 'स्वीकृत स्टोर'
                        : 'Approved Store'}
                  </Badge>
                  {shop.pickupAvailable && (
                    <Badge tone="slate">
                      <PackageCheck className="w-3 h-3 inline mr-1" />
                      {isHindi ? 'स्टोर पिकअप उपलब्ध' : 'Store Pickup Available'}
                    </Badge>
                  )}
                  {shop.creditEnabled && (
                    <Badge tone="blue">
                      <BookOpenCheck className="w-3 h-3 inline mr-1" />
                      {isHindi ? 'डिजिटल खाता उपलब्ध' : 'Digital Khata Supported'}
                    </Badge>
                  )}
                  {isSelected && (
                    <Badge tone="green">
                      <CheckCircle2 className="w-3 h-3 inline mr-1" />
                      {t('customer:stores.selectedBadge')}
                    </Badge>
                  )}
                </div>
                <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 break-words">{shop.name}</h1>
                {shop.description && <p className="text-sm text-slate-600 mt-1">{shop.description}</p>}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 mt-2.5">
                  <span className="flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    {shop.address} ({shop.pincode})
                  </span>
                  {typeof shop.distanceKm === 'number' && (
                    <span className="flex items-center gap-1 font-bold text-slate-800">
                      <Navigation className="w-3.5 h-3.5 text-blue-600" /> {t('customer:stores.distanceKm', { km: shop.distanceKm })}
                    </span>
                  )}
                  {shop.mobile && (
                    <span className="flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5 text-blue-600" /> {shop.mobile}
                    </span>
                  )}
                  <span className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-blue-600" />
                    {shop.isServiceableForPincode && shop.estimatedDeliveryMins
                      ? `${shop.estimatedDeliveryMins} ${isHindi ? 'मिनट अनुमानित डिलीवरी' : 'mins ETA'} • `
                      : ''}
                    {shop.opensAt || shop.operatingHours?.open}–{shop.closesAt || shop.operatingHours?.close}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-col lg:items-end gap-2 shrink-0">
              {storeStats.ratingCount > 0 ? (
                <div className="inline-flex items-center gap-1 bg-blue-600 text-white px-3 py-1 rounded-xl font-bold text-sm self-start lg:self-end">
                  <Star className="w-4 h-4 fill-white" /> {Number(storeStats.ratingAvg).toFixed(1)} ({storeStats.ratingCount}{' '}
                  {isHindi ? 'समीक्षाएँ' : 'reviews'})
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 bg-slate-100 text-slate-700 px-3 py-1 rounded-xl font-bold text-xs self-start lg:self-end">
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
                  {isHindi ? 'नई रेटिंग प्रतीक्षित (कोई नकली रेटिंग नहीं)' : 'No reviews yet • Genuine store'}
                </div>
              )}
              <div className="lg:text-right text-xs text-slate-600 space-y-0.5">
                <div>
                  <Truck className="w-3.5 h-3.5 inline mr-1 text-blue-600" />
                  {t('customer:stores.deliveryFee')}:{' '}
                  <strong>{shop.deliveryFeePaise === 0 ? t('customer:stores.freeDelivery') : formatINR(shop.deliveryFeePaise)}</strong>
                  {' • '}
                  {t('customer:stores.minOrder')}: <strong>{formatINR(shop.minOrderPaise)}</strong>
                  {shop.freeDeliveryAbovePaise > 0
                    ? ` • ${isHindi ? `${formatINR(shop.freeDeliveryAbovePaise)} से ऊपर मुफ़्त` : `Free above ${formatINR(shop.freeDeliveryAbovePaise)}`}`
                    : ''}
                </div>
                <div className="text-[11px] text-slate-500">
                  {isHindi ? 'सेवा पिनकोड:' : 'Serviceable PINs:'}{' '}
                  {(shop.serviceablePincodes?.length ? shop.serviceablePincodes : [shop.pincode].filter(Boolean)).join(', ')}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  size="sm"
                  disabled={!shop.canSelect || switching || isSelected}
                  onClick={() => void handleSelectCurrentStore()}
                >
                  {isSelected ? t('customer:stores.selectedBadge') : t('customer:stores.selectStore')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setShowStoreInfo((s) => !s)}>
                  <Info className="w-3.5 h-3.5 mr-1" />
                  {isHindi ? 'स्टोर जानकारी और ऑफ़र' : 'Store Info & Policies'}
                  {showStoreInfo ? <ChevronUp className="w-3.5 h-3.5 ml-1" /> : <ChevronDown className="w-3.5 h-3.5 ml-1" />}
                </Button>
              </div>
            </div>
          </div>

          {!shop.canOrder && shop.unavailableReason && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>{shop.unavailableReason}</span>
              </div>
              {shop.availabilityStatus === 'out_of_range' && (
                <Button size="sm" variant="outline" onClick={() => setLocationModalOpen(true)}>
                  <MapPin className="w-3.5 h-3.5 mr-1" /> {t('customer:stores.changeLocation')}
                </Button>
              )}
            </div>
          )}

          {/* Genuine Live Store Statistics Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-blue-100/80">
            <div className="bg-white/90 rounded-xl p-3 border border-slate-100">
              <div className="text-[11px] font-semibold text-slate-500">
                {isHindi ? 'कुल प्रकाशित उत्पाद' : 'Published Products'}
              </div>
              <div className="text-lg font-black text-slate-900">{storeStats.totalPublishedProducts}</div>
            </div>
            <div className="bg-white/90 rounded-xl p-3 border border-slate-100">
              <div className="text-[11px] font-semibold text-slate-500">
                {isHindi ? 'उपलब्ध (स्टॉक में)' : 'In-Stock Products'}
              </div>
              <div className="text-lg font-black text-emerald-700">{storeStats.availableProducts}</div>
            </div>
            <div className="bg-white/90 rounded-xl p-3 border border-slate-100">
              <div className="text-[11px] font-semibold text-slate-500">
                {isHindi ? 'श्रेणियाँ' : 'Categories'}
              </div>
              <div className="text-lg font-black text-blue-700">{storeStats.totalCategories}</div>
            </div>
            <div className="bg-white/90 rounded-xl p-3 border border-slate-100">
              <div className="text-[11px] font-semibold text-slate-500">
                {isHindi ? 'सक्रिय ऑफ़र' : 'Active Offers'}
              </div>
              <div className="text-lg font-black text-amber-700">{storeStats.activeOffersCount}</div>
            </div>
            <div className="bg-white/90 rounded-xl p-3 border border-slate-100">
              <div className="text-[11px] font-semibold text-slate-500">
                {isHindi ? 'स्टोर रेटिंग' : 'Store Rating'}
              </div>
              <div className="text-lg font-black text-slate-900">
                {storeStats.ratingCount > 0 ? `${Number(storeStats.ratingAvg).toFixed(1)} ★` : '—'}
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* Expandable Store Info, Serviceable Areas, Policies & Active Offers */}
      {showStoreInfo && (
        <Card className="p-5 sm:p-6 space-y-5 border-slate-200 bg-white">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 text-xs">
            <div className="space-y-2">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <Store className="w-4 h-4 text-blue-600" />
                {isHindi ? 'स्टोर विवरण एवं पता' : 'About Store & Location'}
              </h3>
              <p className="text-slate-600">
                {shop.description || (isHindi ? 'स्थानीय किराना एवं दैनिक आवश्यकता स्टोर।' : 'Local neighborhood grocery & daily essentials store.')}
              </p>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1 text-slate-700">
                <div className="font-bold">{shop.legalName || shop.name}</div>
                <div>{shop.address}</div>
                {shop.landmark && <div>{isHindi ? 'निशानी:' : 'Landmark:'} {shop.landmark}</div>}
                <div>
                  {[shop.areaName, shop.city, shop.state, shop.pincode].filter(Boolean).join(', ')}
                </div>
                {shop.fssaiNumber && <div>FSSAI: {shop.fssaiNumber}</div>}
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-blue-600" />
                {isHindi ? 'डिलीवरी क्षेत्र, पिकअप एवं समय' : 'Delivery Areas, Pickup & Hours'}
              </h3>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1.5 text-slate-700">
                <div>
                  <strong>{isHindi ? 'दैनिक समय:' : 'Hours:'}</strong> {shop.operatingHours?.open} – {shop.operatingHours?.close}
                  {shop.weeklyOffDays?.length ? ` • ${isHindi ? 'साप्ताहिक अवकाश:' : 'Weekly Off:'} ${shop.weeklyOffDays.join(', ')}` : ''}
                </div>
                <div>
                  <strong>{isHindi ? 'पिकअप सुविधा:' : 'Pickup:'}</strong>{' '}
                  {shop.pickupAvailable
                    ? isHindi
                      ? `उपलब्ध (तैयारी समय ${shop.pickupSettings?.prepTimeMins ?? 15} मिनट)`
                      : `Available (Prep ~${shop.pickupSettings?.prepTimeMins ?? 15} mins)`
                    : isHindi
                      ? 'उपलब्ध नहीं'
                      : 'Not available'}
                </div>
                <div>
                  <strong>{isHindi ? 'भुगतान विकल्प:' : 'Accepted Payment Modes:'}</strong>{' '}
                  {(shop.acceptedPaymentModes || ['cash', 'upi']).map((m: string) => m.toUpperCase()).join(', ')}
                </div>
              </div>
              {Array.isArray(shop.serviceAreas) && shop.serviceAreas.length > 0 && (
                <div className="space-y-1">
                  <div className="font-bold text-slate-800">{isHindi ? 'कॉन्फ़िगर डिलीवरी क्षेत्र:' : 'Configured Delivery Zones:'}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {shop.serviceAreas.map((area: { pincode: string; locality?: string; estimatedDeliveryMins?: number }) => (
                      <span key={area.pincode} className="px-2 py-1 rounded-lg bg-blue-50 text-blue-800 font-semibold">
                        {area.pincode} {area.locality ? `(${area.locality})` : ''} {area.estimatedDeliveryMins ? `• ${area.estimatedDeliveryMins}m` : ''}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <Tag className="w-4 h-4 text-blue-600" />
                {isHindi ? 'सक्रिय ऑफ़र और स्टोर नीतियाँ' : 'Active Offers & Policies'}
              </h3>
              {offers.length === 0 ? (
                <p className="text-slate-500 p-3 rounded-xl bg-slate-50 border border-slate-100">
                  {isHindi ? 'इस समय कोई सक्रिय स्टोर ऑफ़र नहीं है।' : 'No active coupons or store offers right now.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {offers.slice(0, 4).map((off) => (
                    <div key={off.id} className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-emerald-900">{isHindi && off.titleHi ? off.titleHi : off.title}</span>
                        {off.code && <Badge tone="green">{off.code}</Badge>}
                      </div>
                      <div className="text-[11px] text-emerald-800 mt-0.5">
                        {off.discountType === 'percentage'
                          ? `${Math.round(off.discountValue / 100)}% OFF`
                          : `${formatINR(off.discountValue)} OFF`}
                        {off.minOrderPaise > 0 ? ` • ${isHindi ? 'न्यूनतम' : 'Min'} ${formatINR(off.minOrderPaise)}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Active Offers Strip (compact preview if offers exist & info drawer closed) */}
      {!showStoreInfo && offers.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 bg-emerald-50/60 border border-emerald-200 rounded-2xl px-4 py-2.5 text-xs">
          <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="font-extrabold text-emerald-900">{isHindi ? 'स्टोर ऑफ़र:' : 'Store Offers:'}</span>
          {offers.slice(0, 3).map((off) => (
            <span key={off.id} className="px-2.5 py-0.5 rounded-full bg-white border border-emerald-200 text-emerald-800 font-bold">
              {off.code ? `${off.code}: ` : ''}
              {isHindi && off.titleHi ? off.titleHi : off.title}
            </span>
          ))}
        </div>
      )}

      {/* Retailer Digital Khata Policy & Live Facility Status */}
      {(shop.creditEnabled || storeData?.customerCreditFacility?.account || storeData?.customerCreditFacility?.openRequest) && (
        <Card className="p-5 border-indigo-200 bg-indigo-50/40 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                <BookOpenCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-slate-900">
                  {isHindi ? 'दुकानदार डिजिटल खाता / उधार सुविधा' : 'Retailer Digital Khata / Udhaar Facility'}
                </h2>
                <p className="text-xs text-slate-600">
                  {shop.creditPolicy?.creditPolicyText ||
                    (isHindi
                      ? `अधिकतम सीमा: ${formatINR(shop.creditPolicy?.creditMaxLimitPaise || 500000)} • अवधि: ${shop.creditPolicy?.creditDefaultTenureDays || 15} दिन`
                      : `Max Limit: ${formatINR(shop.creditPolicy?.creditMaxLimitPaise || 500000)} • Standard Tenure: ${shop.creditPolicy?.creditDefaultTenureDays || 15} days`)}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {storeData?.customerCreditFacility?.account ? (
                <Button size="sm" onClick={() => navigate(`/dashboard/customer?tab=credit&shopId=${shop._id}`)}>
                  {isHindi ? 'मेरा खाता प्रबंधित करें →' : 'Manage My Khata →'}
                </Button>
              ) : storeData?.customerCreditFacility?.openRequest ? (
                <Badge tone="amber">
                  {isHindi ? 'क्रेडिट अनुरोध: ' : 'Request: '}
                  {String(storeData.customerCreditFacility.openRequest.status || 'submitted').toUpperCase()}
                </Badge>
              ) : (
                <Button
                  size="sm"
                  onClick={() => navigate(user ? `/dashboard/customer?tab=credit&shopId=${shop._id}` : '/login')}
                >
                  {isHindi ? 'रिटेलर क्रेडिट का अनुरोध करें' : 'Request Retailer Credit'}
                </Button>
              )}
            </div>
          </div>
          {storeData?.customerCreditFacility?.account && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white/80 p-3 rounded-xl border border-indigo-100 text-xs">
              <div>
                <span className="text-slate-500">{isHindi ? 'स्वीकृत सीमा' : 'Approved Limit'}</span>
                <div className="font-extrabold text-slate-900">{formatINR(storeData.customerCreditFacility.account.creditLimitPaise)}</div>
              </div>
              <div>
                <span className="text-slate-500">{isHindi ? 'बकाया राशि' : 'Outstanding'}</span>
                <div className="font-extrabold text-rose-600">{formatINR(storeData.customerCreditFacility.account.outstandingPaise)}</div>
              </div>
              <div>
                <span className="text-slate-500">{isHindi ? 'उपलब्ध क्रेडिट' : 'Available Credit'}</span>
                <div className="font-extrabold text-emerald-700">
                  {formatINR(
                    Math.max(
                      0,
                      (storeData.customerCreditFacility.account.creditLimitPaise || 0) -
                        (storeData.customerCreditFacility.account.outstandingPaise || 0)
                    )
                  )}
                </div>
              </div>
              <div>
                <span className="text-slate-500">{isHindi ? 'अगली देय तिथि' : 'Next Due Date'}</span>
                <div className="font-extrabold text-slate-800">
                  {storeData.customerCreditFacility.account.nextDueDate
                    ? formatDateIST(storeData.customerCreditFacility.account.nextDueDate)
                    : '—'}
                </div>
              </div>
            </div>
          )}
        </Card>
      )}

      {msg && (
        <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">{msg}</div>
      )}
      {errMsg && (
        <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{errMsg}</div>
      )}

      {/* Store-Scoped Product Search, Categories, Filters, Sorting & Pagination */}
      <div className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <ShoppingBag className="w-5 h-5 text-blue-600" />
              {isHindi
                ? `${shop.name} के उत्पाद (${totalMatching})`
                : `${shop.name} Catalogue (${totalMatching} items)`}
            </h2>
            {accumulatedProducts.length > 0 && (
              <p className="text-xs text-slate-500">
                {isHindi
                  ? `${totalMatching} में से ${accumulatedProducts.length} उत्पाद दिखाए जा रहे हैं`
                  : `Showing ${accumulatedProducts.length} of ${totalMatching} eligible store products`}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={isHindi ? 'इस स्टोर में उत्पाद खोजें...' : 'Search products in this store...'}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
              />
            </div>
            <select
              aria-label={isHindi ? 'क्रमबद्ध करें' : 'Sort store products'}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
            >
              <option value="popular">{isHindi ? 'लोकप्रिय' : 'Popularity'}</option>
              <option value="price_asc">{isHindi ? 'कीमत: कम से ज़्यादा' : 'Price: Low to High'}</option>
              <option value="price_desc">{isHindi ? 'कीमत: ज़्यादा से कम' : 'Price: High to Low'}</option>
              <option value="newest">{isHindi ? 'नवीनतम उत्पाद' : 'New Arrivals'}</option>
              <option value="discount">{isHindi ? 'सबसे ज़्यादा छूट' : 'Highest Discount'}</option>
            </select>
            <Button size="sm" variant="outline" onClick={() => setShowFilters((s) => !s)}>
              <SlidersHorizontal className="w-3.5 h-3.5 mr-1" />
              {isHindi ? 'फ़िल्टर' : 'Filters'}
            </Button>
          </div>
        </div>

        {/* Dynamic Store Categories */}
        {categories.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedCatSlug('')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                !selectedCatSlug ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
              }`}
            >
              {isHindi ? `सभी (${storeStats.totalPublishedProducts})` : `All (${storeStats.totalPublishedProducts})`}
            </button>
            {categories.map((c) => (
              <button
                key={c._id}
                type="button"
                onClick={() => setSelectedCatSlug(c.slug)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                  selectedCatSlug === c.slug
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
                }`}
              >
                {localizeField(c.name, c.nameI18n, language)} ({c.count})
              </button>
            ))}
          </div>
        )}

        {/* Collapsible Faceted Store Filters */}
        {showFilters && (
          <Card className="p-4 bg-slate-50/80 border-slate-200 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700">
              <span className="flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 text-blue-600" />
                {isHindi ? 'उत्पाद फ़िल्टर' : 'Filter Store Catalogue'}
              </span>
              {hasActiveFilters && (
                <button type="button" onClick={resetAllFilters} className="text-blue-700 hover:underline">
                  {isHindi ? 'सभी फ़िल्टर हटाएँ' : 'Clear All Filters'}
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              <select
                value={selectedBrand}
                onChange={(e) => setSelectedBrand(e.target.value)}
                className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="">{isHindi ? 'सभी ब्रांड' : 'All Brands'}</option>
                {(facets.brands || []).map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>

              <select
                value={selectedSubcategory}
                onChange={(e) => setSelectedSubcategory(e.target.value)}
                className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="">{isHindi ? 'सभी उप-श्रेणियाँ' : 'All Subcategories'}</option>
                {(facets.subcategories || []).map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>

              <select
                value={availability}
                onChange={(e) => setAvailability(e.target.value as typeof availability)}
                className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="all">{isHindi ? 'सभी उपलब्धता' : 'All Availability'}</option>
                <option value="in_stock">{isHindi ? 'केवल स्टॉक में' : 'In Stock Only'}</option>
                <option value="out_of_stock">{isHindi ? 'स्टॉक समाप्त' : 'Out of Stock'}</option>
              </select>

              <select
                value={selectedUnit}
                onChange={(e) => setSelectedUnit(e.target.value)}
                className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="">{isHindi ? 'सभी पैक/इकाई' : 'All Units'}</option>
                {(facets.units || []).map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>

              <select
                value={minDiscountPct}
                onChange={(e) => setMinDiscountPct(e.target.value)}
                className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="">{isHindi ? 'कोई भी छूट' : 'Any Discount'}</option>
                <option value="5">5%+</option>
                <option value="10">10%+</option>
                <option value="20">20%+</option>
                <option value="30">30%+</option>
              </select>

              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={0}
                  value={minPriceRs}
                  onChange={(e) => setMinPriceRs(e.target.value)}
                  placeholder={isHindi ? 'न्यूनतम ₹' : 'Min ₹'}
                  className="w-1/2 px-2 py-2 rounded-xl border border-slate-200 bg-white"
                />
                <input
                  type="number"
                  min={0}
                  value={maxPriceRs}
                  onChange={(e) => setMaxPriceRs(e.target.value)}
                  placeholder={isHindi ? 'अधिकतम ₹' : 'Max ₹'}
                  className="w-1/2 px-2 py-2 rounded-xl border border-slate-200 bg-white"
                />
              </div>
            </div>
          </Card>
        )}

        {/* Products Listing States: Error / Loading / Empty Store / Empty Category / Grid */}
        {productsError ? (
          <Card className="p-8 text-center space-y-3 border-rose-200 bg-rose-50/30">
            <p className="text-sm font-bold text-rose-700">
              {isHindi ? 'स्टोर उत्पाद लोड करने में त्रुटि हुई।' : 'Failed to load store products.'}
            </p>
            <Button size="sm" onClick={() => refetchProducts()}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'पुनः प्रयास करें' : 'Retry'}
            </Button>
          </Card>
        ) : productsLoading && page === 1 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {Array.from({ length: 10 }).map((_, idx) => (
              <div key={idx} className="h-64 rounded-2xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : accumulatedProducts.length === 0 ? (
          storeStats.totalPublishedProducts === 0 && !hasActiveFilters ? (
            <EmptyState
              title={isHindi ? 'इस स्टोर ने अभी कोई उत्पाद प्रकाशित नहीं किया है।' : "This store hasn't published any products yet."}
              description={
                isHindi
                  ? 'कृपया बाद में देखें या अपने पिनकोड में अन्य सक्रिय स्टोर ब्राउज़ करें।'
                  : 'Check back soon or explore other active stores in your PIN code.'
              }
              action={
                <Button size="sm" onClick={() => navigate('/stores')}>
                  {t('customer:stores.allStores')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              title={
                selectedCatSlug
                  ? isHindi
                    ? 'इस श्रेणी में कोई उत्पाद उपलब्ध नहीं है।'
                    : 'No products available in this category.'
                  : isHindi
                    ? 'इस फ़िल्टर में कोई उत्पाद नहीं मिला'
                    : 'No matching products in this store'
              }
              description={isHindi ? 'खोज शब्द या फ़िल्टर बदलकर देखें।' : 'Try clearing search or category filters.'}
              action={
                <Button size="sm" variant="outline" onClick={resetAllFilters}>
                  {isHindi ? 'सभी फ़िल्टर हटाएँ' : 'Clear Filters'}
                </Button>
              }
            />
          )
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
              {accumulatedProducts.map((p) => (
                <ProductCard
                  key={p._id}
                  product={p}
                  cartQtyByVariant={cartQtyByVariant}
                  isWishlisted={wishlistSet.has(p._id)}
                  onAdd={handleAdd}
                  onUpdateQty={handleUpdateQty}
                  onToggleWishlist={handleToggleWishlist}
                />
              ))}
            </div>

            {hasMore && (
              <div className="flex justify-center pt-4">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={productsFetching}
                  onClick={() => setPage((prev) => prev + 1)}
                >
                  {productsFetching
                    ? isHindi
                      ? 'और उत्पाद लोड हो रहे हैं...'
                      : 'Loading more products...'
                    : isHindi
                      ? `और उत्पाद लोड करें (${accumulatedProducts.length} / ${totalMatching})`
                      : `Load More Products (${accumulatedProducts.length} of ${totalMatching})`}
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Store Reviews */}
      {reviews.length > 0 && (
        <Card className="p-5 space-y-3">
          <h3 className="text-base font-extrabold text-slate-900">
            {isHindi ? `ग्राहक समीक्षाएँ (${reviews.length})` : `Verified Customer Reviews (${reviews.length})`}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {reviews.map((r) => (
              <div key={r._id} className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-900">{r.authorId?.fullName || 'Verified Shopper'}</span>
                  <span className="text-amber-600 font-bold inline-flex items-center gap-1">
                    <Star className="w-3 h-3 fill-amber-400" /> {r.rating}/5
                  </span>
                </div>
                {r.comment && <p className="text-xs text-slate-600 mt-1">{r.comment}</p>}
                <p className="text-[10px] text-slate-400 mt-1">{formatDateIST(r.createdAt)}</p>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
