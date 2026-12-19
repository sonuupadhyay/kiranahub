import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, History, Layers, Plus, Search, Trash2, X } from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';
import { ImageUploadInput } from '../../../components/ui/ImageUploadInput';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';

interface SlabRow {
  minQty: number;
  maxQty?: number;
  pricePaise: number;
}

export function WholesalerProductsPricingModule({ notify }: { notify: (msg: string) => void }) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedProdId, setSelectedProdId] = useState<string | null>(null);
  const [masterSearch, setMasterSearch] = useState('');
  const [selectedMaster, setSelectedMaster] = useState<{
    _id: string;
    name: string;
    brand: string;
    packSize: string;
    suggestedMrpPaise: number;
  } | null>(null);
  const [adoptWholesaleRupees, setAdoptWholesaleRupees] = useState('');
  const [adoptBulkRupees, setAdoptBulkRupees] = useState('');
  const [adoptMoq, setAdoptMoq] = useState('5');
  const [adoptStock, setAdoptStock] = useState('100');

  const [form, setForm] = useState({
    name: '',
    brand: '',
    sku: '',
    barcode: '',
    categoryId: '',
    subcategory: '',
    unit: 'bag',
    packagingType: 'PP Woven Sack',
    packSize: '25 KG Bag',
    cartonQuantity: '10',
    hsnCode: '1101',
    gstBps: '500',
    mrpRupees: '',
    wholesaleRupees: '',
    bulkRupees: '',
    moq: '5',
    maxOrderQty: '500',
    initialStock: '100',
    expiryDate: '',
    status: 'active',
    description: '',
    imageUrl: '',
  });

  const [slabsDraft, setSlabsDraft] = useState<Record<string, SlabRow[]>>({});
  const [schedForm, setSchedForm] = useState({
    title: '',
    scheduleType: 'promotional' as 'promotional' | 'scheduled' | 'bulk_discount',
    priceRupees: '',
    minQty: '10',
    startsAt: '',
    endsAt: '',
  });

  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await api.get('/categories')).data.data,
  });

  const { data: products = [], isLoading } = useQuery({
    queryKey: ['ws-erp-products', search, statusFilter],
    queryFn: async () =>
      (
        await api.get('/wholesalers/erp/products', {
          params: {
            ...(search.trim() ? { search: search.trim() } : {}),
            ...(statusFilter ? { status: statusFilter } : {}),
          },
        })
      ).data.data,
  });

  const { data: historyData } = useQuery({
    queryKey: ['ws-price-history', selectedProdId],
    queryFn: async () => (await api.get(`/wholesalers/erp/products/${selectedProdId}/price-history`)).data.data,
    enabled: Boolean(selectedProdId),
  });

  const { data: masterCatalogue = [] } = useQuery({
    queryKey: ['ws-master-catalogue', masterSearch],
    queryFn: async () =>
      (await api.get('/wholesalers/erp/master-catalogue', { params: { search: masterSearch || undefined } })).data.data,
  });

  const { data: productRequests = [] } = useQuery({
    queryKey: ['ws-product-requests'],
    queryFn: async () => (await api.get('/wholesalers/erp/product-requests')).data.data,
  });

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const wsPaise = toPaiseInput(Number(form.wholesaleRupees));
      const bulkPaise = form.bulkRupees ? toPaiseInput(Number(form.bulkRupees)) : undefined;
      await api.post('/wholesalers/erp/products', {
        categoryId: form.categoryId || categories[0]?._id,
        subcategory: form.subcategory || undefined,
        name: form.name,
        brand: form.brand,
        sku: form.sku,
        barcode: form.barcode || undefined,
        description: form.description,
        images: form.imageUrl ? [form.imageUrl] : [],
        unit: form.unit,
        packagingType: form.packagingType,
        packSize: form.packSize,
        cartonQuantity: Number(form.cartonQuantity || 10),
        hsnCode: form.hsnCode || undefined,
        gstBps: Number(form.gstBps || 500),
        mrpPaise: toPaiseInput(Number(form.mrpRupees)),
        wholesalePricePaise: wsPaise,
        bulkPricePaise: bulkPaise,
        moq: Number(form.moq || 1),
        maxOrderQty: Number(form.maxOrderQty || 500),
        initialStock: Number(form.initialStock || 0),
        expiryDate: form.expiryDate || undefined,
        status: form.status,
        slabs: [
          { minQty: Number(form.moq || 1), maxQty: 20, pricePaise: wsPaise },
          ...(bulkPaise ? [{ minQty: 21, pricePaise: bulkPaise }] : []),
        ],
      });
      notify(isHindi ? 'नया थोक उत्पाद और स्लैब सफलतापूर्वक जोड़े गए' : 'Wholesale product & pricing slabs created!');
      setForm((f) => ({ ...f, name: '', sku: '', barcode: '', mrpRupees: '', wholesaleRupees: '', bulkRupees: '', description: '', imageUrl: '' }));
      await Promise.all([qc.invalidateQueries({ queryKey: ['ws-erp-products'] }), qc.invalidateQueries({ queryKey: ['ws-products'] })]);
    } catch (err) {
      notify(getApiError(err));
    }
  };

  return (
    <div className="space-y-5">
      {/* Add Full Enterprise Wholesale SKU */}
      <Card className="p-5 space-y-4">
        <h2 className="text-base font-black text-slate-900">
          {isHindi ? '+ नया थोक उत्पाद जोड़ें (SKU, बारकोड, पैकेजिंग व GST)' : '+ Add Wholesale SKU (Barcode, Packaging, GST, Expiry & Slabs)'}
        </h2>
        <form onSubmit={handleCreateProduct} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <input required placeholder={isHindi ? 'उत्पाद का नाम *' : 'Product Name *'} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="h-10 px-3 border rounded-xl" />
          <input required placeholder={isHindi ? 'ब्रांड *' : 'Brand *'} value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} className="h-10 px-3 border rounded-xl" />
          <input required placeholder="SKU *" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} className="h-10 px-3 border rounded-xl font-mono" />
          <input placeholder={isHindi ? 'बारकोड / EAN' : 'Barcode / EAN'} value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} className="h-10 px-3 border rounded-xl font-mono" />

          <select value={form.categoryId || categories[0]?._id || ''} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
            {categories.map((c: { _id: string; name: string }) => (
              <option key={c._id} value={c._id}>{c.name}</option>
            ))}
          </select>
          <input placeholder={isHindi ? 'उप-श्रेणी (Subcategory)' : 'Subcategory'} value={form.subcategory} onChange={(e) => setForm({ ...form, subcategory: e.target.value })} className="h-10 px-3 border rounded-xl" />
          <select value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
            {['bag', 'carton', 'box', 'pack', 'kg', 'g', 'l', 'ml', 'piece'].map((u) => (
              <option key={u} value={u}>{u.toUpperCase()}</option>
            ))}
          </select>
          <input placeholder={isHindi ? 'पैकेजिंग प्रकार' : 'Packaging Type'} value={form.packagingType} onChange={(e) => setForm({ ...form, packagingType: e.target.value })} className="h-10 px-3 border rounded-xl" />

          <input required placeholder={isHindi ? 'पैक आकार (उदा. 25 KG Bag)' : 'Pack Size (e.g. 25 KG Bag)'} value={form.packSize} onChange={(e) => setForm({ ...form, packSize: e.target.value })} className="h-10 px-3 border rounded-xl" />
          <input type="number" placeholder={isHindi ? 'कार्टन मात्रा' : 'Carton Qty'} value={form.cartonQuantity} onChange={(e) => setForm({ ...form, cartonQuantity: e.target.value })} className="h-10 px-3 border rounded-xl" />
          <input placeholder="HSN Code" value={form.hsnCode} onChange={(e) => setForm({ ...form, hsnCode: e.target.value })} className="h-10 px-3 border rounded-xl font-mono" />
          <select value={form.gstBps} onChange={(e) => setForm({ ...form, gstBps: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
            <option value="0">GST 0% (Exempt)</option>
            <option value="500">GST 5%</option>
            <option value="1200">GST 12%</option>
            <option value="1800">GST 18%</option>
            <option value="2800">GST 28%</option>
          </select>

          <input required type="number" placeholder={isHindi ? 'MRP (₹) *' : 'MRP (₹) *'} value={form.mrpRupees} onChange={(e) => setForm({ ...form, mrpRupees: e.target.value })} className="h-10 px-3 border rounded-xl" />
          <input required type="number" placeholder={isHindi ? 'थोक मूल्य (₹) *' : 'Wholesale Price (₹) *'} value={form.wholesaleRupees} onChange={(e) => setForm({ ...form, wholesaleRupees: e.target.value })} className="h-10 px-3 border rounded-xl" />
          <input type="number" placeholder={isHindi ? 'बल्क मूल्य (₹)' : 'Bulk Price (₹)'} value={form.bulkRupees} onChange={(e) => setForm({ ...form, bulkRupees: e.target.value })} className="h-10 px-3 border rounded-xl" />
          <input required type="number" placeholder="MOQ *" value={form.moq} onChange={(e) => setForm({ ...form, moq: e.target.value })} className="h-10 px-3 border rounded-xl" />

          <input type="number" placeholder={isHindi ? 'अधिकतम ऑर्डर सीमा' : 'Max Order Qty'} value={form.maxOrderQty} onChange={(e) => setForm({ ...form, maxOrderQty: e.target.value })} className="h-10 px-3 border rounded-xl" />
          <input type="number" placeholder={isHindi ? 'प्रारंभिक स्टॉक' : 'Opening Stock'} value={form.initialStock} onChange={(e) => setForm({ ...form, initialStock: e.target.value })} className="h-10 px-3 border rounded-xl" />
          <input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} className="h-10 px-3 border rounded-xl" title={isHindi ? 'समाप्ति तिथि' : 'Expiry Date'} />
          <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
            <option value="active">{isHindi ? 'सक्रिय' : 'Active'}</option>
            <option value="draft">{isHindi ? 'ड्राफ़्ट' : 'Draft'}</option>
            <option value="pending">{isHindi ? 'स्वीकृति लंबित' : 'Pending Approval'}</option>
            <option value="inactive">{isHindi ? 'निष्क्रिय' : 'Inactive'}</option>
          </select>

          <input placeholder={isHindi ? 'उत्पाद विवरण' : 'Description'} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="h-10 px-3 border rounded-xl sm:col-span-2 lg:col-span-4" />
          <div className="sm:col-span-2 lg:col-span-4">
            <ImageUploadInput
              folder="kiranasetu/products"
              value={form.imageUrl}
              onUploaded={(url) => setForm({ ...form, imageUrl: url })}
              label={isHindi ? 'थोक उत्पाद फोटो अपलोड करें' : 'Upload Wholesale Product Photo'}
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap gap-2">
            <Button type="submit">{isHindi ? 'थोक SKU सहेजें' : 'Save Wholesale Product'}</Button>
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                try {
                  await api.post('/wholesalers/erp/product-requests', {
                    categoryId: form.categoryId || categories[0]?._id,
                    name: form.name,
                    brand: form.brand,
                    sku: form.sku?.trim() || `WREQ-${Date.now().toString(36).toUpperCase()}`,
                    barcode: form.barcode || undefined,
                    unit: form.unit,
                    packSize: form.packSize,
                    packagingType: form.packagingType,
                    suggestedMrpPaise: toPaiseInput(Number(form.mrpRupees)),
                    wholesalePricePaise: toPaiseInput(Number(form.wholesaleRupees)),
                    moq: Number(form.moq || 5),
                    initialStock: Number(form.initialStock || 100),
                    description: form.description || undefined,
                    images: form.imageUrl ? [form.imageUrl] : [],
                  });
                  notify(isHindi ? 'नया मास्टर उत्पाद अनुरोध एडमिन को भेजा गया!' : 'New wholesale product request submitted for Admin review!');
                  await qc.invalidateQueries({ queryKey: ['ws-product-requests'] });
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
            >
              {isHindi ? 'नया मास्टर उत्पाद अनुरोध भेजें' : 'Submit Missing Product for Admin Approval'}
            </Button>
          </div>
        </form>
      </Card>

      {/* Adopt from Admin Master Catalogue */}
      <Card className="p-4 border-blue-200 bg-gradient-to-r from-blue-50/70 to-white space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-extrabold text-sm text-slate-900">
              {isHindi ? 'मास्टर कैटलॉग से थोक उत्पाद अपनाएँ' : 'Adopt from Admin Master Catalogue'}
            </h3>
            <p className="text-xs text-slate-500">
              {isHindi
                ? 'केंद्रीकृत मास्टर उत्पाद चुनकर अपना थोक मूल्य, MOQ और गोदाम स्टॉक सेट करें।'
                : 'Select a centralized master product and configure your wholesale pricing, MOQ & warehouse inventory.'}
            </p>
          </div>
          <input
            value={masterSearch}
            onChange={(e) => setMasterSearch(e.target.value)}
            placeholder={isHindi ? 'मास्टर SKU / ब्रांड खोजें...' : 'Search master SKU / brand...'}
            className="h-9 px-3 border rounded-xl text-xs bg-white min-w-[220px]"
          />
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
          {masterCatalogue.slice(0, 9).map((mp: {
            _id: string;
            name: string;
            brand: string;
            sku: string;
            packSize: string;
            suggestedMrpPaise: number;
            alreadyListed?: boolean;
          }) => (
            <div key={mp._id} className="p-2.5 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <p className="font-bold text-slate-900 truncate">{mp.name}</p>
                <p className="text-[11px] text-slate-500 truncate">{mp.brand} · {mp.packSize} · MRP {formatINR(mp.suggestedMrpPaise)}</p>
              </div>
              <Button
                size="sm"
                disabled={mp.alreadyListed}
                onClick={() => {
                  setSelectedMaster(mp);
                  setAdoptWholesaleRupees(String(Math.max(1, Math.round(((mp.suggestedMrpPaise || 0) * 0.8) / 100))));
                  setAdoptBulkRupees(String(Math.max(1, Math.round(((mp.suggestedMrpPaise || 0) * 0.74) / 100))));
                }}
              >
                {mp.alreadyListed ? (isHindi ? 'अपनाया गया' : 'Adopted') : isHindi ? 'अपनाएँ' : 'Adopt'}
              </Button>
            </div>
          ))}
        </div>

        {selectedMaster && (
          <form
            className="p-3 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-end gap-2.5 text-xs"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const wsPaise = toPaiseInput(Number(adoptWholesaleRupees));
                await api.post('/wholesalers/erp/products', {
                  masterProductId: selectedMaster._id,
                  mrpPaise: selectedMaster.suggestedMrpPaise || wsPaise,
                  sellingPricePaise: wsPaise,
                  wholesalePricePaise: wsPaise,
                  bulkPricePaise: adoptBulkRupees ? toPaiseInput(Number(adoptBulkRupees)) : undefined,
                  moq: Number(adoptMoq || 5),
                  initialStock: Number(adoptStock || 100),
                });
                setSelectedMaster(null);
                notify(isHindi ? 'मास्टर उत्पाद थोक कैटलॉग में जोड़ा गया' : 'Master product added to your wholesale catalog!');
                await Promise.all([
                  qc.invalidateQueries({ queryKey: ['ws-erp-products'] }),
                  qc.invalidateQueries({ queryKey: ['ws-master-catalogue'] }),
                ]);
              } catch (err) {
                notify(getApiError(err));
              }
            }}
          >
            <span className="font-bold text-blue-950 mr-2">{selectedMaster.name}</span>
            <input type="number" required placeholder="Wholesale ₹" value={adoptWholesaleRupees} onChange={(e) => setAdoptWholesaleRupees(e.target.value)} className="h-8 w-24 px-2 border rounded-lg bg-white" />
            <input type="number" placeholder="Bulk ₹" value={adoptBulkRupees} onChange={(e) => setAdoptBulkRupees(e.target.value)} className="h-8 w-24 px-2 border rounded-lg bg-white" />
            <input type="number" required placeholder="MOQ" value={adoptMoq} onChange={(e) => setAdoptMoq(e.target.value)} className="h-8 w-20 px-2 border rounded-lg bg-white" />
            <input type="number" required placeholder="Stock" value={adoptStock} onChange={(e) => setAdoptStock(e.target.value)} className="h-8 w-24 px-2 border rounded-lg bg-white" />
            <Button type="submit" size="sm">{isHindi ? 'जोड़ें' : 'Add SKU'}</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setSelectedMaster(null)}>
              <X className="w-3.5 h-3.5" />
            </Button>
          </form>
        )}

        {productRequests.length > 0 && (
          <div className="pt-2 border-t border-slate-200 space-y-1 text-xs">
            <span className="font-bold text-slate-700">{isHindi ? 'लंबित / समीक्षित अनुरोध' : 'Submitted Product Requests'} ({productRequests.length})</span>
            {productRequests.slice(0, 4).map((rq: { _id: string; name: string; status: string; rejectionReason?: string }) => (
              <div key={rq._id} className="flex items-center justify-between text-[11px] bg-white px-2.5 py-1.5 rounded-lg border border-slate-200">
                <span>
                  <b>{rq.name}</b>
                  {rq.rejectionReason ? ` — ${rq.rejectionReason}` : ''}
                </span>
                <StatusPill status={rq.status} />
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Catalog Filter & List */}
      <Card className="p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isHindi ? 'नाम, SKU, बारकोड से खोजें...' : 'Search product name, SKU, barcode...'}
            className="w-full h-9 pl-9 pr-3 border rounded-xl text-xs"
          />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-9 px-3 border rounded-xl text-xs bg-white">
          <option value="">{isHindi ? 'सभी स्थितियाँ' : 'All Statuses'}</option>
          <option value="active">{isHindi ? 'सक्रिय' : 'Active'}</option>
          <option value="draft">{isHindi ? 'ड्राफ़्ट' : 'Draft'}</option>
          <option value="pending">{isHindi ? 'लंबित' : 'Pending Approval'}</option>
          <option value="inactive">{isHindi ? 'निष्क्रिय' : 'Inactive'}</option>
        </select>
      </Card>

      {isLoading ? (
        <Card className="p-6 text-xs text-slate-500">{isHindi ? 'उत्पाद लोड हो रहे हैं...' : 'Loading products...'}</Card>
      ) : (
        <div className="space-y-4">
          {products.map(
            (p: {
              _id: string;
              name: string;
              brand: string;
              sku: string;
              barcode?: string;
              unit: string;
              packSize: string;
              mrpPaise: number;
              wholesalePricePaise?: number;
              bulkPricePaise?: number;
              gstBps: number;
              moq: number;
              status?: string;
              isActive: boolean;
              expiryDate?: string;
              inventory?: { availableStock: number };
              slabs?: SlabRow[];
            }) => {
              const rows = slabsDraft[p._id] ||
                (p.slabs && p.slabs.length > 0
                  ? p.slabs
                  : [
                      { minQty: p.moq || 1, maxQty: 20, pricePaise: p.wholesalePricePaise || p.mrpPaise },
                      { minQty: 21, pricePaise: p.bulkPricePaise || p.wholesalePricePaise || p.mrpPaise },
                    ]);

              return (
                <Card key={p._id} className="p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap justify-between items-start gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-black text-sm text-slate-900">{p.name}</span>
                        <Badge tone="blue">{p.sku}</Badge>
                        {p.barcode && <Badge>{p.barcode}</Badge>}
                        <StatusPill status={p.status || (p.isActive ? 'active' : 'inactive')} />
                      </div>
                      <p className="text-slate-500 mt-1">
                        {p.brand} · {p.packSize} · GST {(p.gstBps || 0) / 100}% · MOQ {p.moq} · {isHindi ? 'स्टॉक:' : 'Stock:'}{' '}
                        <b>{p.inventory?.availableStock ?? 0}</b>
                        {p.expiryDate ? ` · Exp: ${formatDateIST(p.expiryDate)}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setSelectedProdId(p._id)}>
                        <History className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'मूल्य इतिहास / शेड्यूल' : 'History & Promo Price'}
                      </Button>
                      <Button
                        size="sm"
                        variant={p.isActive ? 'secondary' : 'primary'}
                        onClick={async () => {
                          await api.patch(`/wholesalers/erp/products/${p._id}`, {
                            status: p.isActive ? 'inactive' : 'active',
                          });
                          await qc.invalidateQueries({ queryKey: ['ws-erp-products'] });
                        }}
                      >
                        {p.isActive ? (isHindi ? 'निष्क्रिय करें' : 'Deactivate') : isHindi ? 'सक्रिय करें' : 'Activate'}
                      </Button>
                    </div>
                  </div>

                  {/* Multi-Slab Dynamic Editor */}
                  <div className="bg-slate-50 rounded-xl p-3 space-y-2 border border-slate-200/80">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-700 flex items-center gap-1">
                        <Layers className="w-3.5 h-3.5 text-blue-600" />
                        {isHindi ? 'मात्रा आधारित मूल्य स्लैब (₹)' : 'Quantity-Based Pricing Slabs (₹)'}
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setSlabsDraft({
                              ...slabsDraft,
                              [p._id]: [
                                ...rows,
                                {
                                  minQty: (rows[rows.length - 1]?.minQty || 1) + 15,
                                  pricePaise: rows[rows.length - 1]?.pricePaise || p.wholesalePricePaise || 10000,
                                },
                              ],
                            })
                          }
                        >
                          <Plus className="w-3 h-3 mr-1" /> {isHindi ? 'स्लैब जोड़ें' : 'Add Slab'}
                        </Button>
                        <Button
                          size="sm"
                          onClick={async () => {
                            try {
                              await api.put(`/wholesalers/slabs/${p._id}`, { slabs: rows });
                              await qc.invalidateQueries({ queryKey: ['ws-erp-products'] });
                              notify(isHindi ? `${p.name} के स्लैब अपडेट किए गए` : `Slabs updated for ${p.name}`);
                            } catch (err) {
                              notify(getApiError(err));
                            }
                          }}
                        >
                          {isHindi ? 'स्लैब सहेजें' : 'Save Slabs'}
                        </Button>
                      </div>
                    </div>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      {rows.map((sl, idx) => (
                        <div key={idx} className="p-2 rounded-lg bg-white border border-slate-200 flex items-center gap-1.5">
                          <input
                            type="number"
                            value={sl.minQty}
                            onChange={(e) => {
                              const next = [...rows];
                              next[idx] = { ...next[idx], minQty: Number(e.target.value) };
                              setSlabsDraft({ ...slabsDraft, [p._id]: next });
                            }}
                            className="w-12 h-7 px-1.5 border rounded text-center"
                            title="Min Qty"
                          />
                          <span>–</span>
                          <input
                            type="number"
                            placeholder="+"
                            value={sl.maxQty ?? ''}
                            onChange={(e) => {
                              const next = [...rows];
                              next[idx] = { ...next[idx], maxQty: e.target.value ? Number(e.target.value) : undefined };
                              setSlabsDraft({ ...slabsDraft, [p._id]: next });
                            }}
                            className="w-12 h-7 px-1.5 border rounded text-center"
                            title="Max Qty"
                          />
                          <input
                            type="number"
                            value={Math.round(sl.pricePaise / 100)}
                            onChange={(e) => {
                              const next = [...rows];
                              next[idx] = { ...next[idx], pricePaise: toPaiseInput(Number(e.target.value)) };
                              setSlabsDraft({ ...slabsDraft, [p._id]: next });
                            }}
                            className="w-16 h-7 px-1.5 border rounded font-bold text-blue-700"
                            title="Price (₹)"
                          />
                          {rows.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = rows.filter((_, rIdx) => rIdx !== idx);
                                setSlabsDraft({ ...slabsDraft, [p._id]: next });
                              }}
                              className="text-rose-500 hover:text-rose-700"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </Card>
              );
            }
          )}
        </div>
      )}

      {/* Price History & Scheduled/Promotional Pricing Modal */}
      {selectedProdId && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="max-w-2xl w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-blue-600" />
                {isHindi ? 'निर्धारित / प्रचार मूल्य और इतिहास' : 'Scheduled / Promotional Pricing & History'}
              </h3>
              <button type="button" onClick={() => setSelectedProdId(null)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post(`/wholesalers/erp/products/${selectedProdId}/schedules`, {
                    title: schedForm.title,
                    scheduleType: schedForm.scheduleType,
                    pricePaise: toPaiseInput(Number(schedForm.priceRupees)),
                    minQty: Number(schedForm.minQty || 1),
                    startsAt: schedForm.startsAt,
                    endsAt: schedForm.endsAt,
                  });
                  setSchedForm({ title: '', scheduleType: 'promotional', priceRupees: '', minQty: '10', startsAt: '', endsAt: '' });
                  await qc.invalidateQueries({ queryKey: ['ws-price-history', selectedProdId] });
                  notify(isHindi ? 'शेड्यूल मूल्य सक्रिय किया गया' : 'Scheduled price rule activated');
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="grid sm:grid-cols-3 gap-2.5 text-xs bg-blue-50/60 p-3 rounded-xl border border-blue-100"
            >
              <input required placeholder={isHindi ? 'प्रचार शीर्षक' : 'Schedule / Promo Title'} value={schedForm.title} onChange={(e) => setSchedForm({ ...schedForm, title: e.target.value })} className="h-9 px-2.5 border rounded-lg bg-white" />
              <select value={schedForm.scheduleType} onChange={(e) => setSchedForm({ ...schedForm, scheduleType: e.target.value as 'promotional' })} className="h-9 px-2.5 border rounded-lg bg-white">
                <option value="promotional">{isHindi ? 'प्रचार मूल्य' : 'Promotional'}</option>
                <option value="scheduled">{isHindi ? 'निर्धारित मूल्य' : 'Scheduled'}</option>
                <option value="bulk_discount">{isHindi ? 'बल्क छूट' : 'Bulk Discount'}</option>
              </select>
              <input required type="number" placeholder={isHindi ? 'मूल्य (₹)' : 'Price (₹)'} value={schedForm.priceRupees} onChange={(e) => setSchedForm({ ...schedForm, priceRupees: e.target.value })} className="h-9 px-2.5 border rounded-lg bg-white" />
              <input required type="number" placeholder="Min Qty" value={schedForm.minQty} onChange={(e) => setSchedForm({ ...schedForm, minQty: e.target.value })} className="h-9 px-2.5 border rounded-lg bg-white" />
              <input required type="date" value={schedForm.startsAt} onChange={(e) => setSchedForm({ ...schedForm, startsAt: e.target.value })} className="h-9 px-2.5 border rounded-lg bg-white" />
              <input required type="date" value={schedForm.endsAt} onChange={(e) => setSchedForm({ ...schedForm, endsAt: e.target.value })} className="h-9 px-2.5 border rounded-lg bg-white" />
              <div className="sm:col-span-3">
                <Button size="sm" type="submit">{isHindi ? 'प्रचार मूल्य जोड़ें' : 'Add Price Schedule'}</Button>
              </div>
            </form>

            <div className="space-y-2 text-xs">
              <h4 className="font-bold text-slate-700">{isHindi ? 'सक्रिय मूल्य अनुसूचियाँ' : 'Active Price Schedules'}</h4>
              {(historyData?.schedules || []).map((s: { _id: string; title: string; pricePaise: number; minQty: number; startsAt: string; endsAt: string; isActive: boolean }) => (
                <div key={s._id} className="p-2.5 rounded-xl border flex justify-between items-center">
                  <div>
                    <b>{s.title}</b> · {formatINR(s.pricePaise)} (Min {s.minQty}) · {formatDateIST(s.startsAt)} – {formatDateIST(s.endsAt)}
                  </div>
                  <StatusPill status={s.isActive ? 'active' : 'inactive'} />
                </div>
              ))}
            </div>

            <div className="space-y-2 text-xs">
              <h4 className="font-bold text-slate-700">{isHindi ? 'मूल्य परिवर्तन लॉग' : 'Price Audit History'}</h4>
              {(historyData?.history || []).map((h: { _id: string; priceType: string; previousPricePaise: number; newPricePaise: number; reason?: string; changedByName?: string; createdAt: string }) => (
                <div key={h._id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex justify-between">
                  <div>
                    <span className="font-bold uppercase text-blue-700">{h.priceType}</span>: {formatINR(h.previousPricePaise)} → <b>{formatINR(h.newPricePaise)}</b>
                    {h.reason ? ` (${h.reason})` : ''}
                  </div>
                  <span className="text-slate-500">{h.changedByName || ''} · {formatDateIST(h.createdAt)}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
