import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, MapPin, ShieldCheck, Star, Truck } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR, getProductArt } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeCatalogText, localizeField, translateUnit } from '../../i18n/helpers';
import { CURRENT_PORTAL } from '../../utils/portal';

export function ProductDetailPage() {
  const { t, isHindi, language } = useLanguage();
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode } = useAppStore();
  const [selectedImage, setSelectedImage] = useState(0);
  const [qty, setQty] = useState(1);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [msg, setMsg] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['product-detail', id, pincode],
    queryFn: async () => (await api.get(`/products/${id}?pincode=${pincode}`)).data.data,
  });

  if (isLoading)
    return <div className="max-w-6xl mx-auto p-6">{t('common:states.loading')}</div>;
  if (!data?.product)
    return (
      <div className="max-w-6xl mx-auto p-6">
        {isHindi ? 'उत्पाद नहीं मिला।' : 'Product not found.'}
      </div>
    );

  const { product, variants = [], slabs, seller, reviews, deliveryAvailability, relatedProducts = [] } = data;
  const gallery = product.images?.length ? product.images : [getProductArt(product.name, product.categoryId?.name)];
  const img = gallery[selectedImage] || gallery[0];
  const mode = CURRENT_PORTAL !== 'customer' && product.sellerType === 'wholesaler' ? 'b2b' : 'b2c';
  const isDeliveryAvailable = deliveryAvailability ? Boolean(deliveryAvailability.isAvailable) : true;

  const handleAdd = async () => {
    if (!user) return navigate('/login');
    if (!isDeliveryAvailable) {
      setMsg(t('customer:productDetail.notServiceablePincode', { pincode }));
      return;
    }
    try {
      await api.post('/carts/items', { mode, productId: product._id, quantity: Math.max(qty, product.moq || 1), pincode });
      await qc.invalidateQueries({ queryKey: ['cart'] });
      setMsg(t('customer:marketplace.addedToCart'));
    } catch (err) {
      setMsg(getApiError(err));
    }
  };

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return navigate('/login');
    await api.post('/reviews', { targetType: 'product', targetId: product._id, rating, comment });
    setComment('');
    await qc.invalidateQueries({ queryKey: ['product-detail', id] });
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-10">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        <Card className="p-6 space-y-3 rh-hero-light-fade">
          <div className="flex items-center justify-center">
            <img src={img} alt={product.name} className="w-full max-w-sm rounded-2xl object-cover shadow-sm aspect-square" />
          </div>
          {gallery.length > 1 && (
            <div className="flex gap-2 justify-center flex-wrap">
              {gallery.map((gUrl: string, idx: number) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSelectedImage(idx)}
                  className={`w-14 h-14 rounded-xl overflow-hidden border-2 transition ${
                    selectedImage === idx ? 'border-blue-600' : 'border-slate-200'
                  }`}
                >
                  <img src={gUrl} alt={`${product.name} ${idx + 1}`} className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </Card>

        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Badge tone="green">
              {localizeField(product.categoryId?.name, product.categoryId?.nameI18n, language) ||
                (isHindi ? 'किराना' : 'Grocery')}
            </Badge>
            <Badge tone="slate">
              {t('customer:productDetail.sku')}: {product.sku}
            </Badge>
            {product.discountPct > 0 && (
              <Badge tone="amber">{t('customer:marketplace.off', { pct: product.discountPct })}</Badge>
            )}
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">
            {localizeField(product.name, product.nameI18n, language)}
          </h1>
          <p className="text-sm text-slate-500">
            {t('customer:marketplace.brand')}: <strong className="text-slate-800">{product.brand}</strong> •{' '}
            {t('customer:productDetail.packSize')}: <strong>{product.packSize}</strong> •{' '}
            {t('customer:productDetail.gst', { pct: (product.gstBps / 100).toFixed(1) })}
          </p>

          <div className="p-4 rounded-2xl rh-hero-light-fade border border-blue-100/80 flex items-baseline gap-3">
            <span className="text-3xl font-black text-slate-900">
              {formatINR(mode === 'b2b' ? product.wholesalePricePaise : product.sellingPricePaise)}
            </span>
            {product.mrpPaise > product.sellingPricePaise && (
              <span className="text-sm text-slate-400 line-through">
                {t('customer:marketplace.mrp')} {formatINR(product.mrpPaise)}
              </span>
            )}
            <span className="ml-auto text-xs font-bold text-blue-700">
              {product.availableStock > 0
                ? isHindi
                  ? `${product.availableStock} स्टॉक में`
                  : `${product.availableStock} in stock`
                : t('common:status.out_of_stock')}
            </span>
          </div>

          {variants.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-600">
                {isHindi ? 'अन्य पैक / वेरिएंट चुनें:' : 'Available Pack Variants:'}
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold">
                  {product.packSize} • {formatINR(product.sellingPricePaise)}
                </span>
                {variants.map((v: { _id: string; packSize: string; sellingPricePaise: number }) => (
                  <button
                    key={v._id}
                    type="button"
                    onClick={() => {
                      setSelectedImage(0);
                      navigate(`/product/${v._id}`);
                    }}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 hover:border-blue-400 bg-white text-xs font-bold text-slate-700"
                  >
                    {v.packSize} • {formatINR(v.sellingPricePaise)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {mode === 'b2b' && slabs && slabs.length > 0 && (
            <Card className="p-4">
              <h3 className="text-xs font-extrabold uppercase text-slate-500 mb-2">
                {t('customer:productDetail.bulkSlabs')}
              </h3>
              <div className="grid grid-cols-3 gap-2">
                {slabs.map((s: { _id: string; minQty: number; maxQty?: number; pricePaise: number }) => (
                  <div key={s._id} className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-center">
                    <div className="text-xs font-bold text-slate-700">
                      {s.minQty}{s.maxQty ? `–${s.maxQty}` : '+'} {translateUnit(product.unit, t)}
                    </div>
                    <div className="text-sm font-black text-blue-700 mt-0.5">{formatINR(s.pricePaise)}</div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Delivery Pincode Availability Status */}
          <div
            className={`p-3.5 rounded-2xl border text-xs flex items-center gap-2.5 ${
              isDeliveryAvailable
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {isDeliveryAvailable ? (
              <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <div className="font-bold">
              {isDeliveryAvailable
                ? `${t('customer:productDetail.availableInPincode', { pincode })}${
                    seller?.dispatchTimeHours
                      ? ` • ${t('customer:productDetail.dispatchTime', { hrs: seller.dispatchTimeHours })}`
                      : seller?.estimatedDeliveryMins
                        ? ` • ${t('customer:home.deliveryMins', { mins: seller.estimatedDeliveryMins })}`
                        : ''
                  }`
                : t('customer:productDetail.notServiceablePincode', { pincode })}
            </div>
          </div>

          <p className="text-sm text-slate-600 leading-relaxed">
            {localizeField(product.description, product.descriptionI18n, language)}
          </p>

          <div className="flex items-center gap-3 pt-2">
            <input
              type="number"
              min={product.moq || 1}
              max={product.availableStock || 100}
              value={qty}
              onChange={(e) => setQty(Math.max(1, Number(e.target.value)))}
              className="w-24 px-3 py-2.5 border border-slate-300 rounded-xl font-bold text-center"
            />
            <Button
              size="lg"
              className="flex-1"
              onClick={handleAdd}
              disabled={product.availableStock <= 0 || !isDeliveryAvailable}
            >
              {!isDeliveryAvailable
                ? isHindi
                  ? `पिनकोड ${pincode} में अनुपलब्ध`
                  : `Unavailable in ${pincode}`
                : t('customer:productDetail.addToCart')}
            </Button>
          </div>
          {msg && <p className="text-xs font-bold text-blue-700">{msg}</p>}

          {seller && (
            <Card className="p-4 text-xs text-slate-600 space-y-1.5">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-blue-600" /> {t('customer:marketplace.soldBy')}:{' '}
                {seller.name || seller.companyName}
              </div>
              <div className="flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-blue-600" />
                {mode === 'b2b'
                  ? t('customer:productDetail.dispatchTime', { hrs: seller.dispatchTimeHours || 24 })
                  : t('customer:home.deliveryMins', { mins: seller.estimatedDeliveryMins || 20 })}
              </div>
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-blue-600" /> {localizeCatalogText(product.returnPolicy, language)}
              </div>
            </Card>
          )}
        </div>
      </div>

      {relatedProducts.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-base font-extrabold text-slate-900">
            {t('customer:productDetail.relatedProducts')} ({pincode})
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {relatedProducts.map((rp: { _id: string; name: string; nameI18n?: { en?: string; hi?: string }; packSize: string; sellingPricePaise: number; wholesalePricePaise?: number; images?: string[] }) => (
              <Card
                key={rp._id}
                className="p-3 cursor-pointer hover:border-blue-300 transition"
                onClick={() => navigate(`/product/${rp._id}`)}
              >
                <div className="text-xs font-bold text-slate-900 truncate">
                  {localizeField(rp.name, rp.nameI18n, language)}
                </div>
                <div className="text-[11px] text-slate-500">{rp.packSize}</div>
                <div className="text-sm font-black text-blue-700 mt-1">
                  {formatINR(mode === 'b2b' ? (rp.wholesalePricePaise ?? rp.sellingPricePaise) : rp.sellingPricePaise)}
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Reviews */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="p-5 space-y-3">
          <h3 className="text-base font-extrabold text-slate-900">
            {isHindi ? `ग्राहक समीक्षाएँ (${reviews?.length || 0})` : `Customer Reviews (${reviews?.length || 0})`}
          </h3>
          {(reviews || []).map((r: { _id: string; rating: number; comment: string; authorId?: { fullName: string }; createdAt: string }) => (
            <div key={r._id} className="border-b border-slate-100 pb-3 last:border-0">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-800">{r.authorId?.fullName || (isHindi ? 'सत्यापित ग्राहक' : 'Verified User')}</span>
                <span className="flex items-center gap-1 text-amber-600 font-bold">
                  <Star className="w-3 h-3 fill-amber-500" /> {r.rating}/5
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-1">{r.comment}</p>
              <p className="text-[10px] text-slate-400 mt-0.5">{formatDateIST(r.createdAt)}</p>
            </div>
          ))}
        </Card>

        <Card className="p-5">
          <h3 className="text-base font-extrabold text-slate-900 mb-3">
            {isHindi ? 'समीक्षा लिखें' : 'Write a Review'}
          </h3>
          <form onSubmit={submitReview} className="space-y-3">
            <select
              value={rating}
              onChange={(e) => setRating(Number(e.target.value))}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
            >
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n} {isHindi ? 'स्टार' : 'Stars'}
                </option>
              ))}
            </select>
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={3}
              required
              placeholder={isHindi ? 'उत्पाद की गुणवत्ता व डिलीवरी अनुभव साझा करें...' : 'Share product quality & delivery experience...'}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
            />
            <Button type="submit">{isHindi ? 'समीक्षा सबमिट करें' : 'Submit Review'}</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
