import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  ChevronLeft,
  ChevronRight,
  Filter,
  FolderTree,
  Search,
  SlidersHorizontal,
  Star,
  Store,
  X,
} from 'lucide-react';
import { api, API_BASE_URL, getApiError } from '../../services/api';
import { countActiveSearchFilters, useAppStore } from '../../store/useAppStore';
import { ProductCard, ProductItem } from '../../components/ProductCard';
import { StoreSwitchModal } from '../../components/StoreSwitchModal';
import { Button, EmptyState } from '../../components/ui/Primitives';
import { GradientSection } from '../../components/gradient/MouseGradientSystem';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeField } from '../../i18n/helpers';
import { formatINR } from '../../utils/format';

const UNIT_OPTIONS = [
  { value: 'kg', labelEn: 'Kg', labelHi: 'किलो' },
  { value: 'g', labelEn: 'Gram', labelHi: 'ग्राम' },
  { value: 'l', labelEn: 'Litre', labelHi: 'लीटर' },
  { value: 'ml', labelEn: 'Millilitre', labelHi: 'मि.ली.' },
  { value: 'piece', labelEn: 'Piece', labelHi: 'पीस' },
  { value: 'pack', labelEn: 'Pack', labelHi: 'पैक' },
  { value: 'bottle', labelEn: 'Bottle', labelHi: 'बोतल' },
  { value: 'packet', labelEn: 'Packet', labelHi: 'पैकेट' },
];

interface CatalogCategoryItem {
  _id: string;
  name: string;
  nameI18n?: { en?: string; hi?: string };
  slug: string;
  description?: string;
  descriptionI18n?: { en?: string; hi?: string };
  imageUrl?: string;
  icon?: string;
  parentCategoryId?: string;
  productCount?: number;
  availableInPincode?: boolean;
  subcategories?: CatalogCategoryItem[];
  textSubcategories?: Array<{ name: string; count: number }>;
}

interface CatalogBrandItem {
  _id: string;
  name: string;
  slug: string;
  logoUrl?: string;
  description?: string;
  isFeatured?: boolean;
  productCount: number;
}

function resolveMediaUrl(url?: string): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('/images/')) {
    return url;
  }
  return url.startsWith('/api/') ? `${API_BASE_URL.replace(/\/api$/, '')}${url}` : `${API_BASE_URL}${url}`;
}

