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
import { formatINR, getCategoryImage } from '../../utils/format';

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
    queryKey: ['home-wholesale-products'],
    queryFn: async () => (await api.get('/products?mode=b2b&limit=8')).data.data,
  });

  const { data: cartData } = useQuery({
    queryKey: ['cart', 'b2c', Boolean(user)],
    queryFn: async () => (await api.get('/carts?mode=b2c')).data.data,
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
      await api.post('/carts/items', { mode: 'b2c', productId, quantity });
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
    <div className="space-y-12 pb-10">
      {/* Hero Bento Section */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Primary Hero Card */}
          <div className="lg:col-span-8 rounded-3xl bg-gradient-to-br from-blue-950 via-blue-800 to-blue-600 text-white p-6 sm:p-9 shadow-lg relative overflow-hidden border-b-4 border-[#F8CB46] flex flex-col justify-between">
            <div className="absolute -right-16 -top-16 w-64 h-64 rounded-full bg-blue-400/15 blur-2xl pointer-events-none" />
            <div className="absolute right-8 bottom-0 w-44 h-44 rounded-full bg-[#F8CB46]/15 blur-2xl pointer-events-none" />

            <div className="relative z-10">
              <div className="inline-flex items-center gap-2 bg-[#F8CB46] text-slate-950 px-3 py-1 rounded-full text-xs font-extrabold mb-4 shadow-sm">
                <Sparkles className="w-3.5 h-3.5 text-blue-900" />
                Bhopal&apos;s Grocery &amp; B2B Trade Hub • Pincode {pincode}
              </div>
              <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.08]">
                Retail. Wholesale. <span className="text-[#F8CB46]">Credit.</span>
              </h1>
              <p className="mt-3 text-sm sm:text-base text-blue-100 max-w-xl leading-relaxed">
                Shop daily essentials from trusted neighborhood stores in 18 mins, source bulk inventory from verified
                Bhopal wholesalers, and unlock digital credit effortlessly.
              </p>

              <div className="mt-5 flex flex-wrap gap-2 text-[11px] font-bold text-blue-100">
                <span className="bg-white/10 border border-white/15 px-2.5 py-1 rounded-lg">⚡ 18-Min Kirana Delivery</span>
                <span className="bg-white/10 border border-white/15 px-2.5 py-1 rounded-lg">📦 Bulk Slab Pricing</span>
                <span className="bg-white/10 border border-white/15 px-2.5 py-1 rounded-lg">📒 7–30 Day Digital Khata</span>
              </div>
            </div>

            <div className="mt-7 flex flex-wrap gap-3 relative z-10">
              <Button
                size="lg"
                variant="accent"
                className="hover:-translate-y-0.5 transition-transform"
                onClick={() => {
                  setShoppingMode('b2c');
                  navigate('/marketplace');
                }}
              >
                <Store className="w-4 h-4" /> Shop for Home (B2C)
              </Button>
              <Button
                size="lg"
                className="!bg-slate-950 !text-white hover:!bg-slate-900 font-extrabold border border-white/20 hover:-translate-y-0.5 transition-transform"
                onClick={() => {
                  setShoppingMode('b2b');
                  navigate('/b2b');
                }}
              >
                <Building2 className="w-4 h-4 text-[#F8CB46]" /> Buy for Business (B2B)
              </Button>
            </div>
          </div>

          {/* Right Promo & Live Metrics Stack */}
          <div className="lg:col-span-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-4">
            <div className="rounded-3xl bg-gradient-to-br from-[#F8CB46] via-amber-300 to-yellow-300 text-slate-950 p-5 shadow-card border border-yellow-400 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <span className="bg-slate-950 text-[#F8CB46] text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                    Launch Offer
                  </span>
                  <span className="text-xs font-extrabold text-blue-900">Code: BHOPAL50</span>
                </div>
                <h3 className="text-xl font-black mt-2.5 leading-tight">Flat ₹50 Off on Fresh Groceries</h3>
                <p className="text-xs font-semibold text-slate-800 mt-1">
                  Valid on local store orders ₹499+ across MP Nagar, Arera Colony &amp; Kolar.
                </p>
              </div>
              <div className="mt-4">
                <Link
                  to="/marketplace"
                  className="inline-flex items-center gap-1.5 text-xs font-black bg-blue-700 text-white px-3.5 py-2 rounded-xl hover:bg-blue-800 transition-colors"
                >
                  Order Now <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>

            <div className="rounded-3xl bg-slate-900 text-white p-5 shadow-card border border-slate-800 flex flex-col justify-between">
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white/10 rounded-2xl p-3 border border-white/10">
                  <p className="text-[11px] font-bold text-[#FDE047]">Nearby Stores</p>
                  <p className="text-2xl font-black mt-0.5">{shops.length} Active</p>
                  <p className="text-[10px] text-slate-300">Pincode {pincode}</p>
                </div>
                <div className="bg-white/10 rounded-2xl p-3 border border-white/10">
                  <p className="text-[11px] font-bold text-[#FDE047]">Wholesalers</p>
                  <p className="text-2xl font-black mt-0.5">{wholesalers.length} Verified</p>
                  <p className="text-[10px] text-slate-300">Slabs &amp; RFQs</p>
                </div>
              </div>
              <p className="text-[11px] text-slate-300 mt-3 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#F8CB46] shrink-0" />
                <span>Digital Khata + Regulated Lender KFS Architecture</span>
              </p>
            </div>
          </div>
        </div>
      </section>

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
              className="bg-surface hover:bg-yellow-50/70 border border-slate-200/70 hover:border-[#F8CB46] hover:-translate-y-0.5 rounded-2xl p-2.5 text-center transition-all group"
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

      {/* How RashanHub Works — 4-Step Strip */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="rounded-3xl bg-surface border border-slate-200/80 p-6 sm:p-8">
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
              <div key={num} className="bg-white rounded-2xl p-4 border border-slate-200/70 shadow-card">
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-[#F8CB46] text-slate-950 font-black text-xs mb-2.5">
                  {num}
                </span>
                <h3 className="font-extrabold text-sm text-slate-900">{title}</h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* B2B Wholesale Deals & Featured Distributors */}
      <section className="bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900 text-white py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <Badge tone="amber" className="mb-2">
                B2B WHOLESALE MARKETPLACE
              </Badge>
              <h2 className="text-2xl sm:text-3xl font-extrabold">Buy in Bulk for Kiranas, Hotels & Caterers</h2>
              <p className="text-sm text-slate-300 mt-1">
                Compare verified Bhopal wholesale suppliers, unlock quantity price slabs, request RFQs &amp; use Supplier Credit.
              </p>
            </div>
            <Link to="/b2b">
              <Button size="lg" variant="accent">
                Open B2B Marketplace <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {wholesalers.slice(0, 3).map(
              (w: { _id: string; companyName: string; category: string; address: string; dispatchTimeHours: number; ratingAvg: number }) => (
                <Link key={w._id} to="/b2b" className="bg-slate-800/80 border border-slate-700 rounded-2xl p-4 hover:border-blue-500 transition-all">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-blue-400">{w.category}</span>
                    <span className="text-xs font-bold text-amber-300">★ {w.ratingAvg.toFixed(1)}</span>
                  </div>
                  <h3 className="text-base font-extrabold mt-1">{w.companyName}</h3>
                  <p className="text-xs text-slate-400 mt-1">{w.address}</p>
                  <p className="text-xs text-blue-300 font-semibold mt-3">Dispatch in {w.dispatchTimeHours}h • Supplier Credit Ready</p>
                </Link>
              )
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {wholesaleProducts.slice(0, 4).map((wp) => (
              <div key={wp._id} className="bg-white text-slate-900 rounded-2xl p-4 flex flex-col justify-between">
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
      </section>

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
