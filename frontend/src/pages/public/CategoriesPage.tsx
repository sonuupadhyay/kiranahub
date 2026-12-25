import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Layers, Sparkles, Tag } from 'lucide-react';
import { api } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Card } from '../../components/ui/Primitives';
import { GradientSection } from '../../components/gradient/MouseGradientSystem';
import { getCategoryImage } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeField } from '../../i18n/helpers';

export function CategoriesPage() {
  const { isHindi, language } = useLanguage();
  const navigate = useNavigate();
  const { pincode } = useAppStore();

  const { data: categories = [], isLoading } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await api.get('/categories')).data.data,
  });

  const { data: feed } = useQuery({
    queryKey: ['homepage-feed', pincode],
    queryFn: async () => (await api.get(`/homepage-feed?pincode=${pincode}`)).data.data,
  });

  const brands: string[] = feed?.brands || [];
  const subcategories: Array<{ _id: string; name: string; slug: string }> = feed?.subcategories || [];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <GradientSection variant="soft-blue" className="p-6 border border-blue-100/80 flex flex-wrap items-center justify-between gap-4">
        <div>
          <Badge tone="blue" className="mb-2">
            <Sparkles className="w-3 h-3 inline mr-1" />
            {isHindi ? `पिनकोड ${pincode}` : `Pincode ${pincode}`}
          </Badge>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900">
            {isHindi ? 'सभी किराना श्रेणियाँ और ब्रांड' : 'All Grocery Categories & Brands'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            {isHindi
              ? 'अपने क्षेत्र में डिलीवरी के लिए श्रेणी, उप-श्रेणी या लोकप्रिय ब्रांड चुनें।'
              : 'Explore categories, subcategories, and popular local & national brands in your pincode.'}
          </p>
        </div>
        <Link
          to="/marketplace"
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm"
        >
          {isHindi ? 'सभी उत्पाद देखें' : 'Browse All Products'} <ArrowRight className="w-4 h-4" />
        </Link>
      </GradientSection>

      <section className="space-y-4">
        <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
          <Layers className="w-5 h-5 text-blue-600" />
          {isHindi ? 'मुख्य श्रेणियाँ' : 'Shop by Category'}
        </h2>
        {isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="h-40 rounded-2xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {categories.map(
              (c: { _id: string; name: string; nameI18n?: { en?: string; hi?: string }; slug: string; imageUrl?: string }) => (
                <button
                  key={c._id}
                  type="button"
                  onClick={() => navigate(`/marketplace?categorySlug=${c.slug}`)}
                  className="text-left group bg-white border border-slate-200/80 rounded-2xl p-3 shadow-card hover:shadow-hover hover:-translate-y-0.5 transition-all"
                >
                  <div className="aspect-square rounded-xl overflow-hidden bg-surface mb-2.5 border border-slate-100">
                    <img
                      src={c.imageUrl || getCategoryImage(c.slug)}
                      alt={localizeField(c.name, c.nameI18n, language)}
                      width={200}
                      height={200}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  </div>
                  <div className="text-xs font-extrabold text-slate-900 line-clamp-2">
                    {localizeField(c.name, c.nameI18n, language)}
                  </div>
                </button>
              )
            )}
          </div>
        )}
      </section>

      {subcategories.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-extrabold text-slate-900">
            {isHindi ? 'लोकप्रिय उप-श्रेणियाँ' : 'Subcategories'}
          </h2>
          <div className="flex flex-wrap gap-2">
            {subcategories.map((sub) => (
              <Link
                key={sub._id}
                to={`/marketplace?subcategory=${encodeURIComponent(sub.name)}`}
                className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:border-blue-400 hover:bg-blue-50/60 text-xs font-bold text-slate-800 transition"
              >
                {sub.name}
              </Link>
            ))}
          </div>
        </section>
      )}

      {brands.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <Tag className="w-4 h-4 text-blue-600" />
            {isHindi ? 'लोकप्रिय ब्रांड' : 'Popular Brands'}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
            {brands.map((brand) => (
              <Card
                key={brand}
                className="p-3.5 text-center cursor-pointer hover:border-blue-400 hover:bg-blue-50/40 transition"
                onClick={() => navigate(`/marketplace?brand=${encodeURIComponent(brand)}`)}
              >
                <div className="text-xs font-extrabold text-slate-900 truncate">{brand}</div>
                <div className="text-[10px] text-blue-600 font-semibold mt-0.5">
                  {isHindi ? 'उत्पाद देखें →' : 'View products →'}
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
