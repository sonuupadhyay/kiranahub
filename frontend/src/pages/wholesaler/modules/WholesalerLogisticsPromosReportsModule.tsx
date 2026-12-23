import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, Bell, CheckCircle2, Download, FileSpreadsheet, HelpCircle, Printer, ScrollText, Shield, Tag, TrendingUp, Truck } from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { Badge, Button, Card, StatCard, StatusPill } from '../../../components/ui/Primitives';
import { LanguageSwitcher } from '../../../components/LanguageSwitcher';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';
import { PortalSupportDisputePanel } from '../../../components/PortalSupportDisputePanel';
import { AssignedAgreementsPanel } from '../../../components/AssignedAgreementsPanel';

export function WholesalerLogisticsPromosReportsModule({
  mode,
  notify,
}: {
  mode: 'logistics' | 'promotions' | 'reports' | 'growth' | 'staff' | 'notifications' | 'support' | 'agreements' | 'settings';
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const accessToken = useAppStore((s) => s.accessToken);

  // Logistics assignment state
  const [assignDraft, setAssignDraft] = useState<Record<string, { partnerId: string; transportName: string; trackingCode: string }>>({});

  const [trackingDraft, setTrackingDraft] = useState<Record<string, { status: string; proofUrl: string; notes: string }>>({});

  // Promotions state
  const [promoForm, setPromoForm] = useState({ code: '', title: '', discountType: 'percentage', discountValue: '500', minOrderRupees: '5000', endsAt: '' });

  // Reports state
  const [reportType, setReportType] = useState('sales');
  const [repFilters, setRepFilters] = useState({ from: '', to: '', pincode: '', orderStatus: '' });

  // Staff state
  const [staffForm, setStaffForm] = useState({ fullName: '', mobile: '', email: '', password: '', roleName: 'Operations Manager', permissions: ['view', 'manage_orders'] });

  const { data: deliveries = [] } = useQuery({
    queryKey: ['ws-deliveries'],
    queryFn: async () => (await api.get('/wholesalers/deliveries')).data.data,
    enabled: mode === 'logistics',
  });
  const { data: deliveryPartners = [] } = useQuery({
    queryKey: ['ws-delivery-partners'],
    queryFn: async () => (await api.get('/wholesalers/erp/delivery-partners')).data.data,
    enabled: mode === 'logistics',
  });
  const { data: promos = [] } = useQuery({
    queryKey: ['ws-erp-promos'],
    queryFn: async () => (await api.get('/wholesalers/erp/promotions')).data.data,
    enabled: mode === 'promotions',
  });
  const { data: adminB2bPromos } = useQuery({
    queryKey: ['ws-admin-b2b-promos'],
    queryFn: async () => (await api.get('/wholesalers/erp/b2b-promotions')).data.data,
    enabled: mode === 'promotions',
  });
  const { data: reportData } = useQuery({
    queryKey: ['ws-erp-report', reportType, repFilters],
    queryFn: async () =>
      (
        await api.get('/wholesalers/erp/reports', {
          params: {
            reportType,
            ...(repFilters.from ? { from: repFilters.from } : {}),
            ...(repFilters.to ? { to: repFilters.to } : {}),
            ...(repFilters.pincode ? { pincode: repFilters.pincode } : {}),
            ...(repFilters.orderStatus ? { orderStatus: repFilters.orderStatus } : {}),
          },
        })
      ).data.data,
    enabled: mode === 'reports',
  });
  const { data: staffData } = useQuery({
    queryKey: ['ws-erp-staff'],
    queryFn: async () => (await api.get('/wholesalers/erp/staff')).data.data,
    enabled: mode === 'staff',
  });
  const { data: notifications = [] } = useQuery({
    queryKey: ['ws-notifications'],
    queryFn: async () => (await api.get('/wholesalers/notifications')).data.data,
    enabled: mode === 'notifications',
  });
  const { data: secData } = useQuery({
    queryKey: ['ws-security-sessions'],
    queryFn: async () => (await api.get('/wholesalers/security/sessions')).data.data,
    enabled: mode === 'settings',
  });
  const { data: agreeData } = useQuery({
    queryKey: ['ws-agreements'],
    queryFn: async () => (await api.get('/wholesalers/agreements')).data.data,
    enabled: mode === 'settings' || mode === 'agreements',
  });
  const { data: growthData } = useQuery({
    queryKey: ['ws-erp-growth'],
    queryFn: async () => (await api.get('/wholesalers/erp/growth')).data.data,
    enabled: mode === 'growth',
  });

  if (mode === 'logistics') {
    return (
      <div className="space-y-4">
        <Card className="p-5 space-y-3">
          <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
            <Truck className="w-5 h-5 text-blue-600" />
            {isHindi ? 'डिलीवरी पार्टनर असाइनमेंट व डिस्पैच लॉजिस्टिक्स' : 'Fleet Delivery Partner Assignment & Dispatch Tracking'}
          </h2>
          {deliveries.map(
            (row: {
              order: { _id: string; orderNumber: string; status: string; totalPaise: number; deliveryAddress?: { city?: string; pincode?: string } };
              delivery?: { deliveryRef?: string; status: string; deliveryPartnerId?: string } | null;
            }) => {
              const draft = assignDraft[row.order._id] || { partnerId: deliveryPartners[0]?._id || '', transportName: '', trackingCode: '' };
              return (
                <div key={row.order._id} className="p-4 rounded-xl border space-y-2.5 text-xs">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div>
                      <span className="font-black text-sm">{row.order.orderNumber}</span> · {formatINR(row.order.totalPaise)} ·{' '}
                      {row.order.deliveryAddress?.city || 'Bhopal'} ({row.order.deliveryAddress?.pincode})
                    </div>
                    <div className="flex items-center gap-2">
                      {row.delivery?.deliveryRef && <Badge tone="blue">{row.delivery.deliveryRef}</Badge>}
                      <StatusPill status={row.delivery?.status || row.order.status} />
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-4 gap-2">
                    <select value={draft.partnerId} onChange={(e) => setAssignDraft({ ...assignDraft, [row.order._id]: { ...draft, partnerId: e.target.value } })} className="h-9 px-2.5 border rounded-lg bg-white">
                      <option value="">{isHindi ? 'स्वयं / थर्ड-पार्टी वाहन' : 'Own / Third-Party Transport'}</option>
                      {deliveryPartners.map((dp: { _id: string; vehicleNumber: string; userId?: { fullName?: string } }) => (
                        <option key={dp._id} value={dp._id}>
                          {dp.userId?.fullName || 'Partner'} ({dp.vehicleNumber})
                        </option>
                      ))}
                    </select>
                    <input placeholder={isHindi ? 'ट्रांसपोर्ट / वाहन' : 'Transport / Vehicle'} value={draft.transportName} onChange={(e) => setAssignDraft({ ...assignDraft, [row.order._id]: { ...draft, transportName: e.target.value } })} className="h-9 px-2.5 border rounded-lg" />
                    <input placeholder={isHindi ? 'ट्रैकिंग ID / LR नं.' : 'Tracking ID / LR No'} value={draft.trackingCode} onChange={(e) => setAssignDraft({ ...assignDraft, [row.order._id]: { ...draft, trackingCode: e.target.value } })} className="h-9 px-2.5 border rounded-lg font-mono" />
                    <Button
                      size="sm"
                      onClick={async () => {
                        await api.post(`/wholesalers/erp/orders/${row.order._id}/assign-delivery`, {
                          deliveryPartnerId: draft.partnerId || undefined,
                          transportName: draft.transportName || undefined,
                          trackingCode: draft.trackingCode || undefined,
                          dispatchNow: true,
                        });
                        await qc.invalidateQueries({ queryKey: ['ws-deliveries'] });
                        notify(isHindi ? `ऑर्डर ${row.order.orderNumber} डिलीवरी सिंक हो गई` : `Logistics assigned & synced for ${row.order.orderNumber}`);
                      }}
                    >
                      {isHindi ? 'डिस्पैच व सिंक करें' : 'Assign & Dispatch'}
                    </Button>
                  </div>
                  {row.delivery && (
                    <div className="grid sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100">
                      <select
                        value={(trackingDraft[row.order._id]?.status) || (row.delivery.status === 'failed' ? 'exception' : row.delivery.status === 'picked_up' || row.delivery.status === 'in_transit' || row.delivery.status === 'delivered' ? row.delivery.status : 'in_transit')}
                        onChange={(e) => setTrackingDraft({ ...trackingDraft, [row.order._id]: { ...(trackingDraft[row.order._id] || { proofUrl: '', notes: '' }), status: e.target.value } })}
                        className="h-8 px-2 border rounded-lg bg-white"
                      >
                        <option value="picked_up">Picked Up</option>
                        <option value="in_transit">In Transit</option>
                        <option value="delivered">Delivered (POD)</option>
                        <option value="exception">Delivery Exception</option>
                      </select>
                      <input
                        placeholder={isHindi ? 'POD फोटो / चालान URL' : 'POD Photo / Receipt URL'}
                        value={trackingDraft[row.order._id]?.proofUrl || ''}
                        onChange={(e) => setTrackingDraft({ ...trackingDraft, [row.order._id]: { status: trackingDraft[row.order._id]?.status || 'in_transit', notes: trackingDraft[row.order._id]?.notes || '', proofUrl: e.target.value } })}
                        className="h-8 px-2 border rounded-lg"
                      />
                      <input
                        placeholder={isHindi ? 'शिपमेंट टिप्पणी / अपडेट' : 'Tracking note / delay reason'}
                        value={trackingDraft[row.order._id]?.notes || ''}
                        onChange={(e) => setTrackingDraft({ ...trackingDraft, [row.order._id]: { status: trackingDraft[row.order._id]?.status || 'in_transit', proofUrl: trackingDraft[row.order._id]?.proofUrl || '', notes: e.target.value } })}
                        className="h-8 px-2 border rounded-lg"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          try {
                            const td = trackingDraft[row.order._id] || { status: 'in_transit', proofUrl: '', notes: '' };
                            await api.patch(`/wholesalers/erp/deliveries/${row.order._id}/tracking`, {
                              status: td.status,
                              trackingCode: draft.trackingCode || undefined,
                              proofUrl: td.proofUrl || undefined,
                              notes: td.notes || undefined,
                            });
                            await qc.invalidateQueries({ queryKey: ['ws-deliveries'] });
                            notify(isHindi ? 'ट्रैकिंग स्थिति अपडेट की गई' : `Shipment tracking updated for ${row.order.orderNumber}`);
                          } catch (err) {
                            notify(getApiError(err));
                          }
                        }}
                      >
                        {isHindi ? 'ट्रैकिंग अपडेट करें' : 'Update Tracking'}
                      </Button>
                    </div>
                  )}
                </div>
              );
            }
          )}
        </Card>
      </div>
    );
  }

  if (mode === 'promotions') {
    const adminCoupons = (adminB2bPromos?.coupons || []) as { _id: string; code: string; name: string; discountType: string; discountValue: number; usedCount: number; endsAt: string }[];
    const adminProdPromos = (adminB2bPromos?.productPromotions || []) as { _id: string; code: string; name: string; promotionalPricePaise: number; remainingPromoStock: number; soldPromoQty: number; productId?: { name?: string } }[];
    const adminFlash = (adminB2bPromos?.flashSales || []) as { _id: string; code: string; name: string; endsAt: string }[];
    const adminBanners = (adminB2bPromos?.banners || []) as { _id: string; title: string; desktopImageUrl: string; ctaDestination: string; targetPortal: string }[];

    return (
      <div className="space-y-5">
        {adminBanners.length > 0 && (
          <div className="grid sm:grid-cols-2 gap-3">
            {adminBanners.map((bn) => (
              <Card key={bn._id} className="overflow-hidden border-blue-200">
                <img src={bn.desktopImageUrl} alt={bn.title} className="w-full h-28 object-cover" />
                <div className="p-3 flex items-center justify-between gap-2 text-xs">
                  <span className="font-black text-slate-900">{bn.title}</span>
                  <Badge tone="blue">{bn.targetPortal}</Badge>
                </div>
              </Card>
            ))}
          </div>
        )}

        <Card className="p-5 space-y-3 border-indigo-200/80 bg-indigo-50/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Tag className="w-5 h-5 text-indigo-600" />
              {isHindi ? 'एडमिन-नियंत्रित B2B प्रमोशन व प्रदर्शन' : 'Admin-Managed B2B Promotions & Campaign Performance'}
            </h2>
            <Badge tone="blue">{isHindi ? 'रीड-ओनली (सुपर एडमिन नियंत्रित)' : 'Read-Only (Super Admin Managed)'}</Badge>
          </div>
          {adminB2bPromos?.readOnlyNotice && (
            <p className="text-xs text-slate-600">{adminB2bPromos.readOnlyNotice}</p>
          )}
          <div className="grid sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-white border">
              <p className="text-slate-500 font-bold">{isHindi ? 'सक्रिय थोक कूपन' : 'Eligible Wholesale Coupons'}</p>
              <p className="text-lg font-black text-slate-900">{adminCoupons.length}</p>
            </div>
            <div className="p-3 rounded-xl bg-white border">
              <p className="text-slate-500 font-bold">{isHindi ? 'सक्रिय उत्पाद प्रोमो / फ़्लैश सेल' : 'Product Promos / Flash Sales'}</p>
              <p className="text-lg font-black text-slate-900">{adminProdPromos.length} / {adminFlash.length}</p>
            </div>
            <div className="p-3 rounded-xl bg-white border">
              <p className="text-slate-500 font-bold">{isHindi ? 'प्रमोशन से थोक आय' : 'Promotional B2B Revenue'}</p>
              <p className="text-lg font-black text-emerald-700">{formatINR(adminB2bPromos?.summary?.totalPromoRevenuePaise || 0)}</p>
            </div>
          </div>
          {(adminCoupons.length > 0 || adminProdPromos.length > 0) && (
            <div className="space-y-1.5 text-xs pt-1">
              {adminCoupons.map((c) => (
                <div key={c._id} className="p-2.5 rounded-xl bg-white border flex justify-between items-center">
                  <div><Badge tone="blue">{c.code}</Badge> <b className="ml-2">{c.name}</b></div>
                  <span className="text-slate-600">{isHindi ? 'उपयोग:' : 'Used:'} {c.usedCount}</span>
                </div>
              ))}
              {adminProdPromos.map((pp) => (
                <div key={pp._id} className="p-2.5 rounded-xl bg-white border flex justify-between items-center">
                  <div><Badge tone="green">{pp.code}</Badge> <b className="ml-2">{pp.productId?.name || pp.name}</b> · {formatINR(pp.promotionalPricePaise)}</div>
                  <span className="text-slate-600">{isHindi ? 'बिका/शेष:' : 'Sold/Rem:'} {pp.soldPromoQty}/{pp.remainingPromoStock}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-4">
          <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
            <Tag className="w-5 h-5 text-blue-600" />
            {isHindi ? '+ थोक ऑफ़र, फ़्लैश सेल व बल्क छूट बनाएँ' : '+ Create Wholesale Offer, Flash Sale or Coupon'}
          </h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/wholesalers/erp/promotions', {
                  code: promoForm.code,
                  title: promoForm.title,
                  discountType: promoForm.discountType,
                  discountValue:
                    promoForm.discountType === 'flat'
                      ? toPaiseInput(Number(promoForm.discountValue))
                      : Number(promoForm.discountValue),
                  minOrderPaise: toPaiseInput(Number(promoForm.minOrderRupees || 0)),
                  endsAt: promoForm.endsAt,
                });
                setPromoForm({ code: '', title: '', discountType: 'percentage', discountValue: '500', minOrderRupees: '5000', endsAt: '' });
                await qc.invalidateQueries({ queryKey: ['ws-erp-promos'] });
                notify(isHindi ? 'थोक ऑफ़र सक्रिय किया गया' : 'Wholesale promotion created');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="grid sm:grid-cols-3 gap-3 text-xs"
          >
            <input required placeholder="Code (e.g. BULK5)" value={promoForm.code} onChange={(e) => setPromoForm({ ...promoForm, code: e.target.value })} className="h-9 px-3 border rounded-xl uppercase font-mono" />
            <input required placeholder={isHindi ? 'ऑफ़र शीर्षक' : 'Offer Title'} value={promoForm.title} onChange={(e) => setPromoForm({ ...promoForm, title: e.target.value })} className="h-9 px-3 border rounded-xl" />
            <select value={promoForm.discountType} onChange={(e) => setPromoForm({ ...promoForm, discountType: e.target.value })} className="h-9 px-3 border rounded-xl bg-white">
              <option value="percentage">% (BPS e.g. 500 = 5%)</option>
              <option value="flat">Flat (₹)</option>
            </select>
            <input required type="number" placeholder={promoForm.discountType === 'flat' ? 'Amount (₹)' : 'BPS (500 = 5%)'} value={promoForm.discountValue} onChange={(e) => setPromoForm({ ...promoForm, discountValue: e.target.value })} className="h-9 px-3 border rounded-xl" />
            <input type="number" placeholder="Min Order (₹)" value={promoForm.minOrderRupees} onChange={(e) => setPromoForm({ ...promoForm, minOrderRupees: e.target.value })} className="h-9 px-3 border rounded-xl" />
            <input required type="date" value={promoForm.endsAt} onChange={(e) => setPromoForm({ ...promoForm, endsAt: e.target.value })} className="h-9 px-3 border rounded-xl" />
            <div className="sm:col-span-3">
              <Button size="sm" type="submit">{isHindi ? 'प्रमोशन सहेजें' : 'Launch Promotion'}</Button>
            </div>
          </form>
        </Card>

        <div className="space-y-2.5">
          {promos.map((p: { _id: string; code: string; title: string; discountType: string; discountValue: number; endsAt: string; isActive: boolean }) => (
            <Card key={p._id} className="p-4 flex justify-between items-center text-xs">
              <div>
                <Badge tone="blue">{p.code}</Badge> <b className="ml-2">{p.title}</b> ·{' '}
                {p.discountType === 'percentage' ? `${p.discountValue / 100}% OFF` : `${formatINR(p.discountValue)} OFF`} · Ends {formatDateIST(p.endsAt)}
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  await api.patch(`/wholesalers/erp/promotions/${p._id}`, { isActive: !p.isActive });
                  await qc.invalidateQueries({ queryKey: ['ws-erp-promos'] });
                }}
              >
                {p.isActive ? (isHindi ? 'रोकें' : 'Pause') : isHindi ? 'सक्रिय करें' : 'Enable'}
              </Button>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (mode === 'reports') {
    const reportTypes = [
      ['sales', isHindi ? 'बिक्री रिपोर्ट' : 'Sales Report'],
      ['retailer_sales', isHindi ? 'खुदरा-वार बिक्री' : 'Retailer Sales'],
      ['product_sales', isHindi ? 'उत्पाद-वार बिक्री' : 'Product Sales'],
      ['purchase_orders', isHindi ? 'परचेज़ ऑर्डर' : 'Purchase Orders'],
      ['inventory', isHindi ? 'इन्वेंट्री रिपोर्ट' : 'Inventory Report'],
      ['credit', isHindi ? 'क्रेडिट रिपोर्ट' : 'Credit Report'],
      ['outstanding', isHindi ? 'बकाया रिपोर्ट' : 'Outstanding'],
      ['collection', isHindi ? 'वसूली रिपोर्ट' : 'Collection'],
      ['commission', isHindi ? 'कमीशन रिपोर्ट' : 'Commission'],
      ['settlement', isHindi ? 'सेटलमेंट रिपोर्ट' : 'Settlement'],
      ['gst', isHindi ? 'GST कर रिपोर्ट' : 'GST Report'],
    ];

    const exportReport = async (format: 'csv' | 'xlsx' | 'pdf') => {
      const qs = new URLSearchParams({ reportType, format, ...(repFilters.from ? { from: repFilters.from } : {}), ...(repFilters.to ? { to: repFilters.to } : {}), ...(repFilters.pincode ? { pincode: repFilters.pincode } : {}), ...(repFilters.orderStatus ? { orderStatus: repFilters.orderStatus } : {}) }).toString();
      const res = await fetch(`${api.defaults.baseURL}/wholesalers/erp/reports/export?${qs}`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wholesaler-${reportType}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    };

    const cols: string[] = reportData?.columns || [];
    const rows: Record<string, unknown>[] = reportData?.rows || [];

    return (
      <div className="space-y-4">
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {reportTypes.map(([id, label]) => (
              <button key={id} type="button" onClick={() => setReportType(id)} className={`px-3 py-1.5 rounded-xl text-xs font-bold ${reportType === id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="grid sm:grid-cols-5 gap-2 text-xs">
            <input type="date" value={repFilters.from} onChange={(e) => setRepFilters({ ...repFilters, from: e.target.value })} className="h-9 px-2.5 border rounded-xl" />
            <input type="date" value={repFilters.to} onChange={(e) => setRepFilters({ ...repFilters, to: e.target.value })} className="h-9 px-2.5 border rounded-xl" />
            <input maxLength={6} placeholder="Pincode" value={repFilters.pincode} onChange={(e) => setRepFilters({ ...repFilters, pincode: e.target.value.replace(/\D/g, '') })} className="h-9 px-2.5 border rounded-xl font-mono" />
            <Button size="sm" variant="secondary" onClick={() => exportReport('csv')}><Download className="w-3.5 h-3.5 mr-1" /> CSV</Button>
            <div className="flex gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => exportReport('xlsx')}><FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> XLSX</Button>
              <Button size="sm" variant="secondary" onClick={() => exportReport('pdf')}><Download className="w-3.5 h-3.5 mr-1" /> PDF</Button>
            </div>
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="text-sm font-black text-slate-900 mb-3 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-blue-600" /> {reportTypes.find((r) => r[0] === reportType)?.[1]} ({rows.length})
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b text-slate-500 uppercase">
                <tr>{cols.map((c) => <th key={c} className="py-2 pr-3">{c}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r, idx) => (
                  <tr key={idx}>{cols.map((c) => <td key={c} className="py-2 pr-3">{String(r[c] ?? '—')}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    );
  }

  if (mode === 'staff') {
    const permsList: string[] = staffData?.availablePermissions || [];
    const staffList = staffData?.staff || [];
    return (
      <div className="space-y-5">
        <Card className="p-5 space-y-4 text-xs">
          <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
            <Shield className="w-4 h-4 text-blue-600" />
            {isHindi ? '+ थोक स्टाफ़ सदस्य और अनुमतियाँ जोड़ें' : '+ Add Staff Member & Assign Granular Permissions'}
          </h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/wholesalers/erp/staff', staffForm);
                setStaffForm({ fullName: '', mobile: '', email: '', password: '', roleName: 'Operations Manager', permissions: ['view', 'manage_orders'] });
                await qc.invalidateQueries({ queryKey: ['ws-erp-staff'] });
                notify(isHindi ? 'स्टाफ़ सदस्य जोड़ा गया' : 'Staff member saved');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="space-y-3"
          >
            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <input required placeholder={isHindi ? 'पूरा नाम' : 'Full Name'} value={staffForm.fullName} onChange={(e) => setStaffForm({ ...staffForm, fullName: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <input required maxLength={10} placeholder={isHindi ? '10-अंकीय मोबाइल' : '10-digit Mobile'} value={staffForm.mobile} onChange={(e) => setStaffForm({ ...staffForm, mobile: e.target.value.replace(/\D/g, '') })} className="h-9 px-3 border rounded-xl" />
              <input placeholder={isHindi ? 'भूमिका (उदा. Manager)' : 'Role Title'} value={staffForm.roleName} onChange={(e) => setStaffForm({ ...staffForm, roleName: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <input type="password" placeholder={isHindi ? 'प्रारंभिक पासवर्ड' : 'Initial Password'} value={staffForm.password} onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <Button size="sm" type="submit">{isHindi ? 'स्टाफ़ जोड़ें' : 'Add Staff'}</Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {permsList.map((perm) => {
                const checked = staffForm.permissions.includes(perm);
                return (
                  <label key={perm} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border cursor-pointer font-semibold">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setStaffForm({
                          ...staffForm,
                          permissions: checked ? staffForm.permissions.filter((x) => x !== perm) : [...staffForm.permissions, perm],
                        })
                      }
                    />
                    {perm}
                  </label>
                );
              })}
            </div>
          </form>
        </Card>

        <Card className="p-5 space-y-3 text-xs">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'सक्रिय थोक स्टाफ़' : 'Team Members'} ({staffList.length})</h3>
          {staffList.map((s: { _id: string; fullName: string; mobile: string; roleName: string; permissions: string[]; isActive: boolean }) => (
            <div key={s._id} className="p-3 rounded-xl border flex flex-wrap justify-between items-center gap-2">
              <div>
                <b>{s.fullName}</b> (+91 {s.mobile}) · <Badge tone="blue">{s.roleName}</Badge>
                <div className="text-[11px] text-slate-500 mt-1">{s.permissions.join(', ')}</div>
              </div>
              <Button
                size="sm"
                variant={s.isActive ? 'danger' : 'secondary'}
                onClick={async () => {
                  await api.patch(`/wholesalers/erp/staff/${s._id}`, { isActive: !s.isActive });
                  await qc.invalidateQueries({ queryKey: ['ws-erp-staff'] });
                }}
              >
                {s.isActive ? (isHindi ? 'निष्क्रिय करें' : 'Deactivate') : isHindi ? 'सक्रिय करें' : 'Activate'}
              </Button>
            </div>
          ))}
        </Card>
      </div>
    );
  }

  if (mode === 'notifications') {
    return (
      <div className="space-y-3">
        {notifications.map((n: { _id: string; title: string; message: string; isRead: boolean; createdAt: string }) => (
          <Card key={n._id} className={`p-4 flex justify-between items-center text-xs ${!n.isRead ? 'border-l-4 border-l-blue-600 bg-blue-50/30' : ''}`}>
            <div className="flex items-start gap-2.5">
              <Bell className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
              <div>
                <div className="font-bold text-slate-900">{n.title}</div>
                <div className="text-slate-600">{n.message}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">{formatDateIST(n.createdAt)}</div>
              </div>
            </div>
            {!n.isRead && (
              <Button size="sm" variant="secondary" onClick={async () => { await api.patch(`/wholesalers/notifications/${n._id}/read`); qc.invalidateQueries({ queryKey: ['ws-notifications'] }); }}>
                {isHindi ? 'पठित' : 'Mark Read'}
              </Button>
            )}
          </Card>
        ))}
      </div>
    );
  }

  if (mode === 'growth') {
    const gm = growthData?.metrics || {};
    const bestCats = growthData?.bestCategories || [];
    const slowSkus = growthData?.slowMovingSkus || [];
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <StatCard label={isHindi ? 'कुल B2B खरीदार' : 'Total Unique Buyers'} value={gm.totalBuyers ?? 0} icon={<TrendingUp className="w-4 h-4" />} />
          <StatCard label={isHindi ? 'दोहराए जाने वाले खरीदार' : 'Repeat Buyers'} value={`${gm.repeatBuyers ?? 0} (${gm.repeatPurchaseRatePct ?? 0}%)`} tone="blue" />
          <StatCard label={isHindi ? 'सक्रिय खरीदार (30 दिन)' : 'Active Buyers (30d)'} value={gm.recentActiveBuyers30d ?? 0} />
          <StatCard label={isHindi ? 'औसत ऑर्डर मूल्य (AOV)' : 'Average Order Value'} value={formatINR(gm.averageOrderValuePaise)} tone="blue" />
          <StatCard label={isHindi ? 'मान्य थोक बिक्री' : 'Total Valid Sales'} value={formatINR(gm.totalSalesPaise)} />
        </div>

        <div className="grid lg:grid-cols-2 gap-4 text-xs">
          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-900">{isHindi ? 'शीर्ष प्रदर्शन करने वाली श्रेणियाँ' : 'Best Performing Product Categories'}</h3>
            {bestCats.length === 0 ? (
              <p className="text-slate-500">{isHindi ? 'पर्याप्त बिक्री डेटा नहीं।' : 'No category sales recorded yet.'}</p>
            ) : (
              bestCats.map((c: { category: string; revenuePaise: number }) => (
                <div key={c.category} className="p-3 rounded-xl border flex justify-between items-center">
                  <div><b>{c.category}</b></div>
                  <b className="text-blue-700">{formatINR(c.revenuePaise)}</b>
                </div>
              ))
            )}
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-900">{isHindi ? 'धीमी गति से बिकने वाले SKU' : 'Slow-Moving SKUs (Low Turnover)'}</h3>
            {slowSkus.length === 0 ? (
              <p className="text-slate-500">{isHindi ? 'सभी सक्रिय SKU सामान्य गति से बिक रहे हैं।' : 'All active SKUs show healthy velocity.'}</p>
            ) : (
              slowSkus.map((s: { _id: string; name: string; sku: string; availableStock: number; soldQty: number }) => (
                <div key={s._id} className="p-3 rounded-xl border flex justify-between items-center">
                  <div><b>{s.name}</b> <span className="text-slate-400 font-mono">({s.sku})</span> · Sold: {s.soldQty}</div>
                  <b>{isHindi ? 'स्टॉक:' : 'Stock:'} {s.availableStock}</b>
                </div>
              ))
            )}
          </Card>
        </div>
      </div>
    );
  }

  if (mode === 'agreements') {
    return (
      <div className="space-y-5 text-xs">
        <AssignedAgreementsPanel onNotify={notify} />
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <ScrollText className="w-4 h-4 text-blue-600" />
            {isHindi ? 'केंद्रीय प्लेटफ़ॉर्म अनुबंध और SLA' : 'Central Marketplace Legal Templates & SLA'}
          </h3>
          {(agreeData?.templates || []).map((tpl: { _id: string; code: string; title: string; body: string; version: number }) => {
            const signed = (agreeData?.signed || []).find((s: { templateId: string }) => String(s.templateId) === String(tpl._id));
            return (
              <div key={tpl._id} className="p-3 rounded-xl border flex flex-wrap justify-between items-center gap-2">
                <div>
                  <Badge tone="blue">{tpl.code}</Badge> <b className="ml-1">{tpl.title}</b> (v{tpl.version})
                  <p className="text-slate-500 mt-0.5 line-clamp-2">{tpl.body}</p>
                </div>
                {signed ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-bold"><CheckCircle2 className="w-4 h-4" /> Signed {formatDateIST(signed.signedAt)}</span>
                ) : (
                  <Button size="sm" onClick={async () => { await api.post(`/wholesalers/agreements/${tpl._id}/sign`); qc.invalidateQueries({ queryKey: ['ws-agreements'] }); notify(isHindi ? 'अनुबंध हस्ताक्षरित हुआ' : 'Agreement signed'); }}>
                    {isHindi ? 'स्वीकारें और हस्ताक्षर करें' : 'Accept & Sign'}
                  </Button>
                )}
              </div>
            );
          })}
        </Card>
      </div>
    );
  }

  if (mode === 'support') {
    return <PortalSupportDisputePanel portalRole="wholesaler" onNotify={notify} />;
  }

  // SETTINGS: Language, Legal Agreements & Security / Login History
  return (
    <div className="space-y-5 text-xs">
      <Card className="p-5 flex flex-wrap justify-between items-center gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'रीयल-टाइम भाषा सेटिंग' : 'Real-Time Portal Language (EN / हिंदी)'}</h3>
          <p className="text-slate-500">{isHindi ? 'पृष्ठ रीफ़्रेश किए बिना पूरी एप्लिकेशन भाषा बदलें।' : 'Switches all ERP modules immediately without reload.'}</p>
        </div>
        <LanguageSwitcher />
      </Card>

      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-black text-slate-900">{isHindi ? 'कानूनी समझौते व SLA' : 'Legal Agreements & Platform SLA'}</h3>
        {(agreeData?.templates || []).map((tpl: { _id: string; code: string; title: string; body: string; version: number }) => {
          const signed = (agreeData?.signed || []).find((s: { templateId: string }) => String(s.templateId) === String(tpl._id));
          return (
            <div key={tpl._id} className="p-3 rounded-xl border flex flex-wrap justify-between items-center gap-2">
              <div>
                <Badge tone="blue">{tpl.code}</Badge> <b className="ml-1">{tpl.title}</b> (v{tpl.version})
                <p className="text-slate-500 mt-0.5 line-clamp-2">{tpl.body}</p>
              </div>
              {signed ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-bold"><CheckCircle2 className="w-4 h-4" /> Signed {formatDateIST(signed.signedAt)}</span>
              ) : (
                <Button size="sm" onClick={async () => { await api.post(`/wholesalers/agreements/${tpl._id}/sign`); qc.invalidateQueries({ queryKey: ['ws-agreements'] }); notify('Agreement signed'); }}>
                  {isHindi ? 'स्वीकारें और हस्ताक्षर करें' : 'Accept & Sign'}
                </Button>
              )}
            </div>
          );
        })}
      </Card>

      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-black text-slate-900">{isHindi ? 'सुरक्षा सत्र व लॉगिन इतिहास' : 'Security Sessions & Login History'}</h3>
        <div className="space-y-1.5">
          {(secData?.loginHistory || []).slice(0, 10).map((log: { _id: string; action: string; ipAddress?: string; createdAt: string }) => (
            <div key={log._id} className="p-2 rounded-lg bg-slate-50 border flex justify-between">
              <span><b>{log.action}</b> {log.ipAddress ? `· IP ${log.ipAddress}` : ''}</span>
              <span className="text-slate-500">{formatDateIST(log.createdAt)}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
