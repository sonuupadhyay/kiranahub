import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Clock, Eye, Heart, Minus, Plus } from 'lucide-react';
import { formatINR, getProductArt, getProductFallbackSvg } from '../utils/format';
import { useLanguage } from '../hooks/useLanguage';
import { localizeField, translateUnit } from '../i18n/helpers';

export interface ProductVariantSummary {
  variantId: string;
  label: string;
  sku?: string;
  barcode?: string;
  unit?: string;
  packSize?: string;
  mrpPaise?: number;
  sellingPricePaise?: number;
  wholesalePricePaise?: number;
  discountPct?: number;
  stockQty?: number;
  imageUrl?: string;
  status?: string;
  unitPriceDisplay?: { unitPricePaise?: number; formattedLabel?: string } | null;
}

export interface ProductItem {
  _id: string;
  name: string;
  nameI18n?: { en?: string; hi?: string };
  shortDescription?: string;
  brand: string;
  packSize: string;
  unit: string;
  mrpPaise: number;
  sellingPricePaise: number;
  wholesalePricePaise?: number;
  bulkPricePaise?: number;
  discountPct?: number;
  appliedDiscountName?: string | null;
  deliveryEligible?: boolean;
  unitPriceDisplay?: { unitPricePaise?: number; formattedLabel?: string } | null;
  availableStock?: number;
  moq?: number;
  ratingAvg?: number;
  ratingCount?: number;
  images?: string[];
  variants?: ProductVariantSummary[];
  categoryId?: { _id?: string; name?: string; nameI18n?: { en?: string; hi?: string }; slug?: string } | string;
  sellerId: string;
  sellerType: 'shop' | 'wholesaler';
  sellerInfo?: { name?: string; companyName?: string; estimatedDeliveryMins?: number; dispatchTimeHours?: number } | null;
}

