import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';

export function AdminRevenueGovernance({ tab, onNotify }: { tab: string; onNotify: (m: string) => void }) {
  const qc = useQueryClient();

  // State forms
  const [couponForm, setCouponForm] = useState({ code: '', title: '', discountType: 'flat', discountValue: '5000', minOrderPaise: '49900' });
  const [planForm, setPlanForm] = useState({ code: '', name: '', targetRole: 'retail_shopkeeper', priceRupees: '999', billingCycle: 'monthly', benefitsText: 'POS Billing, Khata Reminders' });
  const [commForm, setCommForm] = useState({
    code: 'B2C_ORDER_DEFAULT',
    name: 'Standard B2C Order Fee',
    channel: 'b2c',
    revenueType: 'order_commission',
    feeMode: 'percentage',
    rateBps: '300',
    fixedRupees: '0',
    minRupees: '5',
    maxRupees: '250',
  });
  const [adForm, setAdForm] = useState({ title: '', sellerType: 'shop', sellerId: '', adType: 'featured_listing', budgetRupees: '5000' });
  const [cmsForm, setCmsForm] = useState({ slug: 'terms', title: '', content: '', sectionType: 'legal', isPublished: true });
  const [faqForm, setFaqForm] = useState({ question: '', answer: '', category: 'General', displayOrder: '1' });
  const [tplForm, setTplForm] = useState({ event: 'ORDER_CREATED', titleTemplate: 'Order {{orderNumber}} Update', bodyTemplate: 'Your order {{orderNumber}} status changed.', enabledChannels: ['in_app', 'email'] as string[] });
  const [broadcastForm, setBroadcastForm] = useState({ targetRole: 'customer', title: '', message: '' });
  const [staffRoleForm, setStaffRoleForm] = useState({ code: '', name: '', description: '', permissions: ['dashboard.view', 'orders.view'] as string[] });
  const [assignForm, setAssignForm] = useState({ mobile: '', staffRoleCode: 'finance_manager' });
  const [settingKey, setSettingKey] = useState('b2c_commission_bps');
  const [settingVal, setSettingVal] = useState('300');

  // Queries
  const couponsQ = useQuery({ queryKey: ['admin-coupons'], queryFn: async () => (await api.get('/admin/coupons')).data.data, enabled: tab === 'coupons' });
  const membershipsQ = useQuery({ queryKey: ['admin-memberships'], queryFn: async () => (await api.get('/admin/memberships')).data.data, enabled: tab === 'memberships' });
  const subsQ = useQuery({ queryKey: ['admin-subscriptions'], queryFn: async () => (await api.get('/admin/subscriptions')).data.data, enabled: tab === 'subscriptions' });
  const commQ = useQuery({ queryKey: ['admin-commissions'], queryFn: async () => (await api.get('/admin/commissions')).data.data, enabled: tab === 'commissions' });
  const commLogsQ = useQuery({ queryKey: ['admin-commission-logs'], queryFn: async () => (await api.get('/admin/commission-logs')).data.data, enabled: tab === 'commissions' });
  const adsQ = useQuery({ queryKey: ['admin-ads'], queryFn: async () => (await api.get('/admin/ads')).data.data, enabled: tab === 'advertising' });
  const reviewsQ = useQuery({ queryKey: ['admin-reviews'], queryFn: async () => (await api.get('/admin/reviews')).data.data, enabled: tab === 'reviews-complaints' });
  const supportQ = useQuery({ queryKey: ['admin-support'], queryFn: async () => (await api.get('/admin/support')).data.data, enabled: tab === 'reviews-complaints' });
  const cmsQ = useQuery({ queryKey: ['admin-cms'], queryFn: async () => (await api.get('/admin/cms')).data.data, enabled: tab === 'cms' || tab === 'policies' });
  const faqsQ = useQuery({ queryKey: ['admin-faqs'], queryFn: async () => (await api.get('/admin/faqs')).data.data, enabled: tab === 'faqs' });
  const tplQ = useQuery({ queryKey: ['admin-notif-tpl'], queryFn: async () => (await api.get('/admin/notifications/templates')).data.data, enabled: tab === 'notifications' });
  const logQ = useQuery({ queryKey: ['admin-notif-logs'], queryFn: async () => (await api.get('/admin/notifications/logs')).data.data, enabled: tab === 'notifications' });
  const permsQ = useQuery({ queryKey: ['admin-permissions'], queryFn: async () => (await api.get('/admin/permissions')).data.data, enabled: tab === 'staff-roles' });
  const staffRolesQ = useQuery({ queryKey: ['admin-staff-roles'], queryFn: async () => (await api.get('/admin/staff/roles')).data.data, enabled: tab === 'staff-roles' });
  const assignQ = useQuery({ queryKey: ['admin-staff-assignments'], queryFn: async () => (await api.get('/admin/staff/assignments')).data.data, enabled: tab === 'staff-roles' });
  const auditQ = useQuery({ queryKey: ['admin-audit'], queryFn: async () => (await api.get('/admin/audit-logs')).data.data, enabled: tab === 'audit-logs' });
  const outboxQ = useQuery({ queryKey: ['admin-outbox'], queryFn: async () => (await api.get('/admin/events/outbox')).data.data, enabled: tab === 'audit-logs' });
  const settingsQ = useQuery({ queryKey: ['admin-settings'], queryFn: async () => (await api.get('/admin/settings')).data.data, enabled: tab === 'settings' });

  return (
    <div className="space-y-4">
      {/* MODULE 24: Coupons & Promotions */}
      {tab === 'coupons' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h3 className="font-extrabold text-sm">Create Platform Coupon</h3>
            <input value={couponForm.code} onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value })} placeholder="Coupon Code (e.g. FEST100)" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <input value={couponForm.title} onChange={(e) => setCouponForm({ ...couponForm, title: e.target.value })} placeholder="Campaign Title" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <select value={couponForm.discountType} onChange={(e) => setCouponForm({ ...couponForm, discountType: e.target.value })} className="w-full px-3 py-2 text-xs rounded-xl border bg-white">
              <option value="flat">Flat Discount (paise)</option>
              <option value="percentage">Percentage (bps, 1000 = 10%)</option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input type="number" value={couponForm.discountValue} onChange={(e) => setCouponForm({ ...couponForm, discountValue: e.target.value })} placeholder="Value (paise/bps)" className="px-3 py-2 text-xs rounded-xl border" />
              <input type="number" value={couponForm.minOrderPaise} onChange={(e) => setCouponForm({ ...couponForm, minOrderPaise: e.target.value })} placeholder="Min Order (paise)" className="px-3 py-2 text-xs rounded-xl border" />
            </div>
            <Button
              size="sm"
              className="w-full"
              onClick={async () => {
                try {
                  await api.post('/admin/coupons', {
                    code: couponForm.code,
                    title: couponForm.title,
                    discountType: couponForm.discountType,
                    discountValue: Number(couponForm.discountValue),
                    minOrderPaise: Number(couponForm.minOrderPaise),
                  });
                  qc.invalidateQueries({ queryKey: ['admin-coupons'] });
                  onNotify('Coupon published');
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              Publish Coupon
            </Button>
          </Card>
          <Card className="p-4 lg:col-span-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Code</th><th>Title</th><th>Discount</th><th>Min Order</th><th>Status</th><th>Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(couponsQ.data || []).map((c: { _id: string; code: string; title: string; discountType: string; discountValue: number; minOrderPaise: number; isActive: boolean }) => (
                  <tr key={c._id}>
                    <td className="py-2 font-bold">{c.code}</td>
                    <td>{c.title}</td>
                    <td>{c.discountType === 'flat' ? formatINR(c.discountValue) : `${(c.discountValue / 100).toFixed(1)}%`}</td>
                    <td>{formatINR(c.minOrderPaise)}</td>
                    <td><Badge tone={c.isActive ? 'green' : 'red'}>{c.isActive ? 'Active' : 'Paused'}</Badge></td>
                    <td>
                      <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/admin/coupons/${c._id}`, { isActive: !c.isActive }); qc.invalidateQueries({ queryKey: ['admin-coupons'] }); }}>
                        {c.isActive ? 'Pause' : 'Activate'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* MODULE 25: Membership Plans */}
      {tab === 'memberships' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h3 className="font-extrabold text-sm">Create Membership / Subscription Plan</h3>
            <input value={planForm.code} onChange={(e) => setPlanForm({ ...planForm, code: e.target.value })} placeholder="Plan Code (e.g. WHOLESALE_PRO)" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <input value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} placeholder="Plan Name" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <select value={planForm.targetRole} onChange={(e) => setPlanForm({ ...planForm, targetRole: e.target.value })} className="w-full px-3 py-2 text-xs rounded-xl border bg-white">
              <option value="retail_shopkeeper">Retail Shopkeeper</option>
              <option value="wholesaler">Wholesaler</option>
              <option value="business_buyer">Business Buyer</option>
              <option value="customer">Household Customer</option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input type="number" value={planForm.priceRupees} onChange={(e) => setPlanForm({ ...planForm, priceRupees: e.target.value })} placeholder="Price ₹" className="px-3 py-2 text-xs rounded-xl border" />
              <select value={planForm.billingCycle} onChange={(e) => setPlanForm({ ...planForm, billingCycle: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="yearly">Yearly</option>
              </select>
            </div>
            <input value={planForm.benefitsText} onChange={(e) => setPlanForm({ ...planForm, benefitsText: e.target.value })} placeholder="Comma-separated benefits" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <Button
              size="sm"
              className="w-full"
              onClick={async () => {
                try {
                  await api.post('/admin/memberships', {
                    code: planForm.code,
                    name: planForm.name,
                    targetRole: planForm.targetRole,
                    pricePaise: toPaiseInput(Number(planForm.priceRupees)),
                    billingCycle: planForm.billingCycle,
                    benefits: planForm.benefitsText.split(',').map((s) => s.trim()).filter(Boolean),
                  });
                  qc.invalidateQueries({ queryKey: ['admin-memberships'] });
                  onNotify('Membership plan created');
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              Create Plan
            </Button>
          </Card>
          <Card className="p-4 lg:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-3">
            {(membershipsQ.data || []).map((m: { _id: string; code: string; name: string; targetRole: string; pricePaise: number; billingCycle: string; benefits: string[] }) => (
              <div key={m._id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
                <div className="flex justify-between items-center">
                  <Badge tone="blue">{m.targetRole}</Badge>
                  <span className="font-extrabold text-sm">{formatINR(m.pricePaise)} / {m.billingCycle}</span>
                </div>
                <p className="font-bold text-sm">{m.name} ({m.code})</p>
                <ul className="text-[11px] text-slate-600 list-disc pl-4">
                  {m.benefits?.map((b, i) => <li key={i}>{b}</li>)}
                </ul>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* MODULE 26: Dynamic Versioned Commission Management */}
      {tab === 'commissions' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="p-4 space-y-3">
              <h3 className="font-extrabold text-sm">Publish New Commission Rule Version</h3>
              <p className="text-[11px] text-slate-500">Publishing a new version automatically retires prior active versions of the same rule code without altering historical orders.</p>
              <input value={commForm.code} onChange={(e) => setCommForm({ ...commForm, code: e.target.value })} placeholder="Rule Code" className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input value={commForm.name} onChange={(e) => setCommForm({ ...commForm, name: e.target.value })} placeholder="Rule Description" className="w-full px-3 py-2 text-xs rounded-xl border" />
              <div className="grid grid-cols-2 gap-2">
                <select value={commForm.channel} onChange={(e) => setCommForm({ ...commForm, channel: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                  <option value="b2c">B2C</option>
                  <option value="b2b">B2B</option>
                  <option value="pos">POS</option>
                  <option value="khata">Digital Khata</option>
                  <option value="lender">Lender</option>
                  <option value="advertising">Advertising</option>
                  <option value="subscription">Subscription</option>
                  <option value="delivery">Delivery</option>
                </select>
                <select value={commForm.revenueType} onChange={(e) => setCommForm({ ...commForm, revenueType: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                  <option value="order_commission">Order Commission</option>
                  <option value="seller_subscription">Seller Subscription</option>
                  <option value="featured_listing">Featured Listing</option>
                  <option value="sponsored_product">Sponsored Product</option>
                  <option value="delivery_charge">Delivery Charge</option>
                  <option value="wholesaler_subscription">Wholesaler Subscription</option>
                  <option value="pos_subscription">POS Subscription</option>
                  <option value="khata_premium">Khata Premium</option>
                  <option value="lender_partnership_fee">Lender Partnership Fee</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={commForm.feeMode} onChange={(e) => setCommForm({ ...commForm, feeMode: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                  <option value="percentage">Percentage (bps)</option>
                  <option value="fixed">Fixed Fee (₹)</option>
                </select>
                <input
                  type="number"
                  value={commForm.feeMode === 'percentage' ? commForm.rateBps : commForm.fixedRupees}
                  onChange={(e) =>
                    setCommForm(commForm.feeMode === 'percentage' ? { ...commForm, rateBps: e.target.value } : { ...commForm, fixedRupees: e.target.value })
                  }
                  placeholder={commForm.feeMode === 'percentage' ? 'BPS (300 = 3%)' : 'Fixed ₹'}
                  className="px-3 py-2 text-xs rounded-xl border"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input type="number" value={commForm.minRupees} onChange={(e) => setCommForm({ ...commForm, minRupees: e.target.value })} placeholder="Min Fee ₹" className="px-3 py-2 text-xs rounded-xl border" />
                <input type="number" value={commForm.maxRupees} onChange={(e) => setCommForm({ ...commForm, maxRupees: e.target.value })} placeholder="Max Fee ₹" className="px-3 py-2 text-xs rounded-xl border" />
              </div>
              <Button
                size="sm"
                className="w-full"
                onClick={async () => {
                  try {
                    const res = await api.post('/admin/commissions', {
                      code: commForm.code,
                      name: commForm.name,
                      channel: commForm.channel,
                      revenueType: commForm.revenueType,
                      feeMode: commForm.feeMode,
                      rateBps: Number(commForm.rateBps) || 0,
                      fixedPaise: toPaiseInput(Number(commForm.fixedRupees) || 0),
                      minFeePaise: toPaiseInput(Number(commForm.minRupees) || 0),
                      maxFeePaise: commForm.maxRupees ? toPaiseInput(Number(commForm.maxRupees)) : undefined,
                    });
                    qc.invalidateQueries({ queryKey: ['admin-commissions'] });
                    onNotify(res.data.message);
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Publish Versioned Rule
              </Button>
            </Card>

            <Card className="p-4 lg:col-span-2 overflow-x-auto">
              <h3 className="font-extrabold text-sm mb-2">Versioned Commission Schedule</h3>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2">Code @ Ver</th><th>Channel / Type</th><th>Rate / Fixed</th><th>Min–Max Cap</th><th>Status</th><th>Toggle</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(commQ.data || []).map((r: { _id: string; code: string; version: number; channel: string; revenueType: string; feeMode: string; rateBps: number; fixedPaise: number; minFeePaise: number; maxFeePaise?: number; isActive: boolean }) => (
                    <tr key={r._id}>
                      <td className="py-2 font-bold">{r.code} <Badge tone="slate">v{r.version}</Badge></td>
                      <td>{r.channel.toUpperCase()} • {r.revenueType}</td>
                      <td>{r.feeMode === 'percentage' ? `${(r.rateBps / 100).toFixed(2)}%` : formatINR(r.fixedPaise)}</td>
                      <td>{formatINR(r.minFeePaise)} – {r.maxFeePaise ? formatINR(r.maxFeePaise) : '∞'}</td>
                      <td><Badge tone={r.isActive ? 'green' : 'slate'}>{r.isActive ? 'Active' : 'Archived'}</Badge></td>
                      <td>
                        <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/admin/commissions/${r._id}/toggle`, { isActive: !r.isActive }); qc.invalidateQueries({ queryKey: ['admin-commissions'] }); }}>
                          {r.isActive ? 'Disable' : 'Activate'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>

          <Card className="p-4 overflow-x-auto">
            <h3 className="font-extrabold text-sm mb-2">Immutable Commission Calculation Audit History</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Order #</th><th>Rule Applied</th><th>Gross</th><th>Fee Charged</th><th>Net Seller Payable</th><th>Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(commLogsQ.data || []).map((log: { _id: string; orderNumber: string; ruleCode: string; ruleVersion: number; grossOrderPaise: number; platformFeePaise: number; netSettlementPaise: number; createdAt: string }) => (
                  <tr key={log._id}>
                    <td className="py-2 font-bold">{log.orderNumber}</td>
                    <td>{log.ruleCode} @ v{log.ruleVersion}</td>
                    <td>{formatINR(log.grossOrderPaise)}</td>
                    <td className="text-blue-700 font-bold">{formatINR(log.platformFeePaise)}</td>
                    <td className="text-emerald-700 font-bold">{formatINR(log.netSettlementPaise)}</td>
                    <td>{formatDateIST(log.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* MODULE 27: Subscriptions */}
      {tab === 'subscriptions' && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">Subscriber</th><th>Role</th><th>Plan</th><th>Paid</th><th>Status</th><th>Expires</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(subsQ.data || []).map((s: Record<string, unknown>) => (
                <tr key={String(s._id)}>
                  <td className="py-2 font-bold">{(s.subscriberId as { fullName?: string; mobile?: string })?.fullName || '—'}</td>
                  <td>{String(s.targetRole)}</td>
                  <td>{(s.planId as { name?: string })?.name || '—'}</td>
                  <td>{formatINR(Number(s.amountPaidPaise || 0))}</td>
                  <td><Badge tone={s.status === 'active' ? 'green' : 'amber'}>{String(s.status)}</Badge></td>
                  <td>{formatDateIST(String(s.expiresAt))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* MODULE 28: Advertising Management */}
      {tab === 'advertising' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h3 className="font-extrabold text-sm">Launch Sponsored Ad Campaign</h3>
            <input value={adForm.title} onChange={(e) => setAdForm({ ...adForm, title: e.target.value })} placeholder="Campaign Title" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <select value={adForm.sellerType} onChange={(e) => setAdForm({ ...adForm, sellerType: e.target.value })} className="w-full px-3 py-2 text-xs rounded-xl border bg-white">
              <option value="shop">Retail Shop</option>
              <option value="wholesaler">Wholesaler</option>
            </select>
            <input value={adForm.sellerId} onChange={(e) => setAdForm({ ...adForm, sellerId: e.target.value })} placeholder="Seller ObjectId" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <input type="number" value={adForm.budgetRupees} onChange={(e) => setAdForm({ ...adForm, budgetRupees: e.target.value })} placeholder="Budget ₹" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <Button
              size="sm"
              className="w-full"
              onClick={async () => {
                try {
                  await api.post('/admin/ads', {
                    title: adForm.title,
                    sellerType: adForm.sellerType,
                    sellerId: adForm.sellerId,
                    adType: adForm.adType,
                    budgetPaise: toPaiseInput(Number(adForm.budgetRupees)),
                  });
                  qc.invalidateQueries({ queryKey: ['admin-ads'] });
                  onNotify('Ad campaign created');
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              Create Campaign
            </Button>
          </Card>
          <Card className="p-4 lg:col-span-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b"><th className="py-2">Title</th><th>Type</th><th>Budget</th><th>Status</th><th>Action</th></tr>
              </thead>
              <tbody className="divide-y">
                {(adsQ.data || []).map((a: { _id: string; title: string; adType: string; budgetPaise: number; status: string }) => (
                  <tr key={a._id}>
                    <td className="py-2 font-bold">{a.title}</td>
                    <td>{a.adType}</td>
                    <td>{formatINR(a.budgetPaise)}</td>
                    <td><Badge tone={a.status === 'active' ? 'green' : 'amber'}>{a.status}</Badge></td>
                    <td>
                      <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/admin/ads/${a._id}`, { status: a.status === 'active' ? 'paused' : 'active' }); qc.invalidateQueries({ queryKey: ['admin-ads'] }); }}>
                        {a.status === 'active' ? 'Pause' : 'Activate'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* MODULE 29: Reviews & Support Complaints */}
      {tab === 'reviews-complaints' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-4 space-y-2">
            <h3 className="font-extrabold text-sm">Support Tickets & Grievances</h3>
            {(supportQ.data || []).map((t: { _id: string; ticketNumber?: string; subject: string; status: string; userId?: { fullName?: string } }) => (
              <div key={t._id} className="p-3 rounded-xl border bg-slate-50 flex items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-bold">{t.subject}</p>
                  <p className="text-slate-500">{t.userId?.fullName || 'User'} • <Badge tone={t.status === 'resolved' ? 'green' : 'amber'}>{t.status}</Badge></p>
                </div>
                {t.status !== 'resolved' && (
                  <Button size="sm" onClick={async () => { await api.patch(`/admin/support/${t._id}`, { status: 'resolved', resolutionNotes: 'Resolved by Admin desk' }); qc.invalidateQueries({ queryKey: ['admin-support'] }); onNotify('Ticket resolved'); }}>
                    Resolve
                  </Button>
                )}
              </div>
            ))}
          </Card>
          <Card className="p-4 space-y-2">
            <h3 className="font-extrabold text-sm">Customer & Buyer Reviews</h3>
            {(reviewsQ.data || []).map((r: { _id: string; rating: number; comment: string; authorId?: { fullName?: string } }) => (
              <div key={r._id} className="p-3 rounded-xl border bg-slate-50 text-xs">
                <p className="font-bold">⭐ {r.rating}/5 • {r.authorId?.fullName || 'Buyer'}</p>
                <p className="text-slate-600 mt-0.5">{r.comment}</p>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* MODULES 31 & 33: CMS & Policy Management */}
      {(tab === 'cms' || tab === 'policies') && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h3 className="font-extrabold text-sm">{tab === 'policies' ? 'Edit Legal / Policy Document' : 'Edit CMS Page'}</h3>
            <input value={cmsForm.slug} onChange={(e) => setCmsForm({ ...cmsForm, slug: e.target.value })} placeholder="slug (e.g. terms, privacy, about-us)" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <input value={cmsForm.title} onChange={(e) => setCmsForm({ ...cmsForm, title: e.target.value })} placeholder="Page Title" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <textarea value={cmsForm.content} onChange={(e) => setCmsForm({ ...cmsForm, content: e.target.value })} rows={5} placeholder="Published content..." className="w-full px-3 py-2 text-xs rounded-xl border" />
            <Button
              size="sm"
              className="w-full"
              onClick={async () => {
                try {
                  await api.put(`/admin/cms/${cmsForm.slug}`, {
                    title: cmsForm.title,
                    content: cmsForm.content,
                    sectionType: tab === 'policies' ? 'legal' : cmsForm.sectionType,
                    isPublished: true,
                  });
                  qc.invalidateQueries({ queryKey: ['admin-cms'] });
                  onNotify(`Published /page/${cmsForm.slug}`);
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              Publish Page
            </Button>
          </Card>
          <Card className="p-4 lg:col-span-2 space-y-2">
            {(cmsQ.data || [])
              .filter((p: { sectionType: string }) => (tab === 'policies' ? p.sectionType === 'legal' : true))
              .map((p: { _id: string; slug: string; title: string; sectionType: string; content: string }) => (
                <div key={p._id} className="p-3 rounded-xl border bg-slate-50 flex justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold">{p.title} <span className="text-slate-400">(/page/{p.slug})</span></p>
                    <p className="text-slate-600 line-clamp-2 mt-0.5">{p.content}</p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setCmsForm({ slug: p.slug, title: p.title, content: p.content, sectionType: p.sectionType as 'legal' | 'info', isPublished: true })}>
                    Edit
                  </Button>
                </div>
              ))}
          </Card>
        </div>
      )}

      {/* MODULE 32: FAQ Management */}
      {tab === 'faqs' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h3 className="font-extrabold text-sm">Add Public FAQ</h3>
            <input value={faqForm.question} onChange={(e) => setFaqForm({ ...faqForm, question: e.target.value })} placeholder="Question" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <textarea value={faqForm.answer} onChange={(e) => setFaqForm({ ...faqForm, answer: e.target.value })} rows={4} placeholder="Answer" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <Button size="sm" className="w-full" onClick={async () => { await api.post('/admin/faqs', { ...faqForm, displayOrder: Number(faqForm.displayOrder) }); qc.invalidateQueries({ queryKey: ['admin-faqs'] }); onNotify('FAQ added'); }}>
              Save FAQ
            </Button>
          </Card>
          <Card className="p-4 lg:col-span-2 space-y-2">
            {(faqsQ.data || []).map((f: { _id: string; question: string; answer: string; category: string }) => (
              <div key={f._id} className="p-3 rounded-xl border bg-slate-50 text-xs">
                <p className="font-bold">{f.question} <Badge tone="slate">{f.category}</Badge></p>
                <p className="text-slate-600 mt-1">{f.answer}</p>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* MODULE 34: Centralized Notification Management */}
      {tab === 'notifications' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-3">
              <h3 className="font-extrabold text-sm">Notification Template & Channel Rules</h3>
              <input value={tplForm.event} onChange={(e) => setTplForm({ ...tplForm, event: e.target.value })} placeholder="Event Key (e.g. ORDER_CREATED)" className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input value={tplForm.titleTemplate} onChange={(e) => setTplForm({ ...tplForm, titleTemplate: e.target.value })} placeholder="Title Template" className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input value={tplForm.bodyTemplate} onChange={(e) => setTplForm({ ...tplForm, bodyTemplate: e.target.value })} placeholder="Body Template" className="w-full px-3 py-2 text-xs rounded-xl border" />
              <div className="flex flex-wrap gap-3 text-xs">
                {['in_app', 'email', 'sms', 'whatsapp'].map((ch) => (
                  <label key={ch} className="flex items-center gap-1.5 font-medium">
                    <input
                      type="checkbox"
                      checked={tplForm.enabledChannels.includes(ch)}
                      onChange={(e) =>
                        setTplForm({
                          ...tplForm,
                          enabledChannels: e.target.checked ? [...tplForm.enabledChannels, ch] : tplForm.enabledChannels.filter((c) => c !== ch),
                        })
                      }
                    />
                    {ch.toUpperCase()}
                  </label>
                ))}
              </div>
              <Button size="sm" onClick={async () => { await api.put('/admin/notifications/templates', { ...tplForm, isActive: true }); qc.invalidateQueries({ queryKey: ['admin-notif-tpl'] }); onNotify('Template saved'); }}>
                Save Template
              </Button>
              <div className="pt-2 space-y-1 text-xs">
                {(tplQ.data || []).map((t: { _id: string; event: string; enabledChannels: string[] }) => (
                  <div key={t._id} className="p-2 rounded-lg bg-slate-50 flex justify-between">
                    <span className="font-bold">{t.event}</span>
                    <span className="text-slate-500">{t.enabledChannels?.join(', ')}</span>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-4 space-y-3">
              <h3 className="font-extrabold text-sm">Role-Based Notification Broadcast</h3>
              <select value={broadcastForm.targetRole} onChange={(e) => setBroadcastForm({ ...broadcastForm, targetRole: e.target.value })} className="w-full px-3 py-2 text-xs rounded-xl border bg-white">
                <option value="customer">All Household Customers</option>
                <option value="business_buyer">All Business Buyers</option>
                <option value="retail_shopkeeper">All Retail Shopkeepers</option>
                <option value="wholesaler">All Wholesalers</option>
                <option value="delivery_partner">All Delivery Partners</option>
              </select>
              <input value={broadcastForm.title} onChange={(e) => setBroadcastForm({ ...broadcastForm, title: e.target.value })} placeholder="Announcement Title" className="w-full px-3 py-2 text-xs rounded-xl border" />
              <textarea value={broadcastForm.message} onChange={(e) => setBroadcastForm({ ...broadcastForm, message: e.target.value })} rows={3} placeholder="Notification body..." className="w-full px-3 py-2 text-xs rounded-xl border" />
              <Button size="sm" onClick={async () => { const r = await api.post('/admin/notifications/broadcast', broadcastForm); qc.invalidateQueries({ queryKey: ['admin-notif-logs'] }); onNotify(r.data.message); }}>
                Dispatch Broadcast
              </Button>
            </Card>
          </div>

          <Card className="p-4 overflow-x-auto">
            <h3 className="font-extrabold text-sm mb-2">Delivery Logs & Retry Queue</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b"><th className="py-2">Event</th><th>Recipient</th><th>Channel</th><th>Status</th><th>Attempts</th><th>Action</th></tr>
              </thead>
              <tbody className="divide-y">
                {(logQ.data || []).map((l: { _id: string; event: string; channel: string; status: string; attempts: number; userId?: { fullName?: string } }) => (
                  <tr key={l._id}>
                    <td className="py-2 font-bold">{l.event}</td>
                    <td>{l.userId?.fullName || '—'}</td>
                    <td className="uppercase">{l.channel}</td>
                    <td><Badge tone={l.status === 'delivered' ? 'green' : l.status === 'sandbox' ? 'amber' : 'red'}>{l.status}</Badge></td>
                    <td>{l.attempts}</td>
                    <td>
                      <Button size="sm" variant="outline" onClick={async () => { await api.post(`/admin/notifications/logs/${l._id}/retry`); qc.invalidateQueries({ queryKey: ['admin-notif-logs'] }); onNotify('Retried'); }}>
                        Retry
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* MODULE 35: Staff & Role RBAC Management */}
      {tab === 'staff-roles' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-3">
              <h3 className="font-extrabold text-sm">Create / Customize Admin Staff Role</h3>
              <input value={staffRoleForm.code} onChange={(e) => setStaffRoleForm({ ...staffRoleForm, code: e.target.value })} placeholder="Role Code (e.g. compliance_auditor)" className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input value={staffRoleForm.name} onChange={(e) => setStaffRoleForm({ ...staffRoleForm, name: e.target.value })} placeholder="Display Name" className="w-full px-3 py-2 text-xs rounded-xl border" />
              <div className="grid grid-cols-2 gap-1.5 max-h-48 overflow-y-auto p-2 border rounded-xl text-[11px]">
                {(permsQ.data?.allPermissions || []).map((perm: string) => (
                  <label key={perm} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={staffRoleForm.permissions.includes(perm)}
                      onChange={(e) =>
                        setStaffRoleForm({
                          ...staffRoleForm,
                          permissions: e.target.checked
                            ? [...staffRoleForm.permissions, perm]
                            : staffRoleForm.permissions.filter((p) => p !== perm),
                        })
                      }
                    />
                    <span>{perm}</span>
                  </label>
                ))}
              </div>
              <Button size="sm" onClick={async () => { await api.post('/admin/staff/roles', staffRoleForm); qc.invalidateQueries({ queryKey: ['admin-staff-roles'] }); onNotify('Staff role permissions saved'); }}>
                Save Role Policy
              </Button>
            </Card>

            <Card className="p-4 space-y-3">
              <h3 className="font-extrabold text-sm">Assign Admin Staff Role to User</h3>
              <input value={assignForm.mobile} onChange={(e) => setAssignForm({ ...assignForm, mobile: e.target.value })} placeholder="Staff 10-digit Mobile" className="w-full px-3 py-2 text-xs rounded-xl border" />
              <select value={assignForm.staffRoleCode} onChange={(e) => setAssignForm({ ...assignForm, staffRoleCode: e.target.value })} className="w-full px-3 py-2 text-xs rounded-xl border bg-white">
                {(staffRolesQ.data || []).map((r: { code: string; name: string }) => (
                  <option key={r.code} value={r.code}>{r.name} ({r.code})</option>
                ))}
              </select>
              <Button size="sm" onClick={async () => { try { await api.post('/admin/staff/assignments', assignForm); qc.invalidateQueries({ queryKey: ['admin-staff-assignments'] }); onNotify('Staff role assigned'); } catch (e) { onNotify(getApiError(e)); } }}>
                Assign Staff Member
              </Button>
              <div className="space-y-1.5 pt-2">
                {(assignQ.data || []).map((a: { _id: string; staffRoleCode: string; userId?: { fullName?: string; mobile?: string } }) => (
                  <div key={a._id} className="p-2 rounded-lg bg-slate-50 flex justify-between text-xs">
                    <span className="font-semibold">{a.userId?.fullName} ({a.userId?.mobile})</span>
                    <Badge tone="blue">{a.staffRoleCode}</Badge>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* MODULE 36: Audit Logs & Outbox */}
      {tab === 'audit-logs' && (
        <div className="space-y-4">
          <Card className="p-4 overflow-x-auto">
            <h3 className="font-extrabold text-sm mb-2">Administrative Security Audit Trail</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b"><th className="py-2">Action</th><th>Role</th><th>Resource</th><th>Time</th></tr>
              </thead>
              <tbody className="divide-y">
                {(auditQ.data || []).map((a: { _id: string; action: string; actorRole: string; resourceType: string; resourceId: string; createdAt: string }) => (
                  <tr key={a._id}>
                    <td className="py-2 font-bold">{a.action}</td>
                    <td>{a.actorRole}</td>
                    <td>{a.resourceType} #{a.resourceId}</td>
                    <td>{formatDateIST(a.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card className="p-4 overflow-x-auto">
            <h3 className="font-extrabold text-sm mb-2">Transactional Domain Event Outbox (WebSocket Sync)</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b"><th className="py-2">Event</th><th>Aggregate</th><th>Outbox Status</th><th>Time</th></tr>
              </thead>
              <tbody className="divide-y">
                {(outboxQ.data || []).map((e: { _id: string; eventType: string; aggregateType: string; aggregateId: string; status: string; createdAt: string }) => (
                  <tr key={e._id}>
                    <td className="py-2 font-bold">{e.eventType}</td>
                    <td>{e.aggregateType} #{e.aggregateId}</td>
                    <td><Badge tone={e.status === 'dispatched' ? 'green' : 'amber'}>{e.status}</Badge></td>
                    <td>{formatDateIST(e.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* MODULE 37: System Settings */}
      {tab === 'settings' && (
        <Card className="p-4 space-y-4">
          <h3 className="font-extrabold text-sm">Global Platform Configuration Settings</h3>
          <div className="flex flex-wrap gap-2">
            <input value={settingKey} onChange={(e) => setSettingKey(e.target.value)} placeholder="Setting Key" className="px-3 py-2 text-xs rounded-xl border" />
            <input value={settingVal} onChange={(e) => setSettingVal(e.target.value)} placeholder="Value" className="px-3 py-2 text-xs rounded-xl border" />
            <Button size="sm" onClick={async () => { await api.put('/admin/settings', { key: settingKey, value: Number.isNaN(Number(settingVal)) ? settingVal : Number(settingVal) }); qc.invalidateQueries({ queryKey: ['admin-settings'] }); onNotify('System setting updated'); }}>
              Save Setting
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
            {(settingsQ.data || []).map((s: { _id: string; key: string; value: unknown; description?: string }) => (
              <div key={s._id} className="p-3 rounded-xl border bg-slate-50 flex justify-between">
                <div><p className="font-bold">{s.key}</p><p className="text-slate-500">{s.description}</p></div>
                <span className="font-extrabold text-blue-700">{String(s.value)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
