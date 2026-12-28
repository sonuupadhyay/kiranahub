import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Filter,
  MapPin,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Store,
  TrendingUp,
  X,
} from 'lucide-react';
import { api, getApiError } from '../services/api';
import { countActiveSearchFilters, useAppStore } from '../store/useAppStore';
import { ProductCard, ProductItem } from './ProductCard';
import { Button } from './ui/Primitives';
import { CURRENT_PORTAL } from '../utils/portal';
import { useLanguage } from '../hooks/useLanguage';
import { localizeField } from '../i18n/helpers';
import { formatINR } from '../utils/format';

const UNIT_OPTIONS: Array<{ value: string; labelEn: string; labelHi: string }> = [
  { value: 'kg', labelEn: 'Kg', labelHi: 'किलो (Kg)' },
  { value: 'g', labelEn: 'Gram', labelHi: 'ग्राम (g)' },
  { value: 'l', labelEn: 'Litre', labelHi: 'लीटर (L)' },
  { value: 'ml', labelEn: 'Millilitre', labelHi: 'मि.ली. (ml)' },
  { value: 'piece', labelEn: 'Piece', labelHi: 'पीस (Piece)' },
  { value: 'pack', labelEn: 'Pack', labelHi: 'पैक (Pack)' },
];

const DISCOUNT_OPTIONS = [
  { value: '', labelEn: 'All Discounts', labelHi: 'सभी छूट' },
  { value: '10', labelEn: '10% or more', labelHi: '10% या अधिक' },
  { value: '20', labelEn: '20% or more', labelHi: '20% या अधिक' },
  { value: '30', labelEn: '30% or more', labelHi: '30% या अधिक' },
  { value: '50', labelEn: '50% or more', labelHi: '50% या अधिक' },
];

const AVAILABILITY_OPTIONS: Array<{
  value: 'all' | 'in_stock' | 'out_of_stock' | 'deliverable';
  labelEn: string;
  labelHi: string;
}> = [
  { value: 'all', labelEn: 'All Items', labelHi: 'सभी उत्पाद' },
  { value: 'in_stock', labelEn: 'In Stock', labelHi: 'स्टॉक में उपलब्ध' },
  { value: 'deliverable', labelEn: 'Available for Delivery', labelHi: 'डिलीवरी के लिए उपलब्ध' },
  { value: 'out_of_stock', labelEn: 'Out of Stock', labelHi: 'स्टॉक समाप्त' },
];

const RATING_OPTIONS = [
  { value: '', labelEn: 'All Ratings', labelHi: 'सभी रेटिंग' },
  { value: '4', labelEn: '4★ & above', labelHi: '4★ और अधिक' },
  { value: '3', labelEn: '3★ & above', labelHi: '3★ और अधिक' },
];

function toggleArrayItem(arr: string[], val: string): string[] {
  return arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];
}

