import React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, MapPin, Phone, Star } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { ProductCard, ProductItem } from '../../components/ProductCard';
import { Badge, Card } from '../../components/ui/Primitives';
import { formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';

export function ShopDetailPage() {
  const { isHindi } = useLanguage();
  const { slug } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAppStore();

  const { data, isLoading } = useQuery({
    queryKey: ['shop-detail', slug],
    queryFn: async () => (await api.get(`/shops/${slug}`)).data.data,
  });

  const { data: cartData } = useQuery({
    queryKey: ['cart', 'b2c', Boolean(user)],
    queryFn: async () => (await api.get('/carts?mode=b2c')).data.data,
    enabled: Boolean(user),
  });

  const cartQtyMap = new Map<string, number>(
    (cartData?.items || []).map((i: { productId: { _id?: string } | string; quantity: number }) => [
      typeof i.productId === 'object' ? String(i.productId._id) : String(i.productId),
      i.quantity,
    ])
  );

  const handleAdd = async (productId: string, quantity: number) => {
    if (!user) return navigate('/login');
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

  if (isLoading)
    return (
      <div className="max-w-7xl mx-auto p-6">
        {isHindi ? 'स्टोर पृष्ठ लोड हो रहा है...' : 'Loading shop storefront...'}
      </div>
    );
  if (!data?.shop)
    return (
      <div className="max-w-7xl mx-auto p-6">
        {isHindi ? 'स्टोर नहीं मिला।' : 'Shop not found.'}
      </div>
    );

  const { shop, products } = data;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <Card className="p-6 rh-hero-light-fade border-blue-100/80">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <Badge tone={shop.isOpen ? 'green' : 'red'}>
                {shop.isOpen ? (isHindi ? 'अभी खुला है' : 'OPEN NOW') : isHindi ? 'बंद है' : 'CLOSED'}
              </Badge>
              {shop.creditEnabled && (
                <Badge tone="blue">{isHindi ? 'डिजिटल खाता उपलब्ध' : 'Digital Khata Supported'}</Badge>
              )}
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">{shop.name}</h1>
            <p className="text-sm text-slate-600 mt-1">{shop.description}</p>
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 mt-3">
              <span className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5 text-blue-600" /> {shop.address}</span>
              <span className="flex items-center gap-1"><Phone className="w-3.5 h-3.5 text-blue-600" /> {shop.mobile}</span>
              <span className="flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-blue-600" />{' '}
                {isHindi ? `${shop.estimatedDeliveryMins} मिनट डिलीवरी` : `${shop.estimatedDeliveryMins} mins ETA`}
              </span>
            </div>
          </div>
          <div className="text-right">
            <div className="inline-flex items-center gap-1 bg-blue-600 text-white px-3 py-1 rounded-xl font-bold text-sm">
              <Star className="w-4 h-4 fill-white" /> {shop.ratingAvg?.toFixed(1)} ({shop.ratingCount})
            </div>
            <p className="text-xs text-slate-500 mt-2">
              {isHindi ? 'न्यूनतम ऑर्डर:' : 'Min Order:'} <strong>{formatINR(shop.minOrderPaise)}</strong> •{' '}
              {isHindi ? 'मुफ़्त डिलीवरी' : 'Free Delivery'} {formatINR(shop.freeDeliveryAbovePaise)}+
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              {isHindi ? 'सेवा पिनकोड:' : 'Serves Pincodes:'} {shop.serviceablePincodes?.join(', ')}
            </p>
          </div>
        </div>
      </Card>

      <div>
        <h2 className="text-lg font-extrabold text-slate-900 mb-4">
          {isHindi ? `स्टोर इन्वेंटरी (${products.length} उत्पाद)` : `Store Inventory (${products.length} items)`}
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {products.map((p: ProductItem) => (
            <ProductCard
              key={p._id}
              product={p}
              cartQty={cartQtyMap.get(p._id) || 0}
              onAdd={handleAdd}
              onUpdateQty={handleUpdateQty}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
