import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  Clock,
  Heart,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  ShoppingBag,
  ShoppingCart,
  Store,
  Tag,
  Trash2,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { formatINR, getProductArt } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';

interface CartVariantOption {
  variantId: string;
  label: string;
  sku: string;
  unit: string;
  packSize: string;
  unitPricePaise: number;
  mrpPaise: number;
  availableStock: number;
}

interface CartLineItem {
  productId: string;
  variantId?: string | null;
  variantLabel?: string | null;
  variants?: CartVariantOption[];
  name: string;
  brand?: string;
  sku?: string;
  image?: string;
  packSize: string;
  unit: string;
  selectedUnit?: string;
  moq?: number;
  maxOrderQty?: number;
  unitPricePaise: number;
  mrpPaise?: number;
  discountPaise?: number;
  discountPct?: number;
  previousPricePaise?: number | null;
  priceChanged?: boolean;
  priceDiffPaise?: number;
  quantity: number;
  availableStock: number;
  inStock: boolean;
  stockStatus?: 'in_stock' | 'low_stock' | 'limited' | 'out_of_stock' | 'unavailable';
  taxPaise?: number;
  gstBps?: number;
  lineTotalPaise: number;
}

interface CartShopGroup {
  sellerId: string;
  sellerName: string;
  sellerSlug?: string;
  sellerAddress?: string;
  estimatedDeliveryMins?: number;
  isServiceableForPincode: boolean;
  canOrder?: boolean;
  unavailableReason?: string | null;
  minOrderPaise: number;
  minOrderMet?: boolean;
  remainingForMinOrderPaise?: number;
  subtotalPaise: number;
  effectiveDeliveryFeePaise: number;
  items: CartLineItem[];
}