export const ProductCard = React.memo(function ProductCard({
  product,
  cartQty = 0,
  cartQtyByVariant,
  isWishlisted = false,
  onAdd,
  onUpdateQty,
  onToggleWishlist,
  mode = 'b2c',
}: {
  product: ProductItem;
  cartQty?: number;
  cartQtyByVariant?: Map<string, number>;
  isWishlisted?: boolean;
  onAdd: (productId: string, qty: number, variantId?: string) => Promise<void> | void;
  onUpdateQty: (productId: string, qty: number, variantId?: string) => Promise<void> | void;
  onToggleWishlist?: (productId: string) => void;
  mode?: 'b2c' | 'b2b';
}) {
  const { t, language, isHindi } = useLanguage();
  const activeVariants = (product.variants || []).filter((v) => v.status !== 'inactive');
  const [selectedVariantId, setSelectedVariantId] = useState<string>(() => activeVariants[0]?.variantId || '');
  const [busy, setBusy] = useState(false);
  const [justAdded, setJustAdded] = useState(false);

  const selectedVariant = activeVariants.find((v) => v.variantId === selectedVariantId);
  const categoryName = typeof product.categoryId === 'object' ? product.categoryId?.name : undefined;

  const imgSrc =
    selectedVariant?.imageUrl || product.images?.[0] || getProductArt(product.name, categoryName);
  const displayPrice = selectedVariant
    ? mode === 'b2b'
      ? selectedVariant.wholesalePricePaise ?? selectedVariant.sellingPricePaise ?? product.sellingPricePaise
      : selectedVariant.sellingPricePaise ?? selectedVariant.wholesalePricePaise ?? product.sellingPricePaise
    : mode === 'b2b'
      ? product.wholesalePricePaise ?? product.sellingPricePaise
      : product.sellingPricePaise;
  const displayMrp = selectedVariant?.mrpPaise || product.mrpPaise;
  const discount =
    displayMrp > displayPrice
      ? Math.round(((displayMrp - displayPrice) * 100) / displayMrp)
      : product.discountPct || 0;

  const displayPackSize = selectedVariant?.packSize || product.packSize;
  const displayUnit = selectedVariant?.unit || product.unit;
  const availableStock = selectedVariant
    ? Math.min(product.availableStock ?? selectedVariant.stockQty ?? 0, selectedVariant.stockQty ?? product.availableStock ?? 0)
    : product.availableStock ?? 0;

  const outOfStock = availableStock <= 0;
  const lowStock = availableStock > 0 && availableStock <= 5;
  const undeliverable = product.deliveryEligible === false;
  const activeUnitLabel =
    selectedVariant?.unitPriceDisplay?.formattedLabel || product.unitPriceDisplay?.formattedLabel;
  const minStep = mode === 'b2b' ? product.moq || 1 : 1;

  const activeCartQty = cartQtyByVariant
    ? cartQtyByVariant.get(`${product._id}:${selectedVariant?.variantId || ''}`) || 0
    : cartQty;

  const detailHref = selectedVariant
    ? `/product/${product._id}?variantId=${encodeURIComponent(selectedVariant.variantId)}`
    : `/product/${product._id}`;

  const handleAdd = async () => {
    if (busy || outOfStock) return;
    setBusy(true);
    try {
      await onAdd(product._id, minStep, selectedVariant?.variantId);
      setJustAdded(true);
      setTimeout(() => setJustAdded(false), 900);
    } finally {
      setBusy(false);
    }
  };

  const handleStep = async (nextQty: number) => {
    if (busy) return;
    setBusy(true);
    try {
      await onUpdateQty(product._id, Math.max(0, nextQty), selectedVariant?.variantId);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-rh-glow="card"
      className="rh-card-interactive min-w-0 w-full overflow-hidden group bg-gradient-to-b from-white via-white to-blue-50/20 rounded-2xl border border-slate-200/80 shadow-card hover:shadow-hover hover:-translate-y-0.5 p-2.5 sm:p-3 flex flex-col justify-between relative"
    >
      {discount > 0 && (
        <span className="absolute top-2.5 left-2.5 z-10 bg-gradient-to-r from-[#F8CB46] via-yellow-300 to-[#F8CB46] text-slate-950 text-[10px] font-black px-2 py-0.5 rounded-md shadow-sm border border-yellow-500/35">
          {t('customer:marketplace.off', { pct: discount })}
        </span>
      )}
      {onToggleWishlist && (
        <button
          type="button"
          onClick={() => onToggleWishlist(product._id)}
          aria-label="Toggle Wishlist"
          className="absolute top-2.5 right-2.5 z-10 p-1.5 rounded-full bg-white/95 shadow-sm border border-slate-100 text-slate-400 hover:text-rose-500 transition-colors"
        >
          <Heart className={`w-3.5 h-3.5 ${isWishlisted ? 'fill-rose-500 text-rose-500' : ''}`} />
        </button>
      )}

      <div>
        <Link to={detailHref} className="block aspect-[4/3] rounded-xl overflow-hidden bg-white ring-1 ring-inset ring-slate-100 mb-2.5">
          <img
            src={imgSrc}
            alt={localizeField(product.name, product.nameI18n, language)}
            width={320}
            height={240}
            loading="lazy"
            decoding="async"
            onError={(e) => {
              e.currentTarget.src = getProductFallbackSvg(product.name, categoryName);
            }}
            className="w-full h-full object-contain p-1.5 group-hover:scale-[1.04] transition-transform duration-200"
          />
        </Link>

        <div className="flex items-center justify-between gap-1 mb-1.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-800 bg-yellow-50 border border-yellow-300/80 px-1.5 py-0.5 rounded-md">
            <Clock className="w-2.5 h-2.5 text-blue-600" />
            {mode === 'b2b'
              ? isHindi
                ? `${product.sellerInfo?.dispatchTimeHours ?? 24} घंटे में डिस्पैच`
                : `${product.sellerInfo?.dispatchTimeHours ?? 24}h dispatch`
              : t('customer:home.deliveryMins', { mins: product.sellerInfo?.estimatedDeliveryMins ?? 20 })}
          </span>
          <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide truncate max-w-[90px]">{product.brand}</span>
        </div>

        <Link to={detailHref} className="block">
          <h3 className="text-sm font-bold text-slate-900 line-clamp-2 leading-snug min-h-[2.4rem] group-hover:text-blue-700 transition-colors">
            {localizeField(product.name, product.nameI18n, language)}
          </h3>
        </Link>
        {product.shortDescription && (
          <p className="text-[11px] text-slate-500 truncate mt-0.5">{product.shortDescription}</p>
        )}
        {product.appliedDiscountName && (
          <span className="inline-block mt-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 truncate max-w-full">
            {product.appliedDiscountName}
          </span>
        )}

        {activeVariants.length > 0 ? (
          <div className="mt-1">
            <select
              aria-label={isHindi ? 'पैकेट आकार चुनें' : 'Select pack variant'}
              value={selectedVariantId}
              onChange={(e) => setSelectedVariantId(e.target.value)}
              className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-800 focus:outline-none focus:border-blue-500"
            >
              {activeVariants.map((v) => (
                <option key={v.variantId} value={v.variantId}>
                  {v.label || v.packSize} • {formatINR(mode === 'b2b' ? (v.wholesalePricePaise ?? displayPrice) : (v.sellingPricePaise ?? v.wholesalePricePaise ?? displayPrice))}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            {displayPackSize} ({translateUnit(displayUnit, t)})
            {mode === 'b2b' && product.moq ? ` • MOQ: ${product.moq}` : ''}
          </p>
        )}

        <div className="flex items-center justify-between gap-1 mt-1">
          {product.sellerInfo && (
            <p className="text-[11px] text-blue-700 font-semibold truncate">
              {product.sellerInfo.name || product.sellerInfo.companyName}
            </p>
          )}
          <span
            className={`text-[10px] font-bold shrink-0 ${
              outOfStock ? 'text-rose-600' : lowStock ? 'text-amber-600' : 'text-emerald-600'
            }`}
          >
            {outOfStock
              ? t('common:status.out_of_stock')
              : lowStock
                ? isHindi
                  ? `केवल ${availableStock} शेष`
                  : `Only ${availableStock} left`
                : isHindi
                  ? `स्टॉक में (${availableStock})`
                  : `In Stock (${availableStock})`}
          </span>
        </div>
      </div>

      <div className="mt-2.5 pt-2.5 border-t border-slate-100 space-y-2 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
          <div className="min-w-0">
            <div className="text-sm font-black text-slate-900">{formatINR(displayPrice)}</div>
            {activeUnitLabel && (
              <div className="text-[10px] text-slate-500 truncate">{activeUnitLabel}</div>
            )}
            {displayMrp > displayPrice && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[11px] text-slate-400 line-through">{formatINR(displayMrp)}</span>
                <span className="text-[10px] font-bold text-blue-700">
                  {isHindi ? 'बचत' : 'Save'} {formatINR(displayMrp - displayPrice)}
                </span>
              </div>
            )}
          </div>

          {undeliverable ? (
            <span className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-1 rounded-lg">
              {isHindi ? 'पिन अनुपलब्ध' : 'PIN Unavailable'}
            </span>
          ) : outOfStock ? (
            <span className="text-[10px] sm:text-[11px] font-bold text-rose-600 bg-rose-50 px-2 py-1 rounded-lg">{t('common:status.out_of_stock')}</span>
          ) : activeCartQty > 0 ? (
            <div className="flex items-center bg-blue-600 text-white rounded-xl overflow-hidden shadow-sm shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleStep(activeCartQty - 1)}
                className="px-2 py-1.5 hover:bg-blue-700 transition-colors"
                aria-label="Decrease quantity"
              >
                <Minus className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              </button>
              <span className="px-1.5 sm:px-2 text-xs font-extrabold min-w-[20px] text-center">{activeCartQty}</span>
              <button
                type="button"
                disabled={busy || activeCartQty >= availableStock}
                onClick={() => handleStep(activeCartQty + 1)}
                className="px-2 py-1.5 hover:bg-blue-700 transition-colors disabled:opacity-50"
                aria-label="Increase quantity"
              >
                <Plus className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={handleAdd}
              className={`px-3 sm:px-3.5 py-1.5 rounded-xl text-xs font-extrabold border transition-all active:scale-95 flex items-center gap-1 shrink-0 ${
                justAdded
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-blue-50/80 text-blue-700 border-blue-600 hover:bg-blue-600 hover:text-white shadow-sm'
              }`}
            >
              {justAdded ? (
                <>
                  <Check className="w-3.5 h-3.5" /> {t('common:actions.added')}
                </>
              ) : (
                t('common:actions.add')
              )}
            </button>
          )}
        </div>
        <Link
          to={detailHref}
          className="w-full py-1 rounded-lg bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-blue-700 text-[11px] font-bold flex items-center justify-center gap-1 border border-slate-200/70 transition-colors"
        >
          <Eye className="w-3 h-3" /> {isHindi ? 'विवरण देखें' : 'View Details'}
        </Link>
      </div>
    </div>
  );
});
