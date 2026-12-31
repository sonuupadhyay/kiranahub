import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Barcode,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Heart,
  MapPin,
  Minus,
  Package,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Star,
  Truck,
  X,
  ZoomIn,
} from 'lucide-react';
import { api, API_BASE_URL, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { ProductCard, ProductItem, ProductVariantSummary } from '../../components/ProductCard';
import { formatDateIST, formatINR, getProductArt, getProductFallbackSvg } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeCatalogText, localizeField, translateUnit } from '../../i18n/helpers';
import { CURRENT_PORTAL } from '../../utils/portal';

function resolveMediaUrl(url?: string): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('/images/')) {
    return url;
  }
  return url.startsWith('/api/') ? `${API_BASE_URL.replace(/\/api$/, '')}${url}` : `${API_BASE_URL}${url}`;
}

export function ProductDetailPage() {
  const { t, isHindi, language } = useLanguage();
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode, guestCart, addToGuestCart, updateGuestCartQty } = useAppStore();

  const urlVariantId = searchParams.get('variantId') || '';
  const [selectedVariantId, setSelectedVariantId] = useState(urlVariantId);
  const [selectedImage, setSelectedImage] = useState(0);
  const [zoomActive, setZoomActive] = useState(false);
  const [zoomOrigin, setZoomOrigin] = useState({ x: 50, y: 50 });
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [qty, setQty] = useState(1);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSelectedVariantId(urlVariantId);
    setSelectedImage(0);
  }, [id, urlVariantId]);

  const { data, isLoading } = useQuery({
    queryKey: ['product-detail', id, pincode],
    queryFn: async () => (await api.get(`/products/${id}?pincode=${pincode}`)).data.data,
  });

  const { data: wishlist = [] } = useQuery({
    queryKey: ['wishlist', Boolean(user)],
    queryFn: async () => (await api.get('/users/wishlist')).data.data || [],
    enabled: Boolean(user),
    staleTime: 60_000,
  });

  const { data: cartData } = useQuery({
    queryKey: ['cart', 'b2c', Boolean(user), pincode],
    queryFn: async () => (await api.get(`/carts?mode=b2c&pincode=${pincode}`)).data.data,
    enabled: Boolean(user),
  });

  const wishlistSet = useMemo(() => {
    const ids = new Set<string>((user?.wishlistProductIds || []).map(String));
    for (const w of wishlist as Array<{ _id?: string }>) {
      if (w?._id) ids.add(String(w._id));
    }
    return ids;
  }, [user?.wishlistProductIds, wishlist]);

  const product = data?.product;
  const embeddedVariants: ProductVariantSummary[] = data?.productVariants || product?.variants || [];
  const otherRetailerOffers: Array<{
    productId: string;
    sellerId: string;
    sellerName: string;
    sellerSlug?: string;
    estimatedDeliveryMins?: number;
    mrpPaise: number;
    sellingPricePaise: number;
    discountPct: number;
    packSize: string;
    unit?: string;
    availableStock: number;
    isCurrent?: boolean;
  }> = data?.otherRetailerOffers || [];
  const siblingVariants: Array<{ _id: string; name: string; packSize: string; unit?: string; sellingPricePaise: number; wholesalePricePaise?: number; mrpPaise: number; images?: string[] }> =
    data?.variants || [];

  // Default to first active variant when product defines embedded variants
  useEffect(() => {
    if (embeddedVariants.length > 0 && !selectedVariantId) {
      setSelectedVariantId(embeddedVariants[0].variantId);
    }
  }, [embeddedVariants, selectedVariantId]);

  const activeVariant = embeddedVariants.find((v) => v.variantId === selectedVariantId);

  const gallery = useMemo(() => {
    if (!product) return [];
    const urls = [
      ...(activeVariant?.imageUrl ? [activeVariant.imageUrl] : []),
      ...(product.images || []),
    ]
      .filter(Boolean)
      .map(resolveMediaUrl);
    const dedup = Array.from(new Set(urls));
    return dedup.length > 0 ? dedup : [getProductArt(product.name, product.categoryId?.name)];
  }, [product, activeVariant?.imageUrl]);

  useEffect(() => {
    if (selectedImage >= gallery.length) setSelectedImage(0);
  }, [gallery.length, selectedImage]);

  const cartQtyByVariant = useMemo(() => {
    const map = new Map<string, number>();
    if (user) {
      for (const i of cartData?.items || []) {
        const pid = typeof i.productId === 'object' ? String(i.productId._id) : String(i.productId);
        const vKey = i.variantId ? String(i.variantId) : '';
        map.set(`${pid}:${vKey}`, i.quantity);
      }
    } else {
      for (const g of guestCart) {
        map.set(`${g.productId}:${g.variantId || ''}`, g.quantity);
      }
    }
    return map;
  }, [user, cartData?.items, guestCart]);

  if (isLoading) {
    return (
      <div className="max-w-6xl mx-auto p-6 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          <div className="h-96 rounded-3xl bg-slate-100 animate-pulse" />
          <div className="h-96 rounded-3xl bg-slate-100 animate-pulse" />
        </div>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="max-w-6xl mx-auto p-6">
        <Card className="p-8 text-center">
          <p className="font-bold text-slate-800">{isHindi ? 'उत्पाद नहीं मिला।' : 'Product not found.'}</p>
          <Button className="mt-4" onClick={() => navigate('/marketplace')}>
            {isHindi ? 'कैटलॉग पर लौटें' : 'Back to Catalogue'}
          </Button>
        </Card>
      </div>
    );
  }

  const { slabs, seller, reviews, deliveryAvailability, relatedProducts = [] } = data;
  const img = gallery[selectedImage] || gallery[0];
  const mode = CURRENT_PORTAL !== 'customer' && product.sellerType === 'wholesaler' ? 'b2b' : 'b2c';
  const isDeliveryAvailable = deliveryAvailability ? Boolean(deliveryAvailability.isAvailable) : true;

  const displaySellingPaise = activeVariant
    ? mode === 'b2b'
      ? activeVariant.wholesalePricePaise ?? activeVariant.sellingPricePaise ?? product.sellingPricePaise
      : activeVariant.sellingPricePaise ?? activeVariant.wholesalePricePaise ?? product.sellingPricePaise
    : mode === 'b2b'
      ? product.wholesalePricePaise ?? product.sellingPricePaise
      : product.sellingPricePaise;
  const displayMrpPaise = activeVariant?.mrpPaise || product.mrpPaise;
  const savingsPaise = Math.max(0, displayMrpPaise - displaySellingPaise);
  const discountPct = displayMrpPaise > displaySellingPaise ? Math.round((savingsPaise * 100) / displayMrpPaise) : 0;
  const displaySku = activeVariant?.sku || product.sku;
  const displayBarcode = activeVariant?.barcode || product.barcode;
  const displayPackSize = activeVariant?.packSize || product.packSize;
  const displayUnit = activeVariant?.unit || product.unit;
  const availableStock = activeVariant
    ? Math.min(product.availableStock ?? activeVariant.stockQty ?? 0, activeVariant.stockQty ?? product.availableStock ?? 0)
    : product.availableStock ?? 0;
  const minQty = product.moq || 1;
  const isWishlisted = wishlistSet.has(String(product._id));

  const performAddToCart = async (targetQty: number): Promise<boolean> => {
    setErrMsg('');
    setMsg('');
    if (!isDeliveryAvailable) {
      setErrMsg(t('customer:productDetail.notServiceablePincode', { pincode }));
      return false;
    }
    if (availableStock < targetQty) {
      setErrMsg(isHindi ? 'चयनित मात्रा उपलब्ध स्टॉक से अधिक है।' : 'Requested quantity exceeds available stock.');
      return false;
    }
    if (!user) {
      addToGuestCart({
        productId: product._id,
        variantId: activeVariant?.variantId,
        variantLabel: activeVariant?.label || activeVariant?.packSize,
        name: product.name,
        nameHi: product.nameI18n?.hi,
        brand: product.brand,
        packSize: displayPackSize,
        unit: displayUnit,
        image: img,
        sellerId: String(product.sellerId),
        sellerName: seller?.name || seller?.companyName,
        sellingPricePaise: displaySellingPaise,
        mrpPaise: displayMrpPaise,
        quantity: targetQty,
      });
      setMsg(t('customer:marketplace.addedToCart'));
      return true;
    }
    setBusy(true);
    try {
      await api.post('/carts/items', {
        mode,
        productId: product._id,
        quantity: targetQty,
        pincode,
        ...(activeVariant?.variantId ? { variantId: activeVariant.variantId } : {}),
      });
      await qc.invalidateQueries({ queryKey: ['cart'] });
      setMsg(t('customer:marketplace.addedToCart'));
      return true;
    } catch (err) {
      setErrMsg(getApiError(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleAdd = async () => {
    await performAddToCart(Math.max(qty, minQty));
  };

  const handleBuyNow = async () => {
    const ok = await performAddToCart(Math.max(qty, minQty));
    if (!ok) return;
    if (!user) {
      navigate('/login');
      return;
    }
    navigate(mode === 'b2b' ? '/b2b' : '/checkout');
  };

  const handleToggleWishlist = async () => {
    if (!user) return navigate('/login');
    try {
      const res = await api.post(`/users/wishlist/${product._id}`);
      await Promise.all([qc.invalidateQueries({ queryKey: ['me'] }), qc.invalidateQueries({ queryKey: ['wishlist'] })]);
      setMsg(res.data?.data?.wishlisted ? t('customer:marketplace.wishlistAdded') : t('customer:marketplace.wishlistRemoved'));
    } catch (err) {
      setErrMsg(getApiError(err));
    }
  };

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return navigate('/login');
    await api.post('/reviews', { targetType: 'product', targetId: product._id, rating, comment });
    setComment('');
    await qc.invalidateQueries({ queryKey: ['product-detail', id] });
  };

  const handleGalleryMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
    setZoomOrigin({ x, y });
  };

  const specRows: Array<{ label: string; value: string }> = [
    { label: t('customer:productDetail.sku'), value: displaySku || '—' },
    ...(displayBarcode ? [{ label: isHindi ? 'बारकोड' : 'Barcode', value: displayBarcode }] : []),
    { label: t('customer:marketplace.brand'), value: product.brand },
    ...(product.modelNumber ? [{ label: isHindi ? 'मॉडल नंबर' : 'Model Number', value: product.modelNumber }] : []),
    { label: t('customer:productDetail.packSize'), value: `${displayPackSize} (${translateUnit(displayUnit, t)})` },
    ...(product.packagingType ? [{ label: isHindi ? 'पैकेजिंग' : 'Packaging', value: product.packagingType }] : []),
    ...(product.hsnCode ? [{ label: 'HSN Code', value: product.hsnCode }] : []),
    ...(product.shelfLife ? [{ label: isHindi ? 'शेल्फ लाइफ' : 'Shelf Life', value: product.shelfLife }] : []),
    ...(product.bestBeforeText ? [{ label: isHindi ? 'बेस्ट बिफोर' : 'Best Before', value: product.bestBeforeText }] : []),
    ...(product.manufacturerName || product.manufacturer
      ? [{ label: isHindi ? 'निर्माता' : 'Manufacturer', value: product.manufacturerName || product.manufacturer }]
      : []),
    ...(product.packerName ? [{ label: isHindi ? 'पैकर' : 'Packer', value: product.packerName }] : []),
    ...(product.importerName ? [{ label: isHindi ? 'आयातक' : 'Importer', value: product.importerName }] : []),
    ...(product.countryOfOrigin ? [{ label: isHindi ? 'मूल देश' : 'Country of Origin', value: product.countryOfOrigin }] : []),
    ...(product.fssaiLicenseNo ? [{ label: 'FSSAI Lic. No.', value: product.fssaiLicenseNo }] : []),
    ...(Array.isArray(product.certifications) && product.certifications.length > 0
      ? [{ label: isHindi ? 'प्रमाणन' : 'Certifications', value: product.certifications.join(', ') }]
      : []),
    ...(product.storageTemperature ? [{ label: isHindi ? 'भंडारण तापमान' : 'Storage Temp', value: product.storageTemperature }] : []),
    ...Object.entries(product.specifications || {}).map(([k, v]) => ({
      label: k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
      value: String(v),
    })),
    ...Object.entries(product.attributes || {}).map(([k, v]) => ({ label: k, value: String(v) })),
  ];

  const highlightBullets: string[] = [
    ...(Array.isArray(product.highlights) ? product.highlights : []),
    ...(Array.isArray(product.keyFeatures) ? product.keyFeatures : []),
  ].filter(Boolean);
  const ingredientList: Array<{ name: string; percentageOrQty?: string; description?: string; source?: string }> = Array.isArray(
    product.ingredients
  )
    ? product.ingredients.filter((ing: Record<string, any>) => ing?.name)
    : [];

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-10">
      {/* Breadcrumbs */}
      <nav className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 font-semibold">
        <Link to="/" className="hover:text-blue-600">{t('customer:productDetail.breadcrumbHome')}</Link>
        <span>/</span>
        <Link to="/marketplace" className="hover:text-blue-600">{t('customer:productDetail.breadcrumbCatalog')}</Link>
        {product.categoryId?.slug && (
          <>
            <span>/</span>
            <Link to={`/marketplace?categorySlug=${product.categoryId.slug}`} className="hover:text-blue-600">
              {localizeField(product.categoryId.name, product.categoryId.nameI18n, language)}
            </Link>
          </>
        )}
        {(product.subcategoryId?.name || product.subcategory) && (
          <>
            <span>/</span>
            <Link
              to={`/marketplace?${product.categoryId?.slug ? `categorySlug=${product.categoryId.slug}&` : ''}subcategory=${encodeURIComponent(
                product.subcategoryId?.slug || product.subcategory
              )}`}
              className="hover:text-blue-600"
            >
              {product.subcategoryId?.name || product.subcategory}
            </Link>
          </>
        )}
        <span>/</span>
        <span className="text-slate-900 font-bold truncate max-w-xs">{localizeField(product.name, product.nameI18n, language)}</span>
      </nav>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Interactive Gallery with Zoom & Thumbnails */}
        <Card className="lg:col-span-5 p-5 space-y-3 rh-hero-light-fade self-start">
          <div
            className="relative overflow-hidden rounded-2xl bg-white border border-slate-100 aspect-square flex items-center justify-center cursor-zoom-in group"
            onMouseEnter={() => setZoomActive(true)}
            onMouseLeave={() => setZoomActive(false)}
            onMouseMove={handleGalleryMouseMove}
            onClick={() => setLightboxOpen(true)}
          >
            <img
              src={img}
              onError={(e) => {
                e.currentTarget.src = getProductFallbackSvg(product.name, product.categoryId?.name);
              }}
              alt={localizeField(product.name, product.nameI18n, language)}
              style={{
                transformOrigin: `${zoomOrigin.x}% ${zoomOrigin.y}%`,
              }}
              className={`w-full h-full object-contain p-3 transition-transform duration-150 ${
                zoomActive ? 'scale-[1.8]' : 'scale-100'
              }`}
            />
            <span className="absolute bottom-3 right-3 px-2.5 py-1 rounded-lg bg-slate-900/75 text-white text-[10px] font-bold inline-flex items-center gap-1 pointer-events-none">
              <ZoomIn className="w-3.5 h-3.5" /> {isHindi ? 'ज़ूम करें' : 'Hover / Click Zoom'}
            </span>
            {gallery.length > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Previous image"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedImage((prev) => (prev - 1 + gallery.length) % gallery.length);
                  }}
                  className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-white/90 shadow border border-slate-200 text-slate-700 hover:bg-white"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Next image"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedImage((prev) => (prev + 1) % gallery.length);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-white/90 shadow border border-slate-200 text-slate-700 hover:bg-white"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </>
            )}
          </div>

          {gallery.length > 1 && (
            <div className="flex gap-2 justify-center flex-wrap">
              {gallery.map((gUrl, idx) => (
                <button
                  key={`${gUrl}-${idx}`}
                  type="button"
                  onClick={() => setSelectedImage(idx)}
                  className={`w-14 h-14 rounded-xl overflow-hidden border-2 transition bg-white ${
                    selectedImage === idx ? 'border-blue-600 shadow-sm' : 'border-slate-200 hover:border-blue-300'
                  }`}
                >
                  <img
                    src={gUrl}
                    onError={(e) => {
                      e.currentTarget.src = getProductFallbackSvg(product.name);
                    }}
                    alt={`${product.name} ${idx + 1}`}
                    className="w-full h-full object-contain p-0.5"
                  />
                </button>
              ))}
            </div>
          )}
        </Card>

        {/* Product Info, Variants, Pricing & Stock */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="green">
                {localizeField(product.categoryId?.name, product.categoryId?.nameI18n, language) ||
                  (isHindi ? 'किराना' : 'Grocery')}
              </Badge>
              {(product.subcategoryId?.name || product.subcategory) && (
                <Badge tone="blue">{product.subcategoryId?.name || product.subcategory}</Badge>
              )}
              <Badge tone="slate">
                {t('customer:productDetail.sku')}: {displaySku}
              </Badge>
              {displayBarcode && (
                <Badge tone="slate">
                  <Barcode className="w-3 h-3 inline mr-1" /> {displayBarcode}
                </Badge>
              )}
              {discountPct > 0 && <Badge tone="amber">{t('customer:marketplace.off', { pct: discountPct })}</Badge>}
            </div>

            <button
              type="button"
              onClick={handleToggleWishlist}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-colors ${
                isWishlisted
                  ? 'bg-rose-50 border-rose-300 text-rose-600'
                  : 'bg-white border-slate-200 text-slate-600 hover:border-rose-300 hover:text-rose-600'
              }`}
            >
              <Heart className={`w-4 h-4 ${isWishlisted ? 'fill-rose-500 text-rose-500' : ''}`} />
              {isWishlisted ? (isHindi ? 'विशलिस्ट में' : 'Wishlisted') : isHindi ? 'विशलिस्ट में जोड़ें' : 'Add to Wishlist'}
            </button>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">
            {localizeField(product.name, product.nameI18n, language)}
          </h1>

          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-500">
            <span>
              {t('customer:marketplace.brand')}:{' '}
              <Link to={`/marketplace?brand=${encodeURIComponent(product.brand)}`} className="font-bold text-blue-700 hover:underline">
                {product.brand}
              </Link>
            </span>
            <span>•</span>
            <span>
              {t('customer:productDetail.packSize')}: <strong className="text-slate-800">{displayPackSize}</strong> ({translateUnit(displayUnit, t)})
            </span>
            <span>•</span>
            <span>{t('customer:productDetail.gst', { pct: ((product.gstBps || 0) / 100).toFixed(1) })}</span>
            {product.ratingCount > 0 && (
              <>
                <span>•</span>
                <span className="inline-flex items-center gap-1 font-bold text-amber-600">
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                  {Number(product.ratingAvg || 4.5).toFixed(1)} ({product.ratingCount})
                </span>
              </>
            )}
          </div>

          {/* Pricing & Stock Card */}
          <div className="p-4 rounded-2xl rh-hero-light-fade border border-blue-100/80 flex flex-wrap items-center gap-4">
            <div>
              <div className="flex items-baseline gap-3">
                <span className="text-3xl font-black text-slate-900">{formatINR(displaySellingPaise)}</span>
                {displayMrpPaise > displaySellingPaise && (
                  <span className="text-sm text-slate-400 line-through">
                    {t('customer:marketplace.mrp')} {formatINR(displayMrpPaise)}
                  </span>
                )}
              </div>
              {savingsPaise > 0 && (
                <p className="text-xs font-extrabold text-emerald-700 mt-0.5">
                  {isHindi
                    ? `आपकी बचत: ${formatINR(savingsPaise)} (${discountPct}% छूट)`
                    : `You save ${formatINR(savingsPaise)} (${discountPct}% off MRP)`}
                </p>
              )}
              {product.unitPriceDisplay?.formattedLabel && (
                <p className="text-[11px] font-bold text-slate-600 mt-0.5">
                  {product.unitPriceDisplay.formattedLabel}
                </p>
              )}
            </div>

            <div className="ml-auto text-right">
              <span
                className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-extrabold ${
                  availableStock <= 0
                    ? 'bg-rose-100 text-rose-700'
                    : availableStock <= 5
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {availableStock <= 0
                  ? t('common:status.out_of_stock')
                  : availableStock <= 5
                    ? isHindi
                      ? `कम स्टॉक: केवल ${availableStock} शेष`
                      : `Low Stock: ${availableStock} left`
                    : isHindi
                      ? `स्टॉक में (${availableStock} उपलब्ध)`
                      : `In Stock (${availableStock} available)`}
              </span>
              <div className="text-[10px] text-slate-500 mt-1">
                {isHindi ? 'कर समावेशित कीमत' : 'Inclusive of applicable taxes'}
              </div>
            </div>
          </div>

          {/* Embedded Pack Variants (250 g, 500 g, 1 kg, 2 kg, 5 kg, 500 ml, 1 L, etc.) */}
          {embeddedVariants.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-700">
                {isHindi ? 'उपलब्ध पैक / वेरिएंट चुनें:' : 'Select Pack Size / Variant:'}
              </div>
              <div className="flex flex-wrap gap-2">
                {embeddedVariants.map((v) => {
                  const active = v.variantId === selectedVariantId;
                  const vPrice =
                    mode === 'b2b'
                      ? v.wholesalePricePaise ?? v.sellingPricePaise ?? displaySellingPaise
                      : v.sellingPricePaise ?? v.wholesalePricePaise ?? displaySellingPaise;
                  const vOut = (v.stockQty ?? 0) <= 0;
                  return (
                    <button
                      key={v.variantId}
                      type="button"
                      onClick={() => {
                        setSelectedVariantId(v.variantId);
                        setSelectedImage(0);
                        searchParams.set('variantId', v.variantId);
                        setSearchParams(searchParams, { replace: true });
                      }}
                      className={`px-3.5 py-2 rounded-xl border text-left transition-all ${
                        active
                          ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                          : vOut
                            ? 'bg-slate-50 text-slate-400 border-slate-200'
                            : 'bg-white text-slate-800 border-slate-200 hover:border-blue-400'
                      }`}
                    >
                      <div className="text-xs font-extrabold">{v.label || v.packSize}</div>
                      <div className={`text-[11px] font-bold ${active ? 'text-blue-100' : 'text-blue-700'}`}>
                        {formatINR(vPrice)} {vOut ? (isHindi ? '• समाप्त' : '• Out') : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Sibling Retailer SKUs */}
          {siblingVariants.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-600">
                {isHindi ? 'अन्य संबंधित पैक:' : 'More Pack Options:'}
              </div>
              <div className="flex flex-wrap gap-2">
                {siblingVariants.map((v) => (
                  <button
                    key={v._id}
                    type="button"
                    onClick={() => {
                      setSelectedImage(0);
                      navigate(`/product/${v._id}`);
                    }}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 hover:border-blue-400 bg-white text-xs font-bold text-slate-700"
                  >
                    {v.packSize} • {formatINR(mode === 'b2b' ? v.wholesalePricePaise ?? v.sellingPricePaise : v.sellingPricePaise)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Delivery Pincode Availability */}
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

          {(product.shortDescription || product.shortDescriptionHi) && (
            <p className="text-sm font-semibold text-slate-800">
              {isHindi && product.shortDescriptionHi ? product.shortDescriptionHi : product.shortDescription}
            </p>
          )}

          <p className="text-sm text-slate-600 leading-relaxed">
            {localizeField(product.description, product.descriptionI18n, language)}
          </p>

          {highlightBullets.length > 0 && (
            <Card className="p-4 space-y-2 bg-slate-50/70">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                {isHindi ? 'प्रमुख विशेषताएँ (About this item)' : 'About This Item & Highlights'}
              </h3>
              <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700">
                {highlightBullets.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </Card>
          )}

          {/* Quantity Stepper + Add to Cart + Buy Now */}
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <div className="inline-flex items-center border border-slate-300 rounded-xl bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => setQty((q) => Math.max(minQty, q - 1))}
                className="px-3 py-2.5 hover:bg-slate-100 text-slate-700"
                aria-label="Decrease quantity"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="px-4 text-sm font-black text-slate-900 tabular-nums">{qty}</span>
              <button
                type="button"
                disabled={qty >= Math.max(minQty, availableStock)}
                onClick={() => setQty((q) => Math.min(Math.max(minQty, availableStock), q + 1))}
                className="px-3 py-2.5 hover:bg-slate-100 text-slate-700 disabled:opacity-40"
                aria-label="Increase quantity"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            <Button
              size="lg"
              variant="outline"
              className="flex-1 min-w-[120px] sm:min-w-[140px]"
              onClick={handleAdd}
              disabled={busy || availableStock <= 0 || !isDeliveryAvailable}
            >
              <ShoppingBag className="w-4 h-4 mr-1.5" />
              {!isDeliveryAvailable
                ? isHindi
                  ? `पिनकोड ${pincode} में अनुपलब्ध`
                  : `Unavailable in ${pincode}`
                : availableStock <= 0
                  ? t('common:status.out_of_stock')
                  : t('customer:productDetail.addToCart')}
            </Button>

            <Button
              size="lg"
              className="flex-1 min-w-[120px] sm:min-w-[140px]"
              onClick={handleBuyNow}
              disabled={busy || availableStock <= 0 || !isDeliveryAvailable}
            >
              {t('customer:productDetail.buyNow')}
            </Button>
          </div>

          {msg && <p className="text-xs font-bold text-emerald-700">{msg}</p>}
          {errMsg && <p className="text-xs font-bold text-rose-600">{errMsg}</p>}

          {/* Specifications Table */}
          <Card className="p-4 space-y-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5 text-blue-600" />
              {t('customer:productDetail.productDetails')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
              {specRows.map((row) => (
                <div key={row.label} className="flex justify-between gap-2 py-1 border-b border-slate-100 last:border-0">
                  <span className="text-slate-500 font-semibold">{row.label}</span>
                  <span className="text-slate-900 font-bold text-right">{row.value}</span>
                </div>
              ))}
            </div>
          </Card>

          {(product.aboutThisProduct || product.overview || product.usageInstructions || product.storageInstructions || product.warnings || ingredientList.length > 0 || product.allergenInfo) && (
            <Card className="p-4 space-y-3 text-xs">
              {(product.aboutThisProduct || product.overview) && (
                <div>
                  <h4 className="font-extrabold uppercase tracking-wider text-slate-500 mb-1">
                    {isHindi ? 'विस्तृत उत्पाद जानकारी' : 'Product Overview & Narrative'}
                  </h4>
                  <p className="text-slate-700 leading-relaxed">{product.aboutThisProduct || product.overview}</p>
                </div>
              )}

              {ingredientList.length > 0 && (
                <div>
                  <h4 className="font-extrabold uppercase tracking-wider text-slate-500 mb-1.5">
                    {isHindi ? 'सामग्री और संरचना' : 'Ingredients & Composition'}
                  </h4>
                  <div className="grid sm:grid-cols-2 gap-2">
                    {ingredientList.map((ing, i) => (
                      <div key={i} className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="font-bold text-slate-900">
                          {ing.name} {ing.percentageOrQty ? `(${ing.percentageOrQty})` : ''}
                        </div>
                        {ing.description && <div className="text-[11px] text-slate-600">{ing.description}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {product.allergenInfo && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
                  {isHindi ? 'एलर्जी जानकारी: ' : 'Allergen Information: '}
                  {product.allergenInfo}
                </div>
              )}

              {(product.usageInstructions || product.storageInstructions || product.warnings) && (
                <div className="grid sm:grid-cols-2 gap-2.5 pt-1">
                  {product.usageInstructions && (
                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="font-bold text-slate-800">{isHindi ? 'उपयोग निर्देश' : 'Usage Instructions'}</div>
                      <p className="text-slate-600 mt-0.5">{product.usageInstructions}</p>
                    </div>
                  )}
                  {product.storageInstructions && (
                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="font-bold text-slate-800">{isHindi ? 'भंडारण निर्देश' : 'Storage Instructions'}</div>
                      <p className="text-slate-600 mt-0.5">{product.storageInstructions}</p>
                    </div>
                  )}
                  {product.warnings && (
                    <div className="sm:col-span-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
                      <div className="font-bold">{isHindi ? 'चेतावनी / सुरक्षा' : 'Safety & Warnings'}</div>
                      <p className="mt-0.5">{product.warnings}</p>
                    </div>
                  )}
                </div>
              )}
            </Card>
          )}

          {product.policyDetails && (
            <Card className="p-4 text-xs space-y-1.5 bg-slate-50/70">
              <h4 className="font-extrabold uppercase tracking-wider text-slate-500">
                {isHindi ? 'वापसी और वारंटी नीति' : 'Returns, Replacement & Warranty'}
              </h4>
              <div className="flex flex-wrap gap-3 font-semibold text-slate-700">
                <span>
                  {product.policyDetails.isReturnable !== false
                    ? `${isHindi ? 'वापसी योग्य' : 'Returnable'}: ${product.policyDetails.returnWindowHours || 48}h`
                    : isHindi
                    ? 'वापसी योग्य नहीं'
                    : 'Non-Returnable'}
                </span>
                {product.policyDetails.replacementAvailable && (
                  <span>• {isHindi ? 'रिप्लेसमेंट' : 'Replacement'}: {product.policyDetails.replacementWindowHours || 48}h</span>
                )}
                {product.policyDetails.warrantyAvailable && product.policyDetails.warrantyDuration && (
                  <span>
                    • {isHindi ? 'वारंटी' : 'Warranty'}: {product.policyDetails.warrantyDuration}
                    {product.policyDetails.warrantyProvider ? ` (${product.policyDetails.warrantyProvider})` : ''}
                  </span>
                )}
              </div>
            </Card>
          )}

          {/* Other Stores Selling Same Product (Compare Prices & Stock) */}
          {otherRetailerOffers.length > 1 && (
            <Card className="p-4 space-y-2.5 border-blue-200/80 bg-blue-50/40">
              <div className="text-xs font-extrabold uppercase tracking-wider text-blue-900">
                {isHindi
                  ? `अन्य नज़दीकी स्टोर (${otherRetailerOffers.length} ऑफ़र)`
                  : `Compare Same Product Across Nearby Stores (${otherRetailerOffers.length} offers)`}
              </div>
              <div className="space-y-1.5">
                {otherRetailerOffers.map((offer) => (
                  <div
                    key={offer.productId}
                    className={`flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border text-xs ${
                      offer.isCurrent ? 'bg-white border-blue-500 ring-1 ring-blue-300' : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">
                        {offer.sellerName}{' '}
                        {offer.isCurrent && (
                          <span className="text-[10px] text-blue-700 font-extrabold">
                            ({isHindi ? 'चयनित' : 'Selected'})
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {offer.packSize} •{' '}
                        {offer.availableStock > 0
                          ? `${isHindi ? 'स्टॉक' : 'In Stock'}: ${offer.availableStock}`
                          : isHindi
                            ? 'स्टॉक समाप्त'
                            : 'Out of stock'}{' '}
                        • {offer.estimatedDeliveryMins || 25}m
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-black text-slate-900">{formatINR(offer.sellingPricePaise)}</span>
                      {!offer.isCurrent && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigate(`/product/${offer.productId}`)}
                        >
                          {isHindi ? 'चुनें' : 'Select Store'}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Retailer Info */}
          {seller && (
            <Card className="p-4 text-xs text-slate-600 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-slate-900 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-blue-600" /> {t('customer:marketplace.soldBy')}:{' '}
                  {seller.name || seller.companyName}
                </div>
                <Link
                  to={`/marketplace?shopId=${seller._id}`}
                  className="text-blue-600 font-extrabold hover:underline"
                >
                  {isHindi ? 'स्टोर के सभी उत्पाद देखें →' : 'View Store Catalogue →'}
                </Link>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <Truck className="w-4 h-4 text-blue-600" />
                  {mode === 'b2b'
                    ? t('customer:productDetail.dispatchTime', { hrs: seller.dispatchTimeHours || 24 })
                    : t('customer:home.deliveryMins', { mins: seller.estimatedDeliveryMins || 20 })}
                </span>
                {seller.minOrderPaise > 0 && (
                  <span>
                    {t('customer:home.minOrder')}: <strong>{formatINR(seller.minOrderPaise)}</strong>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-blue-600" /> {localizeCatalogText(product.returnPolicy, language)}
              </div>
            </Card>
          )}
        </div>
      </div>

      {/* Related Products */}
      {relatedProducts.length > 0 && (
        <div className="space-y-4">
          <h3 className="text-lg font-black text-slate-900">
            {t('customer:productDetail.relatedProducts')} ({pincode})
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {(relatedProducts as ProductItem[]).map((rp) => (
              <ProductCard
                key={rp._id}
                product={rp}
                cartQtyByVariant={cartQtyByVariant}
                isWishlisted={wishlistSet.has(rp._id)}
                onAdd={async (pid, q, vId) => {
                  if (!user) {
                    addToGuestCart({
                      productId: rp._id,
                      variantId: vId,
                      name: rp.name,
                      brand: rp.brand,
                      packSize: rp.packSize,
                      image: rp.images?.[0],
                      sellerId: String(rp.sellerId),
                      sellingPricePaise: rp.sellingPricePaise,
                      mrpPaise: rp.mrpPaise,
                      quantity: q,
                    });
                    return;
                  }
                  await api.post('/carts/items', { mode: 'b2c', productId: pid, quantity: q, pincode, ...(vId ? { variantId: vId } : {}) });
                  await qc.invalidateQueries({ queryKey: ['cart'] });
                }}
                onUpdateQty={async (pid, q, vId) => {
                  if (!user) {
                    updateGuestCartQty(pid, q, vId);
                    return;
                  }
                  await api.patch(`/carts/items/${pid}`, { mode: 'b2c', quantity: q, ...(vId ? { variantId: vId } : {}) });
                  await qc.invalidateQueries({ queryKey: ['cart'] });
                }}
              />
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
          {(reviews || []).length === 0 ? (
            <p className="text-xs text-slate-500">{isHindi ? 'अभी तक कोई समीक्षा नहीं है।' : 'No customer reviews yet.'}</p>
          ) : (
            (reviews || []).map((r: { _id: string; rating: number; comment: string; authorId?: { fullName: string }; createdAt: string }) => (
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
            ))
          )}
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

      {/* Fullscreen Image Lightbox */}
      {lightboxOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxOpen(false)}
        >
          <button
            type="button"
            aria-label="Close zoom viewer"
            onClick={() => setLightboxOpen(false)}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/15 hover:bg-white/25 text-white"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={img}
            alt={localizeField(product.name, product.nameI18n, language)}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] max-w-[90vw] rounded-2xl object-contain bg-white p-3"
          />
        </div>
      )}
    </div>
  );
}
