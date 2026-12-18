import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Clock, Heart, Minus, Plus } from 'lucide-react';
import { formatINR, getProductArt, getProductFallbackSvg } from '../utils/format';
import { useLanguage } from '../hooks/useLanguage';
import { localizeField } from '../i18n/helpers';

export interface ProductItem {
  _id: string;
  name: string;
  nameI18n?: { en?: string; hi?: string };
  brand: string;
  packSize: string;
  unit: string;
  mrpPaise: number;
  sellingPricePaise: number;
  wholesalePricePaise?: number;
  bulkPricePaise?: number;
  discountPct?: number;
  availableStock?: number;
  moq?: number;
  ratingAvg?: number;
  ratingCount?: number;
  images?: string[];
  categoryId?: { _id?: string; name?: string; slug?: string } | string;
  sellerId: string;
  sellerType: 'shop' | 'wholesaler';
  sellerInfo?: { name?: string; companyName?: string; estimatedDeliveryMins?: number; dispatchTimeHours?: number } | null;
}

export function ProductCard({
  product,
  cartQty = 0,
  isWishlisted = false,
  onAdd,
  onUpdateQty,
  onToggleWishlist,
  mode = 'b2c',
}: {
  product: ProductItem;
  cartQty?: number;
  isWishlisted?: boolean;
  onAdd: (productId: string, qty: number) => Promise<void> | void;
  onUpdateQty: (productId: string, qty: number) => Promise<void> | void;
  onToggleWishlist?: (productId: string) => void;
  mode?: 'b2c' | 'b2b';
}) {
  const { t, language, isHindi } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [justAdded, setJustAdded] = useState(false);

  const categoryName = typeof product.categoryId === 'object' ? product.categoryId?.name : undefined;
  const imgSrc = product.images?.[0] || getProductArt(product.name, categoryName);
  const displayPrice =
    mode === 'b2b' ? product.wholesalePricePaise ?? product.sellingPricePaise : product.sellingPricePaise;
  const discount =
    product.discountPct ??
    (product.mrpPaise > displayPrice ? Math.round(((product.mrpPaise - displayPrice) * 100) / product.mrpPaise) : 0);
  const outOfStock = (product.availableStock ?? 0) <= 0;
  const minStep = mode === 'b2b' ? product.moq || 1 : 1;

  const handleAdd = async () => {
    if (busy || outOfStock) return;
    setBusy(true);
    try {
      await onAdd(product._id, minStep);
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
      await onUpdateQty(product._id, Math.max(0, nextQty));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-rh-glow="card"
      className="rh-card-interactive group bg-gradient-to-b from-white via-white to-blue-50/20 rounded-2xl border border-slate-200/80 shadow-card hover:shadow-hover hover:-translate-y-0.5 p-3 flex flex-col justify-between relative"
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
        <Link to={`/product/${product._id}`} className="block aspect-[4/3] rounded-xl overflow-hidden bg-white ring-1 ring-inset ring-slate-100 mb-2.5">
          <img
            src={imgSrc}
            alt={product.name}
            loading="lazy"
            onError={(e) => {
              e.currentTarget.src = getProductFallbackSvg(product.name, categoryName);
            }}
            className="w-full h-full object-contain p-1.5 group-hover:scale-[1.06] transition-transform duration-300"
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

        <Link to={`/product/${product._id}`} className="block">
          <h3 className="text-sm font-bold text-slate-900 line-clamp-2 leading-snug min-h-[2.4rem] group-hover:text-blue-700 transition-colors">
            {localizeField(product.name, product.nameI18n, language)}
          </h3>
        </Link>
        <p className="text-xs text-slate-500 font-medium mt-0.5">
          {product.packSize}
          {mode === 'b2b' && product.moq ? ` • MOQ: ${product.moq}` : ''}
        </p>
        {product.sellerInfo && (
          <p className="text-[11px] text-blue-700 font-semibold truncate mt-0.5">
            {product.sellerInfo.name || product.sellerInfo.companyName}
          </p>
        )}
      </div>

      <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
        <div>
          <div className="text-sm font-black text-slate-900">{formatINR(displayPrice)}</div>
          {product.mrpPaise > displayPrice && (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-400 line-through">{formatINR(product.mrpPaise)}</span>
              <span className="text-[10px] font-bold text-blue-700">
                {isHindi ? 'बचत' : 'Save'} {formatINR(product.mrpPaise - displayPrice)}
              </span>
            </div>
          )}
        </div>

        {outOfStock ? (
          <span className="text-[11px] font-bold text-rose-600 bg-rose-50 px-2.5 py-1.5 rounded-lg">{t('common:status.out_of_stock')}</span>
        ) : cartQty > 0 ? (
          <div className="flex items-center bg-blue-600 text-white rounded-xl overflow-hidden shadow-sm">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleStep(cartQty - 1)}
              className="px-2 py-1.5 hover:bg-blue-700 transition-colors"
              aria-label="Decrease quantity"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-xs font-extrabold min-w-[24px] text-center">{cartQty}</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleStep(cartQty + 1)}
              className="px-2 py-1.5 hover:bg-blue-700 transition-colors"
              aria-label="Increase quantity"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={handleAdd}
            className={`px-4 py-1.5 rounded-xl text-xs font-extrabold border transition-all active:scale-95 flex items-center gap-1 ${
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
    </div>
  );
}
