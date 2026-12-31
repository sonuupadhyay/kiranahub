import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Minus, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { api, getApiError } from '../services/api';
import { formatINR, getProductArt } from '../utils/format';
import { Button } from './ui/Primitives';
import { useLanguage } from '../hooks/useLanguage';

export function CartDrawer() {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const {
    user,
    pincode,
    shoppingMode,
    isCartDrawerOpen,
    setCartDrawerOpen,
    guestCart,
    updateGuestCartQty,
    clearGuestCart,
  } = useAppStore();
  const [proceedBusy, setProceedBusy] = React.useState(false);
  const [drawerErr, setDrawerErr] = React.useState('');

  const { data: cart } = useQuery({
    queryKey: ['cart', shoppingMode, Boolean(user), pincode],
    queryFn: async () => (await api.get(`/carts?mode=${shoppingMode}&pincode=${pincode}`)).data.data,
    enabled: Boolean(user) && isCartDrawerOpen,
  });

  const updateQty = async (productId: string, quantity: number, variantId?: string | null) => {
    if (!user) {
      updateGuestCartQty(productId, quantity, variantId || undefined);
      return;
    }
    await api.patch(`/carts/items/${productId}`, {
      mode: shoppingMode,
      quantity,
      ...(variantId ? { variantId } : {}),
    });
    await qc.invalidateQueries({ queryKey: ['cart'] });
  };

  const clearCart = async () => {
    if (!user) {
      clearGuestCart();
      return;
    }
    await api.delete(`/carts?mode=${shoppingMode}`);
    await qc.invalidateQueries({ queryKey: ['cart'] });
  };

  const guestGroups = React.useMemo(() => {
    if (user || guestCart.length === 0) return [];
    const bySeller = new Map<
      string,
      {
        sellerId: string;
        sellerName: string;
        subtotalPaise: number;
        items: Array<{
          productId: string;
          variantId?: string;
          name: string;
          packSize: string;
          image?: string;
          quantity: number;
          unitPricePaise: number;
          lineTotalPaise: number;
        }>;
      }
    >();
    for (const item of guestCart) {
      const sid = item.sellerId || 'local';
      const existing = bySeller.get(sid) || {
        sellerId: sid,
        sellerName: item.sellerName || (isHindi ? 'नज़दीकी किराना स्टोर' : 'Local Kirana Store'),
        subtotalPaise: 0,
        items: [],
      };
      const lineTotal = (item.sellingPricePaise || 0) * item.quantity;
      existing.subtotalPaise += lineTotal;
      existing.items.push({
        productId: item.productId,
        variantId: item.variantId,
        name: (isHindi && item.nameHi) || item.name,
        packSize: item.variantLabel || item.packSize || '',
        image: item.image,
        quantity: item.quantity,
        unitPricePaise: item.sellingPricePaise || 0,
        lineTotalPaise: lineTotal,
      });
      bySeller.set(sid, existing);
    }
    return Array.from(bySeller.values());
  }, [user, guestCart, isHindi]);

  const handleProceedFromDrawer = async () => {
    setDrawerErr('');
    if (!user) {
      setCartDrawerOpen(false);
      navigate('/login?redirect=/checkout');
      return;
    }
    if (shoppingMode === 'b2b') {
      setCartDrawerOpen(false);
      navigate('/b2b');
      return;
    }
    if (proceedBusy) return;
    setProceedBusy(true);
    try {
      const valRes = await api.post('/carts/validate', { mode: 'b2c', pincode });
      const vData = valRes.data?.data;
      if (vData?.cart) {
        qc.setQueryData(['cart', 'b2c', true, pincode], vData.cart);
      }
      if (!vData?.valid || vData?.hasPriceChanges || (vData?.blockingIssues?.length || 0) > 0) {
        setCartDrawerOpen(false);
        navigate('/cart', {
          state: {
            checkoutValidationError:
              vData?.blockingIssues?.[0]?.message ||
              (vData?.hasPriceChanges
                ? isHindi
                  ? 'कृपया चेकआउट से पहले अपडेट की गई कीमतों की समीक्षा करें।'
                  : 'Prices changed in your cart — please review updated prices before checkout.'
                : isHindi
                  ? 'चेकआउट आगे बढ़ाने से पहले कार्ट की समस्याओं की समीक्षा करें।'
                  : 'Please review your cart items before proceeding to checkout.'),
          },
        });
        return;
      }
      setCartDrawerOpen(false);
      navigate('/checkout');
    } catch (e) {
      setDrawerErr(getApiError(e));
    } finally {
      setProceedBusy(false);
    }
  };

  if (!isCartDrawerOpen) return null;

  const groups = user ? cart?.shopGroups || [] : guestGroups;
  const effectiveSubtotalPaise = user
    ? cart?.subtotalPaise || 0
    : guestCart.reduce((sum, i) => sum + (i.sellingPricePaise || 0) * i.quantity, 0);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white">
      <div className="w-full h-full bg-white flex flex-col">
        <div className="px-4 sm:px-6 py-4 rh-topbar-fade border-b border-blue-100/70">
          <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-blue-600" />
            <h2 className="text-lg font-extrabold text-slate-900">
              {t('customer:cart.title')}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {groups.length > 0 && (
              <button
                type="button"
                onClick={clearCart}
                className="text-xs font-semibold text-rose-600 hover:underline flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> {t('customer:cart.clearCart')}
              </button>
            )}
            <button
              type="button"
              onClick={() => setCartDrawerOpen(false)}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 rh-ambient-page">
          <div className="max-w-5xl mx-auto space-y-4">
          {!user && groups.length > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 flex items-center justify-between gap-2 text-xs text-blue-900">
              <span>
                {isHindi
                  ? 'गेस्ट कार्ट सहेजा गया है। चेकआउट करने पर आइटम स्वतः जुड़ जाएंगे।'
                  : 'Guest cart saved locally. Sign in to merge items and complete checkout.'}
              </span>
              <Button
                size="sm"
                onClick={() => {
                  setCartDrawerOpen(false);
                  navigate('/login');
                }}
              >
                {t('common:nav.login')}
              </Button>
            </div>
          )}
          {groups.length === 0 ? (
            <div className="bg-white rounded-2xl p-8 text-center border border-slate-100">
              <p className="font-bold text-slate-800">{t('customer:cart.empty')}</p>
              <p className="text-xs text-slate-500 mt-1">{t('customer:cart.emptyDesc')}</p>
              <Button
                className="mt-4"
                variant="outline"
                onClick={() => {
                  setCartDrawerOpen(false);
                  navigate('/marketplace');
                }}
              >
                {t('customer:cart.browseItems')}
              </Button>
            </div>
          ) : (
            <>
              {groups.length > 1 && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex gap-2.5 text-xs text-amber-900">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Your cart includes items from <strong>{groups.length} different shops</strong>. At checkout, we
                    automatically split them into independent orders to keep inventory & Khata credit separated.
                  </span>
                </div>
              )}

              {groups.map(
                (grp: {
                  sellerId: string;
                  sellerName: string;
                  subtotalPaise: number;
                  items: Array<{
                    productId: string;
                    variantId?: string | null;
                    variantLabel?: string | null;
                    name: string;
                    packSize: string;
                    image?: string;
                    quantity: number;
                    unitPricePaise: number;
                    lineTotalPaise: number;
                  }>;
                }) => (
                  <div key={grp.sellerId} className="bg-white rounded-2xl border border-slate-200/80 p-3.5 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <span className="text-xs font-extrabold text-blue-700">{grp.sellerName}</span>
                      <span className="text-xs font-bold text-slate-700">{formatINR(grp.subtotalPaise)}</span>
                    </div>
                    {grp.items.map((item) => (
                    <div
                      key={`${item.productId}-${item.variantId || 'base'}`}
                      className="flex items-center gap-3"
                    >
                      <img
                        src={item.image || getProductArt(item.name)}
                        alt={item.name}
                        className="w-12 h-12 rounded-xl object-cover bg-surface shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">{item.name}</p>
                        <p className="text-xs text-slate-500">
                          {item.variantLabel || item.packSize} • {formatINR(item.unitPricePaise)}
                        </p>
                        {(item as { priceChanged?: boolean }).priceChanged && (
                          <span className="inline-block mt-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                            {isHindi ? 'कीमत अपडेट' : 'Price Updated'}
                          </span>
                        )}
                        {(item as { stockStatus?: string }).stockStatus === 'out_of_stock' && (
                          <span className="inline-block mt-0.5 ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">
                            {t('customer:cart.outOfStock')}
                          </span>
                        )}
                        {(item as { stockStatus?: string }).stockStatus === 'low_stock' && (
                          <span className="inline-block mt-0.5 ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">
                            {t('customer:cart.lowStock')}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center bg-blue-600 text-white rounded-lg overflow-hidden">
                        <button
                          type="button"
                          onClick={() => updateQty(item.productId, item.quantity - 1, item.variantId)}
                          className="px-2 py-1 hover:bg-blue-700"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="px-2 text-xs font-bold">{item.quantity}</span>
                        <button
                          type="button"
                          onClick={() => updateQty(item.productId, item.quantity + 1, item.variantId)}
                          className="px-2 py-1 hover:bg-blue-700"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    ))}
                  </div>
                )
              )}
            </>
          )}
          </div>
        </div>

        {groups.length > 0 && (
          <div className="p-4 sm:px-6 border-t border-slate-200 bg-white">
            <div className="max-w-5xl mx-auto space-y-3">
            {drawerErr && (
              <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
                {drawerErr}
              </div>
            )}
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-600 font-medium">{t('customer:cart.subtotal')}</span>
              <span className="text-lg font-extrabold text-slate-900">{formatINR(effectiveSubtotalPaise)}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="outline"
                size="lg"
                onClick={() => {
                  setCartDrawerOpen(false);
                  navigate('/cart');
                }}
              >
                {isHindi ? 'पूरा कार्ट देखें' : 'View Full Cart'}
              </Button>
              <Button
                size="lg"
                loading={proceedBusy}
                disabled={proceedBusy}
                onClick={() => void handleProceedFromDrawer()}
              >
                {user ? t('customer:cart.proceedCheckout') : isHindi ? 'चेकआउट हेतु लॉगिन करें' : 'Sign In to Checkout'}
              </Button>
            </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
