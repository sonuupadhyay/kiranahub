import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Boxes, Warehouse } from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';
import { formatDateIST } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';

export function WholesalerInventoryWarehouseModule({
  mode,
  initialStockFilter,
  notify,
}: {
  mode: 'inventory' | 'warehouses';
  initialStockFilter?: 'all' | 'low' | 'out' | 'expired';
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();

  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'out' | 'expired'>(initialStockFilter || 'all');
  useEffect(() => {
    if (initialStockFilter) setStockFilter(initialStockFilter);
  }, [initialStockFilter]);
  const [movementForm, setMovementForm] = useState({
    productId: '',
    warehouseId: '',
    type: 'stock_in' as 'stock_in' | 'stock_out' | 'damaged' | 'expired' | 'adjustment',
    qty: '50',
    batchNo: '',
    expiryDate: '',
    notes: '',
  });
  const [transferForm, setTransferForm] = useState({
    productId: '',
    fromWarehouseId: '',
    toWarehouseId: '',
    qty: '10',
    notes: '',
  });
  const [whForm, setWhForm] = useState({
    code: '',
    name: '',
    address: '',
    city: 'Bhopal',
    pincode: '462001',
    managerName: '',
    managerMobile: '',
    capacityUnits: '10000',
  });

  const { data: products = [] } = useQuery({
    queryKey: ['ws-erp-products'],
    queryFn: async () => (await api.get('/wholesalers/erp/products')).data.data,
  });

  const { data: warehouses = [] } = useQuery({
    queryKey: ['ws-warehouses'],
    queryFn: async () => (await api.get('/wholesalers/erp/warehouses')).data.data,
  });

  const { data: movements = [] } = useQuery({
    queryKey: ['ws-inventory-movements'],
    queryFn: async () => (await api.get('/wholesalers/erp/inventory/movements')).data.data,
  });

  const filteredProducts = products.filter((p: { expiryDate?: string; inventory?: { availableStock: number; lowStockThreshold: number; expiredStock?: number } }) => {
    const avail = p.inventory?.availableStock ?? 0;
    const thresh = p.inventory?.lowStockThreshold ?? 20;
    if (stockFilter === 'out') return avail <= 0;
    if (stockFilter === 'low') return avail > 0 && avail <= thresh;
    if (stockFilter === 'expired') {
      const hasExpiredQty = (p.inventory?.expiredStock ?? 0) > 0;
      const pastExpiry = p.expiryDate ? new Date(p.expiryDate) <= new Date() : false;
      return hasExpiredQty || pastExpiry;
    }
    return true;
  });

  if (mode === 'warehouses') {
    return (
      <div className="space-y-5">
        <Card className="p-5 space-y-4">
          <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
            <Warehouse className="w-5 h-5 text-blue-600" />
            {isHindi ? '+ नया गोदाम जोड़ें (Multi-Warehouse)' : '+ Add Warehouse / Godown Location'}
          </h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/wholesalers/erp/warehouses', {
                  ...whForm,
                  capacityUnits: Number(whForm.capacityUnits || 10000),
                });
                setWhForm({ code: '', name: '', address: '', city: 'Bhopal', pincode: '462001', managerName: '', managerMobile: '', capacityUnits: '10000' });
                await qc.invalidateQueries({ queryKey: ['ws-warehouses'] });
                notify(isHindi ? 'गोदाम सफलतापूर्वक जोड़ा गया' : 'Warehouse created');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
          >
            <input required placeholder={isHindi ? 'कोड (उदा. BHO-02)' : 'Code (e.g. BHO-02)'} value={whForm.code} onChange={(e) => setWhForm({ ...whForm, code: e.target.value })} className="h-10 px-3 border rounded-xl font-mono uppercase" />
            <input required placeholder={isHindi ? 'गोदाम का नाम' : 'Warehouse Name'} value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} className="h-10 px-3 border rounded-xl" />
            <input required placeholder={isHindi ? 'पूरा पता' : 'Address'} value={whForm.address} onChange={(e) => setWhForm({ ...whForm, address: e.target.value })} className="h-10 px-3 border rounded-xl sm:col-span-2" />
            <input required placeholder={isHindi ? 'शहर' : 'City'} value={whForm.city} onChange={(e) => setWhForm({ ...whForm, city: e.target.value })} className="h-10 px-3 border rounded-xl" />
            <input required maxLength={6} placeholder="Pincode" value={whForm.pincode} onChange={(e) => setWhForm({ ...whForm, pincode: e.target.value.replace(/\D/g, '') })} className="h-10 px-3 border rounded-xl font-mono" />
            <input placeholder={isHindi ? 'प्रबंधक का नाम' : 'Manager Name'} value={whForm.managerName} onChange={(e) => setWhForm({ ...whForm, managerName: e.target.value })} className="h-10 px-3 border rounded-xl" />
            <input type="number" placeholder={isHindi ? 'क्षमता (इकाइयाँ)' : 'Capacity (Units)'} value={whForm.capacityUnits} onChange={(e) => setWhForm({ ...whForm, capacityUnits: e.target.value })} className="h-10 px-3 border rounded-xl" />
            <div className="sm:col-span-2 lg:col-span-4">
              <Button type="submit">{isHindi ? 'गोदाम जोड़ें' : 'Save Warehouse'}</Button>
            </div>
          </form>
        </Card>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {warehouses.map((w: { _id: string; code: string; name: string; address: string; city: string; pincode: string; managerName?: string; capacityUnits: number; isPrimary: boolean; isActive: boolean }) => (
            <Card key={w._id} className="p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <Badge tone="blue">{w.code}</Badge>
                <div className="flex items-center gap-1.5">
                  {w.isPrimary && <Badge tone="amber">{isHindi ? 'मुख्य' : 'Primary'}</Badge>}
                  <StatusPill status={w.isActive ? 'active' : 'inactive'} />
                </div>
              </div>
              <h3 className="font-black text-sm text-slate-900">{w.name}</h3>
              <p className="text-slate-600">{w.address}, {w.city} - {w.pincode}</p>
              <p className="text-slate-500">
                {isHindi ? 'प्रबंधक:' : 'Manager:'} <b>{w.managerName || '—'}</b> · {isHindi ? 'क्षमता:' : 'Capacity:'} <b>{w.capacityUnits}</b>
              </p>
            </Card>
          ))}
        </div>

        {/* Inter-Warehouse Stock Transfer */}
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-blue-600" />
            {isHindi ? 'अंतर-गोदाम स्टॉक स्थानांतरण' : 'Inter-Warehouse Stock Transfer'}
          </h3>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/wholesalers/erp/warehouses/transfer', {
                  productId: transferForm.productId || products[0]?._id,
                  fromWarehouseId: transferForm.fromWarehouseId || warehouses[0]?._id,
                  toWarehouseId: transferForm.toWarehouseId || warehouses[1]?._id || warehouses[0]?._id,
                  qty: Number(transferForm.qty),
                  notes: transferForm.notes || undefined,
                });
                await Promise.all([
                  qc.invalidateQueries({ queryKey: ['ws-erp-products'] }),
                  qc.invalidateQueries({ queryKey: ['ws-inventory-movements'] }),
                ]);
                notify(isHindi ? 'स्टॉक स्थानांतरण पूरा हुआ' : 'Warehouse stock transfer recorded');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs"
          >
            <select value={transferForm.productId || products[0]?._id || ''} onChange={(e) => setTransferForm({ ...transferForm, productId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
              {products.map((p: { _id: string; name: string }) => <option key={p._id} value={p._id}>{p.name}</option>)}
            </select>
            <select value={transferForm.fromWarehouseId || warehouses[0]?._id || ''} onChange={(e) => setTransferForm({ ...transferForm, fromWarehouseId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
              {warehouses.map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>From: {w.name}</option>)}
            </select>
            <select value={transferForm.toWarehouseId || warehouses[1]?._id || warehouses[0]?._id || ''} onChange={(e) => setTransferForm({ ...transferForm, toWarehouseId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
              {warehouses.map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>To: {w.name}</option>)}
            </select>
            <input required type="number" min={1} value={transferForm.qty} onChange={(e) => setTransferForm({ ...transferForm, qty: e.target.value })} className="h-10 px-3 border rounded-xl" placeholder="Qty" />
            <Button type="submit">{isHindi ? 'स्थानांतरण करें' : 'Transfer Stock'}</Button>
          </form>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Stock Movement Action Card */}
      <Card className="p-5 space-y-4">
        <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
          <Boxes className="w-5 h-5 text-blue-600" />
          {isHindi ? 'स्टॉक-इन / स्टॉक-आउट / समायोजन रिकॉर्ड करें' : 'Record Stock-In, Stock-Out, Damage or Audit Adjustment'}
        </h2>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const pid = movementForm.productId || products[0]?._id;
              if (!pid) return;
              await api.post(`/wholesalers/erp/inventory/${pid}/movement`, {
                type: movementForm.type,
                qty: Number(movementForm.qty),
                warehouseId: movementForm.warehouseId || warehouses[0]?._id,
                batchNo: movementForm.batchNo || undefined,
                expiryDate: movementForm.expiryDate || undefined,
                notes: movementForm.notes || `Manual ${movementForm.type}`,
              });
              setMovementForm((m) => ({ ...m, batchNo: '', notes: '' }));
              await Promise.all([
                qc.invalidateQueries({ queryKey: ['ws-erp-products'] }),
                qc.invalidateQueries({ queryKey: ['ws-inventory-movements'] }),
              ]);
              notify(isHindi ? 'इन्वेंट्री मूवमेंट लेज़र में दर्ज किया गया' : 'Inventory movement logged to audit ledger');
            } catch (err) {
              notify(getApiError(err));
            }
          }}
          className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
        >
          <select value={movementForm.productId || products[0]?._id || ''} onChange={(e) => setMovementForm({ ...movementForm, productId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
            {products.map((p: { _id: string; name: string; sku: string }) => <option key={p._id} value={p._id}>{p.name} ({p.sku})</option>)}
          </select>
          <select value={movementForm.warehouseId || warehouses[0]?._id || ''} onChange={(e) => setMovementForm({ ...movementForm, warehouseId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
            {warehouses.map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>{w.name}</option>)}
          </select>
          <select value={movementForm.type} onChange={(e) => setMovementForm({ ...movementForm, type: e.target.value as 'stock_in' })} className="h-10 px-3 border rounded-xl bg-white">
            <option value="stock_in">{isHindi ? 'स्टॉक इन (आवक)' : 'Stock In'}</option>
            <option value="stock_out">{isHindi ? 'स्टॉक आउट (जावक)' : 'Stock Out'}</option>
            <option value="damaged">{isHindi ? 'क्षतिग्रस्त (Damaged)' : 'Damaged'}</option>
            <option value="expired">{isHindi ? 'समाप्त / एक्सपायर्ड (Expired)' : 'Expired Stock'}</option>
            <option value="adjustment">{isHindi ? 'स्टॉक मिलान (Set Total)' : 'Adjustment (Set Total)'}</option>
          </select>
          <input required type="number" min={1} placeholder="Qty" value={movementForm.qty} onChange={(e) => setMovementForm({ ...movementForm, qty: e.target.value })} className="h-10 px-3 border rounded-xl" />
          <input placeholder={isHindi ? 'बैच नंबर' : 'Batch No'} value={movementForm.batchNo} onChange={(e) => setMovementForm({ ...movementForm, batchNo: e.target.value })} className="h-10 px-3 border rounded-xl font-mono" />
          <input type="date" value={movementForm.expiryDate} onChange={(e) => setMovementForm({ ...movementForm, expiryDate: e.target.value })} className="h-10 px-3 border rounded-xl" title="Expiry Date" />
          <input required placeholder={isHindi ? 'टिप्पणी / संदर्भ *' : 'Remarks / Reference *'} value={movementForm.notes} onChange={(e) => setMovementForm({ ...movementForm, notes: e.target.value })} className="h-10 px-3 border rounded-xl sm:col-span-2" />
          <div className="sm:col-span-2 lg:col-span-4">
            <Button type="submit">{isHindi ? 'इन्वेंट्री मूवमेंट सहेजें' : 'Submit Inventory Movement'}</Button>
          </div>
        </form>
      </Card>

      {/* Current Stock by Product & Warehouse */}
      <Card className="p-5 space-y-3">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'वर्तमान गोदाम स्टॉक स्थिति' : 'Current Warehouse Stock Levels'}</h3>
          <div className="flex gap-1.5 text-xs">
            {(['all', 'low', 'out', 'expired'] as const).map((f) => (
              <button key={f} type="button" onClick={() => setStockFilter(f)} className={`px-3 py-1 rounded-lg font-bold ${stockFilter === f ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
                {f === 'all' ? (isHindi ? 'सभी' : 'All') : f === 'low' ? (isHindi ? 'कम स्टॉक' : 'Low Stock') : f === 'expired' ? (isHindi ? 'एक्सपायर्ड' : 'Expired') : isHindi ? 'स्टॉक समाप्त' : 'Out of Stock'}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b text-slate-500 uppercase">
              <tr>
                <th className="py-2 pr-3">{isHindi ? 'उत्पाद' : 'Product'}</th>
                <th className="pr-3">{isHindi ? 'कुल' : 'Total'}</th>
                <th className="pr-3">{isHindi ? 'आरक्षित' : 'Reserved'}</th>
                <th className="pr-3">{isHindi ? 'उपलब्ध' : 'Available'}</th>
                <th className="pr-3">{isHindi ? 'क्षतिग्रस्त' : 'Damaged'}</th>
                <th className="pr-3">{isHindi ? 'एक्सपायर्ड' : 'Expired'}</th>
                <th>{isHindi ? 'गोदाम विवरण' : 'Warehouses'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredProducts.map((p: { _id: string; name: string; sku: string; inventory?: { totalStock: number; reservedStock: number; availableStock: number; damagedStock?: number; expiredStock?: number; warehouseStocks?: Array<{ warehouseName: string; qty: number }> } }) => (
                <tr key={p._id}>
                  <td className="py-2.5 pr-3 font-bold text-slate-900">{p.name} <span className="text-slate-400 font-mono">({p.sku})</span></td>
                  <td className="pr-3">{p.inventory?.totalStock ?? 0}</td>
                  <td className="pr-3">{p.inventory?.reservedStock ?? 0}</td>
                  <td className="pr-3 font-black text-blue-700">{p.inventory?.availableStock ?? 0}</td>
                  <td className="pr-3">{p.inventory?.damagedStock ?? 0}</td>
                  <td className="pr-3 text-rose-600 font-semibold">{p.inventory?.expiredStock ?? 0}</td>
                  <td className="text-slate-500">
                    {(p.inventory?.warehouseStocks || []).map((ws) => `${ws.warehouseName}: ${ws.qty}`).join(' | ') || 'Main Godown'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Complete Stock Movement Audit Ledger */}
      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-black text-slate-900">{isHindi ? 'इन्वेंट्री ऑडिट लेज़र और स्टॉक इतिहास' : 'Inventory Audit Ledger & Stock History'}</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b text-slate-500 uppercase">
              <tr>
                <th className="py-2 pr-3">{isHindi ? 'तिथि' : 'Date'}</th>
                <th className="pr-3">{isHindi ? 'उत्पाद' : 'Product'}</th>
                <th className="pr-3">{isHindi ? 'गोदाम' : 'Warehouse'}</th>
                <th className="pr-3">{isHindi ? 'प्रकार' : 'Type'}</th>
                <th className="pr-3">{isHindi ? 'मात्रा' : 'Delta'}</th>
                <th className="pr-3">{isHindi ? 'स्टॉक परिवर्तन' : 'Prev → New'}</th>
                <th className="pr-3">{isHindi ? 'संदर्भ' : 'Ref'}</th>
                <th>{isHindi ? 'स्टाफ़ / टिप्पणी' : 'Staff & Remarks'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {movements.map((m: { _id: string; createdAt: string; productId?: { name?: string; sku?: string }; warehouseName?: string; type: string; deltaQty: number; previousStock?: number; updatedStock?: number; referenceId?: string; staffMemberName?: string; notes?: string }) => (
                <tr key={m._id}>
                  <td className="py-2 pr-3 text-slate-500">{formatDateIST(m.createdAt)}</td>
                  <td className="pr-3 font-bold">{m.productId?.name || 'SKU'}</td>
                  <td className="pr-3">{m.warehouseName || 'Main'}</td>
                  <td className="pr-3"><Badge tone={m.deltaQty >= 0 ? 'blue' : 'amber'}>{m.type}</Badge></td>
                  <td className="pr-3 font-mono font-bold">{m.deltaQty >= 0 ? `+${m.deltaQty}` : m.deltaQty}</td>
                  <td className="pr-3 font-mono">{m.previousStock ?? '—'} → {m.updatedStock ?? '—'}</td>
                  <td className="pr-3 font-mono">{m.referenceId || '—'}</td>
                  <td className="text-slate-600">{m.staffMemberName ? `${m.staffMemberName}: ` : ''}{m.notes || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
