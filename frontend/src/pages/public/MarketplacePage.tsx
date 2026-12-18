import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Filter, SlidersHorizontal } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { ProductCard, ProductItem } from '../../components/ProductCard';
import { EmptyState } from '../../components/ui/Primitives';
import { GradientSection } from '../../components/gradient/MouseGradientSystem';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeField } from '../../i18n/helpers';

export function MarketplacePage() {
  const { t, language, isHindi } = useLanguage();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode } = useAppStore();

  const categorySlug = params.get('categorySlug') || '';
  const search = params.get('search') || '';
  const [brand, setBrand] = useState('');
  const [sort, setSort] = useState('popular');
  const [maxRupees, setMaxRupees] = useState('');

  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await api.get('/categories')).data.data,
  });

  const { data: prodData, isLoading } = useQuery({
    queryKey: ['marketplace-products', pincode, categorySlug, search, brand, sort, maxRupees],
    queryFn: async () => {
      const qs = new URLSearchParams({
        mode: 'b2c',
        pincode,
        sort,
        limit: '40',
      });
      if (categorySlug) qs.set('categorySlug', categorySlug);
      if (search) qs.set('search', search);
      if (brand) qs.set('brand', brand);
      if (maxRupees) qs.set('maxPricePaise', String(Number(maxRupees) * 100));
      return (await api.get(`/products/search?${qs.toString()}`)).data.data;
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

  const products: ProductItem[] = prodData?.items || [];
  const brands: string[] = prodData?.brands || [];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
      <GradientSection variant="soft-blue" className="p-5 border border-blue-100/75 flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">{t('customer:marketplace.titleRetail')}</h1>
          <p className="text-xs text-slate-500">
            {t('customer:marketplace.subtitleCount', { count: products.length, pincode })}
            {search ? ` • "${search}"` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
            <SlidersHorizontal className="w-4 h-4" /> {t('customer:marketplace.sortBy')}:
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold bg-white"
          >
            <option value="popular">{t('customer:marketplace.sortRelevance')}</option>
            <option value="price_asc">{t('customer:marketplace.sortPriceLow')}</option>
            <option value="price_desc">{t('customer:marketplace.sortPriceHigh')}</option>
            <option value="rating">{t('customer:marketplace.sortRating')}</option>
          </select>
        </div>
      </GradientSection>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sidebar Filters */}
        <aside className="lg:col-span-3 space-y-5">
          <div className="bg-surface rounded-2xl p-4 border border-slate-200/70 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <Filter className="w-4 h-4 text-blue-600" /> {t('customer:marketplace.filters')}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setParams({});
                  setBrand('');
                  setMaxRupees('');
                }}
                className="text-xs font-bold text-blue-600 hover:underline"
              >
                {t('common:actions.reset')}
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">{t('customer:marketplace.category')}</label>
              <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
                <button
                  type="button"
                  onClick={() => {
                    params.delete('categorySlug');
                    setParams(params);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                    !categorySlug ? 'bg-blue-600 text-white' : 'hover:bg-white text-slate-700'
                  }`}
                >
                  {t('common:nav.allCategories')}
                </button>
                {categories.map((c: { _id: string; name: string; nameI18n?: { en?: string; hi?: string }; slug: string }) => (
                  <button
                    key={c._id}
                    type="button"
                    onClick={() => {
                      params.set('categorySlug', c.slug);
                      setParams(params);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                      categorySlug === c.slug ? 'bg-blue-600 text-white' : 'hover:bg-white text-slate-700'
                    }`}
                  >
                    {localizeField(c.name, c.nameI18n, language)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">{t('customer:marketplace.brand')}</label>
              <select
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
              >
                <option value="">{t('customer:marketplace.allBrands')}</option>
                {brands.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">{t('customer:marketplace.maxPrice')} (₹)</label>
              <input
                type="number"
                value={maxRupees}
                onChange={(e) => setMaxRupees(e.target.value)}
                placeholder={isHindi ? 'जैसे 500' : 'e.g. 500'}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
              />
            </div>
          </div>
        </aside>

        {/* Product Grid */}
        <main className="lg:col-span-9">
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
            />
          ) : (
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
          )}
        </main>
      </div>
    </div>
  );
}
