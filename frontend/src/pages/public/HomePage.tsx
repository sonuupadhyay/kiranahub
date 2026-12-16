import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BookOpenCheck,
  Building2,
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

export function HomePage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode, shoppingMode, setShoppingMode, setCartDrawerOpen } = useAppStore();

  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await api.get('/categories')).data.data,
  });

  const { data: shops = [] } = useQuery({
    queryKey: ['shops', pincode],
    queryFn: async () => (await api.get(`/shops?pincode=${pincode}`)).data.data,
  });

  const { data: retailData } = useQuery({
    queryKey: ['home-retail-products', pincode],
    queryFn: async () => (await api.get(`/products?mode=b2c&pincode=${pincode}&limit=24`)).data.data,
  });

  const { data: wholesalers = [] } = useQuery({
    queryKey: ['home-wholesalers', pincode],
    queryFn: async () => (await api.get(`/b2b/wholesalers?pincode=${pincode}`)).data.data,
  });

  const { data: wholesaleData } = useQuery({
    queryKey: ['home-wholesale-products', pincode],
    queryFn: async () => (await api.get(`/products?mode=b2b&pincode=${pincode}&limit=8`)).data.data,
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
  const wholesaleProducts: ProductItem[] = wholesaleData?.items || [];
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
              <span>Bhopal&apos;s Grocery &amp; B2B Trade Hub • Pincode {pincode}</span>
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-[3.35rem] font-black tracking-tight text-slate-900 leading-[1.06]">
              Retail. Wholesale.
              <span className="block bg-gradient-to-r from-sky-500 via-blue-600 to-blue-700 bg-clip-text text-transparent">
                Delivered in 18 Mins.
              </span>
            </h1>

            <p className="text-sm sm:text-base text-slate-600 max-w-xl leading-relaxed font-medium">
              Shop fresh daily essentials from trusted neighborhood stores in 18 mins, source bulk inventory from
              verified Bhopal wholesalers, and unlock Digital Khata credit effortlessly.
            </p>

            {/* Primary Mode Pills */}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShoppingMode('b2c');
                  navigate('/marketplace');
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-indigo-700 text-white text-xs sm:text-sm font-bold shadow-md shadow-blue-600/20 hover:-translate-y-0.5 transition-all"
              >
                <Store className="w-4 h-4" /> Shop for Home (B2C)
              </button>
              <button
                type="button"
                onClick={() => {
                  setShoppingMode('b2b');
                  navigate('/b2b');
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white/95 hover:bg-sky-50 text-slate-800 border border-sky-200/90 text-xs sm:text-sm font-bold shadow-xs hover:-translate-y-0.5 transition-all"
              >
                <Building2 className="w-4 h-4 text-blue-600" /> Buy for Business (B2B)
              </button>
            </div>

            {/* Clean White Elevated Launch Offer & Trade Dock */}
            <div
              data-rh-glow="card"
              className="rh-card-interactive bg-white/95 rounded-2xl border border-sky-100/90 shadow-[0_14px_38px_-10px_rgba(14,116,144,0.14)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="px-2.5 py-1 rounded-lg bg-[#F8CB46] text-slate-950 text-[11px] font-black tracking-wide">
                    FLAT ₹50 OFF
                  </span>
                  <div className="text-xs">
                    <span className="font-bold text-slate-900">Use Code </span>
                    <span className="font-black text-blue-700">BHOPAL50</span>
                    <span className="text-slate-500"> on local orders ₹499+</span>
                  </div>
                </div>
                <Link
                  to="/marketplace"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 text-white text-xs font-extrabold shadow-sm hover:shadow-md transition-all"
                >
                  Order Fresh Groceries <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-[11px]">
                <span className="font-bold uppercase tracking-wider text-slate-400 mr-1">Ecosystem:</span>
                <span className="px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 font-bold">⚡ 18-Min Kirana Delivery</span>
                <span className="px-2.5 py-1 rounded-full bg-sky-50 text-sky-700 font-bold">📦 Bulk Price Slabs</span>
                <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 font-bold">📒 7–30 Day Digital Khata</span>
              </div>
            </div>

            {/* Clean Footer Check Strip */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-semibold text-slate-600 pt-1">
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" /> Verified Bhopal Kiranas
              </span>
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" /> GST Wholesale Invoices
              </span>
              <span className="inline-flex items-center gap-1">
                <Star className="w-3.5 h-3.5 fill-[#F8CB46] text-[#F8CB46]" /> Regulated Lender KFS Ready
              </span>
            </div>
          </div>

          {/* Right Floating White Showcase Card */}
          <div className="lg:col-span-5 relative">
            <div className="absolute -top-3 right-3 z-20 px-3 py-1 rounded-full bg-gradient-to-r from-blue-600 to-sky-500 text-white text-[11px] font-black shadow-md rotate-2">
              {shops.length} Live Stores • {wholesalers.length} Wholesalers
            </div>

            <div
              data-rh-glow="card"
              className="rh-card-interactive bg-white/95 rounded-3xl border border-sky-100 shadow-[0_24px_60px_-14px_rgba(14,116,144,0.18)] p-4 sm:p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <span className="text-blue-700 flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-[#eab308]" /> Top Picks Ready Now
                </span>
                <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-100">
                  {pincode} Express
                </span>
              </div>

              {heroSpotlight && (
                <div className="rounded-2xl overflow-hidden border border-slate-100 bg-slate-50/70">
                  <Link to={`/product/${heroSpotlight._id}`} className="block relative h-44 bg-white">
                    <img
                      src={heroSpotlight.images?.[0] || getProductArt(heroSpotlight.name)}
                      alt={heroSpotlight.name}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-black shadow-sm">
                      MOST ORDERED
                    </span>
                    <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-[#F8CB46] text-slate-950 text-[10px] font-black shadow-sm">
                      ★ 4.8
                    </span>
                  </Link>
                  <div className="p-3 bg-white flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-blue-700 truncate">{heroSpotlight.brand}</p>
                      <h3 className="text-sm font-black text-slate-900 truncate">{heroSpotlight.name}</h3>
                      <p className="text-xs font-bold text-slate-600">
                        {formatINR(heroSpotlight.sellingPricePaise)} • {heroSpotlight.packSize}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleAdd(heroSpotlight._id, 1)}
                    >
                      + ADD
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
                        alt={item.name}
                        className="w-11 h-11 rounded-xl object-cover bg-white border border-slate-200/70 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold text-slate-900 truncate">{item.name}</p>
                        <div className="flex items-center justify-between mt-1">
                          <span className="text-xs font-black text-blue-700">{formatINR(item.sellingPricePaise)}</span>
                          <button
                            type="button"
                            onClick={() => handleAdd(item._id, 1)}
                            className="text-[10px] font-black text-blue-700 bg-white px-2 py-0.5 rounded-lg border border-blue-200 hover:bg-blue-600 hover:text-white transition-colors"
                          >
                            + ADD
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                <div className="p-2 rounded-xl bg-sky-50/80 border border-sky-100">
                  <div className="text-[11px] font-black text-slate-900">{shops.length} Active</div>
                  <div className="text-[10px] text-slate-500">Kirana Stores</div>
                </div>
                <div className="p-2 rounded-xl bg-blue-50/80 border border-blue-100">
                  <div className="text-[11px] font-black text-slate-900">{wholesalers.length} Verified</div>
                  <div className="text-[10px] text-slate-500">Wholesalers</div>
                </div>
                <div className="p-2 rounded-xl bg-amber-50/80 border border-amber-100">
                  <div className="text-[11px] font-black text-slate-900">0% Hidden</div>
                  <div className="text-[10px] text-slate-500">Khata Ledger</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </DynamicGradientBackground>

      {/* Shop by Category — Responsive Clean Grid (No half-clipped cards!) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">Shop by Category</h2>
            <p className="text-xs text-slate-500">Fresh daily essentials, staples, dairy &amp; home care</p>
          </div>
          <Link to="/marketplace" className="text-sm font-bold text-blue-600 hover:underline flex items-center gap-1">
            View All <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-9 gap-3">
          {categories.map((cat: { _id: string; name: string; slug: string; imageUrl?: string }, idx: number) => (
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
                  alt={cat.name}
                  loading="lazy"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                />
              </div>
              <p className="text-[11px] sm:text-xs font-bold text-slate-800 line-clamp-2 leading-tight">{cat.name}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* Nearby Kirana Stores */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">Nearby Grocery Stores ({pincode})</h2>
            <p className="text-xs text-slate-500">Each store manages independent inventory, pricing, and Khata credit</p>
          </div>
          <Link to="/marketplace" className="text-sm font-bold text-blue-600 hover:underline">
            Explore Stores
          </Link>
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
            }) => (
              <Link key={shop._id} to={`/shops/${shop.slug}`}>
                <Card className="p-4 hover:shadow-hover hover:border-[#F8CB46] hover:-translate-y-0.5 transition-all duration-200 h-full flex flex-col justify-between">
                  <div>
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
                  </div>
                  <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                    <span className="font-bold text-blue-700 inline-flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                      {shop.estimatedDeliveryMins} mins
                    </span>
                    <span className="text-slate-500 font-medium">Min {formatINR(shop.minOrderPaise)}</span>
                    {shop.creditEnabled && <Badge tone="green">Khata Available</Badge>}
                  </div>
                </Card>
              </Link>
            )
          )}
        </div>
      </section>

      {/* Best-Selling Products */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-extrabold text-slate-900">Best-Selling Products</h2>
          <Link to="/marketplace" className="text-sm font-bold text-blue-600 hover:underline">
            See All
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
              <h2 className="text-xl font-extrabold text-slate-900">Fresh Produce, Atta, Rice &amp; Dal</h2>
              <p className="text-xs text-slate-500">Everyday kitchen staples from trusted local stores</p>
            </div>
            <Link to="/marketplace?categorySlug=vegetables" className="text-sm font-bold text-blue-600 hover:underline">
              Browse Staples →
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

      {/* Dairy, Snacks & Beverages */}
      {dairyAndSnacks.length > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">Dairy, Breakfast, Snacks &amp; Beverages</h2>
              <p className="text-xs text-slate-500">Fresh milk, butter, tea, biscuits &amp; snacks</p>
            </div>
            <Link to="/marketplace?categorySlug=dairy-products" className="text-sm font-bold text-blue-600 hover:underline">
              Explore More →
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

      {/* How RashanHub Works — Feathered Soft Blue Gradient Section */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <GradientSection variant="soft-blue" className="border border-blue-100/70 p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">How RashanHub Works</h2>
              <p className="text-xs text-slate-500">Built for Bhopal households, local shopkeepers &amp; wholesale buyers</p>
            </div>
            <Link to="/page/how-it-works" className="text-xs font-bold text-blue-600 hover:underline">
              Learn More →
            </Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              ['01', 'Pick Your Pincode', 'Select your Bhopal area or GPS to see live serviceable stores & ETA.'],
              ['02', 'Shop Retail or Bulk', 'Order daily groceries or compare B2B wholesale price slabs & MOQ.'],
              ['03', 'Flexible Payments & Credit', 'Pay via UPI, Cash, Shopkeeper Digital Khata, Supplier Credit, or Loan.'],
              ['04', 'Fast Delivery & Tracking', 'Track every order step live with verified stock & digital invoices.'],
            ].map(([num, title, desc]) => (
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

      {/* B2B Wholesale Deals & Featured Distributors (Edge-Free Soft Sky + Yellow Mist Band) */}
      <GradientSection variant="soft-blue" className="py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-8 relative z-10">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <Badge tone="amber" className="mb-2">
                B2B WHOLESALE MARKETPLACE
              </Badge>
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900">Buy in Bulk for Kiranas, Hotels &amp; Caterers</h2>
              <p className="text-sm text-slate-600 mt-1">
                Compare verified Bhopal wholesale suppliers, unlock quantity price slabs, request RFQs &amp; use Supplier Credit.
              </p>
            </div>
            <Link to="/b2b">
              <Button size="lg" variant="primary">
                Open B2B Marketplace <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {wholesalers.slice(0, 3).map(
              (w: { _id: string; companyName: string; category: string; address: string; dispatchTimeHours: number; ratingAvg: number }) => (
                <Link
                  key={w._id}
                  to="/b2b"
                  data-rh-glow="card"
                  className="rh-card-interactive bg-white/95 border border-sky-100 rounded-2xl p-4 shadow-card hover:shadow-hover transition-all"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-blue-700">{w.category}</span>
                    <span className="text-xs font-black text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full">
                      ★ {w.ratingAvg.toFixed(1)}
                    </span>
                  </div>
                  <h3 className="text-base font-extrabold text-slate-900 mt-1.5">{w.companyName}</h3>
                  <p className="text-xs text-slate-500 mt-1">{w.address}</p>
                  <p className="text-xs text-blue-600 font-semibold mt-3">
                    Dispatch in {w.dispatchTimeHours}h • Supplier Credit Ready
                  </p>
                </Link>
              )
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {wholesaleProducts.slice(0, 4).map((wp) => (
              <div
                key={wp._id}
                data-rh-glow="card"
                className="rh-card-interactive bg-white/95 border border-sky-100 text-slate-900 rounded-2xl p-4 shadow-card flex flex-col justify-between"
              >
                <div>
                  <span className="text-[10px] font-bold uppercase text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                    MOQ {wp.moq} • Bulk Deal
                  </span>
                  <h4 className="font-extrabold text-sm mt-2">{wp.name}</h4>
                  <p className="text-xs text-slate-500">{wp.packSize}</p>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                  <div>
                    <div className="text-base font-black text-slate-900">{formatINR(wp.wholesalePricePaise)}</div>
                    <div className="text-[11px] text-slate-400 line-through">MRP {formatINR(wp.mrpPaise)}</div>
                  </div>
                  <Link to="/b2b">
                    <Button size="sm">View Slabs</Button>
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      </GradientSection>

      {/* Digital Khata & Credit Facility Introduction + How It Works */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="p-6 bg-blue-50/60 border-blue-200">
          <BookOpenCheck className="w-8 h-8 text-blue-600 mb-3" />
          <h3 className="text-lg font-extrabold text-slate-900">Digital Khata & Shopkeeper Credit</h3>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            Shopkeepers independently approve trusted neighborhood customers for 7, 15, or 30-day credit with immutable,
            tamper-proof digital ledger entries.
          </p>
        </Card>
        <Card className="p-6 bg-sky-50/60 border-sky-200">
          <CreditCard className="w-8 h-8 text-sky-600 mb-3" />
          <h3 className="text-lg font-extrabold text-slate-900">Supplier Credit & Regulated Financing</h3>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            Wholesalers extend B2B supplier credit lines to Kiranas & restaurants, plus partner lender financing with
            upfront KFS & APR disclosures.
          </p>
        </Card>
        <Card className="p-6 bg-amber-50/60 border-amber-200">
          <ShieldCheck className="w-8 h-8 text-amber-600 mb-3" />
          <h3 className="text-lg font-extrabold text-slate-900">POS Billing & Atomic Inventory</h3>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            Local kirana owners run offline-resilient POS counter billing synced to the same inventory pool, preventing
            overselling across walk-ins and online orders.
          </p>
        </Card>
      </section>

      {/* Become Seller / Wholesaler CTAs */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="p-6 flex flex-col justify-between bg-surface">
          <div>
            <Badge tone="green">FOR LOCAL KIRANAS</Badge>
            <h3 className="text-xl font-extrabold text-slate-900 mt-2">Digitize Your Kirana Store in Bhopal</h3>
            <p className="text-sm text-slate-600 mt-1">
              Accept online pincode orders, run POS billing, track batch expiry & manage customer Digital Khata.
            </p>
          </div>
          <div className="mt-4">
            <Link to="/register?role=retail_shopkeeper">
              <Button>Register Your Kirana Store</Button>
            </Link>
          </div>
        </Card>
        <Card className="p-6 flex flex-col justify-between bg-surface">
          <div>
            <Badge tone="blue">FOR WHOLESALERS & MILLS</Badge>
            <h3 className="text-xl font-extrabold text-slate-900 mt-2">Sell Bulk Stock to 500+ Businesses</h3>
            <p className="text-sm text-slate-600 mt-1">
              Set MOQ, quantity price slabs, buyer-specific contract prices, respond to RFQs & offer supplier credit.
            </p>
          </div>
          <div className="mt-4">
            <Link to="/register?role=wholesaler">
              <Button variant="secondary">Join as Wholesaler / Distributor</Button>
            </Link>
          </div>
        </Card>
      </section>

      {/* Testimonials & FAQ */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 mb-4">Trusted Across Bhopal</h2>
          <div className="space-y-3">
            {[
              ['Gupta Kirana, MP Nagar', 'Moved 120 monthly Khata customers onto RashanHub Digital Khata — zero calculation disputes and faster UPI recoveries.'],
              ['Narmada Family Restaurant', 'We compare 3 Bhopal wholesalers in seconds, lock contract atta prices, and reconcile GST invoices cleanly.'],
              ['Priya Tiwari, Arera Colony', '18-minute delivery from our trusted local kirana plus monthly budget tracking keeps household spending transparent.'],
            ].map(([author, quote]) => (
              <Card key={author} className="p-4">
                <p className="text-sm text-slate-700 italic">&ldquo;{quote}&rdquo;</p>
                <p className="text-xs font-extrabold text-blue-700 mt-2 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> {author}
                </p>
              </Card>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-extrabold text-slate-900">Frequently Asked Questions</h2>
            <Link to="/faq" className="text-xs font-bold text-blue-600 hover:underline">
              All FAQs
            </Link>
          </div>
          <div className="space-y-3">
            {faqs.map((f: { _id: string; question: string; answer: string }) => (
              <Card key={f._id} className="p-4">
                <h4 className="text-sm font-bold text-slate-900">{f.question}</h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{f.answer}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