export function GlobalSearchDrawer() {
  const { language, isHindi } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);

  const {
    user,
    pincode,
    areaName,
    setLocation,
    selectedShopId,
    selectedShopName,
    setSelectedShop,
    recentSearches,
    addRecentSearch,
    isSearchDrawerOpen,
    setSearchDrawerOpen,
    searchFilters,
    setSearchFilters,
    resetSearchFilters,
  } = useAppStore();

  const [localQuery, setLocalQuery] = useState(searchFilters.query);
  const [brandFilterText, setBrandFilterText] = useState('');
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [actionToast, setActionToast] = useState('');

  // Keep local search input synced if filters change externally (e.g. Navbar or Reset)
  useEffect(() => {
    setLocalQuery(searchFilters.query);
  }, [searchFilters.query]);

  // Debounced live search update into shared store
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (localQuery !== searchFilters.query) {
        setSearchFilters({ query: localQuery });
        setPage(1);
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [localQuery, searchFilters.query, setSearchFilters]);

  // Keyboard shortcuts: Ctrl/Cmd+K or '/' opens drawer, Escape closes it
  useEffect(() => {
    if (CURRENT_PORTAL !== 'customer') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTypingField =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchDrawerOpen(!isSearchDrawerOpen);
        return;
      }
      if (!isTypingField && e.key === '/' && !isSearchDrawerOpen) {
        e.preventDefault();
        setSearchDrawerOpen(true);
        return;
      }
      if (e.key === 'Escape' && isSearchDrawerOpen) {
        e.preventDefault();
        setSearchDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSearchDrawerOpen, setSearchDrawerOpen]);

  // Focus input when opened and lock body scroll
  useEffect(() => {
    if (!isSearchDrawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const id = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.clearTimeout(id);
    };
  }, [isSearchDrawerOpen]);

  // Reset pagination whenever filters change
  useEffect(() => {
    setPage(1);
  }, [
    pincode,
    selectedShopId,
    searchFilters.categorySlugs,
    searchFilters.brands,
    searchFilters.units,
    searchFilters.minRupees,
    searchFilters.maxRupees,
    searchFilters.minDiscountPct,
    searchFilters.minRating,
    searchFilters.availability,
    searchFilters.sort,
  ]);

  const { data: shops = [] } = useQuery({
    queryKey: ['shops', pincode],
    queryFn: async ({ signal }) => (await api.get(`/shops?pincode=${pincode}`, { signal })).data.data,
    enabled: isSearchDrawerOpen || CURRENT_PORTAL === 'customer',
  });

  const { data: fallbackCategories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async ({ signal }) => (await api.get('/categories', { signal })).data.data,
    enabled: isSearchDrawerOpen,
  });

  const { data: serviceablePincodes = [] } = useQuery({
    queryKey: ['pincodes'],
    queryFn: async ({ signal }) => (await api.get('/pincodes', { signal })).data.data,
    enabled: isSearchDrawerOpen,
  });

  const { data: filtersMeta } = useQuery({
    queryKey: ['filters-meta', pincode, selectedShopId || ''],
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({ mode: 'b2c', pincode });
      if (selectedShopId) qs.set('shopId', selectedShopId);
      return (await api.get(`/products/filters-meta?${qs.toString()}`, { signal })).data.data;
    },
    enabled: isSearchDrawerOpen,
  });

  const { data: suggestionsData } = useQuery({
    queryKey: ['search-suggestions-drawer', pincode, selectedShopId || ''],
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({ mode: 'b2c', pincode });
      if (selectedShopId) qs.set('shopId', selectedShopId);
      return (await api.get(`/products/suggestions?${qs.toString()}`, { signal })).data.data;
    },
    enabled: isSearchDrawerOpen,
  });

  const {
    data: searchResult,
    isLoading,
    isFetching,
  } = useQuery({
    queryKey: ['global-drawer-products', pincode, selectedShopId || '', searchFilters, page],
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({
        mode: 'b2c',
        pincode,
        sort: searchFilters.sort,
        page: String(page),
        limit: '16',
      });
      if (selectedShopId) qs.set('shopId', selectedShopId);
      if (searchFilters.query.trim()) qs.set('search', searchFilters.query.trim());
      if (searchFilters.categorySlugs.length > 0) qs.set('categorySlugs', searchFilters.categorySlugs.join(','));
      if (searchFilters.brands.length > 0) qs.set('brands', searchFilters.brands.join(','));
      if (searchFilters.units.length > 0) qs.set('units', searchFilters.units.join(','));
      if (searchFilters.minRupees) qs.set('minPricePaise', String(Math.round(Number(searchFilters.minRupees) * 100)));
      if (searchFilters.maxRupees) qs.set('maxPricePaise', String(Math.round(Number(searchFilters.maxRupees) * 100)));
      if (searchFilters.minDiscountPct) qs.set('minDiscountPct', searchFilters.minDiscountPct);
      if (searchFilters.minRating) qs.set('minRating', searchFilters.minRating);
      if (searchFilters.availability && searchFilters.availability !== 'all') {
        qs.set('availability', searchFilters.availability);
      }
      return (await api.get(`/products/search?${qs.toString()}`, { signal })).data.data;
    },
    enabled: isSearchDrawerOpen,
  });

  const { data: cartData } = useQuery({
    queryKey: ['cart', 'b2c', Boolean(user), pincode],
    queryFn: async () => (await api.get(`/carts?mode=b2c&pincode=${pincode}`)).data.data,
    enabled: Boolean(user) && isSearchDrawerOpen,
  });

  const { data: wishlist = [] } = useQuery({
    queryKey: ['wishlist'],
    queryFn: async () => (await api.get('/users/wishlist')).data.data,
    enabled: Boolean(user) && isSearchDrawerOpen,
  });

  const wishlistIds = useMemo(
    () => new Set<string>((wishlist as Array<{ _id: string }>).map((w) => String(w._id))),
    [wishlist]
  );

  const cartQtyMap = useMemo(
    () =>
      new Map<string, number>(
        (cartData?.items || []).map((i: { productId: { _id?: string } | string; quantity: number }) => [
          typeof i.productId === 'object' ? String(i.productId._id) : String(i.productId),
          i.quantity,
        ])
      ),
    [cartData]
  );

  const activeFilterCount = countActiveSearchFilters(searchFilters, selectedShopId);

  const showNotice = (txt: string) => {
    setActionToast(txt);
    window.setTimeout(() => setActionToast(''), 2500);
  };

  const handleAdd = async (productId: string, quantity: number, variantId?: string) => {
    if (!user) {
      setSearchDrawerOpen(false);
      navigate('/login');
      return;
    }
    try {
      await api.post('/carts/items', { mode: 'b2c', productId, quantity, pincode, ...(variantId ? { variantId } : {}) });
      await qc.invalidateQueries({ queryKey: ['cart'] });
      showNotice(isHindi ? 'कार्ट में जोड़ा गया' : 'Added to cart');
    } catch (err) {
      showNotice(getApiError(err));
    }
  };

  const handleUpdateQty = async (productId: string, quantity: number, variantId?: string) => {
    try {
      await api.patch(`/carts/items/${productId}`, { mode: 'b2c', quantity, ...(variantId ? { variantId } : {}) });
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (err) {
      showNotice(getApiError(err));
    }
  };

  const handleToggleWishlist = async (productId: string) => {
    if (!user) {
      setSearchDrawerOpen(false);
      navigate('/login');
      return;
    }
    try {
      await api.post(`/users/wishlist/${productId}`);
      await qc.invalidateQueries({ queryKey: ['wishlist'] });
    } catch (err) {
      showNotice(getApiError(err));
    }
  };

  const handleOpenInMarketplace = () => {
    const q = localQuery.trim();
    if (q) addRecentSearch(q);
    const qs = new URLSearchParams();
    if (q) qs.set('search', q);
    if (searchFilters.categorySlugs.length === 1) qs.set('categorySlug', searchFilters.categorySlugs[0]);
    if (selectedShopId) qs.set('shopId', selectedShopId);
    setSearchDrawerOpen(false);
    navigate(`/marketplace${qs.toString() ? `?${qs.toString()}` : ''}`);
  };

  if (CURRENT_PORTAL !== 'customer') return null;

  const categories = (
    filtersMeta?.categories && filtersMeta.categories.length > 0 ? filtersMeta.categories : fallbackCategories
  ) as Array<{
    _id: string;
    name: string;
    nameI18n?: { en?: string; hi?: string };
    slug: string;
  }>;
  const availableBrands = ((filtersMeta?.brands || searchResult?.brands || []) as string[]).filter((b) =>
    brandFilterText ? b.toLowerCase().includes(brandFilterText.toLowerCase()) : true
  );
  const priceBounds = filtersMeta?.priceBounds || searchResult?.priceBounds || { minPaise: 0, maxPaise: 200000 };
  const sliderMaxRupees = Math.max(500, Math.ceil((priceBounds.maxPaise || 200000) / 100 / 50) * 50);
  const items: ProductItem[] = searchResult?.items || [];
  const totalCount: number = searchResult?.pagination?.total ?? items.length;
  const totalPages: number = Math.max(1, searchResult?.pagination?.pages || 1);
  const popularSearches: string[] = suggestionsData?.popularSearches || [];

  // Avoid covering sticky bottom checkout buttons on /cart or /checkout
  const isCheckoutRoute = location.pathname.startsWith('/cart') || location.pathname.startsWith('/checkout');

  return (
    <>
      {/* Global Floating Search & Filter Trigger Button */}
      <button
        type="button"
        onClick={() => setSearchDrawerOpen(true)}
        aria-label={isHindi ? 'वैश्विक खोज और फ़िल्टर खोलें' : 'Open global product search and filters'}
        className={`fixed right-3 sm:right-6 z-40 group flex items-center gap-2 p-2.5 sm:pl-3.5 sm:pr-4 sm:py-2.5 max-w-[calc(100vw-1.5rem)] rounded-full bg-gradient-to-r from-blue-600 to-indigo-700 text-white shadow-lg hover:shadow-xl hover:scale-[1.03] active:scale-[0.98] border border-blue-400/50 transition-all duration-200 ${
          isCheckoutRoute ? 'bottom-24 sm:bottom-6' : 'bottom-[max(1rem,env(safe-area-inset-bottom))] sm:bottom-6'
        }`}
      >
        <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white/15 flex items-center justify-center shrink-0">
          <Search className="w-4 h-4" />
        </span>
        <span className="hidden sm:inline text-xs sm:text-sm font-extrabold tracking-tight">
          {isHindi ? 'खोजें व फ़िल्टर' : 'Search & Filter'}
        </span>
        {activeFilterCount > 0 ? (
          <span className="px-1.5 sm:px-2 py-0.5 rounded-full bg-[#F8CB46] text-slate-950 text-[11px] font-black shadow-xs tabular-nums">
            {activeFilterCount}
          </span>
        ) : (
          <span className="hidden md:inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-white/15 text-blue-50 border border-white/20">
            <SlidersHorizontal className="w-3 h-3" /> Ctrl+K
          </span>
        )}
      </button>

      {/* Global Full-Screen Search & Advanced Filter View */}
      {isSearchDrawerOpen && (
        <div
          className="fixed inset-0 z-50 w-full h-full max-w-full bg-white flex flex-col overflow-hidden animate-fadeIn"
          role="dialog"
          aria-modal="true"
          aria-label={isHindi ? 'उत्पाद खोज और फ़िल्टर' : 'Global Product Search and Filters'}
        >
          <div className="w-full h-full flex flex-col overflow-hidden">
            {/* Top Search & Retailer Control Header */}
            <div className="px-4 sm:px-6 py-4 rh-topbar-fade border-b border-blue-100 space-y-3 shrink-0">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
                      {isHindi ? 'स्मार्ट किराना खोज और फ़िल्टर' : 'Global Smart Search & Filters'}
                    </h2>
                    <p className="text-[11px] text-slate-500 flex items-center gap-1 truncate">
                      <MapPin className="w-3 h-3 text-blue-600 shrink-0" />
                      {isHindi ? `पिनकोड ${pincode}` : `Pincode ${pincode}`} • {areaName}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Button size="sm" variant="outline" onClick={handleOpenInMarketplace} className="hidden sm:inline-flex">
                    <ExternalLink className="w-3.5 h-3.5" />
                    {isHindi ? 'पूरे पेज में देखें' : 'Full Marketplace'}
                  </Button>
                  <button
                    type="button"
                    onClick={() => setSearchDrawerOpen(false)}
                    aria-label="Close Search Drawer"
                    className="p-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Search Bar + Retailer Selector + Sort */}
              <div className="flex flex-col md:flex-row gap-2.5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (localQuery.trim()) addRecentSearch(localQuery.trim());
                    setSearchFilters({ query: localQuery });
                  }}
                  className="relative flex-1"
                >
                  <Search className="w-4 h-4 text-blue-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    ref={inputRef}
                    type="text"
                    value={localQuery}
                    onChange={(e) => setLocalQuery(e.target.value)}
                    placeholder={
                      isHindi
                        ? 'नाम, ब्रांड (Aashirvaad, Amul), श्रेणी, SKU या बारकोड से तुरंत खोजें...'
                        : 'Search products, brand (Aashirvaad, Amul), category, SKU or barcode...'
                    }
                    className="w-full pl-10 pr-24 py-2.5 rounded-xl border border-blue-200 bg-white text-sm font-medium focus:ring-2 focus:ring-blue-500 shadow-xs"
                  />
                  {localQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setLocalQuery('');
                        setSearchFilters({ query: '' });
                        inputRef.current?.focus();
                      }}
                      aria-label="Clear search"
                      className="absolute right-3 top-1/2 -translate-y-1/2 px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-600 flex items-center gap-1"
                    >
                      <X className="w-3 h-3" /> {isHindi ? 'साफ़' : 'Clear'}
                    </button>
                  )}
                </form>

                {/* Retailer Switcher */}
                <div className="flex items-center gap-2 shrink-0">
                  <div className="relative flex-1 sm:flex-none">
                    <Store className="w-3.5 h-3.5 text-blue-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      aria-label={isHindi ? 'दुकान चुनें' : 'Select Retailer'}
                      value={selectedShopId || ''}
                      onChange={(e) => {
                        const id = e.target.value;
                        const found = (shops as Array<{ _id: string; name: string }>).find((s) => s._id === id);
                        setSelectedShop(id || null, found?.name || '');
                      }}
                      className="w-full sm:w-52 pl-8 pr-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
                    >
                      <option value="">
                        {isHindi ? `सभी स्टोर (${pincode})` : `All Retailers (${pincode})`}
                      </option>
                      {(shops as Array<{ _id: string; name: string; estimatedDeliveryMins?: number }>).map((s) => (
                        <option key={s._id} value={s._id}>
                          {s.name} {s.estimatedDeliveryMins ? `(${s.estimatedDeliveryMins}m)` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Sorting */}
                  <select
                    aria-label={isHindi ? 'क्रमबद्ध करें' : 'Sort Products'}
                    value={searchFilters.sort}
                    onChange={(e) =>
                      setSearchFilters({
                        sort: e.target.value as typeof searchFilters.sort,
                      })
                    }
                    className="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
                  >
                    <option value="popular">{isHindi ? 'प्रासंगिकता' : 'Relevance'}</option>
                    <option value="popularity">{isHindi ? 'लोकप्रियता' : 'Popularity'}</option>
                    <option value="price_asc">{isHindi ? 'कीमत: कम से अधिक' : 'Price: Low to High'}</option>
                    <option value="price_desc">{isHindi ? 'कीमत: अधिक से कम' : 'Price: High to Low'}</option>
                    <option value="discount">{isHindi ? 'अधिकतम छूट' : 'Highest Discount'}</option>
                    <option value="newest">{isHindi ? 'नवीनतम उत्पाद' : 'New Arrivals'}</option>
                    <option value="rating">{isHindi ? 'सर्वश्रेष्ठ रेटिंग' : 'Best Rated'}</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => setShowMobileFilters((v) => !v)}
                    className="md:hidden inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-blue-700 text-xs font-extrabold"
                  >
                    <Filter className="w-3.5 h-3.5" />
                    {activeFilterCount > 0 ? `(${activeFilterCount})` : ''}
                  </button>
                </div>
              </div>

              {/* Recent + Popular Search Suggestions */}
              {(recentSearches.length > 0 || popularSearches.length > 0) && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {recentSearches.length > 0 && (
                    <>
                      <span className="font-bold text-slate-400 uppercase mr-1">
                        {isHindi ? 'हालिया:' : 'Recent:'}
                      </span>
                      {recentSearches.slice(0, 4).map((r) => (
                        <button
                          key={`recent-${r}`}
                          type="button"
                          onClick={() => {
                            setLocalQuery(r);
                            setSearchFilters({ query: r });
                          }}
                          className="px-2.5 py-0.5 rounded-full bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 font-semibold border border-slate-200/80 transition-colors"
                        >
                          {r}
                        </button>
                      ))}
                    </>
                  )}
                  {popularSearches.length > 0 && (
                    <>
                      <span className="font-bold text-blue-600 uppercase ml-1 flex items-center gap-1">
                        <TrendingUp className="w-3 h-3" /> {isHindi ? 'लोकप्रिय:' : 'Trending:'}
                      </span>
                      {popularSearches.slice(0, 6).map((tag) => (
                        <button
                          key={`pop-${tag}`}
                          type="button"
                          onClick={() => {
                            setLocalQuery(tag);
                            addRecentSearch(tag);
                            setSearchFilters({ query: tag });
                          }}
                          className="px-2.5 py-0.5 rounded-full bg-blue-50/70 hover:bg-blue-600 hover:text-white text-blue-800 font-semibold border border-blue-100 transition-colors"
                        >
                          {tag}
                        </button>
                      ))}
                    </>
                  )}
                </div>
              )}

              {/* Active Filter Chips + Clear All */}
              {activeFilterCount > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 text-xs">
                  <span className="text-[11px] font-bold text-slate-500 mr-1">
                    {isHindi ? 'सक्रिय फ़िल्टर:' : 'Active Filters:'}
                  </span>
                  {searchFilters.query.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setLocalQuery('');
                        setSearchFilters({ query: '' });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-bold"
                    >
                      "{searchFilters.query}" <X className="w-3 h-3" />
                    </button>
                  )}
                  {selectedShopName && (
                    <button
                      type="button"
                      onClick={() => setSelectedShop(null, '')}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200 font-bold"
                    >
                      <Store className="w-3 h-3" /> {selectedShopName} <X className="w-3 h-3" />
                    </button>
                  )}
                  {searchFilters.categorySlugs.map((slug) => {
                    const cat = categories.find((c) => c.slug === slug);
                    return (
                      <button
                        key={slug}
                        type="button"
                        onClick={() =>
                          setSearchFilters({ categorySlugs: toggleArrayItem(searchFilters.categorySlugs, slug) })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-bold"
                      >
                        {cat ? localizeField(cat.name, cat.nameI18n, language) : slug} <X className="w-3 h-3" />
                      </button>
                    );
                  })}
                  {searchFilters.brands.map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setSearchFilters({ brands: toggleArrayItem(searchFilters.brands, b) })}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-bold"
                    >
                      {b} <X className="w-3 h-3" />
                    </button>
                  ))}
                  {searchFilters.units.map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setSearchFilters({ units: toggleArrayItem(searchFilters.units, u) })}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-bold uppercase"
                    >
                      {u} <X className="w-3 h-3" />
                    </button>
                  ))}
                  {(searchFilters.minRupees || searchFilters.maxRupees) && (
                    <button
                      type="button"
                      onClick={() => setSearchFilters({ minRupees: '', maxRupees: '' })}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-bold"
                    >
                      ₹{searchFilters.minRupees || '0'}–₹{searchFilters.maxRupees || sliderMaxRupees} <X className="w-3 h-3" />
                    </button>
                  )}
                  {searchFilters.minDiscountPct && (
                    <button
                      type="button"
                      onClick={() => setSearchFilters({ minDiscountPct: '' })}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200 font-bold"
                    >
                      {searchFilters.minDiscountPct}%+ Off <X className="w-3 h-3" />
                    </button>
                  )}
                  {searchFilters.minRating && (
                    <button
                      type="button"
                      onClick={() => setSearchFilters({ minRating: '' })}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200 font-bold"
                    >
                      {searchFilters.minRating}★+ <X className="w-3 h-3" />
                    </button>
                  )}
                  {searchFilters.availability !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setSearchFilters({ availability: 'all' })}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-bold"
                    >
                      {searchFilters.availability.replace('_', ' ')} <X className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setLocalQuery('');
                      resetSearchFilters();
                    }}
                    className="ml-auto text-xs font-extrabold text-rose-600 hover:underline"
                  >
                    {isHindi ? 'सभी फ़िल्टर हटाएँ' : 'Clear All'}
                  </button>
                </div>
              )}
            </div>

            {/* Body: Filter Sidebar + Results Area */}
            <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
              {/* Filter Sidebar */}
              <aside
                className={`w-full md:w-72 border-b md:border-b-0 md:border-r border-slate-200/80 bg-gradient-to-b from-slate-50/70 via-white to-blue-50/20 overflow-y-auto rh-light-sidebar-scroll p-4 space-y-5 shrink-0 ${
                  showMobileFilters ? 'block max-h-80 md:max-h-none' : 'hidden md:block'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                    <Filter className="w-3.5 h-3.5 text-blue-600" />
                    {isHindi ? 'फ़िल्टर विकल्प' : 'Filter Products'}
                  </span>
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setLocalQuery('');
                        resetSearchFilters();
                      }}
                      className="text-[11px] font-bold text-blue-600 hover:underline"
                    >
                      {isHindi ? 'रीसेट करें' : 'Clear All'}
                    </button>
                  )}
                </div>

                {/* Categories */}
                <div>
                  <h4 className="text-xs font-extrabold text-slate-900 mb-2">
                    {isHindi ? 'श्रेणियाँ' : 'Categories'}
                  </h4>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1 rh-light-sidebar-scroll">
                    {categories.map((c) => {
                      const checked = searchFilters.categorySlugs.includes(c.slug);
                      return (
                        <label
                          key={c._id}
                          className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                            checked ? 'bg-blue-50 text-blue-800 font-bold' : 'hover:bg-slate-100/70 text-slate-700 font-medium'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSearchFilters({
                                categorySlugs: toggleArrayItem(searchFilters.categorySlugs, c.slug),
                              })
                            }
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                          <span className="truncate">{localizeField(c.name, c.nameI18n, language)}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Price Range */}
                <div className="pt-3 border-t border-slate-100 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-extrabold text-slate-900">
                      {isHindi ? 'मूल्य सीमा (₹)' : 'Price Range (₹)'}
                    </h4>
                    <span className="text-[10px] font-semibold text-slate-500">
                      {formatINR(priceBounds.minPaise || 0)} – {formatINR(priceBounds.maxPaise || sliderMaxRupees * 100)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min={0}
                      placeholder={isHindi ? 'न्यूनतम ₹' : 'Min ₹'}
                      value={searchFilters.minRupees}
                      onChange={(e) => setSearchFilters({ minRupees: e.target.value })}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold bg-white"
                    />
                    <input
                      type="number"
                      min={0}
                      placeholder={isHindi ? 'अधिकतम ₹' : 'Max ₹'}
                      value={searchFilters.maxRupees}
                      onChange={(e) => setSearchFilters({ maxRupees: e.target.value })}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold bg-white"
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={sliderMaxRupees}
                    step={10}
                    value={Number(searchFilters.maxRupees || sliderMaxRupees)}
                    onChange={(e) => setSearchFilters({ maxRupees: e.target.value })}
                    aria-label={isHindi ? 'अधिकतम मूल्य स्लाइडर' : 'Maximum Price Slider'}
                    className="w-full accent-blue-600 cursor-pointer"
                  />
                </div>

                {/* Brands */}
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <h4 className="text-xs font-extrabold text-slate-900">{isHindi ? 'ब्रांड' : 'Brands'}</h4>
                  <input
                    type="text"
                    value={brandFilterText}
                    onChange={(e) => setBrandFilterText(e.target.value)}
                    placeholder={isHindi ? 'ब्रांड खोजें...' : 'Filter brands...'}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                  />
                  <div className="space-y-1 max-h-36 overflow-y-auto pr-1 rh-light-sidebar-scroll">
                    {availableBrands.length === 0 ? (
                      <p className="text-[11px] text-slate-400">{isHindi ? 'कोई ब्रांड उपलब्ध नहीं' : 'No brands matched'}</p>
                    ) : (
                      availableBrands.map((b) => {
                        const checked = searchFilters.brands.includes(b);
                        return (
                          <label
                            key={b}
                            className={`flex items-center gap-2 px-2 py-1 rounded-lg text-xs cursor-pointer ${
                              checked ? 'bg-blue-50 text-blue-800 font-bold' : 'hover:bg-slate-100/70 text-slate-700 font-medium'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => setSearchFilters({ brands: toggleArrayItem(searchFilters.brands, b) })}
                              className="rounded border-slate-300 text-blue-600"
                            />
                            <span className="truncate">{b}</span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Discount */}
                <div className="pt-3 border-t border-slate-100 space-y-1.5">
                  <h4 className="text-xs font-extrabold text-slate-900">{isHindi ? 'छूट (%)' : 'Discount'}</h4>
                  {DISCOUNT_OPTIONS.map((opt) => (
                    <label key={opt.value || 'all'} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer py-0.5">
                      <input
                        type="radio"
                        name="drawer-discount"
                        checked={searchFilters.minDiscountPct === opt.value}
                        onChange={() => setSearchFilters({ minDiscountPct: opt.value })}
                        className="text-blue-600"
                      />
                      <span>{isHindi ? opt.labelHi : opt.labelEn}</span>
                    </label>
                  ))}
                </div>

                {/* Availability */}
                <div className="pt-3 border-t border-slate-100 space-y-1.5">
                  <h4 className="text-xs font-extrabold text-slate-900">
                    {isHindi ? 'उपलब्धता' : 'Availability'}
                  </h4>
                  {AVAILABILITY_OPTIONS.map((opt) => (
                    <label key={opt.value} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer py-0.5">
                      <input
                        type="radio"
                        name="drawer-availability"
                        checked={searchFilters.availability === opt.value}
                        onChange={() => setSearchFilters({ availability: opt.value })}
                        className="text-blue-600"
                      />
                      <span>{isHindi ? opt.labelHi : opt.labelEn}</span>
                    </label>
                  ))}
                </div>

                {/* Product Rating */}
                <div className="pt-3 border-t border-slate-100 space-y-1.5">
                  <h4 className="text-xs font-extrabold text-slate-900">
                    {isHindi ? 'उत्पाद रेटिंग' : 'Customer Rating'}
                  </h4>
                  {RATING_OPTIONS.map((opt) => (
                    <label key={opt.value || 'all'} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer py-0.5">
                      <input
                        type="radio"
                        name="drawer-rating"
                        checked={searchFilters.minRating === opt.value}
                        onChange={() => setSearchFilters({ minRating: opt.value })}
                        className="text-blue-600"
                      />
                      <span className="inline-flex items-center gap-1">
                        {opt.value && <Star className="w-3 h-3 fill-amber-400 text-amber-500" />}
                        {isHindi ? opt.labelHi : opt.labelEn}
                      </span>
                    </label>
                  ))}
                </div>

                {/* Product Unit */}
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <h4 className="text-xs font-extrabold text-slate-900">
                    {isHindi ? 'पैक / इकाई' : 'Product Unit'}
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {UNIT_OPTIONS.map((u) => {
                      const active = searchFilters.units.includes(u.value);
                      return (
                        <button
                          key={u.value}
                          type="button"
                          onClick={() => setSearchFilters({ units: toggleArrayItem(searchFilters.units, u.value) })}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                            active
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
                          }`}
                        >
                          {isHindi ? u.labelHi : u.labelEn}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </aside>

              {/* Results Grid */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-gradient-to-br from-white via-sky-50/15 to-amber-50/15">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div className="text-xs font-bold text-slate-600 flex items-center gap-2">
                    <span>
                      {isHindi
                        ? `${totalCount} उत्पाद मिले (पिनकोड ${pincode})`
                        : `Showing ${items.length} of ${totalCount} products for ${pincode}`}
                    </span>
                    {isFetching && !isLoading && (
                      <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-600 text-[10px] font-bold animate-pulse">
                        {isHindi ? 'अपडेट हो रहा है...' : 'Updating...'}
                      </span>
                    )}
                  </div>
                  {actionToast && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-bold shadow-xs">
                      <Check className="w-3 h-3" /> {actionToast}
                    </span>
                  )}
                </div>

                {isLoading ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
                    {Array.from({ length: 10 }).map((_, i) => (
                      <div key={i} className="h-64 rounded-2xl bg-slate-100 animate-pulse border border-slate-200/60" />
                    ))}
                  </div>
                ) : items.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-blue-200 bg-white p-8 sm:p-12 text-center space-y-4 my-4 max-w-2xl mx-auto">
                    <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
                      <Search className="w-6 h-6" />
                    </div>
                    <h3 className="text-base font-extrabold text-slate-900">
                      {isHindi ? 'कोई उत्पाद नहीं मिला' : 'No products found'}
                    </h3>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      {shops.length === 0
                        ? isHindi
                          ? `वर्तमान पिनकोड ${pincode} में अभी कोई सक्रिय स्टोर नहीं है। उत्पाद देखने के लिए नीचे से एक सेवायोग्य पिनकोड चुनें:`
                          : `No active kirana stores currently serve pincode ${pincode}. Switch to a serviceable delivery area below or clear filters:`
                        : isHindi
                        ? `पिनकोड ${pincode} या चयनित फ़िल्टर के लिए कोई मिलान उत्पाद नहीं मिला। कुछ फ़िल्टर हटाएँ या दूसरा स्टोर चुनें।`
                        : `No matching products found for pincode ${pincode} with the selected filters. Try clearing some filters or switching retailers.`}
                    </p>
                    {shops.length === 0 && (serviceablePincodes as Array<{ pincode: string; areaName: string; city?: string }>).length > 0 && (
                      <div className="flex flex-wrap justify-center gap-2 pt-1">
                        {(serviceablePincodes as Array<{ pincode: string; areaName: string; city?: string }>).slice(0, 6).map((area) => (
                          <button
                            key={area.pincode}
                            type="button"
                            onClick={() => {
                              const label = [area.areaName, area.city].filter(Boolean).join(', ');
                              setLocation(area.pincode, label);
                              api.post('/customer/delivery-location', { pincode: area.pincode, areaName: area.areaName, city: area.city }).catch(() => {});
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-600 hover:text-white text-blue-700 text-xs font-bold border border-blue-200 transition-colors"
                          >
                            <MapPin className="w-3.5 h-3.5" /> {area.pincode} • {area.areaName}
                          </button>
                        ))}
                      </div>
                    )}
                    {activeFilterCount > 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setLocalQuery('');
                          resetSearchFilters();
                        }}
                      >
                        {isHindi ? 'सभी फ़िल्टर साफ़ करें' : 'Clear All Filters'}
                      </Button>
                    )}
                  </div>
                ) : (
                  <>
                    <div
                      className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5"
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a')) {
                          setSearchDrawerOpen(false);
                        }
                      }}
                    >
                      {items.map((p) => (
                        <ProductCard
                          key={p._id}
                          product={p}
                          cartQty={cartQtyMap.get(p._id) || 0}
                          isWishlisted={wishlistIds.has(p._id)}
                          onAdd={handleAdd}
                          onUpdateQty={handleUpdateQty}
                          onToggleWishlist={handleToggleWishlist}
                        />
                      ))}
                    </div>

                    {totalPages > 1 && (
                      <div className="flex items-center justify-between pt-5 mt-5 border-t border-slate-200/80 text-xs">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={page <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                        >
                          <ChevronLeft className="w-3.5 h-3.5" /> {isHindi ? 'पिछला' : 'Previous'}
                        </Button>
                        <span className="font-bold text-slate-600 tabular-nums">
                          {isHindi ? `पृष्ठ ${page} / ${totalPages}` : `Page ${page} of ${totalPages}`}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={page >= totalPages}
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        >
                          {isHindi ? 'अगला' : 'Next'} <ChevronRight className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
