import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  MapPin,
  Minus,
  Package,
  Plus,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Truck,
  ZoomIn,
} from 'lucide-react';
import { formatINR } from '../../utils/format';
import {
  AmazonProductFormState,
  CATEGORY_SPEC_GROUPS,
  GENERAL_SPEC_FIELDS,
  computeSavingsAndUnitPricing,
  inferCategoryGroup,
} from './productListingTypes';

interface PreviewProps {
  form: AmazonProductFormState;
  sellerName: string;
  sellerRole: 'shopkeeper' | 'wholesaler';
  categoryName?: string;
  subcategoryName?: string;
  isHindi: boolean;
}

export function ProductLivePreview({
  form,
  sellerName,
  sellerRole,
  categoryName,
  subcategoryName,
  isHindi,
}: PreviewProps) {
  const [selectedVarIdx, setSelectedVarIdx] = useState<number>(0);
  const [activeImgIdx, setActiveImgIdx] = useState<number>(0);
  const [zoomOrigin, setZoomOrigin] = useState({ x: 50, y: 50 });
  const [zoomOn, setZoomOn] = useState(false);
  const [previewPin, setPreviewPin] = useState('462001');
  const [previewQty, setPreviewQty] = useState(Math.max(1, Number(form.moq || 1)));

  const activeVariants = form.variants.filter((v) => v.status !== 'inactive');
  const chosenVar = activeVariants[selectedVarIdx];

  const baseMrpRupees = chosenVar?.mrpRupees || form.mrpRupees || '0';
  const baseSellRupees =
    sellerRole === 'wholesaler'
      ? chosenVar?.wholesaleRupees || form.wholesaleRupees || form.sellingRupees || baseMrpRupees
      : chosenVar?.sellingRupees || form.sellingRupees || baseMrpRupees;

  const pricing = computeSavingsAndUnitPricing({
    mrpRupees: baseMrpRupees,
    sellingRupees: baseSellRupees,
    costRupees: '', // Never passed to customer preview
    netQuantityValue: chosenVar?.netQuantity || form.netQuantityValue,
    netQuantityUnit: chosenVar?.unit || form.netQuantityUnit || form.unit,
  });

  const mrpPaise = Math.round(Number(baseMrpRupees || 0) * 100);
  const sellPaise = Math.round(Number(baseSellRupees || 0) * 100);
  const savingsPaise = Math.max(0, mrpPaise - sellPaise);

  const gallery = useMemo(() => {
    const list: Array<{ url: string; label?: string }> = [];
    if (chosenVar?.imageUrl) list.push({ url: chosenVar.imageUrl, label: chosenVar.label });
    for (const s of form.mediaSlots) {
      if (s.url && !list.some((x) => x.url === s.url)) {
        list.push({ url: s.url, label: s.role });
      }
    }
    return list;
  }, [chosenVar?.imageUrl, chosenVar?.label, form.mediaSlots]);

  const currentImage = gallery[activeImgIdx] || gallery[0];
  const stockQty = chosenVar ? Number(chosenVar.stockQty || 0) : Number(form.initialStock || 0);
  const catGroup = inferCategoryGroup(categoryName, form.productClassification);
  const catSpecs = CATEGORY_SPEC_GROUPS[catGroup] || [];

  const servicePins = form.serviceablePincodesText
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d{6}$/.test(s));
  const pinAvailable =
    form.deliveryAvailable && (servicePins.length === 0 || servicePins.includes(previewPin.trim()));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-2xl bg-sky-50 border border-sky-200 text-xs">
        <span className="font-extrabold text-blue-900">
          {isHindi
            ? 'लाइव ग्राहक पेज पूर्वावलोकन (लागत मूल्य, मार्जिन और निजी दस्तावेज़ छिपे हैं)'
            : 'Live Customer Listing Preview (Seller Cost Price, Profit Margin & Private Compliance Docs Hidden)'}
        </span>
        <span className="px-2.5 py-0.5 rounded-full bg-white border border-sky-200 font-bold text-sky-700">
          {sellerRole === 'wholesaler' ? 'B2B Marketplace View' : 'B2C Storefront View'}
        </span>
      </div>

      <div className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-7 shadow-sm space-y-8">
        {/* Breadcrumbs */}
        <div className="text-xs font-semibold text-slate-500 flex flex-wrap gap-1.5">
          <span>Home</span>
          <span>/</span>
          <span>{categoryName || 'Category'}</span>
          {subcategoryName && (
            <>
              <span>/</span>
              <span>{subcategoryName}</span>
            </>
          )}
          {form.childCategory && (
            <>
              <span>/</span>
              <span>{form.childCategory}</span>
            </>
          )}
          <span>/</span>
          <span className="text-slate-900 font-bold">{form.name || (isHindi ? 'शीर्षक नहीं' : 'Untitled Product')}</span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Gallery */}
          <div className="lg:col-span-5 space-y-3">
            <div
              onMouseEnter={() => setZoomOn(true)}
              onMouseLeave={() => setZoomOn(false)}
              onMouseMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setZoomOrigin({
                  x: Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)),
                  y: Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100)),
                });
              }}
              className="relative aspect-square rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden flex items-center justify-center cursor-zoom-in"
            >
              {currentImage ? (
                <img
                  src={currentImage.url}
                  alt={form.name || 'Preview'}
                  style={{
                    transformOrigin: `${zoomOrigin.x}% ${zoomOrigin.y}%`,
                    transform: zoomOn ? 'scale(1.65)' : 'scale(1)',
                  }}
                  className="w-full h-full object-contain transition-transform duration-150"
                />
              ) : (
                <div className="text-center text-slate-400 text-xs px-6">
                  <Package className="w-10 h-10 mx-auto mb-2 opacity-40" />
                  {isHindi ? 'उत्पाद छवि अपलोड करें' : 'Upload product images in Step 3 to preview gallery'}
                </div>
              )}
              <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-white/90 border border-slate-200 text-[10px] font-bold text-slate-600 inline-flex items-center gap-1">
                <ZoomIn className="w-3 h-3" /> Hover Zoom
              </span>
            </div>

            {gallery.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {gallery.map((g, idx) => (
                  <button
                    key={`${g.url}-${idx}`}
                    type="button"
                    onClick={() => setActiveImgIdx(idx)}
                    className={`w-16 h-16 rounded-xl border p-1 bg-white overflow-hidden transition ${
                      idx === activeImgIdx ? 'border-blue-600 ring-2 ring-blue-500/30' : 'border-slate-200 hover:border-blue-300'
                    }`}
                  >
                    <img src={g.url} alt="" className="w-full h-full object-contain" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right Purchase Column */}
          <div className="lg:col-span-7 space-y-4">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-blue-700 font-bold">
                <span>{form.brand || 'Brand'}</span>
                {form.collectionSeries && (
                  <span className="px-2 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-[11px]">
                    {form.collectionSeries}
                  </span>
                )}
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-900 mt-1">
                {(isHindi && form.nameHi) ? form.nameHi : form.name || 'Product Title'}
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                {(isHindi && form.shortDescriptionHi) ? form.shortDescriptionHi : form.shortDescription}
              </p>
              <div className="text-xs text-slate-500 mt-1.5 flex flex-wrap items-center gap-2">
                <span>
                  {isHindi ? 'विक्रेता' : 'Sold by'}: <strong className="text-slate-800">{sellerName}</strong>
                </span>
                <span>•</span>
                <span>{chosenVar?.packSize || form.packSize}</span>
                <span>•</span>
                <span>
                  {form.gstApplicable
                    ? `GST ${(Number(form.gstBps || 0) / 100).toFixed(1)}% (${form.taxInclusive ? 'Incl.' : 'Excl.'})`
                    : 'Tax Exempt'}
                </span>
              </div>
            </div>

            {/* Pricing Card */}
            <div className="p-4 rounded-2xl bg-gradient-to-br from-blue-50/70 via-white to-sky-50/60 border border-blue-100 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <div>
                  <div className="flex items-baseline gap-3">
                    <span className="text-3xl font-black text-slate-900">{formatINR(sellPaise)}</span>
                    {mrpPaise > sellPaise && (
                      <span className="text-sm text-slate-400 line-through">MRP {formatINR(mrpPaise)}</span>
                    )}
                    {pricing.discountPct > 0 && (
                      <span className="px-2 py-0.5 rounded-lg bg-emerald-600 text-white text-xs font-extrabold">
                        -{pricing.discountPct}%
                      </span>
                    )}
                  </div>
                  {savingsPaise > 0 && (
                    <div className="text-xs font-extrabold text-emerald-700 mt-0.5">
                      {isHindi ? `आपकी बचत ${formatINR(savingsPaise)}` : `You save ${formatINR(savingsPaise)}`}
                    </div>
                  )}
                  {pricing.unitPriceFormatted && (
                    <div className="text-[11px] font-semibold text-slate-500 mt-0.5">{pricing.unitPriceFormatted}</div>
                  )}
                </div>

                <span
                  className={`px-3 py-1 rounded-full text-xs font-extrabold ${
                    stockQty <= 0
                      ? 'bg-rose-100 text-rose-700'
                      : stockQty <= Number(form.lowStockThreshold || 10)
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  {stockQty <= 0
                    ? isHindi ? 'स्टॉक समाप्त' : 'Out of Stock'
                    : isHindi ? `स्टॉक में (${stockQty} उपलब्ध)` : `In Stock (${stockQty} available)`}
                </span>
              </div>

              {form.promoDiscountEnabled && (
                <div className="text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-xl px-3 py-1.5">
                  Offer Eligible: {form.promoDiscountName || 'Store Offer'} ({form.promoDiscountValue}
                  {form.promoDiscountType === 'percentage' ? '% Off' : ' INR Off'})
                </div>
              )}

              {sellerRole === 'wholesaler' && form.slabs.length > 0 && (
                <div className="pt-2 border-t border-blue-100">
                  <div className="text-[11px] font-bold text-slate-700 mb-1.5">
                    {isHindi ? 'थोक मात्रा स्लैब मूल्य:' : 'Bulk Quantity Slab Pricing:'}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {form.slabs.map((s, i) => (
                      <div key={i} className="px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-[11px]">
                        <strong>{s.minQty}{s.maxQty ? `–${s.maxQty}` : '+'}</strong>: ₹{s.priceRupees}/unit
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Variants */}
            {activeVariants.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-slate-700">
                  {isHindi ? 'पैक आकार / वेरिएंट:' : 'Available Pack Sizes & Variants:'}
                </div>
                <div className="flex flex-wrap gap-2">
                  {activeVariants.map((v, idx) => (
                    <button
                      key={v.variantId || idx}
                      type="button"
                      onClick={() => {
                        setSelectedVarIdx(idx);
                        setActiveImgIdx(0);
                      }}
                      className={`px-3 py-2 rounded-xl border text-left text-xs transition ${
                        idx === selectedVarIdx
                          ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                          : 'bg-white border-slate-200 text-slate-800 hover:border-blue-400'
                      }`}
                    >
                      <div className="font-extrabold">{v.label || v.packSize}</div>
                      <div className={`text-[11px] ${idx === selectedVarIdx ? 'text-blue-100' : 'text-blue-700 font-bold'}`}>
                        ₹{sellerRole === 'wholesaler' ? v.wholesaleRupees || v.mrpRupees : v.sellingRupees || v.mrpRupees}
                        {v.colour ? ` • ${v.colour}` : ''}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Delivery & PIN Checker */}
            <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-800 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-blue-600" />
                  {isHindi ? 'पिनकोड डिलीवरी जांच' : 'Delivery & Pickup Availability'}
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    value={previewPin}
                    maxLength={6}
                    onChange={(e) => setPreviewPin(e.target.value.replace(/\D/g, ''))}
                    className="w-24 h-7 px-2 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px]">
                <span className={pinAvailable ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                  {pinAvailable
                    ? `✓ Delivery available to ${previewPin} • Dispatch in ${form.processingTimeHours || 24}h`
                    : `✗ Not serviceable in ${previewPin}`}
                </span>
                {form.freeDeliveryEligible && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">Free Delivery Eligible</span>
                )}
                {form.storePickupAvailable && (
                  <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-bold">Store Pickup Available</span>
                )}
              </div>
            </div>

            {/* Purchase Controls */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center border border-slate-300 rounded-xl bg-white">
                <button
                  type="button"
                  onClick={() => setPreviewQty((q) => Math.max(Number(form.moq || 1), q - 1))}
                  className="px-3 py-2 text-slate-700"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="px-4 text-sm font-black tabular-nums">{previewQty}</span>
                <button
                  type="button"
                  onClick={() => setPreviewQty((q) => q + 1)}
                  className="px-3 py-2 text-slate-700"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                disabled={stockQty <= 0 || !pinAvailable}
                className="flex-1 min-w-[140px] h-10 rounded-xl border border-blue-600 text-blue-700 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                <ShoppingBag className="w-4 h-4" />
                {isHindi ? 'कार्ट में जोड़ें' : 'Add to Cart'}
              </button>
              <button
                type="button"
                disabled={stockQty <= 0 || !pinAvailable}
                className="flex-1 min-w-[140px] h-10 rounded-xl bg-blue-600 text-white font-extrabold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                {isHindi ? 'अभी खरीदें' : 'Buy Now'}
              </button>
            </div>

            {/* Policy Trust Strip */}
            <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 rounded-xl border border-slate-200 flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-blue-600 shrink-0" />
                <div>
                  <div className="font-bold text-slate-900">
                    {form.isReturnable
                      ? `${form.returnWindowHours || 48}h Return / ${form.replacementAvailable ? 'Replacement' : 'Refund'}`
                      : 'Non-Returnable Product'}
                  </div>
                  <div className="text-[11px] text-slate-500">{form.returnPolicyText}</div>
                </div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <div>
                  <div className="font-bold text-slate-900">
                    {form.warrantyAvailable ? `${form.warrantyDuration || 'Standard'} Warranty` : 'Verified Manufacturer Details'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {form.warrantyAvailable ? form.warrantyProvider || 'Brand Support' : `Origin: ${form.countryOfOrigin || 'India'}`}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Highlights, About, Specs & Ingredients */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-4 border-t border-slate-200">
          <div className="space-y-4">
            {form.highlights.some((h) => h.trim()) && (
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 mb-2">
                  {isHindi ? 'मुख्य आकर्षण (Highlights)' : 'About This Item / Top Highlights'}
                </h4>
                <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-5">
                  {form.highlights.filter((h) => h.trim()).map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              </div>
            )}

            {(form.aboutThisProduct || form.overview || form.description) && (
              <div className="space-y-2">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-500">
                  {isHindi ? 'उत्पाद विवरण' : 'Product Description & Overview'}
                </h4>
                {form.overview && <p className="text-xs font-semibold text-slate-700">{form.overview}</p>}
                {form.aboutThisProduct && <p className="text-xs text-slate-600">{form.aboutThisProduct}</p>}
                {form.description && <p className="text-xs text-slate-600 whitespace-pre-line">{form.description}</p>}
              </div>
            )}

            {(form.usageInstructions || form.storageInstructions || form.warnings) && (
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                {form.usageInstructions && (
                  <div><strong>Usage:</strong> {form.usageInstructions}</div>
                )}
                {form.storageInstructions && (
                  <div><strong>Storage:</strong> {form.storageInstructions}</div>
                )}
                {form.warnings && (
                  <div className="text-amber-800"><strong>Safety / Warnings:</strong> {form.warnings}</div>
                )}
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 mb-2">
                {isHindi ? 'तकनीकी विवरण व विशिष्टताएँ' : 'Product Specifications & Origin'}
              </h4>
              <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 text-xs overflow-hidden">
                {[
                  ['Brand', form.brand],
                  ['Model Number', form.modelNumber],
                  ['Manufacturer', form.manufacturerName],
                  ['Country of Origin', form.countryOfOrigin],
                  ['Packer / Importer', [form.packerName, form.importerName].filter(Boolean).join(' / ')],
                  ['FSSAI License', form.fssaiLicenseNo],
                  ['Shelf Life / Best Before', form.shelfLife || form.bestBeforeText],
                  ...GENERAL_SPEC_FIELDS.map((f) => [f.en, form.specifications[f.key]]),
                  ...catSpecs.map((f) => [f.en, form.specifications[f.key]]),
                  ...Object.entries(form.attributes || {}).map(([k, v]) => [k, v]),
                ]
                  .filter(([, v]) => Boolean(v && String(v).trim()))
                  .map(([k, v]) => (
                    <div key={String(k)} className="flex justify-between gap-4 px-3.5 py-2 bg-white">
                      <span className="text-slate-500 font-semibold">{k}</span>
                      <span className="text-slate-900 font-bold text-right">{v}</span>
                    </div>
                  ))}
              </div>
            </div>

            {form.ingredients.length > 0 && (
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 mb-2">
                  {isHindi ? 'सामग्री एवं संरचना' : 'Ingredients & Composition'}
                </h4>
                <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 text-xs">
                  {form.ingredients.map((ing, idx) => (
                    <div key={idx} className="px-3.5 py-2 flex justify-between gap-3">
                      <div>
                        <div className="font-bold text-slate-900">{ing.name}</div>
                        {(ing.description || ing.source) && (
                          <div className="text-[11px] text-slate-500">
                            {[ing.source, ing.description].filter(Boolean).join(' • ')}
                          </div>
                        )}
                      </div>
                      {ing.percentageOrQty && <span className="font-bold text-blue-700 shrink-0">{ing.percentageOrQty}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
              <Truck className="w-3.5 h-3.5 text-blue-600" />
              <span>
                {isHindi
                  ? 'यह पूर्वावलोकन आपके द्वारा भरे गए वास्तविक डेटा से बनाया गया है।'
                  : 'Preview generated strictly from your entered listing fields — no synthetic ratings or fake badges.'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