export function MarketplacePage() {
  const { t, language, isHindi } = useLanguage();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const {
    user,
    pincode,
    selectedShopId,
    selectedShopName,
    guestCart,
    addToGuestCart,
    updateGuestCartQty,
    setSelectedShop,
    searchFilters,
    setSearchFilters,
    resetSearchFilters,
    setSearchDrawerOpen,
  } = useAppStore();

  const urlCategorySlug = params.get('categorySlug') || '';
  const urlSubcategory = params.get('subcategory') || '';
  const urlSearch = params.get('search') || '';
  const urlShopId = params.get('shopId') || '';
  const urlBrand = params.get('brand') || '';

  const [page, setPage] = useState(1);
  const [localSearch, setLocalSearch] = useState(searchFilters.query || urlSearch);
  const [brandSearch, setBrandSearch] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [conflictModal, setConflictModal] = useState<{
    open: boolean;
    currentStoreName: string;
    targetStoreName: string;
    existingItemCount: number;
    pendingAdd?: () => Promise<void>;
  }>({ open: false, currentStoreName: '', targetStoreName: '', existingItemCount: 0 });

  // Debounce local search into global filter store (250ms) to avoid excessive API churn
  useEffect(() => {
    setLocalSearch(searchFilters.query);
  }, [searchFilters.query]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (localSearch !== searchFilters.query) {
        setSearchFilters({ query: localSearch });
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [localSearch, searchFilters.query, setSearchFilters]);

  // Sync incoming URL parameters (from HomePage, Navbar, etc.)
  useEffect(() => {
    const patch: Partial<typeof searchFilters> = {};
    if (urlSearch && urlSearch !== searchFilters.query) patch.query = urlSearch;
    if (urlCategorySlug && !searchFilters.categorySlugs.includes(urlCategorySlug)) {
      patch.categorySlugs = [urlCategorySlug];
    }
    if (urlSubcategory && !searchFilters.subcategories.includes(urlSubcategory)) {
      patch.subcategories = [urlSubcategory];
    }
    if (urlBrand && !searchFilters.brands.includes(urlBrand)) {
      patch.brands = [urlBrand];
    }
    if (Object.keys(patch).length > 0) {
      setSearchFilters(patch);
    }
    if (urlShopId && urlShopId !== selectedShopId) {
      setSelectedShop(urlShopId, selectedShopName);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlCategorySlug, urlSubcategory, urlSearch, urlShopId, urlBrand]);

  const effectiveSearch = searchFilters.query || urlSearch;
  const effectiveCategorySlugs =
    searchFilters.categorySlugs.length > 0
      ? searchFilters.categorySlugs
      : urlCategorySlug
      ? [urlCategorySlug]
      : [];
  const effectiveBrands =
    searchFilters.brands.length > 0 ? searchFilters.brands : urlBrand ? [urlBrand] : [];
  const activeShopId = selectedShopId || urlShopId || '';

  useEffect(() => {
    setPage(1);
  }, [
    pincode,
    activeShopId,
    effectiveSearch,
    effectiveCategorySlugs,
    effectiveBrands,
    searchFilters.units,
    searchFilters.subcategories,
    searchFilters.minRupees,
    searchFilters.maxRupees,
    searchFilters.minDiscountPct,
    searchFilters.minRating,
    searchFilters.availability,
    searchFilters.sort,
  ]);

  const { data: categories = [] } = useQuery<CatalogCategoryItem[]>({
    queryKey: ['categories', pincode, activeShopId],
    queryFn: async () =>
      (await api.get(`/categories?mode=b2c&pincode=${pincode}${activeShopId ? `&shopId=${activeShopId}` : ''}`)).data.data || [],
  });

  const parentCategories = useMemo(
    () => categories.filter((c) => !c.parentCategoryId),
    [categories]
  );

  const selectedParentCategory = useMemo(() => {
    if (effectiveCategorySlugs.length === 0) return null;
    const activeSlug = effectiveCategorySlugs[0];
    const direct = categories.find((c) => c.slug === activeSlug);
    if (!direct) return null;
    if (!direct.parentCategoryId) return direct;
    return categories.find((c) => String(c._id) === String(direct.parentCategoryId)) || direct;
  }, [categories, effectiveCategorySlugs]);

  const { data: approvedBrands = [] } = useQuery<CatalogBrandItem[]>({
    queryKey: ['catalog-brands', pincode, activeShopId, effectiveCategorySlugs[0] || '', brandSearch],
    queryFn: async () => {
      const qs = new URLSearchParams({ mode: 'b2c', pincode });
      if (activeShopId) qs.set('shopId', activeShopId);
      if (effectiveCategorySlugs.length === 1) qs.set('categorySlug', effectiveCategorySlugs[0]);
      if (brandSearch.trim()) qs.set('search', brandSearch.trim());
      return (await api.get(`/brands?${qs.toString()}`)).data.data || [];
    },
  });

  const { data: shops = [] } = useQuery({
    queryKey: ['shops', pincode],
    queryFn: async () => (await api.get(`/shops?pincode=${pincode}`)).data.data || [],
  });

  const { data: prodData, isLoading, isFetching } = useQuery({
    queryKey: [
      'marketplace-products',
      pincode,
      activeShopId,
      effectiveCategorySlugs,
      searchFilters.subcategories,
      effectiveSearch,
      effectiveBrands,
      searchFilters.units,
      searchFilters.sort,
      searchFilters.minRupees,
      searchFilters.maxRupees,
      searchFilters.minDiscountPct,
      searchFilters.minRating,
      searchFilters.availability,
      page,
    ],
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({
        mode: 'b2c',
        pincode,
        sort: searchFilters.sort,
        page: String(page),
        limit: '24',
      });
      if (activeShopId) qs.set('shopId', activeShopId);
      if (effectiveCategorySlugs.length > 0) qs.set('categorySlugs', effectiveCategorySlugs.join(','));
      if (searchFilters.subcategories.length > 0) qs.set('subcategory', searchFilters.subcategories[0]);
      if (effectiveSearch.trim()) qs.set('search', effectiveSearch.trim());
      if (effectiveBrands.length > 0) qs.set('brands', effectiveBrands.join(','));
      if (searchFilters.units.length > 0) qs.set('units', searchFilters.units.join(','));
      if (searchFilters.minRupees) qs.set('minPricePaise', String(Math.round(Number(searchFilters.minRupees) * 100)));
      if (searchFilters.maxRupees) qs.set('maxPricePaise', String(Math.round(Number(searchFilters.maxRupees) * 100)));
      if (searchFilters.minDiscountPct) qs.set('minDiscountPct', searchFilters.minDiscountPct);
      if (searchFilters.minRating) qs.set('minRating', searchFilters.minRating);
      if (searchFilters.availability !== 'all') qs.set('availability', searchFilters.availability);
      return (await api.get(`/products/search?${qs.toString()}`, { signal })).data.data;
    },
  });

  const { data: cartData } = useQuery({
    queryKey: ['cart', 'b2c', Boolean(user), pincode],
    queryFn: async () => (await api.get(`/carts?mode=b2c&pincode=${pincode}`)).data.data,
    enabled: Boolean(user),
  });

  const { data: wishlistItems = [] } = useQuery({
    queryKey: ['wishlist', Boolean(user)],
    queryFn: async () => (await api.get('/users/wishlist')).data.data || [],
    enabled: Boolean(user),
    staleTime: 60_000,
  });

  const wishlistSet = useMemo(() => {
    const ids = new Set<string>((user?.wishlistProductIds || []).map(String));
    for (const w of wishlistItems as Array<{ _id?: string }>) {
      if (w?._id) ids.add(String(w._id));
    }
    return ids;
  }, [user?.wishlistProductIds, wishlistItems]);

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

  const products: ProductItem[] = prodData?.items || [];

  const handleAdd = async (
    productId: string,
    quantity: number,
    variantId?: string,
    conflictAction?: 'clear_and_switch'
  ) => {
    if (!user) {
      const p = products.find((x) => x._id === productId);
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
      setActionMsg(t('customer:marketplace.addedToCart'));
      window.setTimeout(() => setActionMsg(''), 2000);
      return;
    }
    try {
      await api.post('/carts/items', {
        mode: 'b2c',
        productId,
        quantity,
        pincode,
        ...(variantId ? { variantId } : {}),
        ...(conflictAction ? { conflictAction } : {}),
      });
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (err: unknown) {
      const e = err as {
        response?: {
          status?: number;
          data?: {
            code?: string;
            details?: { currentStore?: { name?: string }; targetStore?: { name?: string }; existingItemCount?: number };
          };
        };
      };
      if (e.response?.status === 409 && e.response.data?.code === 'CART_STORE_CONFLICT') {
        setConflictModal({
          open: true,
          currentStoreName: e.response.data.details?.currentStore?.name || selectedShopName || 'Current Store',
          targetStoreName: e.response.data.details?.targetStore?.name || 'New Store',
          existingItemCount: e.response.data.details?.existingItemCount || 1,
          pendingAdd: async () => {
            await handleAdd(productId, quantity, variantId, 'clear_and_switch');
          },
        });
        return;
      }
      setActionMsg(getApiError(err));
      window.setTimeout(() => setActionMsg(''), 2800);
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
      setActionMsg(getApiError(err));
      window.setTimeout(() => setActionMsg(''), 2800);
    }
  };

  const handleToggleWishlist = async (productId: string) => {
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      const res = await api.post(`/users/wishlist/${productId}`);
      await Promise.all([qc.invalidateQueries({ queryKey: ['me'] }), qc.invalidateQueries({ queryKey: ['wishlist'] })]);
      setActionMsg(res.data?.data?.wishlisted ? t('customer:marketplace.wishlistAdded') : t('customer:marketplace.wishlistRemoved'));
      window.setTimeout(() => setActionMsg(''), 2000);
    } catch (err) {
      setActionMsg(getApiError(err));
    }
  };

  const handleClearAll = () => {
    setParams({});
    setLocalSearch('');
    setBrandSearch('');
    resetSearchFilters();
  };

  const selectSingleCategory = (slug: string) => {
    const next = new URLSearchParams(params);
    if (!slug) {
      next.delete('categorySlug');
      next.delete('subcategory');
      setParams(next);
      setSearchFilters({ categorySlugs: [], subcategories: [] });
      return;
    }
    next.set('categorySlug', slug);
    next.delete('subcategory');
    setParams(next);
    setSearchFilters({ categorySlugs: [slug], subcategories: [] });
  };

  const totalCount: number = prodData?.pagination?.total ?? products.length;
  const totalPages: number = Math.max(1, prodData?.pagination?.pages || 1);
  const facetBrands: string[] = prodData?.brands || [];
  const subcategories: string[] = prodData?.subcategories || [];
  const priceBounds = prodData?.priceBounds || { minPaise: 0, maxPaise: 200000 };
  const sliderMaxRupees = Math.max(500, Math.ceil((priceBounds.maxPaise || 200000) / 100 / 50) * 50);
  const activeFilterCount = countActiveSearchFilters(searchFilters, activeShopId);

  const toggleArr = (arr: string[], val: string) =>
    arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];

  const brandNamesList = approvedBrands.length > 0 ? approvedBrands.map((b) => b.name) : facetBrands;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <StoreSwitchModal
        open={conflictModal.open}
        currentStoreName={conflictModal.currentStoreName}
        targetStoreName={conflictModal.targetStoreName}
        existingItemCount={conflictModal.existingItemCount}
        onKeepCurrent={() => setConflictModal({ open: false, currentStoreName: '', targetStoreName: '', existingItemCount: 0 })}
        onClearAndSwitch={async () => {
          if (conflictModal.pendingAdd) await conflictModal.pendingAdd();
          setConflictModal({ open: false, currentStoreName: '', targetStoreName: '', existingItemCount: 0 });
        }}
        onCancel={() => setConflictModal({ open: false, currentStoreName: '', targetStoreName: '', existingItemCount: 0 })}
      />
      {actionMsg && (
        <div className="fixed bottom-20 right-6 z-40 px-4 py-2.5 rounded-2xl bg-slate-900 text-white text-xs font-bold shadow-xl">
          {actionMsg}
        </div>
      )}

      {/* Header + Search + Sort + Active Filter Chips */}
      <GradientSection variant="soft-blue" className="p-5 border border-blue-100/75 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900">{t('customer:marketplace.titleRetail')}</h1>
            <p className="text-xs text-slate-500 flex items-center gap-2">
              <span>{t('customer:marketplace.subtitleCount', { count: totalCount, pincode })}</span>
              {selectedShopName && (
                <span className="text-blue-700 font-bold">• {selectedShopName}</span>
              )}
              {effectiveSearch ? <span>• &ldquo;{effectiveSearch}&rdquo;</span> : null}
              {isFetching && !isLoading && (
                <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-bold text-[10px]">
                  {isHindi ? 'अपडेट हो रहा है...' : 'Updating...'}
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setSearchDrawerOpen(true)} className="lg:hidden">
              <Search className="w-3.5 h-3.5" /> {isHindi ? 'त्वरित खोज व फ़िल्टर' : 'Quick Search & Filters'}
            </Button>
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
              <SlidersHorizontal className="w-4 h-4" /> {t('customer:marketplace.sortBy')}:
            </div>
            <select
              value={searchFilters.sort}
              onChange={(e) => setSearchFilters({ sort: e.target.value as typeof searchFilters.sort })}
              className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold bg-white"
            >
              <option value="popular">{t('customer:marketplace.sortRelevance')}</option>
              <option value="popularity">{isHindi ? 'लोकप्रियता' : 'Popularity'}</option>
              <option value="price_asc">{t('customer:marketplace.sortPriceLow')}</option>
              <option value="price_desc">{t('customer:marketplace.sortPriceHigh')}</option>
              <option value="discount">{t('customer:marketplace.sortDiscount')}</option>
              <option value="newest">{isHindi ? 'नवीनतम उत्पाद' : 'New Arrivals'}</option>
              <option value="rating">{t('customer:marketplace.sortRating')}</option>
            </select>
          </div>
        </div>

        {activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-blue-100/70 text-xs">
            <span className="text-[11px] font-bold text-slate-500 mr-1">
              {isHindi ? 'सक्रिय फ़िल्टर:' : 'Active:'}
            </span>
            {effectiveSearch && (
              <button
                type="button"
                onClick={() => {
                  params.delete('search');
                  setParams(params);
                  setLocalSearch('');
                  setSearchFilters({ query: '' });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white text-blue-700 border border-blue-200 font-bold"
              >
                &ldquo;{effectiveSearch}&rdquo; <X className="w-3 h-3" />
              </button>
            )}
            {selectedShopName && (
              <button
                type="button"
                onClick={() => {
                  params.delete('shopId');
                  setParams(params);
                  setSelectedShop(null, '');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200 font-bold"
              >
                <Store className="w-3 h-3" /> {selectedShopName} <X className="w-3 h-3" />
              </button>
            )}
            {effectiveCategorySlugs.map((slug) => (
              <button
                key={slug}
                type="button"
                onClick={() => {
                  params.delete('categorySlug');
                  setParams(params);
                  setSearchFilters({ categorySlugs: toggleArr(effectiveCategorySlugs, slug) });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white text-blue-700 border border-blue-200 font-bold"
              >
                {slug} <X className="w-3 h-3" />
              </button>
            ))}
            {searchFilters.subcategories.map((sc) => (
              <button
                key={sc}
                type="button"
                onClick={() => {
                  params.delete('subcategory');
                  setParams(params);
                  setSearchFilters({ subcategories: toggleArr(searchFilters.subcategories, sc) });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white text-indigo-700 border border-indigo-200 font-bold"
              >
                {sc} <X className="w-3 h-3" />
              </button>
            ))}
            {effectiveBrands.map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => {
                  params.delete('brand');
                  setParams(params);
                  setSearchFilters({ brands: toggleArr(effectiveBrands, b) });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white text-blue-700 border border-blue-200 font-bold"
              >
                {b} <X className="w-3 h-3" />
              </button>
            ))}
            {searchFilters.units.map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => setSearchFilters({ units: toggleArr(searchFilters.units, u) })}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white text-blue-700 border border-blue-200 font-bold uppercase"
              >
                {u} <X className="w-3 h-3" />
              </button>
            ))}
            {(searchFilters.minRupees || searchFilters.maxRupees) && (
              <button
                type="button"
                onClick={() => setSearchFilters({ minRupees: '', maxRupees: '' })}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white text-emerald-700 border border-emerald-200 font-bold"
              >
                ₹{searchFilters.minRupees || '0'}–₹{searchFilters.maxRupees || 'Max'} <X className="w-3 h-3" />
              </button>
            )}
            {searchFilters.minDiscountPct && (
              <button
                type="button"
                onClick={() => setSearchFilters({ minDiscountPct: '' })}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white text-amber-700 border border-amber-200 font-bold"
              >
                {searchFilters.minDiscountPct}%+ OFF <X className="w-3 h-3" />
              </button>
            )}
            {searchFilters.availability !== 'all' && (
              <button
                type="button"
                onClick={() => setSearchFilters({ availability: 'all' })}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white text-slate-700 border border-slate-300 font-bold"
              >
                {searchFilters.availability.replace('_', ' ')} <X className="w-3 h-3" />
              </button>
            )}
            <button type="button" onClick={handleClearAll} className="ml-auto text-xs font-extrabold text-rose-600 hover:underline">
              {isHindi ? 'सभी हटाएँ' : 'Clear All'}
            </button>
          </div>
        )}
      </GradientSection>

      {/* Interactive Category & Subcategory Strip */}
      {parentCategories.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <FolderTree className="w-4 h-4 text-blue-600" />
              {isHindi ? 'श्रेणी और उप-श्रेणी ब्राउज़ करें' : 'Browse by Category & Subcategory'}
            </h2>
            {effectiveCategorySlugs.length > 0 && (
              <button
                type="button"
                onClick={() => selectSingleCategory('')}
                className="text-xs font-bold text-blue-600 hover:underline"
              >
                {isHindi ? 'सभी श्रेणियाँ देखें' : 'Show All Categories'}
              </button>
            )}
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => selectSingleCategory('')}
              className={`shrink-0 px-3.5 py-2.5 rounded-2xl border text-left transition-all ${
                effectiveCategorySlugs.length === 0
                  ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                  : 'bg-white text-slate-800 border-slate-200 hover:border-blue-300'
              }`}
            >
              <div className="text-xs font-extrabold">{isHindi ? 'सभी श्रेणियाँ' : 'All Categories'}</div>
              <div className={`text-[10px] ${effectiveCategorySlugs.length === 0 ? 'text-blue-100' : 'text-slate-500'}`}>
                {totalCount} {isHindi ? 'उत्पाद' : 'items'}
              </div>
            </button>
            {parentCategories.map((cat) => {
              const isSelected = effectiveCategorySlugs.includes(cat.slug);
              return (
                <button
                  key={cat._id}
                  type="button"
                  onClick={() => selectSingleCategory(cat.slug)}
                  title={localizeField(cat.description, cat.descriptionI18n, language) || ''}
                  className={`shrink-0 px-3.5 py-2 rounded-2xl border flex items-center gap-2.5 transition-all max-w-[230px] ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                      : cat.availableInPincode === false
                        ? 'bg-slate-50 text-slate-400 border-slate-200'
                        : 'bg-white text-slate-800 border-slate-200 hover:border-blue-300'
                  }`}
                >
                  {cat.imageUrl ? (
                    <img
                      src={resolveMediaUrl(cat.imageUrl)}
                      alt={cat.name}
                      className="w-8 h-8 rounded-xl object-cover shrink-0 bg-slate-100"
                    />
                  ) : (
                    <span className="w-8 h-8 rounded-xl bg-blue-50 text-lg flex items-center justify-center shrink-0">
                      {cat.icon || '🛒'}
                    </span>
                  )}
                  <div className="text-left min-w-0">
                    <div className="text-xs font-extrabold truncate">
                      {localizeField(cat.name, cat.nameI18n, language)}
                    </div>
                    <div className={`text-[10px] truncate ${isSelected ? 'text-blue-100' : 'text-slate-500'}`}>
                      {cat.productCount ?? 0} {isHindi ? 'उत्पाद' : 'items'}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Subcategories for Selected Parent Category */}
          {selectedParentCategory &&
            ((selectedParentCategory.subcategories && selectedParentCategory.subcategories.length > 0) ||
              (selectedParentCategory.textSubcategories && selectedParentCategory.textSubcategories.length > 0)) && (
              <div className="bg-blue-50/70 border border-blue-100 rounded-2xl p-3 flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-extrabold text-blue-900 mr-1">
                  {localizeField(selectedParentCategory.name, selectedParentCategory.nameI18n, language)} →
                </span>
                <button
                  type="button"
                  onClick={() => setSearchFilters({ subcategories: [] })}
                  className={`px-2.5 py-1 rounded-xl text-xs font-bold border ${
                    searchFilters.subcategories.length === 0
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {isHindi ? 'सभी उप-श्रेणियाँ' : 'All Subcategories'}
                </button>
                {(selectedParentCategory.subcategories || []).map((sc) => {
                  const activeSub =
                    effectiveCategorySlugs.includes(sc.slug) || searchFilters.subcategories.includes(sc.slug);
                  return (
                    <button
                      key={sc._id}
                      type="button"
                      onClick={() => {
                        params.set('subcategory', sc.slug);
                        setParams(params);
                        setSearchFilters({ subcategories: [sc.slug] });
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold border ${
                        activeSub
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                      }`}
                    >
                      {sc.imageUrl && (
                        <img src={resolveMediaUrl(sc.imageUrl)} alt={sc.name} className="w-4 h-4 rounded object-cover" />
                      )}
                      <span>{localizeField(sc.name, sc.nameI18n, language)}</span>
                      <span className={`text-[10px] ${activeSub ? 'text-indigo-100' : 'text-slate-400'}`}>
                        ({sc.productCount || 0})
                      </span>
                    </button>
                  );
                })}
                {(selectedParentCategory.textSubcategories || []).map((ts) => {
                  const activeSub = searchFilters.subcategories.includes(ts.name);
                  return (
                    <button
                      key={ts.name}
                      type="button"
                      onClick={() => {
                        params.set('subcategory', ts.name);
                        setParams(params);
                        setSearchFilters({ subcategories: activeSub ? [] : [ts.name] });
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold border ${
                        activeSub
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                      }`}
                    >
                      <span>{ts.name}</span>
                      <span className={`text-[10px] ${activeSub ? 'text-indigo-100' : 'text-slate-400'}`}>
                        ({ts.count})
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
        </section>
      )}

      {/* Approved Master Catalogue Brand Strip */}
      {approvedBrands.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <Award className="w-4 h-4 text-blue-600" />
              {isHindi ? 'स्वीकृत ब्रांड्स' : 'Approved Brands'}
            </h2>
            <input
              type="text"
              value={brandSearch}
              onChange={(e) => setBrandSearch(e.target.value)}
              placeholder={isHindi ? 'ब्रांड खोजें...' : 'Search brands...'}
              className="px-3 py-1 rounded-xl border border-slate-200 bg-white text-xs w-44"
            />
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {approvedBrands.map((b) => {
              const selected = effectiveBrands.includes(b.name);
              return (
                <button
                  key={b._id}
                  type="button"
                  title={b.description || b.name}
                  onClick={() => {
                    params.delete('brand');
                    setParams(params);
                    setSearchFilters({ brands: toggleArr(effectiveBrands, b.name) });
                  }}
                  className={`shrink-0 px-3 py-2 rounded-xl border flex items-center gap-2 transition-all ${
                    selected
                      ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                      : 'bg-white text-slate-800 border-slate-200 hover:border-blue-400'
                  }`}
                >
                  {b.logoUrl ? (
                    <img src={resolveMediaUrl(b.logoUrl)} alt={b.name} className="w-6 h-6 rounded object-contain bg-white p-0.5" />
                  ) : (
                    <span className="w-6 h-6 rounded bg-blue-100 text-blue-700 text-[10px] font-black flex items-center justify-center">
                      {b.name.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <div className="text-left">
                    <div className="text-xs font-bold leading-tight">{b.name}</div>
                    <div className={`text-[10px] ${selected ? 'text-slate-300' : 'text-slate-500'}`}>
                      {b.productCount} {isHindi ? 'उत्पाद' : 'items'}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6">
        {/* Sidebar Combined Filters */}
        <aside className="lg:col-span-3 min-w-0 space-y-5">
          <div className="bg-surface rounded-2xl p-4 border border-slate-200/70 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <Filter className="w-4 h-4 text-blue-600" /> {t('customer:marketplace.filters')}
              </h3>
              <button type="button" onClick={handleClearAll} className="text-xs font-bold text-blue-600 hover:underline">
                {t('common:actions.reset')}
              </button>
            </div>

            {/* Real-time debounced search within page */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
                placeholder={isHindi ? 'नाम, ब्रांड, SKU, विवरण...' : 'Name, brand, SKU, description...'}
                className="w-full pl-8 pr-7 py-2 rounded-xl border border-slate-200 bg-white text-xs"
              />
              {localSearch && (
                <button
                  type="button"
                  onClick={() => {
                    params.delete('search');
                    setParams(params);
                    setLocalSearch('');
                    setSearchFilters({ query: '' });
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Retailer Selector */}
            <div className="pt-2 border-t border-slate-200/60">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                {isHindi ? 'किराना स्टोर चुनें' : 'Select Retailer'}
              </label>
              <select
                value={activeShopId}
                onChange={(e) => {
                  const id = e.target.value;
                  const found = (shops as Array<{ _id: string; name: string }>).find((s) => s._id === id);
                  setSelectedShop(id || null, found?.name || '');
                  if (id) params.set('shopId', id);
                  else params.delete('shopId');
                  setParams(params);
                }}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
              >
                <option value="">{isHindi ? `सभी स्टोर (${pincode})` : `All Stores (${pincode})`}</option>
                {(shops as Array<{ _id: string; name: string }>).map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Categories Multi-Select */}
            <div className="pt-2 border-t border-slate-200/60">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">{t('customer:marketplace.category')}</label>
              <div className="space-y-1 max-h-48 overflow-y-auto pr-1 rh-light-sidebar-scroll">
                {categories.map((c) => {
                  const checked = effectiveCategorySlugs.includes(c.slug);
                  return (
                    <label
                      key={c._id}
                      className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs cursor-pointer ${
                        checked ? 'bg-blue-50 text-blue-800 font-bold' : 'hover:bg-white text-slate-700 font-medium'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            params.delete('categorySlug');
                            setParams(params);
                            setSearchFilters({ categorySlugs: toggleArr(effectiveCategorySlugs, c.slug) });
                          }}
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span className="truncate">{localizeField(c.name, c.nameI18n, language)}</span>
                      </span>
                      <span className="text-[10px] text-slate-400">{c.productCount ?? 0}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Subcategory */}
            {subcategories.length > 0 && (
              <div className="pt-2 border-t border-slate-200/60">
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  {isHindi ? 'उप-श्रेणी' : 'Subcategory'}
                </label>
                <select
                  value={searchFilters.subcategories[0] || ''}
                  onChange={(e) => setSearchFilters({ subcategories: e.target.value ? [e.target.value] : [] })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
                >
                  <option value="">{isHindi ? 'सभी उप-श्रेणियाँ' : 'All Subcategories'}</option>
                  {subcategories.map((sc) => (
                    <option key={sc} value={sc}>
                      {sc}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Price Range */}
            <div className="space-y-2 pt-2 border-t border-slate-200/60">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700">{isHindi ? 'कीमत सीमा (₹)' : 'Price Range (₹)'}</label>
                <span className="text-[10px] text-slate-500 font-semibold">
                  {formatINR(priceBounds.minPaise || 0)} – {formatINR(priceBounds.maxPaise || sliderMaxRupees * 100)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={0}
                  value={searchFilters.minRupees}
                  onChange={(e) => setSearchFilters({ minRupees: e.target.value })}
                  placeholder={isHindi ? 'न्यूनतम' : 'Min ₹'}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-xl text-xs bg-white"
                />
                <input
                  type="number"
                  min={0}
                  value={searchFilters.maxRupees}
                  onChange={(e) => setSearchFilters({ maxRupees: e.target.value })}
                  placeholder={isHindi ? 'अधिकतम' : 'Max ₹'}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-xl text-xs bg-white"
                />
              </div>
              <input
                type="range"
                min={0}
                max={sliderMaxRupees}
                step={10}
                value={Number(searchFilters.maxRupees || sliderMaxRupees)}
                onChange={(e) => setSearchFilters({ maxRupees: e.target.value })}
                className="w-full accent-blue-600 cursor-pointer"
              />
            </div>

            {/* Brands Multi-Select */}
            <div className="pt-2 border-t border-slate-200/60">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">{t('customer:marketplace.brand')}</label>
              <div className="space-y-1 max-h-36 overflow-y-auto pr-1 rh-light-sidebar-scroll">
                {brandNamesList.map((b) => {
                  const checked = effectiveBrands.includes(b);
                  return (
                    <label
                      key={b}
                      className={`flex items-center gap-2 px-2 py-1 rounded-lg text-xs cursor-pointer ${
                        checked ? 'bg-blue-50 text-blue-800 font-bold' : 'hover:bg-white text-slate-700 font-medium'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          params.delete('brand');
                          setParams(params);
                          setSearchFilters({ brands: toggleArr(effectiveBrands, b) });
                        }}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span className="truncate">{b}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Discount */}
            <div className="pt-2 border-t border-slate-200/60">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">{isHindi ? 'छूट (%)' : 'Discount'}</label>
              <select
                value={searchFilters.minDiscountPct}
                onChange={(e) => setSearchFilters({ minDiscountPct: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
              >
                <option value="">{isHindi ? 'सभी छूट' : 'All Discounts'}</option>
                <option value="10">10%+</option>
                <option value="20">20%+</option>
                <option value="30">30%+</option>
                <option value="50">50%+</option>
              </select>
            </div>

            {/* Availability */}
            <div className="pt-2 border-t border-slate-200/60">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">{isHindi ? 'उपलब्धता' : 'Availability'}</label>
              <select
                value={searchFilters.availability}
                onChange={(e) =>
                  setSearchFilters({ availability: e.target.value as typeof searchFilters.availability })
                }
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
              >
                <option value="all">{isHindi ? 'सभी' : 'All Items'}</option>
                <option value="in_stock">{isHindi ? 'स्टॉक में उपलब्ध' : 'In Stock'}</option>
                <option value="deliverable">{isHindi ? 'डिलीवरी के लिए उपलब्ध' : 'Available for Delivery'}</option>
                <option value="out_of_stock">{isHindi ? 'स्टॉक समाप्त' : 'Out of Stock'}</option>
              </select>
            </div>

            {/* Rating */}
            <div className="pt-2 border-t border-slate-200/60">
              <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1">
                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" /> {isHindi ? 'रेटिंग' : 'Product Rating'}
              </label>
              <select
                value={searchFilters.minRating}
                onChange={(e) => setSearchFilters({ minRating: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
              >
                <option value="">{isHindi ? 'सभी रेटिंग' : 'All Ratings'}</option>
                <option value="4">{isHindi ? '4★ और अधिक' : '4★ & above'}</option>
                <option value="3">{isHindi ? '3★ और अधिक' : '3★ & above'}</option>
              </select>
            </div>

            {/* Units */}
            <div className="pt-2 border-t border-slate-200/60">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">{isHindi ? 'इकाई' : 'Product Unit'}</label>
              <div className="flex flex-wrap gap-1.5">
                {UNIT_OPTIONS.map((u) => {
                  const active = searchFilters.units.includes(u.value);
                  return (
                    <button
                      key={u.value}
                      type="button"
                      onClick={() => setSearchFilters({ units: toggleArr(searchFilters.units, u.value) })}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                        active ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {isHindi ? u.labelHi : u.labelEn}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>

        {/* Product Grid */}
        <main className="lg:col-span-9 min-w-0 space-y-5">
          {isLoading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 sm:gap-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="h-64 rounded-2xl bg-slate-100 animate-pulse" />
              ))}
            </div>
          ) : products.length === 0 ? (
            <EmptyState
              title={t('customer:marketplace.emptyTitle', { pincode })}
              description={t('customer:marketplace.emptySubtitle')}
              action={
                activeFilterCount > 0 ? (
                  <Button size="sm" variant="outline" onClick={handleClearAll}>
                    {isHindi ? 'सभी फ़िल्टर साफ़ करें' : 'Clear All Filters'}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 sm:gap-4">
                {products.map((p) => (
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
              {totalPages > 1 && (
                <div className="flex items-center justify-between pt-4 border-t border-slate-200 text-xs">
                  <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    <ChevronLeft className="w-3.5 h-3.5" /> {isHindi ? 'पिछला' : 'Previous'}
                  </Button>
                  <span className="font-bold text-slate-600 tabular-nums">
                    {isHindi ? `पृष्ठ ${page} / ${totalPages}` : `Page ${page} of ${totalPages}`}
                  </span>
                  <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                    {isHindi ? 'अगला' : 'Next'} <ChevronRight className="w-3.5 h-3.5" />
                  </Button>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
