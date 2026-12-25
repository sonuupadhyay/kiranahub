import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Minus, Plus, ShoppingBag, Tag, Trash2 } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { formatINR, getProductArt } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';

export function CartPage() {
  const { isHindi, t } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode } = useAppStore();
  const [couponInput, setCouponInput] = useState('');
  const [loyaltyInput, setLoyaltyInput] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const { data: cart, isLoading } = useQuery({
    queryKey: ['cart', 'b2c', Boolean(user), pincode],
    queryFn: async () => (await api.get(`/carts?mode=b2c&pincode=${pincode}`)).data.data,
    enabled: Boolean(user),
  });

  const { data: eligiblePromos } = useQuery({
    queryKey: ['customer-eligible-promos', Boolean(user), pincode],
    queryFn: async () => (await api.get(`/promotions/customer-eligible?pincode=${pincode}`)).data.data,
    enabled: Boolean(user),
  });

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-12 text-center">
        <Card className="p-8 space-y-4">
          <ShoppingBag className="w-12 h-12 text-blue-600 mx-auto" />
          <h1 className="text-xl font-extrabold text-slate-900">
            {isHindi ? 'अपना कार्ट देखने के लिए साइन इन करें' : 'Sign in to view your shopping cart'}
          </h1>
          <Button onClick={() => navigate('/login')}>{t('common:nav.login')}</Button>
        </Card>
      </div>
    );
  }

  const updateQty = async (productId: string, quantity: number, variantId?: string | null) => {
    setErr('');
    try {
      await api.patch(`/carts/items/${productId}`, {
        mode: 'b2c',
        quantity,
        ...(variantId ? { variantId } : {}),
      });
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (e) {
      setErr(getApiError(e));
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
    await api.delete('/carts?mode=b2c');
    await qc.invalidateQueries({ queryKey: ['cart'] });
  };

  const groups = cart?.shopGroups || [];

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900">{t('customer:cart.title')}</h1>
          <p className="text-xs text-slate-500">
            {isHindi ? `पिनकोड ${pincode} के लिए रीयल-टाइम स्टॉक और मूल्य सत्यापित` : `Live stock & pricing validated for pincode ${pincode}`}
          </p>
        </div>
        {groups.length > 0 && (
          <Button size="sm" variant="ghost" onClick={clearCart}>
            <Trash2 className="w-4 h-4 mr-1" /> {isHindi ? 'कार्ट खाली करें' : 'Clear Cart'}
          </Button>
        )}
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{err}</div>}

      {isLoading ? (
        <div className="h-48 rounded-2xl bg-slate-100 animate-pulse" />
      ) : groups.length === 0 ? (
        <EmptyState
          title={t('customer:cart.empty')}
          description={isHindi ? 'अपने नज़दीकी किराना स्टोर से ताज़ा राशन जोड़ें।' : 'Add daily groceries from nearby Kirana stores to get started.'}
          action={<Button onClick={() => navigate('/marketplace')}>{isHindi ? 'किराना देखें' : 'Browse Groceries'}</Button>}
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

            {groups.map(
              (grp: {
                sellerId: string;
                sellerName: string;
                isServiceableForPincode: boolean;
                minOrderPaise: number;
                subtotalPaise: number;
                effectiveDeliveryFeePaise: number;
                items: Array<{
                  productId: string;
                  variantId?: string | null;
                  variantLabel?: string | null;
                  name: string;
                  image?: string;
                  packSize: string;
                  unitPricePaise: number;
                  mrpPaise?: number;
                  quantity: number;
                  availableStock: number;
                  inStock: boolean;
                  lineTotalPaise: number;
                }>;
              }) => (
                <Card key={grp.sellerId} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-blue-700">
                        {isHindi ? 'खुदरा किराना स्टोर' : 'Retail Store'}
                      </span>
                      <h2 className="font-extrabold text-base text-slate-900">{grp.sellerName}</h2>
                    </div>
                    <div className="flex items-center gap-2">
                      {!grp.isServiceableForPincode ? (
                        <Badge tone="red">{isHindi ? `पिनकोड ${pincode} में डिलीवरी नहीं` : `Not serving ${pincode}`}</Badge>
                      ) : grp.subtotalPaise < grp.minOrderPaise ? (
                        <Badge tone="amber">
                          {isHindi
                            ? `न्यूनतम ऑर्डर ${formatINR(grp.minOrderPaise)}`
                            : `Min order ${formatINR(grp.minOrderPaise)}`}
                        </Badge>
                      ) : (
                        <Badge tone="green">
                          <CheckCircle2 className="w-3 h-3 inline mr-1" /> {isHindi ? 'चेकआउट के लिए तैयार' : 'Ready'}
                        </Badge>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {grp.items.map((item) => (
                      <div key={`${item.productId}-${item.variantId || 'base'}`} className="flex items-center gap-3 p-3 rounded-xl bg-surface border border-slate-200/70">
                        <img
                          src={item.image || getProductArt(item.name)}
                          alt={item.name}
                          className="w-14 h-14 rounded-xl object-cover bg-white border border-slate-200 shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <Link to={`/product/${item.productId}`} className="text-sm font-bold text-slate-900 hover:text-blue-700 truncate block">
                            {item.name}
                          </Link>
                          <div className="text-xs text-slate-500">
                            {item.variantLabel || item.packSize} • {formatINR(item.unitPricePaise)}
                            {item.mrpPaise && item.mrpPaise > item.unitPricePaise && (
                              <span className="line-through ml-1.5 text-slate-400">{formatINR(item.mrpPaise)}</span>
                            )}
                          </div>
                          {!item.inStock && (
                            <span className="text-[11px] font-bold text-rose-600">
                              {isHindi ? `केवल ${item.availableStock} स्टॉक में उपलब्ध` : `Only ${item.availableStock} left in stock`}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center bg-blue-600 text-white rounded-xl overflow-hidden">
                          <button type="button" onClick={() => updateQty(item.productId, item.quantity - 1)} className="px-2.5 py-1.5 hover:bg-blue-700">
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="px-2.5 text-xs font-extrabold">{item.quantity}</span>
                          <button type="button" onClick={() => updateQty(item.productId, item.quantity + 1)} className="px-2.5 py-1.5 hover:bg-blue-700">
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="w-20 text-right font-extrabold text-sm text-slate-900">
                          {formatINR(item.lineTotalPaise)}
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              )
            )}
          </div>

          <div className="lg:col-span-4 space-y-4">
            <Card className="p-5 space-y-4 sticky top-24">
              <h3 className="text-base font-extrabold text-slate-900">
                {isHindi ? 'बिल विवरण' : 'Price Summary'}
              </h3>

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
                      {eligiblePromos.coupons.slice(0, 6).map((c: { _id: string; code: string; discountType: string; discountValue: number; minOrderPaise: number }) => (
                        <button
                          key={c._id}
                          type="button"
                          onClick={() => void applyCouponCode(c.code)}
                          className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[10px] font-black text-blue-800"
                          title={`Min order ₹${Math.round((c.minOrderPaise || 0) / 100)}`}
                        >
                          {c.code} • {c.discountType === 'flat' ? formatINR(c.discountValue) : `${(c.discountValue / 100).toFixed(0)}%`}
                        </button>
                      ))}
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
                    <Button size="sm" variant="outline" onClick={() => void applyLoyaltyPoints(Number(loyaltyInput) || 0)}>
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

              <div className="space-y-2 text-xs border-t border-slate-100 pt-3">
                <div className="flex justify-between">
                  <span className="text-slate-600">{t('customer:cart.subtotal')}</span>
                  <span className="font-bold">{formatINR(cart?.subtotalPaise)}</span>
                </div>
                {(cart?.productDiscountPaise || 0) > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>{isHindi ? 'उत्पाद बचत (MRP से)' : 'Product Discount'}</span>
                    <span className="font-bold">-{formatINR(cart.productDiscountPaise)}</span>
                  </div>
                )}
                {(cart?.flashSaleDiscountPaise || 0) > 0 && (
                  <div className="flex justify-between text-amber-700">
                    <span>{isHindi ? 'फ़्लैश सेल बचत' : 'Flash Sale Savings'}</span>
                    <span className="font-bold">-{formatINR(cart.flashSaleDiscountPaise)}</span>
                  </div>
                )}
                {(cart?.appliedDiscountRules || []).map((r: { ruleId: string; code: string; name: string; nameHi?: string; discountPaise: number }) => (
                  <div key={r.ruleId} className="flex justify-between text-emerald-700">
                    <span>{isHindi && r.nameHi ? r.nameHi : r.name} ({r.code})</span>
                    <span className="font-bold">-{formatINR(r.discountPaise)}</span>
                  </div>
                ))}
                {(cart?.couponDiscountPaise || 0) > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>{isHindi ? 'कूपन छूट' : 'Coupon Discount'}</span>
                    <span className="font-bold">-{formatINR(cart.couponDiscountPaise)}</span>
                  </div>
                )}
                {(cart?.loyaltyDiscountPaise || 0) > 0 && (
                  <div className="flex justify-between text-blue-700">
                    <span>{isHindi ? `लॉयल्टी पॉइंट्स (${cart.loyaltyPointsRedeemed} pts)` : `Loyalty Points (${cart.loyaltyPointsRedeemed} pts)`}</span>
                    <span className="font-bold">-{formatINR(cart.loyaltyDiscountPaise)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-600">{isHindi ? 'डिलीवरी शुल्क' : 'Delivery Charges'}</span>
                  <span className="font-bold">{cart?.deliveryFeePaise ? formatINR(cart.deliveryFeePaise) : (isHindi ? 'मुफ़्त' : 'FREE')}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">{isHindi ? 'अनुमानित कर (GST)' : 'Applicable Taxes (GST)'}</span>
                  <span className="font-bold">{formatINR(cart?.taxPaise || 0)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-2.5 text-base font-black text-slate-900">
                  <span>{isHindi ? 'कुल देय राशि' : 'Final Payable'}</span>
                  <span>{formatINR(cart?.grandTotalPaise || cart?.subtotalPaise || 0)}</span>
                </div>
              </div>

              <Button
                className="w-full"
                size="lg"
                disabled={Boolean(cart?.hasUnavailableItems)}
                onClick={() => navigate('/checkout')}
              >
                {t('customer:cart.proceedCheckout')}
              </Button>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
