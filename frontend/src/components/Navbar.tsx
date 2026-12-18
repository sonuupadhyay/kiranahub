import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  MapPin,
  Search,
  ShoppingCart,
  Store,
  Building2,
  User as UserIcon,
  LogOut,
  LayoutDashboard,
  Navigation,
  X,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useAppStore, RoleName } from '../store/useAppStore';
import { api } from '../services/api';
import { formatINR, getCustomerDisplayName } from '../utils/format';
import { CURRENT_PORTAL, PORTAL_CONFIG } from '../utils/portal';
import { LanguageSwitcher } from './LanguageSwitcher';
import { useLanguage } from '../hooks/useLanguage';
import { translateRole } from '../i18n/helpers';

const ROLE_DASHBOARD_MAP: Record<RoleName, { path: string }> = {
  customer: { path: '/dashboard/customer' },
  business_buyer: { path: '/b2b/dashboard' },
  retail_shopkeeper: { path: '/dashboard/shopkeeper' },
  wholesaler: { path: '/dashboard/wholesaler' },
  delivery_partner: { path: '/dashboard/delivery' },
  admin: { path: '/admin' },
  super_admin: { path: '/admin' },
};

export function Navbar() {
  const navigate = useNavigate();
  const { t, isHindi } = useLanguage();
  const {
    user,
    shoppingMode,
    setShoppingMode,
    pincode,
    areaName,
    setLocation,
    recentSearches,
    addRecentSearch,
    setCartDrawerOpen,
    setActiveRole,
    logout,
  } = useAppStore();
  const isBusinessPortal = CURRENT_PORTAL === 'business';
  const effectiveMode: 'b2c' | 'b2b' = isBusinessPortal ? shoppingMode : 'b2c';

  useEffect(() => {
    if (CURRENT_PORTAL === 'customer' && shoppingMode !== 'b2c') {
      setShoppingMode('b2c');
    }
  }, [shoppingMode, setShoppingMode]);

  const [searchText, setSearchText] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [pincodeInput, setPincodeInput] = useState(pincode);
  const [locationMsg, setLocationMsg] = useState('');
  const [showProfileMenu, setShowProfileMenu] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchText.trim()), 200);
    return () => window.clearTimeout(t);
  }, [searchText]);

  useEffect(() => {
    if (!user || CURRENT_PORTAL === 'wholesaler') return;
    api
      .get('/customer/delivery-location')
      .then((res) => {
        const d = res.data?.data;
        if (d?.pincode && /^\d{6}$/.test(d.pincode)) {
          setLocation(d.pincode, [d.areaName, d.city].filter(Boolean).join(', ') || `Pincode ${d.pincode}`);
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const { data: pincodesData } = useQuery({
    queryKey: ['pincodes'],
    queryFn: async () => (await api.get('/pincodes')).data.data,
  });

  const { data: publicCoupons = [] } = useQuery({
    queryKey: ['public-coupons'],
    queryFn: async () => (await api.get('/coupons/public')).data.data,
  });

  const { data: nearbyShops = [] } = useQuery({
    queryKey: ['shops', pincode],
    queryFn: async () => (await api.get(`/shops?pincode=${pincode}`)).data.data,
  });

  const minEtaMins = (nearbyShops as Array<{ estimatedDeliveryMins?: number }>)
    .map((s) => Number(s.estimatedDeliveryMins || 0))
    .filter((m) => m > 0)
    .reduce((min, m) => (min === 0 || m < min ? m : min), 0);
  const topCoupon = (publicCoupons as Array<{ code: string; title: string; minOrderPaise?: number }>)[0];

  const { data: cartData } = useQuery({
    queryKey: ['cart', effectiveMode, Boolean(user), pincode],
    queryFn: async () =>
      effectiveMode === 'b2b'
        ? (await api.get(`/b2b/cart?pincode=${pincode}`)).data.data
        : (await api.get(`/carts?mode=${effectiveMode}&pincode=${pincode}`)).data.data,
    enabled: Boolean(user),
  });

  const { data: suggestions } = useQuery({
    queryKey: ['autocomplete', debouncedSearch, effectiveMode, pincode],
    queryFn: async () =>
      (
        await api.get(
          `/products/autocomplete?q=${encodeURIComponent(debouncedSearch)}&mode=${effectiveMode}&pincode=${pincode}`
        )
      ).data.data,
    enabled: debouncedSearch.length >= 2,
  });

  const cartCount =
    effectiveMode === 'b2b'
      ? cartData?.summary?.itemCount || 0
      : (cartData?.items || []).reduce((sum: number, i: { quantity: number }) => sum + i.quantity, 0);
  const cartTotalPaise =
    effectiveMode === 'b2b'
      ? cartData?.summary?.grandTotalPaise || 0
      : cartData?.subtotalPaise || 0;

  useEffect(() => {
    setPincodeInput(pincode);
  }, [pincode]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchText.trim()) return;
    addRecentSearch(searchText);
    setShowSuggestions(false);
    navigate(
      effectiveMode === 'b2b'
        ? `/b2b?search=${encodeURIComponent(searchText)}`
        : `/marketplace?search=${encodeURIComponent(searchText)}`
    );
  };

  const handleCheckPincode = async () => {
    setLocationMsg('');
    const cleanPin = pincodeInput.trim();
    if (!/^\d{6}$/.test(cleanPin)) {
      setLocationMsg('Please enter a valid 6-digit Indian pincode (e.g. 462001).');
      return;
    }
    try {
      const res = await api.post('/customer/delivery-location', { pincode: cleanPin });
      const d = res.data.data;
      const areaLabel = [d.areaName, d.city].filter(Boolean).join(', ') || `Pincode ${cleanPin}`;
      setLocation(d.pincode, areaLabel);
      setShowLocationModal(false);
    } catch {
      setLocationMsg('Unable to update delivery location. Please check your 6-digit pincode.');
    }
  };

  const handleUseGPS = () => {
    const list = (pincodesData || []) as Array<{
      pincode: string;
      areaName: string;
      city?: string;
      location?: { coordinates?: [number, number] };
    }>;
    if (!navigator.geolocation || list.length === 0) {
      setLocationMsg(
        isHindi ? 'GPS उपलब्ध नहीं है — नीचे से अपना पिनकोड चुनें।' : 'GPS unavailable — please select your delivery pincode below.'
      );
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        let nearest = list[0];
        let bestDist = Infinity;
        for (const p of list) {
          const coords = p.location?.coordinates;
          if (coords && coords.length === 2) {
            const [lng, lat] = coords;
            const dist = Math.hypot(lat - latitude, lng - longitude);
            if (dist < bestDist) {
              bestDist = dist;
              nearest = p;
            }
          }
        }
        setLocation(
          nearest.pincode,
          `${nearest.areaName}${nearest.city ? `, ${nearest.city}` : ''}`
        );
        setShowLocationModal(false);
      },
      () => {
        setLocationMsg(
          isHindi
            ? 'GPS अनुमति अस्वीकृत — नीचे से पिनकोड चुनें।'
            : 'GPS permission denied — select a serviceable pincode below.'
        );
      }
    );
  };

  const handleSwitchRole = async (role: RoleName) => {
    try {
      const res = await api.post('/auth/switch-role', { role });
      setActiveRole(role, res.data.data.accessToken);
      setShowProfileMenu(false);
      navigate(ROLE_DASHBOARD_MAP[role].path);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      alert(msg || 'Role requires Super Admin approval before switching.');
    }
  };

  return (
    <>
      {/* Top Announcement Bar */}
      <div className="rh-announcement-fade text-slate-950 text-xs py-1.5 px-4 text-center font-semibold border-b border-yellow-500/20">
        <span className="inline-flex flex-wrap items-center justify-center gap-2">
          <span className="bg-blue-800 text-white font-extrabold px-2.5 py-0.5 rounded-full text-[10px] tracking-wide uppercase">
            {CURRENT_PORTAL === 'wholesaler'
              ? isHindi
                ? 'थोक विक्रेता • B2B सप्लायर पोर्टल'
                : 'Wholesaler • B2B Supplier Portal'
              : CURRENT_PORTAL === 'customer'
              ? isHindi
                ? 'ताज़ा किराना • तेज़ डिलीवरी'
                : 'Fresh Groceries. Fast Delivery.'
              : t('common:brand.tagline')}
          </span>
          <span>
            {CURRENT_PORTAL === 'wholesaler' ? (
              isHindi ? (
                <>
                  <strong>रशनहब थोक नेटवर्क</strong> • बल्क स्लैब, लाइव RFQ और स्वचालित सेटलमेंट लेज़र
                </>
              ) : (
                <>
                  <strong>RasahanHub Wholesale Network</strong> • Bulk Slabs, Live RFQs &amp; Automated Settlement Ledger
                </>
              )
            ) : topCoupon ? (
              isHindi ? (
                <>
                  पिनकोड <strong>{pincode}</strong> • {topCoupon.title}{' '}
                  {topCoupon.minOrderPaise ? `(${formatINR(topCoupon.minOrderPaise)}+ ऑर्डर पर)` : ''} • कोड{' '}
                  <strong>{topCoupon.code}</strong>
                </>
              ) : (
                <>
                  Delivering to <strong>{pincode}</strong> • {topCoupon.title}{' '}
                  {topCoupon.minOrderPaise ? `(orders ${formatINR(topCoupon.minOrderPaise)}+)` : ''} • Code{' '}
                  <strong>{topCoupon.code}</strong>
                </>
              )
            ) : isHindi ? (
              <>
                पिनकोड <strong>{pincode}</strong> ({areaName}) में सक्रिय • {nearbyShops.length} स्थानीय किराना स्टोर उपलब्ध
              </>
            ) : (
              <>
                Live in <strong>{pincode}</strong> ({areaName}) • {nearbyShops.length} verified stores serving your area
              </>
            )}
          </span>
        </span>
      </div>

      <header className="sticky top-0 z-40 rh-topbar-fade backdrop-blur-md border-b border-blue-100/70 shadow-[0_4px_18px_rgba(37,99,235,0.04)]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          {/* Logo + Location */}
          <div className="flex items-center gap-3.5">
            <Link to="/" className="flex items-center shrink-0 group" aria-label="RashanHub Home">
              <img
                src="/images/rashanhub-logo.png?v=3d"
                alt="RashanHub"
                className="h-16 sm:h-[70px] w-auto object-contain drop-shadow-[0_6px_12px_rgba(15,23,42,0.18)] group-hover:scale-[1.04] group-hover:-translate-y-0.5 transition-all duration-300"
              />
            </Link>

            <div className="hidden md:block h-7 w-px bg-slate-200" />

            <button
              type="button"
              onClick={() => setShowLocationModal(true)}
              className="hidden md:flex items-center gap-2 text-left px-3 py-1.5 rounded-xl bg-blue-50/70 hover:bg-yellow-50 border border-blue-100 hover:border-yellow-400/70 transition-all"
            >
              <MapPin className="w-4 h-4 text-blue-600 shrink-0" />
              <div>
                <div className="text-[11px] font-extrabold text-slate-900 flex items-center gap-1">
                  {minEtaMins > 0
                    ? isHindi
                      ? `${minEtaMins} मिनट में डिलीवरी`
                      : `Delivery in ${minEtaMins} mins`
                    : t('common:pincode.deliveringTo')}{' '}
                  <ChevronDown className="w-3 h-3 text-slate-500" />
                </div>
                <div className="text-[11px] font-medium text-slate-600 truncate max-w-[185px]">
                  {pincode} • {areaName}
                </div>
              </div>
            </button>
          </div>

          {/* Search Bar */}
          <div className="relative flex-1 min-w-[220px] max-w-lg order-3 lg:order-2 w-full lg:w-auto">
            <form onSubmit={handleSearchSubmit} className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchText}
                onFocus={() => setShowSuggestions(true)}
                onBlur={() => setTimeout(() => setShowSuggestions(false), 180)}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder={
                  effectiveMode === 'b2b'
                    ? t('common:nav.searchWholesalePlaceholder')
                    : t('common:nav.searchPlaceholder')
                }
                className="w-full pl-10 pr-9 py-2.5 bg-surface border border-slate-200/90 rounded-xl text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all shadow-inner"
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => setSearchText('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </form>

            {showSuggestions && (
              <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 p-3">
                {suggestions && suggestions.length > 0 ? (
                  <div>
                    <p className="text-[11px] font-bold text-slate-400 uppercase px-2 mb-1.5">{t('common:nav.trendingTags')}</p>
                    {suggestions.map((s: { _id: string; name: string; brand: string; packSize: string; sellingPricePaise: number }) => (
                      <Link
                        key={s._id}
                        to={`/product/${s._id}`}
                        className="flex items-center justify-between px-2.5 py-2 rounded-xl hover:bg-surface text-sm"
                      >
                        <div>
                          <span className="font-semibold text-slate-800">{s.name}</span>
                          <span className="text-xs text-slate-500 ml-2">({s.packSize})</span>
                        </div>
                        <span className="font-bold text-blue-600 text-xs">{formatINR(s.sellingPricePaise)}</span>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <div>
                    <p className="text-[11px] font-bold text-slate-400 uppercase px-2 mb-1.5">{t('common:nav.recentSearches')}</p>
                    <div className="flex flex-wrap gap-1.5 px-1">
                      {recentSearches.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onMouseDown={() => {
                            setSearchText(r);
                            navigate(`/marketplace?search=${encodeURIComponent(r)}`);
                          }}
                          className="text-xs px-2.5 py-1 rounded-full bg-surface hover:bg-blue-50 text-slate-700 font-medium border border-slate-200"
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Mode Toggle + Language + Auth + Cart */}
          <div className="flex items-center gap-2 order-2 lg:order-3">
            <LanguageSwitcher />
            {CURRENT_PORTAL === 'wholesaler' ? (
              <div className="hidden md:flex items-center gap-1 bg-surface p-1 rounded-xl border border-slate-200 text-xs font-bold">
                <Link to="/dashboard" className="px-2.5 py-1.5 rounded-lg text-slate-700 hover:bg-blue-50 hover:text-blue-700">
                  {t('common:nav.dashboard')}
                </Link>
                <Link to="/products" className="px-2.5 py-1.5 rounded-lg text-slate-700 hover:bg-blue-50 hover:text-blue-700">
                  {t('common:nav.products')}
                </Link>
                <Link to="/inventory" className="px-2.5 py-1.5 rounded-lg text-slate-700 hover:bg-blue-50 hover:text-blue-700">
                  {t('common:nav.inventory')}
                </Link>
                <Link to="/orders" className="px-2.5 py-1.5 rounded-lg text-slate-700 hover:bg-blue-50 hover:text-blue-700">
                  {t('common:nav.orders')}
                </Link>
                <Link to="/registration-status" className="px-2.5 py-1.5 rounded-lg text-slate-700 hover:bg-blue-50 hover:text-blue-700">
                  {t('common:nav.kycStatus')}
                </Link>
              </div>
            ) : isBusinessPortal ? (
              <div className="hidden sm:flex bg-surface p-1 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setShoppingMode('b2c');
                    navigate('/marketplace');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    shoppingMode === 'b2c' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Store className="w-3.5 h-3.5" /> {t('common:nav.homeB2C')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShoppingMode('b2b');
                    navigate('/b2b');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    shoppingMode === 'b2b' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Building2 className="w-3.5 h-3.5" /> {t('common:nav.businessB2B')}
                </button>
              </div>
            ) : null}

            {user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowProfileMenu((v) => !v)}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 hover:bg-surface text-sm font-semibold"
                >
                  <UserIcon className="w-4 h-4 text-blue-600" />
                  <span className="hidden sm:inline max-w-[110px] truncate">
                    {getCustomerDisplayName(user, translateRole(user.activeRole, t)).split(' ')[0]}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                </button>
                {showProfileMenu && (
                  <div className="absolute right-0 mt-2 w-64 bg-white border border-slate-200 rounded-2xl shadow-xl p-2 z-50">
                    <div className="px-3 py-2 border-b border-slate-100">
                      <p className="text-sm font-bold text-slate-900">
                        {getCustomerDisplayName(user, translateRole(user.activeRole, t))}
                      </p>
                      <p className="text-xs text-slate-500">+91 {user.mobile}</p>
                    </div>
                    <Link
                      to={
                        CURRENT_PORTAL === 'customer'
                          ? ['business_buyer', 'wholesaler'].includes(user.activeRole)
                            ? '/dashboard/customer'
                            : ROLE_DASHBOARD_MAP[user.activeRole]?.path || '/dashboard/customer'
                          : PORTAL_CONFIG[CURRENT_PORTAL].homePath
                      }
                      onClick={() => setShowProfileMenu(false)}
                      className="flex items-center gap-2 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 rounded-xl mt-1"
                    >
                      <LayoutDashboard className="w-4 h-4" />
                      {t('common:nav.dashboard')}:{' '}
                      {CURRENT_PORTAL === 'customer'
                        ? translateRole(
                            ['business_buyer', 'wholesaler'].includes(user.activeRole) ? 'customer' : user.activeRole,
                            t
                          )
                        : translateRole(CURRENT_PORTAL, t)}
                    </Link>
                    {CURRENT_PORTAL === 'customer' &&
                      user.roles.filter((r) => r !== 'business_buyer' && r !== 'wholesaler').length > 1 && (
                        <div className="mt-1 pt-1 border-t border-slate-100">
                          <p className="px-3 py-1 text-[10px] font-bold uppercase text-slate-400">
                            {isHindi ? 'भूमिका बदलें' : 'Switch Role'}
                          </p>
                          {user.roles
                            .filter((r) => r !== 'business_buyer' && r !== 'wholesaler')
                            .map((r) => (
                              <button
                                key={r}
                                type="button"
                                onClick={() => handleSwitchRole(r)}
                                className={`w-full text-left px-3 py-1.5 text-xs rounded-lg flex items-center justify-between ${
                                  user.activeRole === r
                                    ? 'bg-blue-50 text-blue-700 font-bold'
                                    : 'text-slate-700 hover:bg-surface'
                                }`}
                              >
                                <span>{translateRole(r, t)}</span>
                                {user.activeRole === r && <span className="text-[10px]">{t('common:status.active')}</span>}
                              </button>
                            ))}
                        </div>
                      )}
                    <button
                      type="button"
                      onClick={() => {
                        logout();
                        setShowProfileMenu(false);
                        navigate(PORTAL_CONFIG[CURRENT_PORTAL].loginPath);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm font-semibold text-rose-600 hover:bg-rose-50 rounded-xl mt-1"
                    >
                      <LogOut className="w-4 h-4" /> {t('common:nav.logout')}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Link
                to="/login"
                className="px-4 py-2 rounded-xl text-sm font-bold text-slate-800 hover:bg-surface border border-slate-200"
              >
                {t('common:nav.login')}
              </Link>
            )}

            {CURRENT_PORTAL === 'wholesaler' ? (
              <Link
                to="/register"
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm transition-colors"
              >
                {t('common:nav.registerSupplier')}
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => (effectiveMode === 'b2b' ? navigate('/b2b/cart') : setCartDrawerOpen(true))}
                className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-sm transition-colors"
              >
                <ShoppingCart className="w-4 h-4" />
                {cartCount > 0 ? (
                  <div className="text-left leading-tight">
                    <div className="text-[11px] font-extrabold">{t('customer:cart.itemsCount', { count: cartCount })}</div>
                    <div className="text-[10px] opacity-90">{formatINR(cartTotalPaise)}</div>
                  </div>
                ) : (
                  <span className="hidden sm:inline">{t('common:nav.myCart')}</span>
                )}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Location Selector Modal */}
      {showLocationModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-extrabold text-slate-900">{t('common:pincode.title')}</h3>
              <button type="button" onClick={() => setShowLocationModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              {CURRENT_PORTAL === 'customer'
                ? isHindi
                  ? 'उत्पाद और नज़दीकी किराना स्टोर आपके चुने हुए पिनकोड के अनुसार दिखते हैं।'
                  : 'Products and nearby Kirana stores dynamically adjust to your delivery pincode.'
                : t('common:pincode.subtitle')}
            </p>
            <div className="flex gap-2 mb-3">
              <input
                type="text"
                maxLength={6}
                value={pincodeInput}
                onChange={(e) => setPincodeInput(e.target.value.replace(/\D/g, ''))}
                placeholder={t('common:pincode.enter6Digit')}
                className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold"
              />
              <button
                type="button"
                onClick={handleCheckPincode}
                className="px-4 py-2 bg-blue-600 text-white text-sm font-bold rounded-xl hover:bg-blue-700"
              >
                {t('common:actions.apply')}
              </button>
            </div>
            <button
              type="button"
              onClick={handleUseGPS}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 mb-3 rounded-xl border border-blue-600 text-blue-700 text-xs font-bold hover:bg-blue-50"
            >
              <Navigation className="w-3.5 h-3.5" /> {t('common:pincode.detectGps')}
            </button>
            {locationMsg && <p className="text-xs text-rose-600 mb-2">{locationMsg}</p>}
            <p className="text-[11px] font-bold uppercase text-slate-400 mb-1.5">{t('common:pincode.quickPincodes')}</p>
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {(pincodesData || []).map((a: { pincode: string; areaName: string; city: string }) => (
                <button
                  key={a.pincode}
                  type="button"
                  onClick={async () => {
                    const label = `${a.areaName}, ${a.city}`;
                    setLocation(a.pincode, label);
                    api.post('/customer/delivery-location', { pincode: a.pincode, areaName: a.areaName, city: a.city }).catch(() => {});
                    setShowLocationModal(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-surface border border-slate-100 flex items-center justify-between text-xs"
                >
                  <span className="font-semibold text-slate-800">{a.areaName}</span>
                  <span className="font-bold text-blue-600">{a.pincode}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