export function CartPage() {
  const { isHindi, t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const {
    user,
    pincode,
    areaName,
    guestCart,
    updateGuestCartQty,
    removeFromGuestCart,
    clearGuestCart,
    setLocationModalOpen,
  } = useAppStore();

  const [couponInput, setCouponInput] = useState('');
  const [loyaltyInput, setLoyaltyInput] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [proceedBusy, setProceedBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmRemoveKey, setConfirmRemoveKey] = useState<string | null>(null);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    const st = location.state as { checkoutValidationError?: string } | null;
    if (st?.checkoutValidationError) {
      setErr(st.checkoutValidationError);
    }
  }, [location.state]);

  const { data: cart, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['cart', 'b2c', Boolean(user), pincode],
    queryFn: async () => (await api.get(`/carts?mode=b2c&pincode=${pincode}`)).data.data,
    enabled: Boolean(user),
  });

  const { data: eligiblePromos } = useQuery({
    queryKey: ['customer-eligible-promos', Boolean(user), pincode],
    queryFn: async () => (await api.get(`/promotions/customer-eligible?pincode=${pincode}`)).data.data,
    enabled: Boolean(user),
  });

  const { data: wishlistItems = [] } = useQuery({
    queryKey: ['wishlist', Boolean(user)],
    queryFn: async () => (await api.get('/users/wishlist')).data.data || [],
    enabled: Boolean(user),
  });

  if (!user) {
    const guestSubtotalPaise = guestCart.reduce((s, it) => s + it.sellingPricePaise * it.quantity, 0);
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-slate-900">{t('customer:cart.title')}</h1>
            <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-1">
              <MapPin className="w-3.5 h-3.5 text-blue-600" />
              {t('customer:cart.deliveryTo')}: <strong>{pincode}</strong> • {areaName}
            </p>
          </div>
          {guestCart.length > 0 && (
            <Button size="sm" variant="ghost" onClick={clearGuestCart}>
              <Trash2 className="w-4 h-4 mr-1" /> {t('customer:cart.clearCart')}
            </Button>
          )}
        </div>

        <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-xs text-blue-950 flex flex-wrap items-center justify-between gap-3">
          <span className="font-semibold">{t('customer:cart.guestNotice')}</span>
          <Button size="sm" onClick={() => navigate('/login?redirect=/checkout')}>
            {t('common:nav.login')}
          </Button>
        </div>

        {guestCart.length === 0 ? (
          <Card className="p-8 text-center space-y-4">
            <ShoppingBag className="w-12 h-12 text-blue-600 mx-auto" />
            <h2 className="text-lg font-extrabold text-slate-900">{t('customer:cart.empty')}</h2>
            <p className="text-xs text-slate-500">{t('customer:cart.emptyDesc')}</p>
            <Button onClick={() => navigate('/marketplace')}>{t('customer:cart.browseItems')}</Button>
          </Card>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 space-y-3">
              <Card className="p-5 space-y-3">
                {guestCart.map((it) => (
                  <div
                    key={`${it.productId}-${it.variantId || 'base'}`}
                    className="flex items-center gap-3 p-3 rounded-xl bg-surface border border-slate-200/70"
                  >
                    <img
                      src={it.image || getProductArt(it.name)}
                      alt={it.name}
                      className="w-14 h-14 rounded-xl object-cover bg-white border border-slate-200 shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <Link
                        to={`/product/${it.productId}`}
                        className="text-sm font-bold text-slate-900 hover:text-blue-700 truncate block"
                      >
                        {isHindi && it.nameHi ? it.nameHi : it.name}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {it.variantLabel || it.packSize} • {formatINR(it.sellingPricePaise)}
                        {it.sellerName && <span className="ml-2 text-blue-700 font-semibold">• {it.sellerName}</span>}
                      </p>
                    </div>
                    <div className="flex items-center bg-blue-600 text-white rounded-xl overflow-hidden">
                      <button
                        type="button"
                        onClick={() => updateGuestCartQty(it.productId, it.quantity - 1, it.variantId)}
                        className="px-2.5 py-1.5 hover:bg-blue-700"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-2.5 text-xs font-extrabold">{it.quantity}</span>
                      <button
                        type="button"
                        onClick={() => updateGuestCartQty(it.productId, it.quantity + 1, it.variantId)}
                        className="px-2.5 py-1.5 hover:bg-blue-700"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="w-20 text-right font-extrabold text-sm text-slate-900">
                      {formatINR(it.sellingPricePaise * it.quantity)}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeFromGuestCart(it.productId, it.variantId)}
                      className="text-rose-500 hover:text-rose-700 p-1"
                      aria-label={t('customer:cart.remove')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </Card>
            </div>
            <div className="lg:col-span-4">
              <Card className="p-5 space-y-4">
                <h3 className="text-base font-extrabold text-slate-900">
                  {isHindi ? 'बिल विवरण' : 'Price Summary'}
                </h3>
                <div className="flex justify-between text-sm font-bold text-slate-900">
                  <span>{t('customer:cart.subtotal')}</span>
                  <span>{formatINR(guestSubtotalPaise)}</span>
                </div>
                <Button className="w-full" size="lg" onClick={() => navigate('/login?redirect=/checkout')}>
                  {isHindi ? 'चेकआउट के लिए लॉगिन करें' : 'Sign In & Sync Cart'}
                </Button>
              </Card>
            </div>
          </div>
        )}
      </div>
    );
  }

  const handleProceedToCheckout = async () => {
    setErr('');
    setMsg('');
    if (!user) {
      navigate('/login?redirect=/checkout');
      return;
    }
    if (proceedBusy) return;
    setProceedBusy(true);
    try {
      await api.post('/carts/recalculate', { mode: 'b2c', pincode });
      const valRes = await api.post('/carts/validate', { mode: 'b2c', pincode });
      const vData = valRes.data?.data;
      if (vData?.cart) {
        qc.setQueryData(['cart', 'b2c', true, pincode], vData.cart);
      }
      const nextCart = vData?.cart || cart;
      if (!nextCart || (nextCart.shopGroups || []).length === 0) {
        setErr(t('customer:cart.empty'));
        return;
      }
      if (vData?.hasPriceChanges) {
        setErr(
          isHindi
            ? 'आपके कार्ट में कुछ उत्पादों की कीमतें बदल गई हैं। कृपया नीचे नई कीमतों की समीक्षा करके "नई कीमत स्वीकार करें" पर क्लिक करें।'
            : 'Some item prices in your cart have changed. Please review and accept the updated prices above before proceeding.'
        );
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (!vData?.canCheckout || (vData?.blockingIssues?.length || 0) > 0) {
        const firstIssue = vData?.blockingIssues?.[0]?.message;
        setErr(
          firstIssue ||
            (isHindi
              ? 'चेकआउट से पहले कृपया कार्ट की समस्याओं को ठीक करें।'
              : 'Please resolve the highlighted item or store availability issues before proceeding.')
        );
        return;
      }
      navigate('/checkout');
    } catch (e) {
      setErr(getApiError(e));
    } finally {
      setProceedBusy(false);
    }
  };

  const refreshCart = async () => {
    setErr('');
    try {
      await api.post('/carts/recalculate', { mode: 'b2c', pincode });
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (e) {
      setErr(getApiError(e));
    }
  };

  const updateQty = async (productId: string, quantity: number, variantId?: string | null) => {
    setErr('');
    const key = `${productId}-${variantId || 'base'}`;
    setBusyKey(key);
    try {
      await api.patch(`/carts/items/${productId}`, {
        mode: 'b2c',
        quantity,
        ...(variantId ? { variantId } : {}),
      });
      setQtyDrafts((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setConfirmRemoveKey(null);
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (e) {
      setErr(getApiError(e));
    } finally {
      setBusyKey(null);
    }
  };

  const switchVariant = async (productId: string, currentVariantId: string | null | undefined, newVariantId: string) => {
    setErr('');
    setMsg('');
    const key = `${productId}-${currentVariantId || 'base'}`;
    setBusyKey(key);
    try {
      await api.patch(`/carts/items/${productId}/variant`, {
        mode: 'b2c',
        currentVariantId: currentVariantId || null,
        newVariantId,
      });
      setMsg(isHindi ? 'पैक / वेरिएंट अपडेट किया गया' : 'Pack / variant updated');
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (e) {
      setErr(getApiError(e));
    } finally {
      setBusyKey(null);
    }
  };

  const acknowledgePrices = async () => {
    setErr('');
    setMsg('');
    try {
      await api.post('/carts/acknowledge-price-changes', { mode: 'b2c', pincode });
      setMsg(isHindi ? 'नई कीमतों की पुष्टि हो गई' : 'Updated item prices confirmed');
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (e) {
      setErr(getApiError(e));
    }
  };

  const saveForLater = async (item: CartLineItem) => {
    setErr('');
    setMsg('');
    const key = `${item.productId}-${item.variantId || 'base'}`;
    setBusyKey(key);
    try {
      const wishRes = await api.post(`/users/wishlist/${item.productId}`);
      if (!wishRes.data?.data?.added) {
        // Re-toggle once if it was already wishlisted so it stays saved
        await api.post(`/users/wishlist/${item.productId}`);
      }
      await api.patch(`/carts/items/${item.productId}`, {
        mode: 'b2c',
        quantity: 0,
        ...(item.variantId ? { variantId: item.variantId } : {}),
      });
      setMsg(isHindi ? `${item.name} विशलिस्ट में सहेजा गया` : `Saved "${item.name}" to your wishlist`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['cart'] }),
        qc.invalidateQueries({ queryKey: ['wishlist'] }),
      ]);
    } catch (e) {
      setErr(getApiError(e));
    } finally {
      setBusyKey(null);
    }
  };

  const moveWishlistToCart = async (productId: string, clearConflict = false) => {
    setErr('');
    setMsg('');
    setBusyKey(`wish-${productId}`);
    try {
      await api.post('/carts/items', {
        mode: 'b2c',
        productId,
        quantity: 1,
        pincode,
        ...(clearConflict ? { conflictAction: 'clear_and_switch' } : {}),
      });
      // Remove from wishlist now that it moved to cart
      await api.post(`/users/wishlist/${productId}`);
      setMsg(isHindi ? 'उत्पाद कार्ट में जोड़ा गया' : 'Moved item to cart');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['cart'] }),
        qc.invalidateQueries({ queryKey: ['wishlist'] }),
      ]);
    } catch (e: unknown) {
      const apiErr = e as { response?: { status?: number; data?: { code?: string; message?: string } } };
      if (apiErr?.response?.data?.code === 'CART_STORE_CONFLICT') {
        if (window.confirm(apiErr.response.data.message || 'Replace current store cart with this item?')) {
          await moveWishlistToCart(productId, true);
          return;
        }
      }
      setErr(getApiError(e));
    } finally {
      setBusyKey(null);
    }
  };

  const applyCouponCode = async (rawCode: string) => {
    setErr('');
    setMsg('');
    const clean = rawCode.trim().toUpperCase();
    if (!clean) return;
    try {
      const r = await api.post('/carts/coupon', { code: clean, mode: 'b2c', pincode });
      setMsg(r.data.message || `Coupon ${clean} applied`);
      setCouponInput('');
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (e2) {
      setErr(getApiError(e2));
    }
  };

  const applyCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    await applyCouponCode(couponInput);
  };

  const applyLoyaltyPoints = async (pts: number) => {
    setErr('');
    setMsg('');
    try {
      const r = await api.post('/carts/loyalty', { points: pts, pincode });
      setMsg(r.data.message || 'Loyalty points updated');
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (e2) {
      setErr(getApiError(e2));
    }
  };

  const removeCoupon = async () => {
    setErr('');
    setMsg('');
    await api.delete('/carts/coupon?mode=b2c');
    await qc.invalidateQueries({ queryKey: ['cart'] });
  };

  const clearCart = async () => {
    setErr('');
    await api.delete('/carts?mode=b2c');
    setConfirmClear(false);
    await qc.invalidateQueries({ queryKey: ['cart'] });
  };

  const renderStockBadge = (item: CartLineItem) => {
    const status = item.stockStatus || (item.inStock ? 'in_stock' : 'out_of_stock');
    if (status === 'unavailable') {
      return <Badge tone="red">{t('customer:cart.unavailable')}</Badge>;
    }
    if (status === 'out_of_stock') {
      return <Badge tone="red">{t('customer:cart.outOfStock')}</Badge>;
    }
    if (status === 'limited') {
      return (
        <Badge tone="amber">
          {t('customer:cart.limitedStock')} ({item.availableStock})
        </Badge>
      );
    }
    if (status === 'low_stock') {
      return (
        <Badge tone="amber">
          {t('customer:cart.lowStock')} ({item.availableStock})
        </Badge>
      );
    }
    return <Badge tone="green">{t('customer:cart.availableStock', { count: item.availableStock })}</Badge>;
  };

  const groups: CartShopGroup[] = cart?.shopGroups || [];
  const totalItems = cart?.totalItemsCount ?? groups.reduce((s, g) => s + g.items.length, 0);
  const totalUnits = cart?.totalQuantity ?? groups.reduce((s, g) => s + g.items.reduce((q, i) => q + i.quantity, 0), 0);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Cart Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200/80 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-black text-slate-900">{t('customer:cart.title')}</h1>
            {totalItems > 0 && (
              <Badge tone="blue">
                {t('customer:cart.itemsCount', { count: totalItems })} ({totalUnits} {isHindi ? 'इकाई' : 'units'})
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-blue-600" />
              {t('customer:cart.deliveryTo')}: <strong>{cart?.activePincode || pincode}</strong>
              <button
                type="button"
                onClick={() => setLocationModalOpen(true)}
                className="ml-1 text-blue-700 font-bold hover:underline"
              >
                {t('customer:cart.changeLocation')}
              </button>
            </span>
            {cart?.selectedStore && (
              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                <Store className="w-3.5 h-3.5" />
                {t('customer:cart.selectedRetailer')}:{' '}
                <Link to={`/shops/${cart.selectedStore.slug || cart.selectedStore._id}`} className="underline">
                  {cart.selectedStore.name}
                </Link>
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => navigate('/marketplace')}>
            {t('customer:cart.continueShopping')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void refreshCart()} disabled={isFetching}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1 ${isFetching ? 'animate-spin' : ''}`} />
            {t('customer:cart.revalidate')}
          </Button>
          {groups.length > 0 &&
            (confirmClear ? (
              <div className="flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1">
                <span className="text-[11px] font-bold text-rose-800">{t('customer:cart.confirmClear')}</span>
                <Button size="sm" variant="danger" onClick={clearCart}>
                  {isHindi ? 'हाँ' : 'Yes'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmClear(false)}>
                  {isHindi ? 'नहीं' : 'No'}
                </Button>
              </div>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setConfirmClear(true)}>
                <Trash2 className="w-4 h-4 mr-1" /> {t('customer:cart.clearCart')}
              </Button>
            ))}
        </div>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">
          {msg}
        </div>
      )}
      {err && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{err}</div>
      )}

      {/* Price Drift Alert */}
      {cart?.hasPriceChanges && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <div>
                <p className="text-sm font-extrabold">{t('customer:cart.priceChangedTitle')}</p>
                <p className="text-xs text-amber-800">{t('customer:cart.priceChangedDesc')}</p>
              </div>
            </div>
            <Button size="sm" variant="outline" onClick={acknowledgePrices}>
              {t('customer:cart.acknowledgePrice')}
            </Button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(cart.priceChanges || []).map(
              (pc: {
                productId: string;
                variantId?: string | null;
                name: string;
                previousPricePaise: number;
                currentPricePaise: number;
                diffPaise: number;
              }) => (
                <div
                  key={`${pc.productId}-${pc.variantId || 'base'}`}
                  className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-white/80 border border-amber-200 text-xs"
                >
                  <span className="font-semibold text-slate-800 truncate pr-2">{pc.name}</span>
                  <span className="font-bold whitespace-nowrap">
                    <span className="line-through text-slate-400 mr-1">{formatINR(pc.previousPricePaise)}</span>
                    <span className={pc.diffPaise > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                      {formatINR(pc.currentPricePaise)}
                    </span>
                  </span>
                </div>
              )
            )}
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="h-48 rounded-2xl bg-slate-100 animate-pulse" />
      ) : groups.length === 0 ? (
        <EmptyState
          title={t('customer:cart.empty')}
          description={t('customer:cart.emptyDesc')}
          action={<Button onClick={() => navigate('/marketplace')}>{t('customer:cart.browseItems')}</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-4">
            {groups.length > 1 && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  {isHindi
                    ? `${groups.length} अलग-अलग स्टोर से आइटम चुने गए हैं। चेकआउट पर प्रत्येक स्टोर का अलग ऑर्डर बनेगा या आप एक स्टोर का अलग चेकआउट कर सकते हैं।`
                    : `Items from ${groups.length} different stores are in your cart. Orders are created independently per retailer at checkout.`}
                </span>
              </div>
            )}

            {groups.map((grp) => (
              <Card key={grp.sellerId} className="p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-blue-700">
                      {isHindi ? 'खुदरा किराना स्टोर' : 'Retail Store'}
                    </span>
                    <Link
                      to={`/shops/${grp.sellerSlug || grp.sellerId}`}
                      className="block font-extrabold text-base text-slate-900 hover:text-blue-700"
                    >
                      {grp.sellerName}
                    </Link>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 mt-0.5">
                      {grp.estimatedDeliveryMins && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-blue-600" /> {grp.estimatedDeliveryMins} mins
                        </span>
                      )}
                      {grp.minOrderPaise > 0 && (
                        <span>
                          {isHindi ? 'न्यूनतम ऑर्डर:' : 'Min order:'} {formatINR(grp.minOrderPaise)}
                        </span>
                      )}
                      <span>
                        {isHindi ? 'डिलीवरी शुल्क:' : 'Delivery:'}{' '}
                        {grp.effectiveDeliveryFeePaise === 0
                          ? t('customer:cart.free')
                          : formatINR(grp.effectiveDeliveryFeePaise)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {!grp.isServiceableForPincode ? (
                      <Badge tone="red">
                        {isHindi ? `पिनकोड ${cart?.activePincode || pincode} में डिलीवरी नहीं` : `Not serving ${cart?.activePincode || pincode}`}
                      </Badge>
                    ) : grp.canOrder === false ? (
                      <Badge tone="red">{grp.unavailableReason || t('customer:cart.unavailable')}</Badge>
                    ) : grp.subtotalPaise < grp.minOrderPaise ? (
                      <Badge tone="amber">
                        {isHindi
                          ? `${formatINR(grp.minOrderPaise - grp.subtotalPaise)} और जोड़ें`
                          : `Add ${formatINR(grp.minOrderPaise - grp.subtotalPaise)} more`}
                      </Badge>
                    ) : (
                      <Badge tone="green">
                        <CheckCircle2 className="w-3 h-3 inline mr-1" /> {isHindi ? 'चेकआउट के लिए तैयार' : 'Ready'}
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="space-y-3">
                  {grp.items.map((item) => {
                    const rowKey = `${item.productId}-${item.variantId || 'base'}`;
                    const minQty = item.moq || 1;
                    const maxAllowed = Math.min(item.maxOrderQty || 500, item.availableStock);
                    const isBusy = busyKey === rowKey;
                    const draftVal = qtyDrafts[rowKey] ?? String(item.quantity);

                    return (
                      <div
                        key={rowKey}
                        className="flex flex-col sm:flex-row sm:items-center gap-3 p-3.5 rounded-xl bg-surface border border-slate-200/70"
                      >
                        <div className="flex items-start gap-3 flex-1 min-w-0">
                          <img
                            src={item.image || getProductArt(item.name)}
                            alt={item.name}
                            className="w-16 h-16 rounded-xl object-cover bg-white border border-slate-200 shrink-0"
                          />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {item.brand && (
                                <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                                  {item.brand}
                                </span>
                              )}
                              {item.sku && (
                                <span className="text-[10px] font-mono text-slate-400">#{item.sku}</span>
                              )}
                              {renderStockBadge(item)}
                            </div>

                            <Link
                              to={`/product/${item.productId}`}
                              className="text-sm font-bold text-slate-900 hover:text-blue-700 truncate block"
                            >
                              {item.name}
                            </Link>

                            {/* Variant switcher or pack label */}
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              {item.variants && item.variants.length > 1 ? (
                                <select
                                  aria-label={t('customer:cart.variant')}
                                  value={item.variantId || ''}
                                  disabled={isBusy}
                                  onChange={(e) => {
                                    if (e.target.value && e.target.value !== (item.variantId || '')) {
                                      void switchVariant(item.productId, item.variantId, e.target.value);
                                    }
                                  }}
                                  className="px-2 py-1 text-xs font-semibold rounded-lg border border-slate-200 bg-white text-slate-700"
                                >
                                  {item.variants.map((v) => (
                                    <option key={v.variantId} value={v.variantId} disabled={v.availableStock <= 0}>
                                      {v.label} ({v.packSize || v.unit}) — {formatINR(v.unitPricePaise)}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="text-slate-500 font-medium">
                                  {item.variantLabel || item.packSize} • {item.selectedUnit || item.unit}
                                </span>
                              )}

                              <span className="font-bold text-slate-900">{formatINR(item.unitPricePaise)}</span>
                              {item.mrpPaise && item.mrpPaise > item.unitPricePaise && (
                                <>
                                  <span className="line-through text-slate-400">{formatINR(item.mrpPaise)}</span>
                                  {(item.discountPct || 0) > 0 && (
                                    <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                                      {item.discountPct}% OFF
                                    </span>
                                  )}
                                </>
                              )}
                              {item.priceChanged && item.previousPricePaise != null && (
                                <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                                  {isHindi ? 'पहले' : 'Was'} {formatINR(item.previousPricePaise)}
                                </span>
                              )}
                            </div>

                            {/* Quick actions: Save for Later / Remove */}
                            <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void saveForLater(item)}
                                className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                              >
                                <Bookmark className="w-3 h-3" /> {t('customer:cart.saveForLater')}
                              </button>

                              {confirmRemoveKey === rowKey ? (
                                <span className="inline-flex items-center gap-1.5 text-rose-700 font-bold">
                                  {t('customer:cart.removeItemConfirm')}
                                  <button
                                    type="button"
                                    onClick={() => void updateQty(item.productId, 0, item.variantId)}
                                    className="underline"
                                  >
                                    {isHindi ? 'हाँ' : 'Yes'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemoveKey(null)}
                                    className="text-slate-500 underline"
                                  >
                                    {isHindi ? 'रद्द' : 'Cancel'}
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmRemoveKey(rowKey)}
                                  className="inline-flex items-center gap-1 font-semibold text-rose-600 hover:underline"
                                >
                                  <Trash2 className="w-3 h-3" /> {t('customer:cart.remove')}
                                </button>
                              )}

                              {minQty > 1 && (
                                <span className="text-slate-400">
                                  {isHindi ? `न्यूनतम: ${minQty}` : `Min qty: ${minQty}`}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Qty Selector + Line Total */}
                        <div className="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-200/60">
                          <div className="flex items-center bg-blue-600 text-white rounded-xl overflow-hidden">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void updateQty(
                                  item.productId,
                                  item.quantity <= minQty ? 0 : item.quantity - 1,
                                  item.variantId
                                )
                              }
                              className="px-2.5 py-1.5 hover:bg-blue-700 disabled:opacity-50"
                              aria-label="Decrease quantity"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <input
                              type="number"
                              min={minQty}
                              max={Math.max(minQty, maxAllowed)}
                              value={draftVal}
                              disabled={isBusy}
                              onChange={(e) => setQtyDrafts((prev) => ({ ...prev, [rowKey]: e.target.value }))}
                              onBlur={() => {
                                const parsed = parseInt(draftVal, 10);
                                if (!Number.isNaN(parsed) && parsed !== item.quantity) {
                                  void updateQty(item.productId, Math.max(0, parsed), item.variantId);
                                } else {
                                  setQtyDrafts((prev) => {
                                    const n = { ...prev };
                                    delete n[rowKey];
                                    return n;
                                  });
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  (e.currentTarget as HTMLInputElement).blur();
                                }
                              }}
                              className="w-11 text-center bg-blue-700/60 text-white text-xs font-extrabold py-1.5 focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={isBusy || item.quantity >= maxAllowed}
                              onClick={() => void updateQty(item.productId, item.quantity + 1, item.variantId)}
                              className="px-2.5 py-1.5 hover:bg-blue-700 disabled:opacity-40"
                              aria-label="Increase quantity"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="w-24 text-right">
                            <div className="font-extrabold text-sm text-slate-900">
                              {formatINR(item.lineTotalPaise)}
                            </div>
                            {(item.taxPaise || 0) > 0 && (
                              <div className="text-[10px] text-slate-400">
                                +{formatINR(item.taxPaise)} GST
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            ))}
          </div>

          <div className="lg:col-span-4 space-y-4">
            <Card className="p-5 space-y-4 sticky top-24">
              <h3 className="text-base font-extrabold text-slate-900">{isHindi ? 'बिल विवरण' : 'Price Summary'}</h3>

              <form onSubmit={applyCoupon} className="space-y-2">
                <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
                  <Tag className="w-3.5 h-3.5 text-blue-600" />
                  {isHindi ? 'कूपन लागू करें' : 'Apply Coupon Code'}
                </label>
                <div className="flex gap-2">
                  <input
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    placeholder="KIRANA10"
                    className="flex-1 px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold uppercase"
                  />
                  <Button type="submit" size="sm" variant="outline">
                    {isHindi ? 'लागू करें' : 'Apply'}
                  </Button>
                </div>
                {cart?.appliedCoupon && (
                  <div className="flex items-center justify-between text-xs bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-xl text-emerald-900">
                    <span>
                      <strong>{cart.appliedCoupon.code}</strong> (-{formatINR(cart.appliedCoupon.discountPaise)})
                    </span>
                    <button type="button" onClick={removeCoupon} className="text-rose-600 font-bold hover:underline">
                      {isHindi ? 'हटाएँ' : 'Remove'}
                    </button>
                  </div>
                )}
                {cart?.couponError && (
                  <div className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-xl">
                    {cart.couponError}
                  </div>
                )}
                {(eligiblePromos?.coupons?.length || 0) > 0 && (
                  <div className="space-y-1 pt-1">
                    <span className="text-[11px] font-bold text-slate-500">
                      {isHindi ? 'उपलब्ध कूपन (लागू करने के लिए क्लिक करें):' : 'Available Coupons (click to apply):'}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {eligiblePromos.coupons
                        .slice(0, 6)
                        .map(
                          (c: {
                            _id: string;
                            code: string;
                            discountType: string;
                            discountValue: number;
                            minOrderPaise: number;
                          }) => (
                            <button
                              key={c._id}
                              type="button"
                              onClick={() => void applyCouponCode(c.code)}
                              className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[10px] font-black text-blue-800"
                              title={`Min order ₹${Math.round((c.minOrderPaise || 0) / 100)}`}
                            >
                              {c.code} •{' '}
                              {c.discountType === 'flat'
                                ? formatINR(c.discountValue)
                                : `${(c.discountValue / 100).toFixed(0)}%`}
                            </button>
                          )
                        )}
                    </div>
                  </div>
                )}
              </form>

              {(cart?.availableLoyaltyPoints > 0 || cart?.loyaltyPointsRedeemed > 0) && (
                <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2 text-xs">
                  <div className="flex justify-between font-bold text-amber-900">
                    <span>{isHindi ? 'लॉयल्टी पॉइंट्स रिडीम करें' : 'Redeem Loyalty Points'}</span>
                    <span>{cart.availableLoyaltyPoints} pts</span>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={cart.availableLoyaltyPoints}
                      value={loyaltyInput}
                      onChange={(e) => setLoyaltyInput(e.target.value)}
                      placeholder={isHindi ? 'पॉइंट्स दर्ज करें' : 'Enter points'}
                      className="flex-1 px-2.5 py-1.5 border border-amber-200 rounded-lg bg-white text-xs"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void applyLoyaltyPoints(Number(loyaltyInput) || 0)}
                    >
                      {isHindi ? 'रिडीम' : 'Redeem'}
                    </Button>
                    {cart.loyaltyPointsRedeemed > 0 && (
                      <Button size="sm" variant="ghost" onClick={() => void applyLoyaltyPoints(0)}>
                        {isHindi ? 'हटाएँ' : 'Clear'}
                      </Button>
                    )}
                  </div>
                  {cart?.loyaltyError && <p className="text-[11px] text-rose-700 font-semibold">{cart.loyaltyError}</p>}
                </div>
              )}

              <div className="space-y-2.5 text-xs border-t border-slate-100 pt-3">
                <div className="flex justify-between">
                  <span className="text-slate-600">{t('customer:checkout.totalMrp')}</span>
                  <span className="font-bold text-slate-900">
                    {formatINR(
                      cart?.totalMrpPaise ??
                        ((cart?.subtotalPaise || 0) + (cart?.productDiscountPaise || 0))
                    )}
                  </span>
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>{t('customer:checkout.discountLabel')}</span>
                  <span className="font-bold">
                    {(cart?.productDiscountPaise || 0) > 0 ? `-${formatINR(cart.productDiscountPaise)}` : formatINR(0)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-dashed border-slate-200 pt-2">
                  <span className="text-slate-700 font-semibold">{t('customer:cart.subtotal')}</span>
                  <span className="font-extrabold text-slate-900">{formatINR(cart?.subtotalPaise || 0)}</span>
                </div>
                {(cart?.flashSaleDiscountPaise || 0) > 0 && (
                  <div className="flex justify-between text-amber-700">
                    <span>{isHindi ? 'फ़्लैश सेल छूट' : 'Flash Sale Discount'}</span>
                    <span className="font-bold">-{formatINR(cart.flashSaleDiscountPaise)}</span>
                  </div>
                )}
                {(cart?.appliedDiscountRules || []).map(
                  (r: { ruleId: string; code: string; name: string; nameHi?: string; discountPaise: number }) => (
                    <div key={r.ruleId} className="flex justify-between text-emerald-700">
                      <span>
                        {isHindi && r.nameHi ? r.nameHi : r.name} ({r.code})
                      </span>
                      <span className="font-bold">-{formatINR(r.discountPaise)}</span>
                    </div>
                  )
                )}
                {(cart?.couponDiscountPaise || 0) > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>{isHindi ? 'कूपन छूट' : 'Coupon Discount'}</span>
                    <span className="font-bold">-{formatINR(cart.couponDiscountPaise)}</span>
                  </div>
                )}
                {(cart?.loyaltyDiscountPaise || 0) > 0 && (
                  <div className="flex justify-between text-blue-700">
                    <span>
                      {isHindi
                        ? `लॉयल्टी पॉइंट्स (${cart.loyaltyPointsRedeemed} pts)`
                        : `Loyalty Points (${cart.loyaltyPointsRedeemed} pts)`}
                    </span>
                    <span className="font-bold">-{formatINR(cart.loyaltyDiscountPaise)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-600">{t('customer:checkout.deliveryChargesLabel')}</span>
                  <span className={`font-bold ${cart?.deliveryFeePaise ? 'text-slate-900' : 'text-emerald-700'}`}>
                    {cart?.deliveryFeePaise ? formatINR(cart.deliveryFeePaise) : t('customer:cart.free')}
                  </span>
                </div>
                {(cart?.taxPaise || 0) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">{t('customer:checkout.taxGst')}</span>
                    <span className="font-bold text-slate-900">{formatINR(cart.taxPaise)}</span>
                  </div>
                )}
                {(cart?.otherChargesPaise || 0) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">{t('customer:checkout.otherCharges')}</span>
                    <span className="font-bold text-slate-900">{formatINR(cart.otherChargesPaise)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-200 pt-2.5 text-base font-black text-slate-900">
                  <span>{t('customer:checkout.finalPayableLabel')}</span>
                  <span>{formatINR(cart?.grandTotalPaise || 0)}</span>
                </div>
                {(cart?.totalSavingsPaise ?? cart?.productDiscountPaise ?? 0) > 0 && (
                  <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold flex items-center justify-between">
                    <span>{t('customer:checkout.youSaveLabel')}</span>
                    <span>{formatINR(cart?.totalSavingsPaise ?? cart?.productDiscountPaise ?? 0)}</span>
                  </div>
                )}
                {(cart?.taxPaise || 0) === 0 && (cart?.includedTaxPaise || 0) > 0 && (
                  <p className="text-[10px] text-slate-400">
                    {isHindi
                      ? `कीमतों में ${formatINR(cart.includedTaxPaise)} GST पहले से शामिल है`
                      : `Prices inclusive of ${formatINR(cart.includedTaxPaise)} GST`}
                  </p>
                )}
              </div>

              {(cart?.blockingIssues?.length || 0) > 0 && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] font-semibold text-rose-800 space-y-1">
                  {cart.blockingIssues.slice(0, 3).map((iss: { code: string; message: string }, idx: number) => (
                    <p key={`${iss.code}-${idx}`}>• {iss.message}</p>
                  ))}
                </div>
              )}

              <Button
                className="w-full"
                size="lg"
                loading={proceedBusy}
                disabled={proceedBusy || groups.length === 0}
                onClick={() => void handleProceedToCheckout()}
              >
                {proceedBusy
                  ? isHindi
                    ? 'कार्ट सत्यापित हो रहा है...'
                    : 'Validating Cart...'
                  : t('customer:cart.proceedCheckout')}
              </Button>
            </Card>
          </div>
        </div>
      )}

      {/* Saved / Wishlist Items Section */}
      {wishlistItems.length > 0 && (
        <div className="pt-4 border-t border-slate-200/80 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Heart className="w-4 h-4 text-rose-500 fill-rose-500" />
              {t('customer:cart.savedWishlist')} ({wishlistItems.length})
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {wishlistItems.map(
              (wp: {
                _id: string;
                name: string;
                brand?: string;
                images?: string[];
                packSize: string;
                sellingPricePaise: number;
                mrpPaise: number;
                discountPct?: number;
                availableStock?: number;
                sellerInfo?: { name?: string } | null;
              }) => {
                const inStock = (wp.availableStock ?? 0) > 0;
                return (
                  <Card key={wp._id} className="p-3.5 flex items-center gap-3">
                    <img
                      src={wp.images?.[0] || getProductArt(wp.name)}
                      alt={wp.name}
                      className="w-12 h-12 rounded-xl object-cover bg-surface shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <Link
                        to={`/product/${wp._id}`}
                        className="text-xs font-bold text-slate-900 hover:text-blue-700 truncate block"
                      >
                        {wp.name}
                      </Link>
                      <p className="text-[11px] text-slate-500 truncate">
                        {wp.packSize} • {formatINR(wp.sellingPricePaise)}
                        {wp.sellerInfo?.name ? ` • ${wp.sellerInfo.name}` : ''}
                      </p>
                      <div className="mt-1">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!inStock || busyKey === `wish-${wp._id}`}
                          onClick={() => void moveWishlistToCart(wp._id)}
                        >
                          <ShoppingCart className="w-3 h-3 mr-1" />
                          {inStock ? t('customer:cart.moveToCart') : t('customer:cart.outOfStock')}
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              }
            )}
          </div>
        </div>
      )}
    </div>
  );
}
