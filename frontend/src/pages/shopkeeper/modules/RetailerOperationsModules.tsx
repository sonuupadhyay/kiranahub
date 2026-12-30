import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Download,
  IndianRupee,
  Landmark,
  Package,
  Percent,
  Plus,
  ShieldCheck,
  Tag,
  Trash2,
  Truck,
  Upload,
  Users,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useLanguage } from '../../../hooks/useLanguage';
import { formatINR } from '../../../utils/format';
import { Badge, Button, Card } from '../../../components/ui/Primitives';
import { BankFormValue, BankIfscSelector, IfscState, isBankFormStepValid } from '../../../components/ui/BankIfscSelector';

export function RetailerOperationsModule({
  view,
  shop,
  onSuccess,
  onError,
}: {
  view:
    | 'pricing'
    | 'inventory_movements'
    | 'packaging'
    | 'delivery'
    | 'customers'
    | 'commission'
    | 'finance'
    | 'promotions'
    | 'reports'
    | 'staff'
    | 'documents'
    | 'settings';
  shop: any;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);

  // Pricing state
  const [editPriceId, setEditPriceId] = useState<string | null>(null);
  const [priceForm, setPriceForm] = useState({ mrpRupees: '', sellingRupees: '', costRupees: '', reason: '' });
  const [schedForm, setSchedForm] = useState({ productId: '', mrpRupees: '', sellingRupees: '', effectiveFrom: '', reason: '' });

  // Inventory batch / writeoff state
  const [batchForm, setBatchForm] = useState({ productId: '', quantity: '10', batchNo: '', expiryDate: '', purchaseRupees: '' });
  const [writeoffForm, setWriteoffForm] = useState({ productId: '', quantity: '1', status: 'damaged' as 'damaged' | 'expired', notes: '' });

  // Packaging state
  const [packForm, setPackForm] = useState({
    defaultPackagingType: shop?.packagingConfig?.defaultPackagingType || 'Carry Bag',
    requireSealVerification: Boolean(shop?.packagingConfig?.requireSealVerification),
    autoPrintSlip: shop?.packagingConfig?.autoPrintSlip !== false,
  });

  // Delivery config state
  const [delivForm, setDelivForm] = useState({
    defaultCarrier: (shop?.deliveryConfig?.defaultCarrier || 'shop_rider') as 'shop_rider' | 'platform_partner' | 'delhivery_one',
    delhiveryClientCode: shop?.deliveryConfig?.delhiveryClientCode || '',
    baseFeeRupees: String(Math.round((shop?.deliveryConfig?.baseFeePaise ?? shop?.deliveryFeePaise ?? 2000) / 100)),
    freeAboveRupees: String(Math.round((shop?.deliveryConfig?.freeAbovePaise ?? shop?.freeDeliveryAbovePaise ?? 49900) / 100)),
    maxRadiusKm: String(shop?.deliveryConfig?.maxRadiusKm ?? shop?.deliveryRadiusKm ?? 6),
  });

  // Finance bank details state
  const [bankForm, setBankForm] = useState<BankFormValue>({
    accountHolderName: '',
    accountNumber: '',
    confirmAccountNumber: '',
    bankName: '',
    bankCode: '',
    ifscCode: '',
    upiId: '',
    ifscDetails: null,
  });
  const [bankIfscState, setBankIfscState] = useState<IfscState>('idle');

  // Promotion form state
  const [promoForm, setPromoForm] = useState({
    code: '',
    title: '',
    discountType: 'percentage' as 'percentage' | 'flat',
    discountValue: '10',
    minOrderRupees: '199',
  });

  // Reports preset
  const [repPreset, setRepPreset] = useState('last_30_days');

  // Staff forms
  const [staffForm, setStaffForm] = useState({ fullName: '', mobile: '', email: '', password: '', roleCode: 'store_manager' });
  const [customRoleForm, setCustomRoleForm] = useState({ name: '', permissions: ['dashboard.view', 'orders.b2c.manage'] as string[] });

  // Settings prefs
  const [notifPrefs, setNotifPrefs] = useState({
    orders: shop?.notificationPrefs?.orders !== false,
    lowStock: shop?.notificationPrefs?.lowStock !== false,
    b2bOrders: shop?.notificationPrefs?.b2bOrders !== false,
    khataDue: shop?.notificationPrefs?.khataDue !== false,
    payouts: shop?.notificationPrefs?.payouts !== false,
    promotions: shop?.notificationPrefs?.promotions !== false,
    smsEnabled: shop?.notificationPrefs?.smsEnabled !== false,
    emailEnabled: shop?.notificationPrefs?.emailEnabled !== false,
  });

  // Conditional queries per active module
  const { data: pricingData } = useQuery({
    queryKey: ['retailer-erp-pricing'],
    queryFn: async () => (await api.get('/shopkeeper/erp/pricing')).data.data,
    enabled: view === 'pricing',
  });

  const { data: invData } = useQuery({
    queryKey: ['retailer-erp-inventory'],
    queryFn: async () => (await api.get('/shopkeeper/erp/inventory/overview')).data.data,
    enabled: view === 'inventory_movements',
  });

  const { data: packData } = useQuery({
    queryKey: ['retailer-erp-packaging'],
    queryFn: async () => (await api.get('/shopkeeper/erp/packaging/orders')).data.data,
    enabled: view === 'packaging',
  });

  const { data: delivData } = useQuery({
    queryKey: ['retailer-erp-delivery'],
    queryFn: async () => (await api.get('/shopkeeper/erp/delivery/overview')).data.data,
    enabled: view === 'delivery',
  });

  const { data: customers = [] } = useQuery({
    queryKey: ['retailer-erp-customers'],
    queryFn: async () => (await api.get('/shopkeeper/erp/customers')).data.data,
    enabled: view === 'customers',
  });

  const { data: commissionData } = useQuery({
    queryKey: ['retailer-erp-commission'],
    queryFn: async () => (await api.get('/shopkeeper/erp/commission')).data.data,
    enabled: view === 'commission',
  });

  const { data: financeData } = useQuery({
    queryKey: ['retailer-erp-finance'],
    queryFn: async () => (await api.get('/shopkeeper/erp/finance/overview')).data.data,
    enabled: view === 'finance',
  });

  const { data: coupons = [] } = useQuery({
    queryKey: ['retailer-erp-promotions'],
    queryFn: async () => (await api.get('/shopkeeper/erp/promotions')).data.data,
    enabled: view === 'promotions',
  });

  const { data: reportsData } = useQuery({
    queryKey: ['retailer-erp-reports', repPreset],
    queryFn: async () => (await api.get(`/shopkeeper/erp/reports/summary?preset=${repPreset}`)).data.data,
    enabled: view === 'reports',
  });

  const { data: rolesData } = useQuery({
    queryKey: ['retailer-erp-staff-roles'],
    queryFn: async () => (await api.get('/shopkeeper/erp/staff/roles')).data.data,
    enabled: view === 'staff',
  });

  const { data: staffMembers = [] } = useQuery({
    queryKey: ['retailer-erp-staff-members'],
    queryFn: async () => (await api.get('/shopkeeper/erp/staff/members')).data.data,
    enabled: view === 'staff',
  });

  const { data: staffAudit = [] } = useQuery({
    queryKey: ['retailer-erp-staff-audit'],
    queryFn: async () => (await api.get('/shopkeeper/erp/staff/audit-logs')).data.data,
    enabled: view === 'staff',
  });

  const { data: docsData } = useQuery({
    queryKey: ['retailer-erp-docs'],
    queryFn: async () => (await api.get('/shopkeeper/erp/documents')).data.data,
    enabled: view === 'documents',
  });

  const { data: sessions = [] } = useQuery({
    queryKey: ['auth-sessions'],
    queryFn: async () => (await api.get('/auth/sessions')).data.data,
    enabled: view === 'settings',
  });

  if (view === 'pricing') {
    const products = pricingData?.products || [];
    const history = pricingData?.history || [];
    const schedules = pricingData?.schedules || [];
    return (
      <div className="space-y-5">
        <Card className="p-5 space-y-4">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <IndianRupee className="w-4 h-4 text-blue-600" />
            {isHindi ? 'खुदरा मूल्य, छूट और मार्जिन प्रबंधन' : 'Retail Pricing, Discount & Margin Table'}
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left p-2.5">Product</th>
                  <th className="text-right p-2.5">Cost</th>
                  <th className="text-right p-2.5">MRP</th>
                  <th className="text-right p-2.5">Selling</th>
                  <th className="text-right p-2.5">Margin</th>
                  <th className="text-right p-2.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((p: any) => {
                  const isEditing = editPriceId === p._id;
                  const cost = p.wholesalePricePaise || 0;
                  const marginPct = cost > 0 ? Math.round(((p.sellingPricePaise - cost) / p.sellingPricePaise) * 100) : null;
                  return (
                    <tr key={p._id}>
                      <td className="p-2.5 font-bold text-slate-900">{p.name}<div className="text-[10px] text-slate-400">{p.sku}</div></td>
                      <td className="p-2.5 text-right">{cost > 0 ? formatINR(cost) : '—'}</td>
                      <td className="p-2.5 text-right">{formatINR(p.mrpPaise)}</td>
                      <td className="p-2.5 text-right font-black text-blue-700">{formatINR(p.sellingPricePaise)}</td>
                      <td className="p-2.5 text-right">
                        {marginPct !== null ? <Badge tone={marginPct >= 10 ? 'green' : 'amber'}>{marginPct}%</Badge> : <Badge tone="slate">No Cost</Badge>}
                      </td>
                      <td className="p-2.5 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditPriceId(isEditing ? null : p._id);
                            setPriceForm({
                              mrpRupees: String(Math.round(p.mrpPaise / 100)),
                              sellingRupees: String(Math.round(p.sellingPricePaise / 100)),
                              costRupees: cost ? String(Math.round(cost / 100)) : '',
                              reason: 'Store price update',
                            });
                          }}
                        >
                          {isEditing ? (isHindi ? 'बंद करें' : 'Close') : isHindi ? 'बदलें' : 'Edit'}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {editPriceId && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                try {
                  await api.patch(`/shopkeeper/erp/pricing/${editPriceId}`, {
                    mrpPaise: Math.round(Number(priceForm.mrpRupees) * 100),
                    sellingPricePaise: Math.round(Number(priceForm.sellingRupees) * 100),
                    costPricePaise: priceForm.costRupees ? Math.round(Number(priceForm.costRupees) * 100) : undefined,
                    reason: priceForm.reason || 'Manual retail price update',
                  });
                  setEditPriceId(null);
                  await qc.invalidateQueries({ queryKey: ['retailer-erp-pricing'] });
                  onSuccess(isHindi ? 'मूल्य अपडेट व इतिहास में दर्ज हुआ।' : 'Price updated & audit history recorded.');
                } catch (err) {
                  onError(getApiError(err));
                } finally {
                  setBusy(false);
                }
              }}
              className="p-4 rounded-2xl bg-sky-50 border border-sky-200 grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs"
            >
              <input required type="number" placeholder="MRP ₹" value={priceForm.mrpRupees} onChange={(e) => setPriceForm({ ...priceForm, mrpRupees: e.target.value })} className="h-9 px-3 rounded-xl border bg-white" />
              <input required type="number" placeholder="Selling ₹" value={priceForm.sellingRupees} onChange={(e) => setPriceForm({ ...priceForm, sellingRupees: e.target.value })} className="h-9 px-3 rounded-xl border bg-white" />
              <input type="number" placeholder="Cost ₹ (opt)" value={priceForm.costRupees} onChange={(e) => setPriceForm({ ...priceForm, costRupees: e.target.value })} className="h-9 px-3 rounded-xl border bg-white" />
              <input placeholder="Reason" value={priceForm.reason} onChange={(e) => setPriceForm({ ...priceForm, reason: e.target.value })} className="h-9 px-3 rounded-xl border bg-white" />
              <Button size="sm" type="submit" loading={busy}>{isHindi ? 'सेव करें' : 'Save Price'}</Button>
            </form>
          )}
        </Card>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="p-5 space-y-3">
            <h4 className="text-sm font-black text-slate-900">{isHindi ? 'भविष्य मूल्य शेड्यूल करें' : 'Schedule Future Price Change'}</h4>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/shopkeeper/erp/pricing/schedule', {
                    productId: schedForm.productId || products[0]?._id,
                    mrpPaise: Math.round(Number(schedForm.mrpRupees) * 100),
                    sellingPricePaise: Math.round(Number(schedForm.sellingRupees) * 100),
                    effectiveFrom: schedForm.effectiveFrom,
                    reason: schedForm.reason,
                  });
                  await qc.invalidateQueries({ queryKey: ['retailer-erp-pricing'] });
                  onSuccess(isHindi ? 'शेड्यूल मूल्य सेव हो गया।' : 'Scheduled price rule created.');
                } catch (err) {
                  onError(getApiError(err));
                }
              }}
              className="space-y-2.5 text-xs"
            >
              <select value={schedForm.productId || products[0]?._id || ''} onChange={(e) => setSchedForm({ ...schedForm, productId: e.target.value })} className="w-full h-9 px-3 rounded-xl border bg-white">
                {products.map((p: any) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
              <div className="grid grid-cols-3 gap-2">
                <input required type="number" placeholder="MRP ₹" value={schedForm.mrpRupees} onChange={(e) => setSchedForm({ ...schedForm, mrpRupees: e.target.value })} className="h-9 px-2.5 rounded-xl border" />
                <input required type="number" placeholder="Selling ₹" value={schedForm.sellingRupees} onChange={(e) => setSchedForm({ ...schedForm, sellingRupees: e.target.value })} className="h-9 px-2.5 rounded-xl border" />
                <input required type="datetime-local" value={schedForm.effectiveFrom} onChange={(e) => setSchedForm({ ...schedForm, effectiveFrom: e.target.value })} className="h-9 px-2 rounded-xl border" />
              </div>
              <Button size="sm" type="submit">{isHindi ? 'शेड्यूल सेव करें' : 'Save Price Schedule'}</Button>
            </form>
            {schedules.length > 0 && <div className="text-[11px] text-slate-600">{schedules.length} active scheduled rule(s).</div>}
          </Card>

          <Card className="p-5 space-y-2.5">
            <h4 className="text-sm font-black text-slate-900">{isHindi ? 'मूल्य परिवर्तन इतिहास' : 'Audited Price Change History'}</h4>
            <div className="space-y-2 max-h-56 overflow-y-auto text-xs">
              {history.length === 0 ? (
                <p className="text-slate-400">{isHindi ? 'अभी कोई मूल्य परिवर्तन लॉग नहीं।' : 'No price changes recorded yet.'}</p>
              ) : (
                history.map((h: any) => (
                  <div key={h._id} className="p-2.5 rounded-xl bg-slate-50 flex justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900">{h.productName}</div>
                      <div className="text-[11px] text-slate-500">{h.changeReason} • by {h.changedByName}</div>
                    </div>
                    <div className="text-right font-mono">
                      {formatINR(h.previousSellingPaise)} → <strong className="text-blue-700">{formatINR(h.newSellingPaise)}</strong>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>
    );
  }

  if (view === 'inventory_movements') {
    const inventories = invData?.inventories || [];
    const movements = invData?.movements || [];
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Plus className="w-4 h-4 text-emerald-600" />
              {isHindi ? 'नया स्टॉक बैच जोड़ें (Batch Receive)' : 'Receive New Stock Batch'}
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/shopkeeper/erp/inventory/receive-batch', {
                    productId: batchForm.productId || inventories[0]?.productId?._id,
                    quantity: Number(batchForm.quantity) || 1,
                    batchNo: batchForm.batchNo.trim(),
                    expiryDate: batchForm.expiryDate || undefined,
                    purchasePricePaise: batchForm.purchaseRupees ? Math.round(Number(batchForm.purchaseRupees) * 100) : undefined,
                  });
                  setBatchForm({ productId: '', quantity: '10', batchNo: '', expiryDate: '', purchaseRupees: '' });
                  await qc.invalidateQueries({ queryKey: ['retailer-erp-inventory'] });
                  onSuccess(isHindi ? 'बैच स्टॉक जोड़ा गया।' : 'Batch added to store inventory.');
                } catch (err) {
                  onError(getApiError(err));
                }
              }}
              className="grid grid-cols-2 gap-2.5 text-xs"
            >
              <select value={batchForm.productId || inventories[0]?.productId?._id || ''} onChange={(e) => setBatchForm({ ...batchForm, productId: e.target.value })} className="col-span-2 h-9 px-3 rounded-xl border bg-white">
                {inventories.map((i: any) => <option key={i._id} value={i.productId?._id}>{i.productId?.name} ({i.availableStock} avail)</option>)}
              </select>
              <input required placeholder="Batch No (e.g. B-201)" value={batchForm.batchNo} onChange={(e) => setBatchForm({ ...batchForm, batchNo: e.target.value })} className="h-9 px-3 rounded-xl border" />
              <input required type="number" min={1} placeholder="Qty" value={batchForm.quantity} onChange={(e) => setBatchForm({ ...batchForm, quantity: e.target.value })} className="h-9 px-3 rounded-xl border" />
              <input type="date" value={batchForm.expiryDate} onChange={(e) => setBatchForm({ ...batchForm, expiryDate: e.target.value })} className="h-9 px-3 rounded-xl border" />
              <input type="number" placeholder="Cost/Unit ₹ (opt)" value={batchForm.purchaseRupees} onChange={(e) => setBatchForm({ ...batchForm, purchaseRupees: e.target.value })} className="h-9 px-3 rounded-xl border" />
              <Button size="sm" type="submit" className="col-span-2">{isHindi ? 'बैच जोड़ें' : 'Add Batch & Record Movement'}</Button>
            </form>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600" />
              {isHindi ? 'क्षतिग्रस्त / एक्सपायर्ड स्टॉक दर्ज करें' : 'Write-Off Damaged / Expired Stock'}
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/shopkeeper/erp/inventory/mark-status', {
                    productId: writeoffForm.productId || inventories[0]?.productId?._id,
                    quantity: Number(writeoffForm.quantity) || 1,
                    status: writeoffForm.status,
                    notes: writeoffForm.notes,
                  });
                  setWriteoffForm({ productId: '', quantity: '1', status: 'damaged', notes: '' });
                  await qc.invalidateQueries({ queryKey: ['retailer-erp-inventory'] });
                  onSuccess(isHindi ? 'क्षतिग्रस्त/एक्सपायर्ड स्टॉक अपडेट हुआ।' : 'Damaged/expired stock updated atomically.');
                } catch (err) {
                  onError(getApiError(err));
                }
              }}
              className="grid grid-cols-2 gap-2.5 text-xs"
            >
              <select value={writeoffForm.productId || inventories[0]?.productId?._id || ''} onChange={(e) => setWriteoffForm({ ...writeoffForm, productId: e.target.value })} className="col-span-2 h-9 px-3 rounded-xl border bg-white">
                {inventories.map((i: any) => <option key={i._id} value={i.productId?._id}>{i.productId?.name}</option>)}
              </select>
              <select value={writeoffForm.status} onChange={(e) => setWriteoffForm({ ...writeoffForm, status: e.target.value as any })} className="h-9 px-3 rounded-xl border bg-white">
                <option value="damaged">Damaged Stock</option>
                <option value="expired">Expired Stock</option>
              </select>
              <input required type="number" min={1} placeholder="Qty" value={writeoffForm.quantity} onChange={(e) => setWriteoffForm({ ...writeoffForm, quantity: e.target.value })} className="h-9 px-3 rounded-xl border" />
              <input required minLength={3} placeholder="Reason / Inspection Note" value={writeoffForm.notes} onChange={(e) => setWriteoffForm({ ...writeoffForm, notes: e.target.value })} className="col-span-2 h-9 px-3 rounded-xl border" />
              <Button size="sm" variant="danger" type="submit" className="col-span-2">{isHindi ? 'बही में दर्ज करें' : 'Deduct Available Stock'}</Button>
            </form>
          </Card>
        </div>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Boxes className="w-4 h-4 text-blue-600" />
            {isHindi ? 'स्टॉक मूवमेंट बही (Audit Ledger)' : 'Immutable Stock Movement Ledger'}
          </h3>
          <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
            {!movements.length ? (
              <p className="text-slate-400 text-center py-4">{isHindi ? 'कोई स्टॉक मूवमेंट नहीं।' : 'No stock movements recorded yet.'}</p>
            ) : (
              movements.map((m: any) => (
                <div key={m._id} className="p-3 rounded-xl border border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900">{m.ledgerEntryId || m.type} • {m.referenceType || 'Manual'}</div>
                    <div className="text-[11px] text-slate-500">{m.notes} • {m.batchNo ? `Batch ${m.batchNo}` : ''} • {new Date(m.createdAt).toLocaleString()}</div>
                  </div>
                  <Badge tone={m.deltaQty >= 0 ? 'green' : 'red'}>
                    {m.deltaQty >= 0 ? `+${m.deltaQty}` : m.deltaQty} (Avail: {m.updatedStock ?? '—'})
                  </Badge>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    );
  }

  if (view === 'packaging') {
    const orders = packData?.orders || [];
    return (
      <div className="space-y-5">
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Package className="w-4 h-4 text-blue-600" />
            {isHindi ? 'पैकेजिंग नीति और स्लिप सेटिंग्स' : 'Packaging Configuration & Packing Slip Rules'}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-center">
            <select value={packForm.defaultPackagingType} onChange={(e) => setPackForm({ ...packForm, defaultPackagingType: e.target.value })} className="h-10 px-3 rounded-xl border bg-white">
              <option value="Carry Bag">Carry Bag</option>
              <option value="Corrugated Box">Corrugated Box</option>
              <option value="Tamper-Evident Pouch">Tamper-Evident Pouch</option>
              <option value="Crate">Crate</option>
            </select>
            <label className="flex items-center gap-2 font-bold">
              <input type="checkbox" checked={packForm.requireSealVerification} onChange={(e) => setPackForm({ ...packForm, requireSealVerification: e.target.checked })} />
              {isHindi ? 'सील सत्यापन अनिवार्य' : 'Require Seal Verification'}
            </label>
            <Button
              size="sm"
              onClick={async () => {
                await api.patch('/shopkeeper/erp/packaging/config', {
                  ...packForm,
                  materialOptions: ['Carry Bag', 'Corrugated Box', 'Tamper-Evident Pouch', 'Crate'],
                });
                onSuccess(isHindi ? 'पैकेजिंग नियम सेव हुए।' : 'Packaging settings saved.');
              }}
            >
              {isHindi ? 'सेव करें' : 'Save Rules'}
            </Button>
          </div>
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'पैकिंग के लिए लंबित व पैक ऑर्डर' : 'Orders Packing Queue'}</h3>
          {!orders.length ? (
            <p className="text-xs text-slate-400 py-6 text-center">{isHindi ? 'पैकिंग के लिए कोई ऑर्डर कतार में नहीं।' : 'No orders queued for packing right now.'}</p>
          ) : (
            <div className="space-y-2.5">
              {orders.map((o: any) => (
                <div key={o._id} className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-black text-slate-900">{o.orderNumber} • <Badge tone="blue">{o.status}</Badge></div>
                    <div className="text-slate-500">{o.buyerId?.fullName} • {(o.items || []).length} item(s) • {formatINR(o.totalPaise)}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    {o.packagingTask ? (
                      <Badge tone="green">Packed ({o.packagingTask.packagingType} × {o.packagingTask.packageCount})</Badge>
                    ) : (
                      <Button
                        size="sm"
                        onClick={async () => {
                          await api.post(`/shopkeeper/erp/packaging/orders/${o._id}/pack`, {
                            packagingType: packForm.defaultPackagingType,
                            packageCount: 1,
                            sealVerified: true,
                            markOrderPacked: true,
                            checklistItems: [{ label: 'All SKUs & Expiry verified', checked: true }],
                          });
                          await qc.invalidateQueries({ queryKey: ['retailer-erp-packaging'] });
                          await qc.invalidateQueries({ queryKey: ['shopkeeper-orders'] });
                          onSuccess(`${o.orderNumber} marked packed!`);
                        }}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'पैक चिह्नित करें' : 'Complete Packing'}
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    );
  }

  if (view === 'delivery') {
    const deliveries = delivData?.deliveries || [];
    const cfg = delivData?.config;
    return (
      <div className="space-y-5">
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Truck className="w-4 h-4 text-blue-600" />
              {isHindi ? 'डिलीवरी व डेल्हिवरी वन (Delhivery One) कॉन्फ़िगरेशन' : 'Delivery Modes & Delhivery One Configuration'}
            </h3>
            <Badge tone={cfg?.delhiveryOneConfigured ? 'green' : 'amber'}>
              {cfg?.delhiveryOneConfigured ? 'Delhivery Live' : isHindi ? 'स्थानीय / प्लेटफ़ॉर्म डिलीवरी सक्रिय' : 'Own Rider / Platform Active'}
            </Badge>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <select value={delivForm.defaultCarrier} onChange={(e) => setDelivForm({ ...delivForm, defaultCarrier: e.target.value as any })} className="h-10 px-3 rounded-xl border bg-white">
              <option value="shop_rider">Shop Self Rider</option>
              <option value="platform_partner">RasahanHub Delivery Partner</option>
              <option value="delhivery_one">Delhivery One Adapter</option>
            </select>
            <input placeholder="Delhivery Client Code (optional)" value={delivForm.delhiveryClientCode} onChange={(e) => setDelivForm({ ...delivForm, delhiveryClientCode: e.target.value })} className="h-10 px-3 rounded-xl border" />
            <input type="number" placeholder="Base Fee ₹" value={delivForm.baseFeeRupees} onChange={(e) => setDelivForm({ ...delivForm, baseFeeRupees: e.target.value })} className="h-10 px-3 rounded-xl border" />
            <Button
              size="sm"
              onClick={async () => {
                await api.patch('/shopkeeper/erp/delivery/config', {
                  modes: ['shop_delivery', 'platform_delivery', 'store_pickup'],
                  defaultCarrier: delivForm.defaultCarrier,
                  delhiveryClientCode: delivForm.delhiveryClientCode,
                  baseFeePaise: Math.round((Number(delivForm.baseFeeRupees) || 0) * 100),
                  freeAbovePaise: Math.round((Number(delivForm.freeAboveRupees) || 0) * 100),
                  maxRadiusKm: Number(delivForm.maxRadiusKm) || 6,
                });
                await qc.invalidateQueries({ queryKey: ['retailer-erp-delivery'] });
                onSuccess(isHindi ? 'डिलीवरी सेटिंग्स सेव हुईं।' : 'Delivery settings updated.');
              }}
            >
              {isHindi ? 'सेटिंग्स सेव करें' : 'Save Delivery Config'}
            </Button>
          </div>
          {delivForm.defaultCarrier === 'delhivery_one' && !cfg?.delhiveryOneConfigured && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 p-2.5 rounded-xl">
              {isHindi
                ? 'सूचना: Delhivery API टोकन सर्वर पर सेट नहीं होने पर प्लेटफ़ॉर्म डिलीवरी/स्वयं राइडर ही उपयोग होगा; कोई नकली AWB नंबर नहीं बनाया जाएगा।'
                : 'Note: Live Delhivery AWB dispatch requires server DELHIVERY_API_TOKEN credentials; local Shop Rider / Platform Delivery remains active without fake AWBs.'}
            </p>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'लाइव डिलीवरी जॉब्स' : 'Shop Delivery Shipments'}</h3>
          {!deliveries.length ? (
            <p className="text-xs text-slate-400 text-center py-4">{isHindi ? 'कोई डिलीवरी रिकॉर्ड नहीं।' : 'No delivery shipments yet.'}</p>
          ) : (
            <div className="space-y-2 text-xs">
              {deliveries.map((d: any) => (
                <div key={d._id} className="p-3 rounded-xl border border-slate-100 flex justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900">{d.deliveryRef} • {d.orderId?.orderNumber || ''}</div>
                    <div className="text-slate-500">{d.dropAddress}</div>
                  </div>
                  <Badge tone="blue">{d.status}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    );
  }

  if (view === 'customers') {
    return (
      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
          <Users className="w-4 h-4 text-blue-600" />
          {isHindi ? 'ग्राहक निर्देशिका (ऑनलाइन, POS व खाता)' : 'Customer Directory (Online, POS & Khata CRM)'}
        </h3>
        {!customers.length ? (
          <p className="text-xs text-slate-400 text-center py-6">{isHindi ? 'अभी तक कोई ग्राहक रिकॉर्ड नहीं।' : 'No customer transactions recorded yet.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left p-2.5">Customer</th>
                  <th className="text-left p-2.5">Mobile</th>
                  <th className="text-right p-2.5">Orders/Bills</th>
                  <th className="text-right p-2.5">Total Spend</th>
                  <th className="text-right p-2.5">Khata Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customers.map((c: any) => (
                  <tr key={c.key}>
                    <td className="p-2.5 font-bold text-slate-900">{c.name}</td>
                    <td className="p-2.5 font-mono text-slate-600">{c.mobile}</td>
                    <td className="p-2.5 text-right">{c.orderCount}</td>
                    <td className="p-2.5 text-right font-bold">{formatINR(c.totalSpentPaise)}</td>
                    <td className="p-2.5 text-right font-bold text-rose-600">{formatINR(c.khataOutstandingPaise || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    );
  }

  if (view === 'commission') {
    const txns = commissionData?.transactions || [];
    const rules = commissionData?.rules || [];
    return (
      <div className="space-y-5">
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Percent className="w-4 h-4 text-blue-600" />
            {isHindi ? 'एडमिन कमीशन नियम और कटौती विवरण' : 'Platform Commission Rules & Ledger'}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            {rules.map((r: any) => (
              <div key={r._id} className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="font-bold text-slate-900">{r.name || r.code}</div>
                <div className="text-slate-600 mt-1">Rate: {(Number(r.rateBps || 0) / 100).toFixed(2)}% ({r.channel})</div>
              </div>
            ))}
          </div>
          <div className="space-y-2 text-xs pt-2">
            {!txns.length ? (
              <p className="text-slate-400 text-center py-4">{isHindi ? 'कोई कमीशन लेनदेन नहीं।' : 'No commission ledger entries recorded yet.'}</p>
            ) : (
              txns.map((t: any) => (
                <div key={t._id} className="p-3 rounded-xl border border-slate-100 flex justify-between">
                  <div>
                    <div className="font-bold">{t.transactionRef} • {t.orderNumber || ''}</div>
                    <div className="text-slate-500">{t.ruleCode} • Status: {t.status}</div>
                  </div>
                  <strong className="text-slate-900">{formatINR(t.netCommissionPaise ?? t.calculatedCommissionPaise ?? 0)}</strong>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    );
  }

  if (view === 'finance') {
    const totals = financeData?.totals || {};
    const settlements = financeData?.settlements || [];
    const bank = financeData?.bankDetails;
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Card className="p-4"><div className="text-xs text-slate-500">Online Revenue</div><div className="text-lg font-black">{formatINR(totals.onlineSalesPaise || 0)}</div></Card>
          <Card className="p-4"><div className="text-xs text-slate-500">POS Counter</div><div className="text-lg font-black">{formatINR(totals.posSalesPaise || 0)}</div></Card>
          <Card className="p-4"><div className="text-xs text-slate-500">Settled Payouts</div><div className="text-lg font-black text-emerald-700">{formatINR(totals.settledPaise || 0)}</div></Card>
          <Card className="p-4"><div className="text-xs text-slate-500">Pending Settlement</div><div className="text-lg font-black text-amber-700">{formatINR(totals.pendingSettlementPaise || 0)}</div></Card>
        </div>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Landmark className="w-4 h-4 text-blue-600" />
            {isHindi ? 'पेआउट बैंक खाता विवरण' : 'Settlement Bank Details'}
          </h3>
          {bank && (
            <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs flex flex-wrap justify-between gap-2">
              <div>
                <div>
                  <strong>{bank.accountHolderName}</strong> • {bank.bankName} {bank.branchName ? `(${bank.branchName})` : ''} • {bank.accountNumberMasked} ({bank.ifscCode})
                </div>
                {(bank.bankCity || bank.bankState || bank.micrCode) && (
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    {[bank.bankCity, bank.bankState].filter(Boolean).join(', ')} {bank.micrCode ? `• MICR: ${bank.micrCode}` : ''} • IFSC Lookup: {bank.ifscLookupStatus || 'not_checked'}
                  </div>
                )}
                {bank.verificationNotes && <div className="text-[11px] text-amber-800 mt-0.5">{bank.verificationNotes}</div>}
              </div>
              <Badge tone={bank.verificationStatus === 'verified' ? 'green' : bank.verificationStatus === 'rejected' ? 'red' : 'amber'}>{bank.verificationStatus}</Badge>
            </div>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const check = isBankFormStepValid(bankForm, bankIfscState);
              if (!check.valid) {
                onError(check.reason || 'Invalid bank details');
                return;
              }
              try {
                await api.patch('/shopkeeper/erp/finance/bank-details', {
                  accountHolderName: bankForm.accountHolderName,
                  accountNumber: bankForm.accountNumber,
                  ifscCode: bankForm.ifscCode,
                  bankName: bankForm.bankName,
                  bankCode: bankForm.bankCode,
                  upiId: bankForm.upiId,
                });
                await qc.invalidateQueries({ queryKey: ['retailer-erp-finance'] });
                onSuccess(isHindi ? 'बैंक विवरण सत्यापित व अपडेट हो गया।' : 'Bank details verified via IFSC and saved for Admin approval.');
              } catch (err) {
                onError(getApiError(err));
              }
            }}
            className="space-y-3 text-xs"
          >
            <BankIfscSelector
              value={bankForm}
              onChange={setBankForm}
              onIfscStateChange={setBankIfscState}
            />
            <Button size="sm" type="submit" disabled={!isBankFormStepValid(bankForm, bankIfscState).valid}>
              {isHindi ? 'बैंक खाता अपडेट करें' : 'Update Verified Bank Account'}
            </Button>
          </form>
        </Card>

        <Card className="p-5 space-y-2">
          <h4 className="text-sm font-black text-slate-900">{isHindi ? 'सेटलमेंट एवं पेआउट इतिहास' : 'Settlements & Payouts'}</h4>
          {!settlements.length ? (
            <p className="text-xs text-slate-400 py-4">{isHindi ? 'कोई सेटलमेंट रिकॉर्ड नहीं।' : 'No settlements generated yet.'}</p>
          ) : (
            settlements.map((s: any) => (
              <div key={s._id} className="p-3 rounded-xl border border-slate-100 flex justify-between text-xs">
                <span>{s.settlementNumber} • {new Date(s.createdAt).toLocaleDateString()}</span>
                <span className="font-bold">{formatINR(s.netPayablePaise)} <Badge tone="blue">{s.status}</Badge></span>
              </div>
            ))
          )}
        </Card>
      </div>
    );
  }

  if (view === 'promotions') {
    return (
      <div className="space-y-5">
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Tag className="w-4 h-4 text-blue-600" />
            {isHindi ? 'नया स्टोर कूपन / ग्राहक ऑफ़र बनाएँ' : 'Create Store Promotional Coupon'}
          </h3>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/shopkeeper/coupons', {
                  code: promoForm.code.toUpperCase(),
                  title: promoForm.title,
                  discountType: promoForm.discountType,
                  discountValue: promoForm.discountType === 'flat' ? Math.round(Number(promoForm.discountValue) * 100) : Number(promoForm.discountValue),
                  minOrderPaise: Math.round((Number(promoForm.minOrderRupees) || 0) * 100),
                });
                setPromoForm({ code: '', title: '', discountType: 'percentage', discountValue: '10', minOrderRupees: '199' });
                await qc.invalidateQueries({ queryKey: ['retailer-erp-promotions'] });
                onSuccess(isHindi ? 'कूपन सक्रिय किया गया!' : 'Store coupon created!');
              } catch (err) {
                onError(getApiError(err));
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs"
          >
            <input required placeholder="Code (e.g. SAVE10)" value={promoForm.code} onChange={(e) => setPromoForm({ ...promoForm, code: e.target.value.toUpperCase() })} className="h-9 px-3 rounded-xl border uppercase font-mono" />
            <input required placeholder="Title / Offer Name" value={promoForm.title} onChange={(e) => setPromoForm({ ...promoForm, title: e.target.value })} className="h-9 px-3 rounded-xl border" />
            <select value={promoForm.discountType} onChange={(e) => setPromoForm({ ...promoForm, discountType: e.target.value as any })} className="h-9 px-3 rounded-xl border bg-white">
              <option value="percentage">% Percentage</option>
              <option value="flat">Flat ₹ Off</option>
            </select>
            <input required type="number" placeholder="Value" value={promoForm.discountValue} onChange={(e) => setPromoForm({ ...promoForm, discountValue: e.target.value })} className="h-9 px-3 rounded-xl border" />
            <Button size="sm" type="submit">{isHindi ? 'कूपन जोड़ें' : 'Create Coupon'}</Button>
          </form>
        </Card>

        <Card className="p-5 space-y-2.5">
          <h4 className="text-sm font-black text-slate-900">{isHindi ? 'स्टोर कूपन सूची' : 'Store Coupons & Offers'}</h4>
          {!coupons.length ? (
            <p className="text-xs text-slate-400 py-4">{isHindi ? 'कोई कूपन नहीं बना है।' : 'No store coupons created yet.'}</p>
          ) : (
            coupons.map((c: any) => (
              <div key={c._id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
                <div>
                  <span className="font-mono font-black text-blue-700">{c.code}</span> • <span className="font-bold">{c.title}</span>
                  <div className="text-slate-500">Min Order: {formatINR(c.minOrderPaise || 0)} • Used: {c.usedCount || 0}</div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await api.patch(`/shopkeeper/erp/promotions/${c._id}/toggle`);
                    await qc.invalidateQueries({ queryKey: ['retailer-erp-promotions'] });
                  }}
                >
                  {c.isActive ? (isHindi ? 'सक्रिय (रोकें)' : 'Active • Pause') : isHindi ? 'निष्क्रिय (चालू करें)' : 'Paused • Activate'}
                </Button>
              </div>
            ))
          )}
        </Card>
      </div>
    );
  }

  if (view === 'reports') {
    const s = reportsData?.salesReport || {};
    const w = reportsData?.wholesalePurchaseReport || {};
    const i = reportsData?.inventoryReport || {};
    const c = reportsData?.creditReport || {};
    const exportCsv = async (type: 'b2c_sales' | 'b2b_purchases') => {
      try {
        const res = await api.get(`/shopkeeper/erp/reports/export?type=${type}`, { responseType: 'blob' });
        const url = window.URL.createObjectURL(new Blob([res.data]));
        const a = document.createElement('a');
        a.href = url;
        a.download = `rashanhub-${type}.csv`;
        a.click();
        window.URL.revokeObjectURL(url);
      } catch (err) {
        onError(getApiError(err));
      }
    };
    return (
      <div className="space-y-5">
        <Card className="p-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5">
            {['today', 'last_7_days', 'last_30_days', 'this_month'].map((p) => (
              <button key={p} type="button" onClick={() => setRepPreset(p)} className={`px-3 py-1.5 rounded-xl text-xs font-bold ${repPreset === p ? 'bg-blue-600 text-white' : 'bg-slate-100'}`}>
                {p.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => void exportCsv('b2c_sales')}>
              <Download className="w-3.5 h-3.5 mr-1" /> B2C Sales CSV
            </Button>
            <Button size="sm" variant="outline" onClick={() => void exportCsv('b2b_purchases')}>
              <Download className="w-3.5 h-3.5 mr-1" /> B2B Purchase CSV
            </Button>
          </div>
        </Card>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <Card className="p-5 space-y-2">
            <h4 className="font-black text-sm text-slate-900">B2C Sales & GST Output</h4>
            <div className="flex justify-between"><span>Online Sales ({s.onlineOrders || 0}):</span><strong>{formatINR(s.onlineSalesPaise || 0)}</strong></div>
            <div className="flex justify-between"><span>POS Counter ({s.posBills || 0}):</span><strong>{formatINR(s.posSalesPaise || 0)}</strong></div>
            <div className="flex justify-between"><span>Output GST Collected:</span><strong>{formatINR(s.totalB2cTaxPaise || 0)}</strong></div>
            <div className="flex justify-between"><span>Platform Commission:</span><strong>{formatINR(s.platformCommissionPaise || 0)}</strong></div>
          </Card>
          <Card className="p-5 space-y-2">
            <h4 className="font-black text-sm text-slate-900">B2B Purchases, Inventory & Credits</h4>
            <div className="flex justify-between"><span>B2B Spend ({w.purchaseOrders || 0} POs):</span><strong>{formatINR(w.totalWholesaleSpendPaise || 0)}</strong></div>
            <div className="flex justify-between"><span>Inventory Retail Value:</span><strong>{formatINR(i.inventoryRetailValuePaise || 0)}</strong></div>
            <div className="flex justify-between"><span>Customer Khata Receivable:</span><strong className="text-emerald-700">{formatINR(c.customerKhataReceivablePaise || 0)}</strong></div>
            <div className="flex justify-between"><span>Wholesaler Credit Payable:</span><strong className="text-rose-600">{formatINR(c.wholesalerCreditPayablePaise || 0)}</strong></div>
          </Card>
        </div>
      </div>
    );
  }

  if (view === 'staff') {
    const roles = rolesData?.roles || [];
    const availPerms: string[] = rolesData?.availablePermissions || [];
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-900">{isHindi ? 'नया स्टाफ सदस्य जोड़ें' : 'Add Store Staff Member'}</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/shopkeeper/erp/staff/members', staffForm);
                  setStaffForm({ fullName: '', mobile: '', email: '', password: '', roleCode: 'store_manager' });
                  await qc.invalidateQueries({ queryKey: ['retailer-erp-staff-members'] });
                  await qc.invalidateQueries({ queryKey: ['retailer-erp-staff-audit'] });
                  onSuccess(isHindi ? 'स्टाफ जोड़ा गया।' : 'Staff member added and role assigned.');
                } catch (err) {
                  onError(getApiError(err));
                }
              }}
              className="grid grid-cols-2 gap-2.5 text-xs"
            >
              <input required placeholder="Full Name" value={staffForm.fullName} onChange={(e) => setStaffForm({ ...staffForm, fullName: e.target.value })} className="h-9 px-3 rounded-xl border" />
              <input required maxLength={10} placeholder="10-digit Mobile" value={staffForm.mobile} onChange={(e) => setStaffForm({ ...staffForm, mobile: e.target.value.replace(/\D/g, '') })} className="h-9 px-3 rounded-xl border font-mono" />
              <input type="email" placeholder="Email (optional)" value={staffForm.email} onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })} className="h-9 px-3 rounded-xl border" />
              <input type="password" placeholder="Password (if new user)" value={staffForm.password} onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })} className="h-9 px-3 rounded-xl border" />
              <select value={staffForm.roleCode} onChange={(e) => setStaffForm({ ...staffForm, roleCode: e.target.value })} className="col-span-2 h-9 px-3 rounded-xl border bg-white">
                {roles.filter((r: any) => r.roleCode !== 'shop_owner').map((r: any) => (
                  <option key={r.roleCode} value={r.roleCode}>{r.name}</option>
                ))}
              </select>
              <Button size="sm" type="submit" className="col-span-2">{isHindi ? 'स्टाफ बनाएँ' : 'Assign Staff Member'}</Button>
            </form>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-900">{isHindi ? 'कस्टम स्टाफ रोल बनाएँ' : 'Create Custom Staff Role'}</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/shopkeeper/erp/staff/roles', customRoleForm);
                  setCustomRoleForm({ name: '', permissions: ['dashboard.view'] });
                  await qc.invalidateQueries({ queryKey: ['retailer-erp-staff-roles'] });
                  onSuccess(isHindi ? 'कस्टम रोल बनाया गया।' : 'Custom staff role created.');
                } catch (err) {
                  onError(getApiError(err));
                }
              }}
              className="space-y-2.5 text-xs"
            >
              <input required placeholder="Role Name (e.g. Shift Cashier)" value={customRoleForm.name} onChange={(e) => setCustomRoleForm({ ...customRoleForm, name: e.target.value })} className="w-full h-9 px-3 rounded-xl border" />
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 rounded-xl bg-slate-50 border">
                {availPerms.map((perm) => {
                  const checked = customRoleForm.permissions.includes(perm);
                  return (
                    <label key={perm} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border text-[10px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setCustomRoleForm((prev) => ({
                            ...prev,
                            permissions: e.target.checked
                              ? [...prev.permissions, perm]
                              : prev.permissions.filter((x) => x !== perm),
                          }))
                        }
                      />
                      {perm}
                    </label>
                  );
                })}
              </div>
              <Button size="sm" type="submit">{isHindi ? 'रोल सहेजें' : 'Save Custom Role'}</Button>
            </form>
          </Card>
        </div>

        <Card className="p-5 space-y-2.5">
          <h4 className="text-sm font-black text-slate-900">{isHindi ? 'सक्रिय व निलंबित स्टाफ सदस्य' : 'Staff Members'} ({staffMembers.length})</h4>
          {staffMembers.map((m: any) => (
            <div key={m._id} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-bold text-slate-900">{m.fullName} • <span className="font-mono">+91 {m.mobile}</span></div>
                <div className="text-slate-500">{m.roleName} • {m.staffCode}</div>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={m.status === 'active' ? 'green' : 'red'}>{m.status}</Badge>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await api.patch(`/shopkeeper/erp/staff/members/${m._id}`, {
                      status: m.status === 'active' ? 'suspended' : 'active',
                    });
                    await qc.invalidateQueries({ queryKey: ['retailer-erp-staff-members'] });
                  }}
                >
                  {m.status === 'active' ? 'Suspend' : 'Activate'}
                </Button>
              </div>
            </div>
          ))}
        </Card>

        {staffAudit.length > 0 && (
          <Card className="p-5 space-y-2 text-xs">
            <h4 className="text-sm font-black text-slate-900">{isHindi ? 'स्टाफ गतिविधि लॉग' : 'Staff Activity Audit Trail'}</h4>
            {staffAudit.slice(0, 12).map((l: any) => (
              <div key={l._id} className="p-2 rounded-lg bg-slate-50 flex justify-between">
                <span><strong>{l.actorName}</strong> ({l.roleCode}) → {l.action} [{l.module}]</span>
                <span className="text-slate-400">{new Date(l.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </Card>
        )}
      </div>
    );
  }

  if (view === 'documents') {
    const docs = docsData?.documents || [];
    return (
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-600" />
            {isHindi ? 'KYC व अनुपालन दस्तावेज़' : 'Private KYC & Compliance Documents'}
          </h3>
          <Badge tone="blue">{docsData?.verificationStatus || 'pending'}</Badge>
        </div>
        <div className="space-y-2 text-xs">
          {!docs.length ? (
            <p className="text-slate-400">{isHindi ? 'कोई दस्तावेज़ अपलोड नहीं है।' : 'No private documents uploaded yet.'}</p>
          ) : (
            docs.map((d: any, i: number) => (
              <div key={i} className="p-3 rounded-xl border border-slate-200 flex justify-between items-center">
                <div>
                  <div className="font-bold text-slate-900">{d.name}</div>
                  <div className="text-slate-500">{d.docType} • v{d.version || 1}</div>
                </div>
                <Badge tone={d.status === 'verified' ? 'green' : 'amber'}>{d.status}</Badge>
              </div>
            ))
          )}
        </div>
        <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-800 cursor-pointer">
          <Upload className="w-4 h-4" />
          {isHindi ? 'नया / अपडेटेड दस्तावेज़ अपलोड करें' : 'Upload New / Replacement KYC Document'}
          <input
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const fd = new FormData();
              fd.append('docType', 'shop_license');
              fd.append('name', f.name);
              fd.append('file', f);
              await api.post('/shopkeeper/documents', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
              await qc.invalidateQueries({ queryKey: ['retailer-erp-docs'] });
              onSuccess(isHindi ? 'दस्तावेज़ अपलोड हो गया।' : 'Document uploaded securely.');
            }}
          />
        </label>
      </Card>
    );
  }

  // settings: Notification Preferences & Active Auth Sessions
  return (
    <div className="space-y-5">
      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-black text-slate-900">{isHindi ? 'सूचना व स्टोर अलर्ट प्राथमिकताएँ' : 'Store Notification Preferences'}</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          {Object.entries(notifPrefs).map(([k, v]) => (
            <label key={k} className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 border cursor-pointer font-semibold">
              <input type="checkbox" checked={v} onChange={(e) => setNotifPrefs({ ...notifPrefs, [k]: e.target.checked })} />
              <span className="capitalize">{k.replace(/([A-Z])/g, ' $1')}</span>
            </label>
          ))}
        </div>
        <Button
          size="sm"
          onClick={async () => {
            await api.patch('/shopkeeper/erp/settings/preferences', { notificationPrefs: notifPrefs });
            onSuccess(isHindi ? 'प्राथमिकताएँ सेव हुईं।' : 'Notification preferences saved.');
          }}
        >
          {isHindi ? 'सेटिंग्स सेव करें' : 'Save Preferences'}
        </Button>
      </Card>

      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-black text-slate-900">{isHindi ? 'सक्रिय लॉगिन सत्र (Sessions)' : 'Active Login Sessions & Security'}</h3>
        <div className="space-y-2 text-xs">
          {sessions.map((s: any) => (
            <div key={s._id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
              <div className="truncate">
                <div className="font-bold text-slate-900 truncate">{s.userAgent || 'Browser Session'}</div>
                <div className="text-slate-500">IP: {s.ipAddress || '—'} • Expires: {new Date(s.expiresAt).toLocaleDateString()}</div>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await api.delete(`/auth/sessions/${s._id}`);
                  await qc.invalidateQueries({ queryKey: ['auth-sessions'] });
                  onSuccess(isHindi ? 'सत्र लॉगआउट किया गया।' : 'Session revoked.');
                }}
              >
                <Trash2 className="w-3.5 h-3.5 mr-1" /> Revoke
              </Button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
