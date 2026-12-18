import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Filter, Search, SlidersHorizontal, Star, Store, X } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { countActiveSearchFilters, useAppStore } from '../../store/useAppStore';
import { ProductCard, ProductItem } from '../../components/ProductCard';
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
];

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
    setSelectedShop,
    searchFilters,
    setSearchFilters,
    resetSearchFilters,
    setSearchDrawerOpen,
  } = useAppStore();

  const urlCategorySlug = params.get('categorySlug') || '';
  const urlSearch = params.get('search') || '';
  const urlShopId = params.get('shopId') || '';
  const urlBrand = params.get('brand') || '';

  const [page, setPage] = useState(1);

  // Sync incoming URL parameters (e.g. from Navbar search or Category links) into shared store cleanly
  useEffect(() => {
    const patch: Partial<typeof searchFilters> = {};
    if (urlSearch && urlSearch !== searchFilters.query) patch.query = urlSearch;
    if (urlCategorySlug && !searchFilters.categorySlugs.includes(urlCategorySlug)) {
      patch.categorySlugs = [urlCategorySlug];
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
  }, [urlCategorySlug, urlSearch, urlShopId, urlBrand]);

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

  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await api.get('/categories')).data.data,
  });

  const { data: shops = [] } = useQuery({
    queryKey: ['shops', pincode],
    queryFn: async () => (await api.get(`/shops?pincode=${pincode}`)).data.data,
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

  const cartQtyMap = new Map<string, number>(
    (cartData?.items || []).map((i: { productId: { _id?: string } | string; quantity: number }) => [
      typeof i.productId === 'object' ? String(i.productId._id) : String(i.productId),
      i.quantity,
    ])
  );

  const handleAdd = async (productId: string, quantity: number) => {
    if (!user) return navigate('/login');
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

  const handleClearAll = () => {
    setParams({});
    resetSearchFilters();
  };

  const products: ProductItem[] = prodData?.items || [];
  const totalCount: number = prodData?.pagination?.total ?? products.length;
  const totalPages: number = Math.max(1, prodData?.pagination?.pages || 1);
  const brands: string[] = prodData?.brands || [];
  const subcategories: string[] = prodData?.subcategories || [];
  const priceBounds = prodData?.priceBounds || { minPaise: 0, maxPaise: 200000 };
  const sliderMaxRupees = Math.max(500, Math.ceil((priceBounds.maxPaise || 200000) / 100 / 50) * 50);
  const activeFilterCount = countActiveSearchFilters(searchFilters, activeShopId);

  const toggleArr = (arr: string[], val: string) =>
    arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
      <GradientSection variant="soft-blue" className="p-5 border border-blue-100/75 space-y-3 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900">{t('customer:marketplace.titleRetail')}</h1>
            <p className="text-xs text-slate-500 flex items-center gap-2">
              <span>{t('customer:marketplace.subtitleCount', { count: totalCount, pincode })}</span>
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
              <option value="discount">{isHindi ? 'अधिकतम छूट' : 'Highest Discount'}</option>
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
            <button type="button" onClick={handleClearAll} className="ml-auto text-xs font-extrabold text-rose-600 hover:underline">
              {isHindi ? 'सभी हटाएँ' : 'Clear All'}
            </button>
          </div>
        )}
      </GradientSection>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sidebar Filters */}
        <aside className="lg:col-span-3 space-y-5">
          <div className="bg-surface rounded-2xl p-4 border border-slate-200/70 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <Filter className="w-4 h-4 text-blue-600" /> {t('customer:marketplace.filters')}
              </h3>
              <button type="button" onClick={handleClearAll} className="text-xs font-bold text-blue-600 hover:underline">
                {t('common:actions.reset')}
              </button>
            </div>

            {/* Search within page */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchFilters.query}
                onChange={(e) => setSearchFilters({ query: e.target.value })}
                placeholder={isHindi ? 'नाम, ब्रांड, SKU...' : 'Filter by name, brand, SKU...'}
                className="w-full pl-8 pr-7 py-2 rounded-xl border border-slate-200 bg-white text-xs"
              />
              {searchFilters.query && (
                <button
                  type="button"
                  onClick={() => {
                    params.delete('search');
                    setParams(params);
                    setSearchFilters({ query: '' });
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Categories Multi-Select */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">{t('customer:marketplace.category')}</label>
              <div className="space-y-1 max-h-52 overflow-y-auto pr-1 rh-light-sidebar-scroll">
                {(categories as Array<{ _id: string; name: string; nameI18n?: { en?: string; hi?: string }; slug: string }>).map((c) => {
                  const checked = effectiveCategorySlugs.includes(c.slug);
                  return (
                    <label
                      key={c._id}
                      className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs cursor-pointer ${
                        checked ? 'bg-blue-50 text-blue-800 font-bold' : 'hover:bg-white text-slate-700 font-medium'
                      }`}
                    >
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
                    </label>
                  );
                })}
              </div>
            </div>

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
                {brands.map((b) => {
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
              {selectedShopName && <p className="text-[10px] text-blue-700 font-semibold mt-1">{selectedShopName}</p>}
            </div>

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
        <main className="lg:col-span-9 space-y-5">
          {isLoading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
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
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 sm:gap-4">
                {products.map((p) => (
                  <ProductCard
                    key={p._id}
                    product={p}
                    cartQty={cartQtyMap.get(p._id) || 0}
                    onAdd={handleAdd}
                    onUpdateQty={handleUpdateQty}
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
