import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  MapPin,
  Navigation,
  Phone,
  Search,
  ShieldCheck,
  Star,
  Store,
  Truck,
} from 'lucide-react';
import { api, API_BASE_URL, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { ProductCard, ProductItem } from '../../components/ProductCard';
import { StoreSwitchModal } from '../../components/StoreSwitchModal';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';

function resolveMediaUrl(url?: string): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('/images/')) {
    return url;
  }
  return url.startsWith('/api/') ? `${API_BASE_URL.replace(/\/api$/, '')}${url}` : `${API_BASE_URL}${url}`;
}

export function ShopDetailPage() {
  const { t, isHindi } = useLanguage();
  const { slug } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const {
    user,
    pincode,
    customerCoords,
    selectedShopId,
    selectedShopName,
    setSelectedShop,
    guestCart,
    addToGuestCart,
    updateGuestCartQty,
    clearGuestCart,
    addVisitedShop,
  } = useAppStore();

  const [storeSearch, setStoreSearch] = useState('');
  const [selectedCatSlug, setSelectedCatSlug] = useState('');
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

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['shop-detail', slug, pincode, storeSearch, selectedCatSlug, customerCoords?.lat ?? '', customerCoords?.lng ?? ''],
    queryFn: async () => {
      const qs = new URLSearchParams({ pincode });
      if (storeSearch.trim()) qs.set('search', storeSearch.trim());
      if (selectedCatSlug) qs.set('categorySlug', selectedCatSlug);
      if (customerCoords) {
        qs.set('lat', String(customerCoords.lat));
        qs.set('lng', String(customerCoords.lng));
      }
      return (await api.get(`/shops/${slug}?${qs.toString()}`)).data.data;
    },
  });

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

  const shop = data?.shop;
  useEffect(() => {
    if (shop?._id) {
      addVisitedShop(String(shop._id));
    }
  }, [shop?._id, addVisitedShop]);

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
    const products: ProductItem[] = data?.products || [];
    const p = products.find((x) => x._id === productId);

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

  if (isLoading) {
    return (
      <div className="max-w-7xl mx-auto p-6 space-y-4">
        <div className="h-48 rounded-3xl bg-slate-100 animate-pulse" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-56 rounded-2xl bg-slate-100 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (isError || !shop) {
    return (
      <div className="max-w-4xl mx-auto p-8">
        <Card className="p-8 text-center space-y-3">
          <p className="text-base font-bold text-slate-800">
            {isHindi ? 'यह स्टोर उपलब्ध नहीं है।' : 'This retailer store is not currently available.'}
          </p>
          <div className="flex justify-center gap-2">
            <Button variant="outline" onClick={() => refetch()}>{isHindi ? 'पुनः प्रयास करें' : 'Retry'}</Button>
            <Button onClick={() => navigate('/stores')}>{t('customer:stores.allStores')}</Button>
          </div>
        </Card>
      </div>
    );
  }

  const products: ProductItem[] = data.products || [];
  const categories: Array<{ _id: string; name: string; slug: string; count: number }> = data.categories || [];
  const reviews: Array<{ _id: string; rating: number; comment: string; authorId?: { fullName?: string }; createdAt: string }> =
    data.reviews || [];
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

      <div className="flex items-center justify-between gap-2 text-xs">
        <Link to="/stores" className="inline-flex items-center gap-1 font-bold text-blue-700 hover:underline">
          <ArrowLeft className="w-3.5 h-3.5" /> {t('customer:stores.allStores')}
        </Link>
        {isSelected && (
          <Link to="/stores" className="font-bold text-slate-600 hover:text-blue-700">
            {t('customer:stores.changeStore')} →
          </Link>
        )}
      </div>

      {/* Storefront Header Card */}
      <Card className="overflow-hidden border-blue-100/80">
        {shop.bannerImage && (
          <div className="h-36 sm:h-48 w-full bg-slate-100 relative overflow-hidden">
            <img
              src={resolveMediaUrl(shop.bannerImage)}
              alt={shop.name}
              width={1200}
              height={192}
              decoding="async"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/60 to-transparent" />
          </div>
        )}
        <div className="p-6 rh-hero-light-fade space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="w-16 h-16 rounded-2xl bg-white border border-slate-200 shadow-sm flex items-center justify-center overflow-hidden shrink-0">
                {shop.shopPhotoUrl ? (
                  <img
                    src={resolveMediaUrl(shop.shopPhotoUrl)}
                    alt={shop.name}
                    width={64}
                    height={64}
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Store className="w-7 h-7 text-blue-600" />
                )}
              </div>
              <div>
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
                  {shop.creditEnabled && (
                    <Badge tone="blue">
                      <ShieldCheck className="w-3 h-3 inline mr-1" />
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
                <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">{shop.name}</h1>
                {shop.description && <p className="text-sm text-slate-600 mt-1">{shop.description}</p>}
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 mt-2.5">
                  <span className="flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-blue-600" /> {shop.address} ({shop.pincode})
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
                    {shop.estimatedDeliveryMins} mins ETA • {shop.operatingHours?.open}–{shop.operatingHours?.close}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-col items-end gap-2">
              <div className="inline-flex items-center gap-1 bg-blue-600 text-white px-3 py-1 rounded-xl font-bold text-sm">
                <Star className="w-4 h-4 fill-white" /> {Number(shop.ratingAvg || 4.5).toFixed(1)} ({shop.ratingCount || 0})
              </div>
              <div className="text-right text-xs text-slate-600 space-y-0.5">
                <div>
                  <Truck className="w-3.5 h-3.5 inline mr-1 text-blue-600" />
                  {t('customer:stores.deliveryFee')}:{' '}
                  <strong>{shop.deliveryFeePaise === 0 ? t('customer:stores.freeDelivery') : formatINR(shop.deliveryFeePaise)}</strong>
                  {' • '}
                  {t('customer:stores.minOrder')}: <strong>{formatINR(shop.minOrderPaise)}</strong>
                </div>
                <div className="text-[11px] text-slate-500">
                  {isHindi ? 'सेवा पिनकोड:' : 'Serviceable PINs:'} {(shop.serviceablePincodes || []).join(', ')}
                </div>
              </div>
              <div className="flex gap-2 pt-1">
                <Button
                  size="sm"
                  disabled={!shop.canSelect || switching || isSelected}
                  onClick={() => void handleSelectCurrentStore()}
                >
                  {isSelected ? t('customer:stores.selectedBadge') : t('customer:stores.selectStore')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => navigate('/stores')}>
                  {t('customer:stores.changeStore')}
                </Button>
              </div>
            </div>
          </div>

          {!shop.canOrder && shop.unavailableReason && (
            <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{shop.unavailableReason}</span>
            </div>
          )}
        </div>
      </Card>

      {/* Retailer Digital Khata Policy & Live Facility Status */}
      {(shop.creditEnabled || data?.customerCreditFacility?.account || data?.customerCreditFacility?.openRequest) && (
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
              {data?.customerCreditFacility?.account ? (
                <Button
                  size="sm"
                  onClick={() => navigate(`/dashboard/customer?tab=credit&shopId=${shop._id}`)}
                >
                  {isHindi ? 'मेरा खाता प्रबंधित करें →' : 'Manage My Khata →'}
                </Button>
              ) : data?.customerCreditFacility?.openRequest ? (
                <Badge tone="amber">
                  {isHindi ? 'क्रेडिट अनुरोध: ' : 'Request: '}
                  {String(data.customerCreditFacility.openRequest.status || 'submitted').toUpperCase()}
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
          {data?.customerCreditFacility?.account && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white/80 p-3 rounded-xl border border-indigo-100 text-xs">
              <div>
                <span className="text-slate-500">{isHindi ? 'स्वीकृत सीमा' : 'Approved Limit'}</span>
                <div className="font-extrabold text-slate-900">{formatINR(data.customerCreditFacility.account.creditLimitPaise)}</div>
              </div>
              <div>
                <span className="text-slate-500">{isHindi ? 'बकाया राशि' : 'Outstanding'}</span>
                <div className="font-extrabold text-rose-600">{formatINR(data.customerCreditFacility.account.outstandingPaise)}</div>
              </div>
              <div>
                <span className="text-slate-500">{isHindi ? 'उपलब्ध क्रेडिट' : 'Available Credit'}</span>
                <div className="font-extrabold text-emerald-700">
                  {formatINR(Math.max(0, (data.customerCreditFacility.account.creditLimitPaise || 0) - (data.customerCreditFacility.account.outstandingPaise || 0)))}
                </div>
              </div>
              <div>
                <span className="text-slate-500">{isHindi ? 'अगली देय तिथि' : 'Next Due Date'}</span>
                <div className="font-extrabold text-slate-800">
                  {data.customerCreditFacility.account.nextDueDate ? formatDateIST(data.customerCreditFacility.account.nextDueDate) : '—'}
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

      {/* Store-Scoped Product Search & Categories */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-extrabold text-slate-900">
            {isHindi ? `स्टोर इन्वेंटरी (${products.length} उत्पाद)` : `Store Catalogue (${products.length} items)`}
          </h2>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={storeSearch}
              onChange={(e) => setStoreSearch(e.target.value)}
              placeholder={isHindi ? 'इस स्टोर में उत्पाद खोजें...' : 'Search within this store...'}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
            />
          </div>
        </div>

        {categories.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedCatSlug('')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                !selectedCatSlug ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              {isHindi ? 'सभी श्रेणियाँ' : 'All'}
            </button>
            {categories.map((c) => (
              <button
                key={c._id}
                type="button"
                onClick={() => setSelectedCatSlug(c.slug)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                  selectedCatSlug === c.slug
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {c.name} ({c.count})
              </button>
            ))}
          </div>
        )}

        {products.length === 0 ? (
          <EmptyState
            title={isHindi ? 'इस फ़िल्टर में कोई उत्पाद नहीं मिला' : 'No matching products in this store'}
            description={isHindi ? 'खोज शब्द या श्रेणी बदलकर देखें।' : 'Try clearing search or category filters.'}
          />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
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
