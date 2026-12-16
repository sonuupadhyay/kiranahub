import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, MapPin, ShieldCheck, Star, Truck } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR, getProductArt } from '../../utils/format';

export function ProductDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode } = useAppStore();
  const [qty, setQty] = useState(1);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [msg, setMsg] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['product-detail', id, pincode],
    queryFn: async () => (await api.get(`/products/${id}?pincode=${pincode}`)).data.data,
  });

  if (isLoading) return <div className="max-w-6xl mx-auto p-6">Loading product details...</div>;
  if (!data?.product) return <div className="max-w-6xl mx-auto p-6">Product not found.</div>;

  const { product, slabs, seller, reviews, deliveryAvailability, relatedProducts = [] } = data;
  const img = product.images?.[0] || getProductArt(product.name, product.categoryId?.name);
  const mode = product.sellerType === 'wholesaler' ? 'b2b' : 'b2c';
  const isDeliveryAvailable = deliveryAvailability ? Boolean(deliveryAvailability.isAvailable) : true;

  const handleAdd = async () => {
    if (!user) return navigate('/login');
    if (!isDeliveryAvailable) {
      setMsg('Sorry! This product is currently unavailable for delivery to your pincode.');
      return;
    }
    try {
      await api.post('/carts/items', { mode, productId: product._id, quantity: Math.max(qty, product.moq || 1), pincode });
      await qc.invalidateQueries({ queryKey: ['cart'] });
      setMsg('Added to cart!');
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
        <Card className="p-6 flex items-center justify-center rh-hero-light-fade">
          <img src={img} alt={product.name} className="w-full max-w-sm rounded-2xl object-cover shadow-sm" />
        </Card>

        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Badge tone="green">{product.categoryId?.name || 'Grocery'}</Badge>
            <Badge tone="slate">SKU: {product.sku}</Badge>
            {product.discountPct > 0 && <Badge tone="amber">{product.discountPct}% OFF</Badge>}
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">{product.name}</h1>
          <p className="text-sm text-slate-500">
            Brand: <strong className="text-slate-800">{product.brand}</strong> • Pack: <strong>{product.packSize}</strong> • GST: {(product.gstBps / 100).toFixed(1)}%
          </p>

          <div className="p-4 rounded-2xl rh-hero-light-fade border border-blue-100/80 flex items-baseline gap-3">
            <span className="text-3xl font-black text-slate-900">
              {formatINR(mode === 'b2b' ? product.wholesalePricePaise : product.sellingPricePaise)}
            </span>
            {product.mrpPaise > product.sellingPricePaise && (
              <span className="text-sm text-slate-400 line-through">MRP {formatINR(product.mrpPaise)}</span>
            )}
            <span className="ml-auto text-xs font-bold text-blue-700">
              {product.availableStock > 0 ? `${product.availableStock} in stock` : 'Out of stock'}
            </span>
          </div>

          {slabs && slabs.length > 0 && (
            <Card className="p-4">
              <h3 className="text-xs font-extrabold uppercase text-slate-500 mb-2">Quantity-Based Wholesale Slabs</h3>
              <div className="grid grid-cols-3 gap-2">
                {slabs.map((s: { _id: string; minQty: number; maxQty?: number; pricePaise: number }) => (
                  <div key={s._id} className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-center">
                    <div className="text-xs font-bold text-slate-700">
                      {s.minQty}{s.maxQty ? `–${s.maxQty}` : '+'} {product.unit}s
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
                ? `Delivery available to pincode ${pincode}${
                    seller?.dispatchTimeHours
                      ? ` • Estimated dispatch ${seller.dispatchTimeHours}h`
                      : seller?.estimatedDeliveryMins
                      ? ` • Estimated delivery ${seller.estimatedDeliveryMins} mins`
                      : ''
                  }`
                : 'Sorry! This product is currently unavailable for delivery to your pincode.'}
            </div>
          </div>

          <p className="text-sm text-slate-600 leading-relaxed">{product.description}</p>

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
                ? `Unavailable in ${pincode}`
                : `Add to ${mode === 'b2b' ? 'Bulk' : 'Grocery'} Cart`}
            </Button>
          </div>
          {msg && <p className="text-xs font-bold text-blue-700">{msg}</p>}

          {seller && (
            <Card className="p-4 text-xs text-slate-600 space-y-1.5">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-blue-600" /> Sold by: {seller.name || seller.companyName}
              </div>
              <div className="flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-blue-600" />
                {mode === 'b2b' ? `Dispatch in ${seller.dispatchTimeHours || 24} hours` : `Estimated delivery ${seller.estimatedDeliveryMins || 20} mins`}
              </div>
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-blue-600" /> {product.returnPolicy}
              </div>
            </Card>
          )}
        </div>
      </div>

      {relatedProducts.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-base font-extrabold text-slate-900">
            Related Products Deliverable to {pincode}
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {relatedProducts.map((rp: { _id: string; name: string; packSize: string; sellingPricePaise: number; wholesalePricePaise?: number; images?: string[] }) => (
              <Card
                key={rp._id}
                className="p-3 cursor-pointer hover:border-blue-300 transition"
                onClick={() => navigate(`/product/${rp._id}`)}
              >
                <div className="text-xs font-bold text-slate-900 truncate">{rp.name}</div>
                <div className="text-[11px] text-slate-500">{rp.packSize}</div>
                <div className="text-sm font-black text-blue-700 mt-1">
                  {formatINR(rp.wholesalePricePaise ?? rp.sellingPricePaise)}
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Reviews */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="p-5 space-y-3">
          <h3 className="text-base font-extrabold text-slate-900">Customer Reviews ({reviews?.length || 0})</h3>
          {(reviews || []).map((r: { _id: string; rating: number; comment: string; authorId?: { fullName: string }; createdAt: string }) => (
            <div key={r._id} className="border-b border-slate-100 pb-3 last:border-0">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-800">{r.authorId?.fullName || 'Verified User'}</span>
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
          <h3 className="text-base font-extrabold text-slate-900 mb-3">Write a Review</h3>
          <form onSubmit={submitReview} className="space-y-3">
            <select
              value={rating}
              onChange={(e) => setRating(Number(e.target.value))}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
            >
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>{n} Stars</option>
              ))}
            </select>
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={3}
              required
              placeholder="Share product quality & delivery experience..."
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
            />
            <Button type="submit">Submit Review</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
