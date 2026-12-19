import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { translateRole, translateStatus } from '../../i18n/helpers';

export function AdminRevenueGovernance({ tab, onNotify }: { tab: string; onNotify: (m: string) => void }) {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();

  // State forms
  const [promoTab, setPromoTab] = useState<'coupons' | 'b2c' | 'b2b'>('coupons');
  const [couponForm, setCouponForm] = useState({ code: '', title: '', discountType: 'flat', discountValue: '5000', minOrderPaise: '49900' });
  const [promoForm, setPromoForm] = useState({
    code: '',
    title: '',
    titleHi: '',
    campaignType: 'discount_rule',
    discountType: 'percentage',
    discountValue: '1000',
    minOrderRupees: '500',
    maxDiscountRupees: '250',
    usageLimit: '500',
    targetPincodesCsv: '462001',
    validDays: '30',
  });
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
    sellerType: 'all',
    city: '',
    categoryId: '',
    tierMinRupees: '',
  });
  const [reversalForm, setReversalForm] = useState({ orderNumber: '', reason: '' });
  const [adForm, setAdForm] = useState({ title: '', sellerType: 'shop', sellerId: '', adType: 'featured_listing', budgetRupees: '5000' });
  const [ticketFilter, setTicketFilter] = useState('');
  const [ticketEdits, setTicketEdits] = useState<Record<string, { priority: string; internalNotes: string; status: string }>>({});
  const [cmsSubTab, setCmsSubTab] = useState<'pages' | 'agreements'>('pages');
  const [cmsPreview, setCmsPreview] = useState(false);
  const [cmsForm, setCmsForm] = useState({ slug: 'terms', title: '', titleHi: '', content: '', contentHi: '', sectionType: 'legal', status: 'published' as 'draft' | 'published', version: 1, history: [] as Array<{ version: number; title: string; updatedAt: string }> });
  const [agreementForm, setAgreementForm] = useState({ code: '', agreementType: 'retailer', title: '', titleHi: '', body: '', bodyHi: '' });
  const [faqForm, setFaqForm] = useState({ id: '', question: '', questionHi: '', answer: '', answerHi: '', category: 'General', displayOrder: '1' });
  const [tplForm, setTplForm] = useState({ event: 'ORDER_CREATED', category: 'orders', titleTemplate: 'Order {{orderNumber}} Update', bodyTemplate: 'Your order {{orderNumber}} status changed.', titleTemplateHi: 'ऑर्डर {{orderNumber}} अपडेट', bodyTemplateHi: 'आपके ऑर्डर {{orderNumber}} की स्थिति बदली है।', enabledChannels: ['in_app', 'email'] as string[] });
  const [broadcastForm, setBroadcastForm] = useState({ targetRole: 'customer', title: '', titleHi: '', message: '', messageHi: '' });
  const [staffRoleForm, setStaffRoleForm] = useState({ code: '', name: '', description: '', permissions: ['dashboard.view', 'orders.view'] as string[] });
  const [newStaffForm, setNewStaffForm] = useState({ fullName: '', mobile: '', email: '', password: '', staffRoleCode: 'finance_manager' });
  const [assignForm, setAssignForm] = useState({ mobile: '', staffRoleCode: 'finance_manager' });
  const [settingKey, setSettingKey] = useState('b2c_commission_bps');
  const [settingVal, setSettingVal] = useState('300');

  // Queries
  const couponsQ = useQuery({ queryKey: ['admin-coupons'], queryFn: async () => (await api.get('/admin/coupons')).data.data, enabled: tab === 'coupons' });
  const promosQ = useQuery({
    queryKey: ['admin-promotions', promoTab],
    queryFn: async () => (await api.get('/admin/promotions', { params: { channel: promoTab === 'b2c' || promoTab === 'b2b' ? promoTab : undefined } })).data.data,
    enabled: tab === 'coupons' && (promoTab === 'b2c' || promoTab === 'b2b'),
  });
  const membershipsQ = useQuery({ queryKey: ['admin-memberships'], queryFn: async () => (await api.get('/admin/memberships')).data.data, enabled: tab === 'memberships' });
  const subsQ = useQuery({ queryKey: ['admin-subscriptions'], queryFn: async () => (await api.get('/admin/subscriptions')).data.data, enabled: tab === 'subscriptions' });
  const commQ = useQuery({ queryKey: ['admin-commissions'], queryFn: async () => (await api.get('/admin/commissions')).data.data, enabled: tab === 'commissions' });
  const commLogsQ = useQuery({ queryKey: ['admin-commission-logs'], queryFn: async () => (await api.get('/admin/commission-logs')).data.data, enabled: tab === 'commissions' });
  const catsForCommQ = useQuery({ queryKey: ['admin-categories-comm'], queryFn: async () => (await api.get('/admin/categories')).data.data, enabled: tab === 'commissions' });
  const adsQ = useQuery({ queryKey: ['admin-ads'], queryFn: async () => (await api.get('/admin/ads')).data.data, enabled: tab === 'advertising' });
  const reviewsQ = useQuery({ queryKey: ['admin-reviews'], queryFn: async () => (await api.get('/admin/reviews')).data.data, enabled: tab === 'reviews-complaints' });
  const supportQ = useQuery({ queryKey: ['admin-support'], queryFn: async () => (await api.get('/admin/support')).data.data, enabled: tab === 'reviews-complaints' });
  const cmsQ = useQuery({ queryKey: ['admin-cms'], queryFn: async () => (await api.get('/admin/cms')).data.data, enabled: tab === 'cms' || tab === 'policies' });
  const agreeTplQ = useQuery({ queryKey: ['admin-agreement-templates'], queryFn: async () => (await api.get('/admin/agreements/templates')).data.data, enabled: (tab === 'cms' || tab === 'policies') && cmsSubTab === 'agreements' });
  const agreeSignedQ = useQuery({ queryKey: ['admin-agreement-signed'], queryFn: async () => (await api.get('/admin/agreements/signed')).data.data, enabled: (tab === 'cms' || tab === 'policies') && cmsSubTab === 'agreements' });
  const faqsQ = useQuery({ queryKey: ['admin-faqs'], queryFn: async () => (await api.get('/admin/faqs')).data.data, enabled: tab === 'faqs' });
  const tplQ = useQuery({ queryKey: ['admin-notif-tpl'], queryFn: async () => (await api.get('/admin/notifications/templates')).data.data, enabled: tab === 'notifications' });
  const logQ = useQuery({ queryKey: ['admin-notif-logs'], queryFn: async () => (await api.get('/admin/notifications/logs')).data.data, enabled: tab === 'notifications' });
  const permsQ = useQuery({ queryKey: ['admin-permissions'], queryFn: async () => (await api.get('/admin/permissions')).data.data, enabled: tab === 'staff-roles' });
  const staffRolesQ = useQuery({ queryKey: ['admin-staff-roles'], queryFn: async () => (await api.get('/admin/staff/roles')).data.data, enabled: tab === 'staff-roles' });
  const assignQ = useQuery({ queryKey: ['admin-staff-assignments'], queryFn: async () => (await api.get('/admin/staff/assignments')).data.data, enabled: tab === 'staff-roles' });
  const staffActivityQ = useQuery({ queryKey: ['admin-staff-activity'], queryFn: async () => (await api.get('/admin/staff/activity')).data.data, enabled: tab === 'staff-roles' });
  const securitySessionsQ = useQuery({ queryKey: ['admin-security-sessions'], queryFn: async () => (await api.get('/admin/security/sessions')).data.data, enabled: tab === 'staff-roles' || tab === 'audit-logs' });
  const auditQ = useQuery({ queryKey: ['admin-audit'], queryFn: async () => (await api.get('/admin/audit-logs')).data.data, enabled: tab === 'audit-logs' });
  const outboxQ = useQuery({ queryKey: ['admin-outbox'], queryFn: async () => (await api.get('/admin/events/outbox')).data.data, enabled: tab === 'audit-logs' });
  const settingsQ = useQuery({ queryKey: ['admin-settings'], queryFn: async () => (await api.get('/admin/settings')).data.data, enabled: tab === 'settings' });
  const platformHealthQ = useQuery({
    queryKey: ['admin-platform-health'],
    queryFn: async () => (await api.get('/admin/platform-health')).data.data,
    enabled: tab === 'settings' || tab === 'audit-logs',
  });

  return (
    <div className="space-y-4">
      {/* MODULE 24: Coupons & Promotions (B2C & B2B Separate Channels) */}
      {tab === 'coupons' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'coupons', label: isHindi ? 'प्लेटफ़ॉर्म कूपन' : 'Platform Coupons' },
                { id: 'b2c', label: isHindi ? 'ग्राहक (B2C) अभियान और फ़्लैश सेल' : 'Customer (B2C) Campaigns & Flash Sales' },
                { id: 'b2b', label: isHindi ? 'खुदरा / थोक (B2B) व्यापार ऑफर' : 'Retailer & Wholesaler (B2B) Promotions' },
              ] as const
            ).map((pt) => (
              <button
                key={pt.id}
                onClick={() => setPromoTab(pt.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold ${promoTab === pt.id ? 'bg-blue-700 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}
              >
                {pt.label}
              </button>
            ))}
          </div>

          {promoTab === 'coupons' ? (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="p-4 space-y-3">
                <h3 className="font-extrabold text-sm">{isHindi ? 'प्लेटफ़ॉर्म कूपन बनाएं' : 'Create Platform Coupon'}</h3>
                <input value={couponForm.code} onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value })} placeholder={isHindi ? 'कूपन कोड (जैसे FEST100)' : 'Coupon Code (e.g. FEST100)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                <input value={couponForm.title} onChange={(e) => setCouponForm({ ...couponForm, title: e.target.value })} placeholder={isHindi ? 'अभियान शीर्षक' : 'Campaign Title'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                <select value={couponForm.discountType} onChange={(e) => setCouponForm({ ...couponForm, discountType: e.target.value })} className="w-full px-3 py-2 text-xs rounded-xl border bg-white">
                  <option value="flat">{isHindi ? 'फ्लैट छूट (पैसे)' : 'Flat Discount (paise)'}</option>
                  <option value="percentage">{isHindi ? 'प्रतिशत (bps, 1000 = 10%)' : 'Percentage (bps, 1000 = 10%)'}</option>
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" value={couponForm.discountValue} onChange={(e) => setCouponForm({ ...couponForm, discountValue: e.target.value })} placeholder={isHindi ? 'मान (पैसे/bps)' : 'Value (paise/bps)'} className="px-3 py-2 text-xs rounded-xl border" />
                  <input type="number" value={couponForm.minOrderPaise} onChange={(e) => setCouponForm({ ...couponForm, minOrderPaise: e.target.value })} placeholder={isHindi ? 'न्यूनतम ऑर्डर (पैसे)' : 'Min Order (paise)'} className="px-3 py-2 text-xs rounded-xl border" />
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
                      onNotify(isHindi ? 'कूपन प्रकाशित हुआ' : 'Coupon published');
                    } catch (e) {
                      onNotify(getApiError(e));
                    }
                  }}
                >
                  {isHindi ? 'कूपन प्रकाशित करें' : 'Publish Coupon'}
                </Button>
              </Card>
              <Card className="p-4 lg:col-span-2 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b">
                      <th className="py-2">{isHindi ? 'कोड' : 'Code'}</th>
                      <th>{isHindi ? 'शीर्षक' : 'Title'}</th>
                      <th>{isHindi ? 'छूट' : 'Discount'}</th>
                      <th>{isHindi ? 'न्यूनतम ऑर्डर' : 'Min Order'}</th>
                      <th>{t('common:labels.status')}</th>
                      <th>{t('common:labels.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {(couponsQ.data || []).map((c: { _id: string; code: string; title: string; discountType: string; discountValue: number; minOrderPaise: number; isActive: boolean }) => (
                      <tr key={c._id}>
                        <td className="py-2 font-bold">{c.code}</td>
                        <td>{c.title}</td>
                        <td>{c.discountType === 'flat' ? formatINR(c.discountValue) : `${(c.discountValue / 100).toFixed(1)}%`}</td>
                        <td>{formatINR(c.minOrderPaise)}</td>
                        <td><Badge tone={c.isActive ? 'green' : 'red'}>{c.isActive ? (isHindi ? 'सक्रिय' : 'Active') : (isHindi ? 'रोका गया' : 'Paused')}</Badge></td>
                        <td>
                          <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/admin/coupons/${c._id}`, { isActive: !c.isActive }); qc.invalidateQueries({ queryKey: ['admin-coupons'] }); }}>
                            {c.isActive ? (isHindi ? 'रोकें' : 'Pause') : (isHindi ? 'सक्रिय करें' : 'Activate')}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="p-4 space-y-2.5">
                <h3 className="font-extrabold text-sm">
                  {promoTab === 'b2c' ? (isHindi ? 'नया ग्राहक (B2C) अभियान बनाएं' : 'Create Customer (B2C) Campaign') : (isHindi ? 'नया व्यापार (B2B) अभियान बनाएं' : 'Create Business (B2B) Campaign')}
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  <input value={promoForm.code} onChange={(e) => setPromoForm({ ...promoForm, code: e.target.value })} placeholder={isHindi ? 'कोड' : 'Code'} className="px-3 py-2 text-xs rounded-xl border" />
                  <select value={promoForm.campaignType} onChange={(e) => setPromoForm({ ...promoForm, campaignType: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                    <option value="discount_rule">{isHindi ? 'छूट नियम' : 'Discount Rule'}</option>
                    <option value="flash_sale">{isHindi ? 'फ़्लैश सेल' : 'Flash Sale'}</option>
                    <option value="banner">{isHindi ? 'बैनर प्रमोशन' : 'Banner Promo'}</option>
                    <option value="referral">{isHindi ? 'रेफ़रल' : 'Referral'}</option>
                    <option value="loyalty">{isHindi ? 'लॉयल्टी' : 'Loyalty'}</option>
                    <option value="product_offer">{isHindi ? 'उत्पाद ऑफर' : 'Product Offer'}</option>
                    <option value="category_offer">{isHindi ? 'श्रेणी ऑफर' : 'Category Offer'}</option>
                  </select>
                </div>
                <input value={promoForm.title} onChange={(e) => setPromoForm({ ...promoForm, title: e.target.value })} placeholder={isHindi ? 'शीर्षक (English)' : 'Campaign Title (EN)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                <input value={promoForm.titleHi} onChange={(e) => setPromoForm({ ...promoForm, titleHi: e.target.value })} placeholder={isHindi ? 'शीर्षक (हिंदी)' : 'Campaign Title (HI)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                <div className="grid grid-cols-2 gap-2">
                  <select value={promoForm.discountType} onChange={(e) => setPromoForm({ ...promoForm, discountType: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                    <option value="percentage">{isHindi ? 'प्रतिशत (bps)' : 'Percentage (bps)'}</option>
                    <option value="flat">{isHindi ? 'फ्लैट (₹)' : 'Flat (₹)'}</option>
                  </select>
                  <input type="number" value={promoForm.discountValue} onChange={(e) => setPromoForm({ ...promoForm, discountValue: e.target.value })} placeholder={promoForm.discountType === 'percentage' ? 'BPS (1000=10%)' : '₹ Value'} className="px-3 py-2 text-xs rounded-xl border" />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input type="number" value={promoForm.minOrderRupees} onChange={(e) => setPromoForm({ ...promoForm, minOrderRupees: e.target.value })} placeholder={isHindi ? 'न्यूनतम ₹' : 'Min ₹'} className="px-2 py-2 text-xs rounded-xl border" />
                  <input type="number" value={promoForm.maxDiscountRupees} onChange={(e) => setPromoForm({ ...promoForm, maxDiscountRupees: e.target.value })} placeholder={isHindi ? 'अधिकतम ₹' : 'Max ₹'} className="px-2 py-2 text-xs rounded-xl border" />
                  <input type="number" value={promoForm.usageLimit} onChange={(e) => setPromoForm({ ...promoForm, usageLimit: e.target.value })} placeholder={isHindi ? 'उपयोग सीमा' : 'Limit'} className="px-2 py-2 text-xs rounded-xl border" />
                </div>
                <input value={promoForm.targetPincodesCsv} onChange={(e) => setPromoForm({ ...promoForm, targetPincodesCsv: e.target.value })} placeholder={isHindi ? 'लक्ष्य पिनकोड (462001, 462011)' : 'Target Pincodes (462001, 462011)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                <Button
                  size="sm"
                  className="w-full"
                  onClick={async () => {
                    try {
                      await api.post('/admin/promotions', {
                        channel: promoTab,
                        code: promoForm.code,
                        title: promoForm.title,
                        titleHi: promoForm.titleHi || undefined,
                        campaignType: promoForm.campaignType,
                        discountType: promoForm.discountType,
                        discountValue: promoForm.discountType === 'flat' ? toPaiseInput(Number(promoForm.discountValue)) : Number(promoForm.discountValue),
                        minOrderPaise: toPaiseInput(Number(promoForm.minOrderRupees) || 0),
                        maxDiscountPaise: toPaiseInput(Number(promoForm.maxDiscountRupees) || 0),
                        usageLimit: Number(promoForm.usageLimit) || 500,
                        targetPincodes: promoForm.targetPincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                        validDays: Number(promoForm.validDays) || 30,
                      });
                      qc.invalidateQueries({ queryKey: ['admin-promotions'] });
                      onNotify(isHindi ? 'प्रमोशन अभियान सहेजा गया' : 'Promotion campaign saved');
                    } catch (e) {
                      onNotify(getApiError(e));
                    }
                  }}
                >
                  {isHindi ? 'अभियान लॉन्च करें' : 'Launch Campaign'}
                </Button>
              </Card>
              <Card className="p-4 lg:col-span-2 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b">
                      <th className="py-2">{isHindi ? 'कोड / प्रकार' : 'Code / Type'}</th>
                      <th>{isHindi ? 'शीर्षक' : 'Title'}</th>
                      <th>{isHindi ? 'छूट / सीमा' : 'Offer / Cap'}</th>
                      <th>{isHindi ? 'पिनकोड' : 'Pincodes'}</th>
                      <th>{t('common:labels.status')}</th>
                      <th>{t('common:labels.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {(promosQ.data || []).map((pr: { _id: string; code: string; campaignType: string; title: string; titleHi?: string; discountType: string; discountValue: number; minOrderPaise: number; targetPincodes?: string[]; isActive: boolean }) => (
                      <tr key={pr._id}>
                        <td className="py-2 font-bold">{pr.code} <Badge tone="blue">{pr.campaignType}</Badge></td>
                        <td>{isHindi && pr.titleHi ? pr.titleHi : pr.title}</td>
                        <td>{pr.discountType === 'flat' ? formatINR(pr.discountValue) : `${(pr.discountValue / 100).toFixed(1)}%`} • Min {formatINR(pr.minOrderPaise)}</td>
                        <td className="font-mono">{(pr.targetPincodes || []).join(', ') || 'ALL'}</td>
                        <td><Badge tone={pr.isActive ? 'green' : 'red'}>{pr.isActive ? (isHindi ? 'सक्रिय' : 'Active') : (isHindi ? 'रुका हुआ' : 'Paused')}</Badge></td>
                        <td className="flex gap-1.5 py-2">
                          <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/admin/promotions/${pr._id}`, { isActive: !pr.isActive }); qc.invalidateQueries({ queryKey: ['admin-promotions'] }); }}>
                            {pr.isActive ? (isHindi ? 'रोकें' : 'Pause') : (isHindi ? 'सक्रिय' : 'Activate')}
                          </Button>
                          <Button size="sm" variant="danger" onClick={async () => { await api.delete(`/admin/promotions/${pr._id}`); qc.invalidateQueries({ queryKey: ['admin-promotions'] }); }}>
                            {isHindi ? 'हटाएं' : 'Delete'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* MODULE 25: Membership Plans */}
      {tab === 'memberships' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h3 className="font-extrabold text-sm">{isHindi ? 'सदस्यता / सब्सक्रिप्शन योजना बनाएं' : 'Create Membership / Subscription Plan'}</h3>
            <input value={planForm.code} onChange={(e) => setPlanForm({ ...planForm, code: e.target.value })} placeholder={isHindi ? 'योजना कोड (जैसे WHOLESALE_PRO)' : 'Plan Code (e.g. WHOLESALE_PRO)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
            <input value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} placeholder={isHindi ? 'योजना का नाम' : 'Plan Name'} className="w-full px-3 py-2 text-xs rounded-xl border" />
            <select value={planForm.targetRole} onChange={(e) => setPlanForm({ ...planForm, targetRole: e.target.value })} className="w-full px-3 py-2 text-xs rounded-xl border bg-white">
              <option value="retail_shopkeeper">{translateRole('retail_shopkeeper', t)}</option>
              <option value="wholesaler">{translateRole('wholesaler', t)}</option>
              <option value="business_buyer">{translateRole('business_buyer', t)}</option>
              <option value="customer">{translateRole('customer', t)}</option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input type="number" value={planForm.priceRupees} onChange={(e) => setPlanForm({ ...planForm, priceRupees: e.target.value })} placeholder={isHindi ? 'मूल्य ₹' : 'Price ₹'} className="px-3 py-2 text-xs rounded-xl border" />
              <select value={planForm.billingCycle} onChange={(e) => setPlanForm({ ...planForm, billingCycle: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                <option value="monthly">{isHindi ? 'मासिक' : 'Monthly'}</option>
                <option value="quarterly">{isHindi ? 'त्रैमासिक' : 'Quarterly'}</option>
                <option value="yearly">{isHindi ? 'वार्षिक' : 'Yearly'}</option>
              </select>
            </div>
            <input value={planForm.benefitsText} onChange={(e) => setPlanForm({ ...planForm, benefitsText: e.target.value })} placeholder={isHindi ? 'कॉमा से अलग लाभ' : 'Comma-separated benefits'} className="w-full px-3 py-2 text-xs rounded-xl border" />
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
                  onNotify(isHindi ? 'सदस्यता योजना बनाई गई' : 'Membership plan created');
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              {isHindi ? 'योजना बनाएं' : 'Create Plan'}
            </Button>
          </Card>
          <Card className="p-4 lg:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-3">
            {(membershipsQ.data || []).map((m: { _id: string; code: string; name: string; targetRole: string; pricePaise: number; billingCycle: string; benefits: string[] }) => (
              <div key={m._id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
                <div className="flex justify-between items-center">
                  <Badge tone="blue">{translateRole(m.targetRole, t)}</Badge>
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
              <h3 className="font-extrabold text-sm">{isHindi ? 'नया कमीशन नियम संस्करण प्रकाशित करें' : 'Publish New Commission Rule Version'}</h3>
              <p className="text-[11px] text-slate-500">
                {isHindi
                  ? 'नया संस्करण प्रकाशित करने पर पुराने ऑर्डर बदले बिना समान नियम कोड के पिछले सक्रिय संस्करण स्वतः समाप्त हो जाते हैं।'
                  : 'Publishing a new version automatically retires prior active versions of the same rule code without altering historical orders.'}
              </p>
              <input value={commForm.code} onChange={(e) => setCommForm({ ...commForm, code: e.target.value })} placeholder={isHindi ? 'नियम कोड' : 'Rule Code'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input value={commForm.name} onChange={(e) => setCommForm({ ...commForm, name: e.target.value })} placeholder={isHindi ? 'नियम विवरण' : 'Rule Description'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <div className="grid grid-cols-2 gap-2">
                <select value={commForm.channel} onChange={(e) => setCommForm({ ...commForm, channel: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                  <option value="b2c">{isHindi ? 'B2C खुदरा' : 'B2C Retail'}</option>
                  <option value="b2b">{isHindi ? 'B2B थोक' : 'B2B Wholesale'}</option>
                  <option value="pos">{isHindi ? 'POS बिलिंग' : 'POS Billing'}</option>
                  <option value="khata">{isHindi ? 'डिजिटल खाता' : 'Digital Khata'}</option>
                  <option value="lender">{isHindi ? 'ऋणदाता' : 'Lender'}</option>
                  <option value="advertising">{isHindi ? 'विज्ञापन' : 'Advertising'}</option>
                  <option value="subscription">{isHindi ? 'सब्सक्रिप्शन' : 'Subscription'}</option>
                  <option value="delivery">{isHindi ? 'डिलीवरी' : 'Delivery'}</option>
                </select>
                <select value={commForm.revenueType} onChange={(e) => setCommForm({ ...commForm, revenueType: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                  <option value="order_commission">{isHindi ? 'ऑर्डर कमीशन' : 'Order Commission'}</option>
                  <option value="seller_subscription">{isHindi ? 'विक्रेता सब्सक्रिप्शन' : 'Seller Subscription'}</option>
                  <option value="featured_listing">{isHindi ? 'फीचर्ड लिस्टिंग' : 'Featured Listing'}</option>
                  <option value="sponsored_product">{isHindi ? 'प्रायोजित उत्पाद' : 'Sponsored Product'}</option>
                  <option value="delivery_charge">{isHindi ? 'डिलीवरी शुल्क' : 'Delivery Charge'}</option>
                  <option value="wholesaler_subscription">{isHindi ? 'थोक विक्रेता सब्सक्रिप्शन' : 'Wholesaler Subscription'}</option>
                  <option value="pos_subscription">{isHindi ? 'POS सब्सक्रिप्शन' : 'POS Subscription'}</option>
                  <option value="khata_premium">{isHindi ? 'खाता प्रीमियम' : 'Khata Premium'}</option>
                  <option value="lender_partnership_fee">{isHindi ? 'ऋणदाता साझेदारी शुल्क' : 'Lender Partnership Fee'}</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={commForm.feeMode} onChange={(e) => setCommForm({ ...commForm, feeMode: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                  <option value="percentage">{isHindi ? 'प्रतिशत (bps)' : 'Percentage (bps)'}</option>
                  <option value="fixed">{isHindi ? 'निश्चित शुल्क (₹)' : 'Fixed Fee (₹)'}</option>
                </select>
                <input
                  type="number"
                  value={commForm.feeMode === 'percentage' ? commForm.rateBps : commForm.fixedRupees}
                  onChange={(e) =>
                    setCommForm(commForm.feeMode === 'percentage' ? { ...commForm, rateBps: e.target.value } : { ...commForm, fixedRupees: e.target.value })
                  }
                  placeholder={commForm.feeMode === 'percentage' ? 'BPS (300 = 3%)' : (isHindi ? 'निश्चित ₹' : 'Fixed ₹')}
                  className="px-3 py-2 text-xs rounded-xl border"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input type="number" value={commForm.minRupees} onChange={(e) => setCommForm({ ...commForm, minRupees: e.target.value })} placeholder={isHindi ? 'न्यूनतम शुल्क ₹' : 'Min Fee ₹'} className="px-3 py-2 text-xs rounded-xl border" />
                <input type="number" value={commForm.maxRupees} onChange={(e) => setCommForm({ ...commForm, maxRupees: e.target.value })} placeholder={isHindi ? 'अधिकतम शुल्क ₹' : 'Max Fee ₹'} className="px-3 py-2 text-xs rounded-xl border" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={commForm.sellerType} onChange={(e) => setCommForm({ ...commForm, sellerType: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                  <option value="all">{isHindi ? 'सभी विक्रेता' : 'All Sellers'}</option>
                  <option value="shop">{isHindi ? 'खुदरा दुकानदार' : 'Retail Shops'}</option>
                  <option value="wholesaler">{isHindi ? 'थोक विक्रेता' : 'Wholesalers'}</option>
                </select>
                <input value={commForm.city} onChange={(e) => setCommForm({ ...commForm, city: e.target.value })} placeholder={isHindi ? 'शहर (वैकल्पिक)' : 'City (Optional)'} className="px-3 py-2 text-xs rounded-xl border" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={commForm.categoryId} onChange={(e) => setCommForm({ ...commForm, categoryId: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                  <option value="">{isHindi ? 'सभी श्रेणियाँ' : 'All Categories'}</option>
                  {(catsForCommQ.data || []).map((c: { _id: string; name: string }) => (
                    <option key={c._id} value={c._id}>{c.name}</option>
                  ))}
                </select>
                <input type="number" value={commForm.tierMinRupees} onChange={(e) => setCommForm({ ...commForm, tierMinRupees: e.target.value })} placeholder={isHindi ? 'स्लैब न्यूनतम ₹' : 'Tier Min ₹'} className="px-3 py-2 text-xs rounded-xl border" />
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
                      sellerType: commForm.sellerType,
                      city: commForm.city || undefined,
                      categoryId: commForm.categoryId || undefined,
                      tierMinPaise: commForm.tierMinRupees ? toPaiseInput(Number(commForm.tierMinRupees)) : undefined,
                    });
                    qc.invalidateQueries({ queryKey: ['admin-commissions'] });
                    onNotify(res.data.message);
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                {isHindi ? 'संस्करणित नियम प्रकाशित करें' : 'Publish Versioned Rule'}
              </Button>
            </Card>

            <Card className="p-4 lg:col-span-2 overflow-x-auto">
              <h3 className="font-extrabold text-sm mb-2">{isHindi ? 'संस्करणित कमीशन अनुसूची' : 'Versioned Commission Schedule'}</h3>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2">{isHindi ? 'कोड @ संस्करण' : 'Code @ Ver'}</th>
                    <th>{isHindi ? 'चैनल / प्रकार' : 'Channel / Type'}</th>
                    <th>{isHindi ? 'दर / निश्चित' : 'Rate / Fixed'}</th>
                    <th>{isHindi ? 'न्यूनतम–अधिकतम सीमा' : 'Min–Max Cap'}</th>
                    <th>{t('common:labels.status')}</th>
                    <th>{isHindi ? 'टॉगल' : 'Toggle'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(commQ.data || []).map((r: { _id: string; code: string; version: number; channel: string; revenueType: string; feeMode: string; rateBps: number; fixedPaise: number; minFeePaise: number; maxFeePaise?: number; isActive: boolean }) => (
                    <tr key={r._id}>
                      <td className="py-2 font-bold">{r.code} <Badge tone="slate">v{r.version}</Badge></td>
                      <td>{r.channel.toUpperCase()} • {r.revenueType}</td>
                      <td>{r.feeMode === 'percentage' ? `${(r.rateBps / 100).toFixed(2)}%` : formatINR(r.fixedPaise)}</td>
                      <td>{formatINR(r.minFeePaise)} – {r.maxFeePaise ? formatINR(r.maxFeePaise) : '∞'}</td>
                      <td><Badge tone={r.isActive ? 'green' : 'slate'}>{r.isActive ? (isHindi ? 'सक्रिय' : 'Active') : (isHindi ? 'संग्रहीत' : 'Archived')}</Badge></td>
                      <td>
                        <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/admin/commissions/${r._id}/toggle`, { isActive: !r.isActive }); qc.invalidateQueries({ queryKey: ['admin-commissions'] }); }}>
                          {r.isActive ? (isHindi ? 'अक्षम करें' : 'Disable') : (isHindi ? 'सक्रिय करें' : 'Activate')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>

          <Card className="p-4 space-y-3 border-amber-200 bg-amber-50/30">
            <h3 className="font-extrabold text-sm">{isHindi ? 'ऑर्डर रद्दीकरण / रिफंड पर कमीशन रिवर्सल (अपरिवर्तनीय लेजर)' : 'Commission Reversal Entry on Cancelled / Refunded Order'}</h3>
            <div className="grid sm:grid-cols-3 gap-2">
              <input value={reversalForm.orderNumber} onChange={(e) => setReversalForm({ ...reversalForm, orderNumber: e.target.value })} placeholder={isHindi ? 'ऑर्डर नंबर (जैसे ORD-2026-...)' : 'Order Number (e.g. ORD-2026-...)'} className="px-3 py-2 text-xs rounded-xl border bg-white" />
              <input value={reversalForm.reason} onChange={(e) => setReversalForm({ ...reversalForm, reason: e.target.value })} placeholder={isHindi ? 'रिवर्सल कारण (रिफंड / रद्दीकरण)' : 'Reversal Reason (Refund / Cancelled)'} className="px-3 py-2 text-xs rounded-xl border bg-white" />
              <Button
                size="sm"
                variant="danger"
                onClick={async () => {
                  try {
                    await api.post('/admin/commissions/reverse', reversalForm);
                    qc.invalidateQueries({ queryKey: ['admin-commission-logs'] });
                    setReversalForm({ orderNumber: '', reason: '' });
                    onNotify(isHindi ? 'कमीशन रिवर्सल प्रविष्टि दर्ज की गई' : 'Commission reversal entry recorded');
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                {isHindi ? 'रिवर्सल प्रविष्टि दर्ज करें' : 'Record Reversal Entry'}
              </Button>
            </div>
          </Card>

          <Card className="p-4 overflow-x-auto">
            <h3 className="font-extrabold text-sm mb-2">{isHindi ? 'अपरिवर्तनीय कमीशन गणना ऑडिट इतिहास' : 'Immutable Commission Calculation Audit History'}</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'ऑर्डर #' : 'Order #'}</th>
                  <th>{isHindi ? 'लागू नियम' : 'Rule Applied'}</th>
                  <th>{isHindi ? 'सकल' : 'Gross'}</th>
                  <th>{isHindi ? 'लिया गया शुल्क' : 'Fee Charged'}</th>
                  <th>{isHindi ? 'शुद्ध विक्रेता देय' : 'Net Seller Payable'}</th>
                  <th>{isHindi ? 'समय' : 'Timestamp'}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(commLogsQ.data || []).map((log: { _id: string; orderNumber: string; ruleCode: string; ruleVersion: number; grossOrderPaise: number; platformFeePaise: number; netSettlementPaise: number; isReversal?: boolean; reversalReason?: string; createdAt: string }) => (
                  <tr key={log._id} className={log.isReversal ? 'bg-red-50/40' : ''}>
                    <td className="py-2 font-bold">
                      {log.orderNumber} {log.isReversal && <Badge tone="red">{isHindi ? 'रिवर्सल' : 'REVERSAL'}</Badge>}
                    </td>
                    <td>{log.ruleCode} @ v{log.ruleVersion} {log.reversalReason ? <span className="text-[10px] text-red-600">({log.reversalReason})</span> : null}</td>
                    <td>{formatINR(log.grossOrderPaise)}</td>
                    <td className={log.platformFeePaise < 0 ? 'text-red-600 font-bold' : 'text-blue-700 font-bold'}>{formatINR(log.platformFeePaise)}</td>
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
                <th className="py-2">{isHindi ? 'सब्सक्राइबर' : 'Subscriber'}</th>
                <th>{isHindi ? 'भूमिका' : 'Role'}</th>
                <th>{isHindi ? 'योजना' : 'Plan'}</th>
                <th>{isHindi ? 'भुगतान' : 'Paid'}</th>
                <th>{t('common:labels.status')}</th>
                <th>{isHindi ? 'समाप्ति' : 'Expires'}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(subsQ.data || []).map((s: Record<string, unknown>) => (
                <tr key={String(s._id)}>
                  <td className="py-2 font-bold">{(s.subscriberId as { fullName?: string; mobile?: string })?.fullName || '—'}</td>
                  <td>{translateRole(String(s.targetRole), t)}</td>
                  <td>{(s.planId as { name?: string })?.name || '—'}</td>
                  <td>{formatINR(Number(s.amountPaidPaise || 0))}</td>
                  <td><Badge tone={s.status === 'active' ? 'green' : 'amber'}>{translateStatus(String(s.status), t)}</Badge></td>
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
            <h3 className="font-extrabold text-sm">{isHindi ? 'प्रायोजित विज्ञापन अभियान शुरू करें' : 'Launch Sponsored Ad Campaign'}</h3>
            <input value={adForm.title} onChange={(e) => setAdForm({ ...adForm, title: e.target.value })} placeholder={isHindi ? 'अभियान शीर्षक' : 'Campaign Title'} className="w-full px-3 py-2 text-xs rounded-xl border" />
            <select value={adForm.sellerType} onChange={(e) => setAdForm({ ...adForm, sellerType: e.target.value })} className="w-full px-3 py-2 text-xs rounded-xl border bg-white">
              <option value="shop">{isHindi ? 'खुदरा दुकान' : 'Retail Shop'}</option>
              <option value="wholesaler">{translateRole('wholesaler', t)}</option>
            </select>
            <input value={adForm.sellerId} onChange={(e) => setAdForm({ ...adForm, sellerId: e.target.value })} placeholder={isHindi ? 'विक्रेता ObjectId' : 'Seller ObjectId'} className="w-full px-3 py-2 text-xs rounded-xl border" />
            <input type="number" value={adForm.budgetRupees} onChange={(e) => setAdForm({ ...adForm, budgetRupees: e.target.value })} placeholder={isHindi ? 'बजट ₹' : 'Budget ₹'} className="w-full px-3 py-2 text-xs rounded-xl border" />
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
                  onNotify(isHindi ? 'विज्ञापन अभियान बनाया गया' : 'Ad campaign created');
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              {isHindi ? 'अभियान बनाएं' : 'Create Campaign'}
            </Button>
          </Card>
          <Card className="p-4 lg:col-span-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'शीर्षक' : 'Title'}</th>
                  <th>{isHindi ? 'प्रकार' : 'Type'}</th>
                  <th>{isHindi ? 'बजट' : 'Budget'}</th>
                  <th>{t('common:labels.status')}</th>
                  <th>{t('common:labels.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(adsQ.data || []).map((a: { _id: string; title: string; adType: string; budgetPaise: number; status: string }) => (
                  <tr key={a._id}>
                    <td className="py-2 font-bold">{a.title}</td>
                    <td>{a.adType}</td>
                    <td>{formatINR(a.budgetPaise)}</td>
                    <td><Badge tone={a.status === 'active' ? 'green' : 'amber'}>{translateStatus(a.status, t)}</Badge></td>
                    <td>
                      <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/admin/ads/${a._id}`, { status: a.status === 'active' ? 'paused' : 'active' }); qc.invalidateQueries({ queryKey: ['admin-ads'] }); }}>
                        {a.status === 'active' ? (isHindi ? 'रोकें' : 'Pause') : (isHindi ? 'सक्रिय करें' : 'Activate')}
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
          <Card className="p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-extrabold text-sm">{isHindi ? 'सहायता टिकट व शिकायतें' : 'Support Tickets & Grievances'}</h3>
              <select value={ticketFilter} onChange={(e) => setTicketFilter(e.target.value)} className="px-2.5 py-1 text-xs rounded-lg border bg-white">
                <option value="">{isHindi ? 'सभी प्रकार' : 'All Ticket Types'}</option>
                {['customer', 'retailer', 'wholesaler', 'payment', 'credit', 'order', 'refund'].map((tt) => (
                  <option key={tt} value={tt}>{tt.toUpperCase()}</option>
                ))}
              </select>
            </div>
            {(supportQ.data || [])
              .filter((tItem: { ticketType?: string }) => !ticketFilter || tItem.ticketType === ticketFilter)
              .map((tItem: { _id: string; ticketNumber?: string; subject: string; status: string; priority?: string; ticketType?: string; internalNotes?: string; userId?: { fullName?: string } }) => {
                const edit = ticketEdits[tItem._id] || {
                  priority: tItem.priority || 'medium',
                  internalNotes: tItem.internalNotes || '',
                  status: tItem.status || 'open',
                };
                return (
                  <div key={tItem._id} className="p-3 rounded-xl border bg-slate-50 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold">
                          {tItem.subject}{' '}
                          <Badge tone="blue">{tItem.ticketType || 'general'}</Badge>{' '}
                          <Badge tone={edit.priority === 'urgent' || edit.priority === 'high' ? 'red' : 'amber'}>{edit.priority.toUpperCase()}</Badge>
                        </p>
                        <p className="text-slate-500">
                          {tItem.userId?.fullName || (isHindi ? 'उपयोगकर्ता' : 'User')} • <Badge tone={tItem.status === 'resolved' ? 'green' : 'amber'}>{translateStatus(tItem.status, t)}</Badge>
                        </p>
                      </div>
                      <select
                        value={edit.priority}
                        onChange={(e) => setTicketEdits({ ...ticketEdits, [tItem._id]: { ...edit, priority: e.target.value } })}
                        className="px-2 py-1 text-[11px] rounded-lg border bg-white"
                      >
                        <option value="low">{isHindi ? 'कम' : 'Low'}</option>
                        <option value="medium">{isHindi ? 'मध्यम' : 'Medium'}</option>
                        <option value="high">{isHindi ? 'उच्च' : 'High'}</option>
                        <option value="urgent">{isHindi ? 'अति आवश्यक' : 'Urgent'}</option>
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <input
                        value={edit.internalNotes}
                        onChange={(e) => setTicketEdits({ ...ticketEdits, [tItem._id]: { ...edit, internalNotes: e.target.value } })}
                        placeholder={isHindi ? 'आंतरिक प्रशासनिक नोट्स...' : 'Internal resolution notes...'}
                        className="flex-1 min-w-[180px] px-2.5 py-1 text-[11px] rounded-lg border bg-white"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await api.patch(`/admin/support/${tItem._id}`, {
                            priority: edit.priority,
                            internalNotes: edit.internalNotes,
                            status: tItem.status,
                          });
                          qc.invalidateQueries({ queryKey: ['admin-support'] });
                          onNotify(isHindi ? 'टिकट प्राथमिकता / नोट्स सहेजे गए' : 'Ticket priority & notes updated');
                        }}
                      >
                        {isHindi ? 'सहेजें' : 'Save'}
                      </Button>
                      {tItem.status !== 'resolved' && (
                        <Button
                          size="sm"
                          onClick={async () => {
                            await api.patch(`/admin/support/${tItem._id}`, {
                              status: 'resolved',
                              priority: edit.priority,
                              internalNotes: edit.internalNotes,
                              resolutionNotes: edit.internalNotes || 'Resolved by Admin desk',
                            });
                            qc.invalidateQueries({ queryKey: ['admin-support'] });
                            onNotify(isHindi ? 'टिकट हल हो गया' : 'Ticket resolved');
                          }}
                        >
                          {isHindi ? 'हल करें' : 'Resolve'}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
          </Card>
          <Card className="p-4 space-y-2">
            <h3 className="font-extrabold text-sm">{isHindi ? 'ग्राहक व खरीदार समीक्षाएं' : 'Customer & Buyer Reviews'}</h3>
            {(reviewsQ.data || []).map((r: { _id: string; rating: number; comment: string; authorId?: { fullName?: string } }) => (
              <div key={r._id} className="p-3 rounded-xl border bg-slate-50 text-xs">
                <p className="font-bold">⭐ {r.rating}/5 • {r.authorId?.fullName || (isHindi ? 'खरीदार' : 'Buyer')}</p>
                <p className="text-slate-600 mt-0.5">{r.comment}</p>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* MODULES 31 & 33: CMS, Policy & Legal Agreements Management */}
      {(tab === 'cms' || tab === 'policies') && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setCmsSubTab('pages')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold ${cmsSubTab === 'pages' ? 'bg-blue-700 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}
            >
              {isHindi ? 'CMS पृष्ठ व नीतियाँ (EN + HI)' : 'CMS Pages & Policies (EN + HI)'}
            </button>
            <button
              onClick={() => setCmsSubTab('agreements')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold ${cmsSubTab === 'agreements' ? 'bg-blue-700 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}
            >
              {isHindi ? 'कानूनी अनुबंध व ई-हस्ताक्षर (Agreements)' : 'Legal Agreements & E-Signatures'}
            </button>
          </div>

          {cmsSubTab === 'pages' ? (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="font-extrabold text-sm">
                    {tab === 'policies'
                      ? (isHindi ? 'कानूनी / नीति दस्तावेज़ संपादित करें' : 'Edit Legal / Policy Document')
                      : (isHindi ? 'CMS पृष्ठ संपादित करें' : 'Edit CMS Page')}
                  </h3>
                  <button onClick={() => setCmsPreview((p) => !p)} className="text-[11px] font-bold text-blue-700 underline">
                    {cmsPreview ? (isHindi ? 'संपादक' : 'Editor') : (isHindi ? 'पूर्वावलोकन' : 'Preview')}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {['about-us', 'contact-us', 'terms', 'privacy', 'refund-policy', 'cancellation-policy', 'customer-credit-info', 'retailer-terms', 'wholesaler-terms', 'lender-disclosures'].map((sl) => (
                    <button
                      key={sl}
                      onClick={() => {
                        const existing = (cmsQ.data || []).find((p: { slug: string }) => p.slug === sl);
                        setCmsForm(
                          existing
                            ? {
                                slug: existing.slug,
                                title: existing.title || '',
                                titleHi: existing.titleHi || '',
                                content: existing.content || '',
                                contentHi: existing.contentHi || '',
                                sectionType: existing.sectionType || 'legal',
                                status: existing.status || (existing.isPublished ? 'published' : 'draft'),
                                version: existing.version || 1,
                                history: existing.history || [],
                              }
                            : { slug: sl, title: sl.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), titleHi: '', content: '', contentHi: '', sectionType: 'legal', status: 'draft', version: 1, history: [] }
                        );
                      }}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${cmsForm.slug === sl ? 'bg-blue-700 text-white border-blue-700' : 'bg-slate-50 text-slate-600'}`}
                    >
                      /{sl}
                    </button>
                  ))}
                </div>
                <input value={cmsForm.slug} onChange={(e) => setCmsForm({ ...cmsForm, slug: e.target.value })} placeholder={isHindi ? 'स्लग (URL पहचान)' : 'slug (URL key)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                {cmsPreview ? (
                  <div className="p-3 rounded-xl border bg-slate-50 space-y-2 text-xs min-h-[200px]">
                    <Badge tone={cmsForm.status === 'published' ? 'green' : 'amber'}>{cmsForm.status.toUpperCase()} • v{cmsForm.version}</Badge>
                    <h4 className="font-extrabold text-sm">{isHindi && cmsForm.titleHi ? cmsForm.titleHi : cmsForm.title || 'Untitled'}</h4>
                    <div className="whitespace-pre-wrap text-slate-700">{isHindi && cmsForm.contentHi ? cmsForm.contentHi : cmsForm.content || '—'}</div>
                  </div>
                ) : (
                  <>
                    <input value={cmsForm.title} onChange={(e) => setCmsForm({ ...cmsForm, title: e.target.value })} placeholder={isHindi ? 'शीर्षक (English)' : 'Page Title (EN)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                    <input value={cmsForm.titleHi} onChange={(e) => setCmsForm({ ...cmsForm, titleHi: e.target.value })} placeholder={isHindi ? 'शीर्षक (हिंदी)' : 'Page Title (HI)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                    <textarea value={cmsForm.content} onChange={(e) => setCmsForm({ ...cmsForm, content: e.target.value })} rows={4} placeholder={isHindi ? 'सामग्री (English)...' : 'Content (English)...'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                    <textarea value={cmsForm.contentHi} onChange={(e) => setCmsForm({ ...cmsForm, contentHi: e.target.value })} rows={3} placeholder={isHindi ? 'सामग्री (हिंदी)...' : 'Content (Hindi)...'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                  </>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <select value={cmsForm.status} onChange={(e) => setCmsForm({ ...cmsForm, status: e.target.value as 'draft' | 'published' })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                    <option value="published">{isHindi ? 'प्रकाशित (Published)' : 'Published'}</option>
                    <option value="draft">{isHindi ? 'ड्राफ़्ट (Draft)' : 'Draft'}</option>
                  </select>
                  <Button
                    size="sm"
                    onClick={async () => {
                      try {
                        await api.put(`/admin/cms/${cmsForm.slug}`, {
                          title: cmsForm.title,
                          titleHi: cmsForm.titleHi || undefined,
                          content: cmsForm.content,
                          contentHi: cmsForm.contentHi || undefined,
                          sectionType: tab === 'policies' ? 'legal' : cmsForm.sectionType,
                          status: cmsForm.status,
                          isPublished: cmsForm.status === 'published',
                        });
                        qc.invalidateQueries({ queryKey: ['admin-cms'] });
                        onNotify(`${cmsForm.status === 'published' ? (isHindi ? 'प्रकाशित' : 'Published') : (isHindi ? 'ड्राफ़्ट सहेजा गया' : 'Saved draft')} /page/${cmsForm.slug}`);
                      } catch (e) {
                        onNotify(getApiError(e));
                      }
                    }}
                  >
                    {cmsForm.status === 'published' ? (isHindi ? 'प्रकाशित करें' : 'Publish Page') : (isHindi ? 'ड्राफ़्ट सहेजें' : 'Save Draft')}
                  </Button>
                </div>
                {cmsForm.history?.length > 0 && (
                  <div className="pt-2 border-t text-[11px] space-y-1">
                    <p className="font-bold text-slate-600">{isHindi ? `संस्करण इतिहास (${cmsForm.history.length})` : `Version History (${cmsForm.history.length})`}</p>
                    {cmsForm.history.slice(0, 4).map((h, i) => (
                      <div key={i} className="flex justify-between text-slate-500">
                        <span>v{h.version}: {h.title}</span>
                        <span>{formatDateIST(h.updatedAt)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
              <Card className="p-4 lg:col-span-2 space-y-2">
                {(cmsQ.data || [])
                  .filter((p: { sectionType: string }) => (tab === 'policies' ? p.sectionType === 'legal' : true))
                  .map((p: { _id: string; slug: string; title: string; titleHi?: string; sectionType: string; content: string; contentHi?: string; status?: string; version?: number; history?: Array<{ version: number; title: string; updatedAt: string }> }) => (
                    <div key={p._id} className="p-3 rounded-xl border bg-slate-50 flex justify-between gap-3 text-xs">
                      <div>
                        <p className="font-bold">
                          {isHindi && p.titleHi ? p.titleHi : p.title} <span className="text-slate-400">(/page/{p.slug})</span>{' '}
                          <Badge tone={p.status === 'draft' ? 'amber' : 'green'}>v{p.version || 1} • {p.status || 'published'}</Badge>
                        </p>
                        <p className="text-slate-600 line-clamp-2 mt-0.5">{isHindi && p.contentHi ? p.contentHi : p.content}</p>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => setCmsForm({ slug: p.slug, title: p.title, titleHi: p.titleHi || '', content: p.content, contentHi: p.contentHi || '', sectionType: p.sectionType as 'legal' | 'info', status: (p.status as 'draft' | 'published') || 'published', version: p.version || 1, history: p.history || [] })}>
                        {t('common:actions.edit')}
                      </Button>
                    </div>
                  ))}
              </Card>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="p-4 space-y-2.5">
                <h3 className="font-extrabold text-sm">{isHindi ? 'कानूनी अनुबंध टेम्पलेट प्रकाशित करें' : 'Publish Legal Agreement Template'}</h3>
                <div className="grid grid-cols-2 gap-2">
                  <input value={agreementForm.code} onChange={(e) => setAgreementForm({ ...agreementForm, code: e.target.value })} placeholder={isHindi ? 'कोड (जैसे RET-SLA)' : 'Code (e.g. RET-SLA)'} className="px-3 py-2 text-xs rounded-xl border" />
                  <select value={agreementForm.agreementType} onChange={(e) => setAgreementForm({ ...agreementForm, agreementType: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                    <option value="retailer">{isHindi ? 'खुदरा विक्रेता अनुबंध' : 'Retailer Onboarding'}</option>
                    <option value="wholesaler">{isHindi ? 'थोक विक्रेता अनुबंध' : 'Wholesaler Onboarding'}</option>
                    <option value="lender">{isHindi ? 'ऋणदाता साझेदारी' : 'Lender Partnership'}</option>
                    <option value="platform">{isHindi ? 'प्लेटफ़ॉर्म सेवा शर्तें' : 'Platform Service Terms'}</option>
                    <option value="commission">{isHindi ? 'कमीशन अनुसूची अनुबंध' : 'Commission Agreement'}</option>
                  </select>
                </div>
                <input value={agreementForm.title} onChange={(e) => setAgreementForm({ ...agreementForm, title: e.target.value })} placeholder={isHindi ? 'शीर्षक (English)' : 'Agreement Title (EN)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                <input value={agreementForm.titleHi} onChange={(e) => setAgreementForm({ ...agreementForm, titleHi: e.target.value })} placeholder={isHindi ? 'शीर्षक (हिंदी)' : 'Agreement Title (HI)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                <textarea value={agreementForm.body} onChange={(e) => setAgreementForm({ ...agreementForm, body: e.target.value })} rows={4} placeholder={isHindi ? 'अनुबंध शर्तें (English)...' : 'Agreement Terms (EN)...'} className="w-full px-3 py-2 text-xs rounded-xl border" />
                <Button
                  size="sm"
                  className="w-full"
                  onClick={async () => {
                    try {
                      await api.post('/admin/agreements/templates', agreementForm);
                      qc.invalidateQueries({ queryKey: ['admin-agreement-templates'] });
                      setAgreementForm({ code: '', agreementType: 'retailer', title: '', titleHi: '', body: '', bodyHi: '' });
                      onNotify(isHindi ? 'अनुबंध टेम्पलेट प्रकाशित हुआ' : 'Agreement template published');
                    } catch (e) {
                      onNotify(getApiError(e));
                    }
                  }}
                >
                  {isHindi ? 'अनुबंध टेम्पलेट प्रकाशित करें' : 'Publish Agreement Template'}
                </Button>
              </Card>
              <Card className="p-4 lg:col-span-2 space-y-3 overflow-x-auto">
                <h4 className="font-extrabold text-xs text-slate-700">{isHindi ? 'सक्रिय अनुबंध टेम्पलेट व हस्ताक्षरित स्थिति' : 'Active Agreement Templates & Signed Records'}</h4>
                <div className="space-y-2">
                  {(agreeTplQ.data || []).map((at: { _id: string; code: string; agreementType: string; title: string; titleHi?: string; version: number; status: string }) => (
                    <div key={at._id} className="p-2.5 rounded-xl border bg-slate-50 flex justify-between text-xs">
                      <div>
                        <span className="font-bold">{isHindi && at.titleHi ? at.titleHi : at.title}</span>{' '}
                        <Badge tone="blue">{at.agreementType}</Badge> <Badge tone="slate">{at.code} v{at.version}</Badge>
                      </div>
                      <Badge tone="green">{at.status}</Badge>
                    </div>
                  ))}
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b">
                      <th className="py-2">{isHindi ? 'पार्टी / साझेदार' : 'Party / Partner'}</th>
                      <th>{isHindi ? 'अनुबंध' : 'Agreement'}</th>
                      <th>{t('common:labels.status')}</th>
                      <th>{isHindi ? 'हस्ताक्षर समय' : 'Signed At'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {(agreeSignedQ.data || []).map((sa: { _id: string; partyName?: string; partyType?: string; status: string; signedAt?: string; templateId?: { title?: string; code?: string } }) => (
                      <tr key={sa._id}>
                        <td className="py-2 font-bold">{sa.partyName || '—'} ({sa.partyType})</td>
                        <td>{sa.templateId?.title || sa.templateId?.code || '—'}</td>
                        <td><Badge tone={sa.status === 'accepted' ? 'green' : 'amber'}>{sa.status}</Badge></td>
                        <td>{sa.signedAt ? formatDateIST(sa.signedAt) : '—'}</td>
                      </tr>
                    ))}
                    {!(agreeSignedQ.data || []).length && (
                      <tr><td colSpan={4} className="py-4 text-center text-slate-400">{isHindi ? 'अभी तक कोई हस्ताक्षरित अनुबंध नहीं।' : 'No signed agreements recorded yet.'}</td></tr>
                    )}
                  </tbody>
                </table>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* MODULE 32: FAQ Management (Bilingual EN + HI + Edit/Delete) */}
      {tab === 'faqs' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-2.5">
            <h3 className="font-extrabold text-sm">{faqForm.id ? (isHindi ? 'FAQ संपादित करें' : 'Edit FAQ') : (isHindi ? 'सार्वजनिक FAQ जोड़ें' : 'Add Public FAQ')}</h3>
            <input value={faqForm.question} onChange={(e) => setFaqForm({ ...faqForm, question: e.target.value })} placeholder={isHindi ? 'प्रश्न (English)' : 'Question (EN)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
            <input value={faqForm.questionHi} onChange={(e) => setFaqForm({ ...faqForm, questionHi: e.target.value })} placeholder={isHindi ? 'प्रश्न (हिंदी)' : 'Question (HI)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
            <textarea value={faqForm.answer} onChange={(e) => setFaqForm({ ...faqForm, answer: e.target.value })} rows={3} placeholder={isHindi ? 'उत्तर (English)' : 'Answer (EN)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
            <textarea value={faqForm.answerHi} onChange={(e) => setFaqForm({ ...faqForm, answerHi: e.target.value })} rows={2} placeholder={isHindi ? 'उत्तर (हिंदी)' : 'Answer (HI)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
            <Button
              size="sm"
              className="w-full"
              onClick={async () => {
                if (faqForm.id) {
                  await api.patch(`/admin/faqs/${faqForm.id}`, { ...faqForm, displayOrder: Number(faqForm.displayOrder) });
                } else {
                  await api.post('/admin/faqs', { ...faqForm, displayOrder: Number(faqForm.displayOrder) });
                }
                qc.invalidateQueries({ queryKey: ['admin-faqs'] });
                setFaqForm({ id: '', question: '', questionHi: '', answer: '', answerHi: '', category: 'General', displayOrder: '1' });
                onNotify(isHindi ? 'FAQ सहेजा गया' : 'FAQ saved');
              }}
            >
              {faqForm.id ? (isHindi ? 'FAQ अपडेट करें' : 'Update FAQ') : (isHindi ? 'FAQ सहेजें' : 'Save FAQ')}
            </Button>
          </Card>
          <Card className="p-4 lg:col-span-2 space-y-2">
            {(faqsQ.data || []).map((f: { _id: string; question: string; questionHi?: string; answer: string; answerHi?: string; category: string; displayOrder?: number }) => (
              <div key={f._id} className="p-3 rounded-xl border bg-slate-50 text-xs flex justify-between gap-2">
                <div>
                  <p className="font-bold">{isHindi && f.questionHi ? f.questionHi : f.question} <Badge tone="slate">{f.category}</Badge></p>
                  <p className="text-slate-600 mt-1">{isHindi && f.answerHi ? f.answerHi : f.answer}</p>
                </div>
                <div className="flex gap-1.5 shrink-0 items-start">
                  <Button size="sm" variant="outline" onClick={() => setFaqForm({ id: f._id, question: f.question, questionHi: f.questionHi || '', answer: f.answer, answerHi: f.answerHi || '', category: f.category || 'General', displayOrder: String(f.displayOrder || 1) })}>
                    {t('common:actions.edit')}
                  </Button>
                  <Button size="sm" variant="danger" onClick={async () => { await api.delete(`/admin/faqs/${f._id}`); qc.invalidateQueries({ queryKey: ['admin-faqs'] }); }}>
                    {isHindi ? 'हटाएं' : 'Delete'}
                  </Button>
                </div>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* MODULE 34: Centralized Notification Management */}
      {tab === 'notifications' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-2.5">
              <h3 className="font-extrabold text-sm">{isHindi ? 'सूचना टेम्पलेट व चैनल नियम (EN + HI)' : 'Notification Template & Channel Rules (EN + HI)'}</h3>
              <div className="grid grid-cols-2 gap-2">
                <input value={tplForm.event} onChange={(e) => setTplForm({ ...tplForm, event: e.target.value })} placeholder={isHindi ? 'इवेंट कुंजी' : 'Event Key'} className="px-3 py-2 text-xs rounded-xl border" />
                <select value={tplForm.category} onChange={(e) => setTplForm({ ...tplForm, category: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                  <option value="orders">{isHindi ? 'ऑर्डर' : 'Orders'}</option>
                  <option value="payments">{isHindi ? 'भुगतान' : 'Payments'}</option>
                  <option value="credit">{isHindi ? 'क्रेडिट / ऋणदाता' : 'Credit / Lender'}</option>
                  <option value="system">{isHindi ? 'सिस्टम अलर्ट' : 'System Alerts'}</option>
                </select>
              </div>
              <input value={tplForm.titleTemplate} onChange={(e) => setTplForm({ ...tplForm, titleTemplate: e.target.value })} placeholder={isHindi ? 'शीर्षक टेम्पलेट (English)' : 'Title Template (EN)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input value={tplForm.titleTemplateHi} onChange={(e) => setTplForm({ ...tplForm, titleTemplateHi: e.target.value })} placeholder={isHindi ? 'शीर्षक टेम्पलेट (हिंदी)' : 'Title Template (HI)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input value={tplForm.bodyTemplate} onChange={(e) => setTplForm({ ...tplForm, bodyTemplate: e.target.value })} placeholder={isHindi ? 'संदेश टेम्पलेट (English)' : 'Body Template (EN)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input value={tplForm.bodyTemplateHi} onChange={(e) => setTplForm({ ...tplForm, bodyTemplateHi: e.target.value })} placeholder={isHindi ? 'संदेश टेम्पलेट (हिंदी)' : 'Body Template (HI)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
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
              <Button size="sm" onClick={async () => { await api.put('/admin/notifications/templates', { ...tplForm, isActive: true }); qc.invalidateQueries({ queryKey: ['admin-notif-tpl'] }); onNotify(isHindi ? 'टेम्पलेट सहेजा गया' : 'Template saved'); }}>
                {isHindi ? 'टेम्पलेट सहेजें' : 'Save Template'}
              </Button>
              <div className="pt-2 space-y-1 text-xs">
                {(tplQ.data || []).map((tItem: { _id: string; event: string; category?: string; enabledChannels: string[] }) => (
                  <div key={tItem._id} className="p-2 rounded-lg bg-slate-50 flex justify-between">
                    <span className="font-bold">{tItem.event} <Badge tone="slate">{tItem.category || 'orders'}</Badge></span>
                    <span className="text-slate-500">{tItem.enabledChannels?.join(', ')}</span>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-4 space-y-2.5">
              <h3 className="font-extrabold text-sm">{isHindi ? 'भूमिका-आधारित द्विभाषी सूचना प्रसारण' : 'Role-Based Bilingual Notification Broadcast'}</h3>
              <select value={broadcastForm.targetRole} onChange={(e) => setBroadcastForm({ ...broadcastForm, targetRole: e.target.value })} className="w-full px-3 py-2 text-xs rounded-xl border bg-white">
                <option value="customer">{isHindi ? 'सभी घरेलू ग्राहक' : 'All Household Customers'}</option>
                <option value="business_buyer">{isHindi ? 'सभी बिज़नेस खरीदार' : 'All Business Buyers'}</option>
                <option value="retail_shopkeeper">{isHindi ? 'सभी खुदरा दुकानदार' : 'All Retail Shopkeepers'}</option>
                <option value="wholesaler">{isHindi ? 'सभी थोक विक्रेता' : 'All Wholesalers'}</option>
                <option value="delivery_partner">{isHindi ? 'सभी डिलीवरी पार्टनर' : 'All Delivery Partners'}</option>
              </select>
              <input value={broadcastForm.title} onChange={(e) => setBroadcastForm({ ...broadcastForm, title: e.target.value })} placeholder={isHindi ? 'घोषणा शीर्षक (English)' : 'Announcement Title (EN)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input value={broadcastForm.titleHi} onChange={(e) => setBroadcastForm({ ...broadcastForm, titleHi: e.target.value })} placeholder={isHindi ? 'घोषणा शीर्षक (हिंदी)' : 'Announcement Title (HI)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <textarea value={broadcastForm.message} onChange={(e) => setBroadcastForm({ ...broadcastForm, message: e.target.value })} rows={2} placeholder={isHindi ? 'संदेश (English)...' : 'Notification body (EN)...'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <textarea value={broadcastForm.messageHi} onChange={(e) => setBroadcastForm({ ...broadcastForm, messageHi: e.target.value })} rows={2} placeholder={isHindi ? 'संदेश (हिंदी)...' : 'Notification body (HI)...'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <Button size="sm" onClick={async () => { const r = await api.post('/admin/notifications/broadcast', broadcastForm); qc.invalidateQueries({ queryKey: ['admin-notif-logs'] }); onNotify(r.data.message); }}>
                {isHindi ? 'प्रसारण भेजें' : 'Dispatch Broadcast'}
              </Button>
            </Card>
          </div>

          <Card className="p-4 overflow-x-auto">
            <h3 className="font-extrabold text-sm mb-2">{isHindi ? 'डिलीवरी लॉग व पुनः प्रयास कतार' : 'Delivery Logs & Retry Queue'}</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'इवेंट' : 'Event'}</th>
                  <th>{isHindi ? 'प्राप्तकर्ता' : 'Recipient'}</th>
                  <th>{isHindi ? 'चैनल' : 'Channel'}</th>
                  <th>{t('common:labels.status')}</th>
                  <th>{isHindi ? 'प्रयास' : 'Attempts'}</th>
                  <th>{t('common:labels.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(logQ.data || []).map((l: { _id: string; event: string; channel: string; status: string; attempts: number; userId?: { fullName?: string } }) => (
                  <tr key={l._id}>
                    <td className="py-2 font-bold">{l.event}</td>
                    <td>{l.userId?.fullName || '—'}</td>
                    <td className="uppercase">{l.channel}</td>
                    <td><Badge tone={l.status === 'delivered' ? 'green' : l.status === 'sandbox' ? 'amber' : 'red'}>{translateStatus(l.status, t)}</Badge></td>
                    <td>{l.attempts}</td>
                    <td>
                      <Button size="sm" variant="outline" onClick={async () => { await api.post(`/admin/notifications/logs/${l._id}/retry`); qc.invalidateQueries({ queryKey: ['admin-notif-logs'] }); onNotify(isHindi ? 'पुनः प्रयास किया गया' : 'Retried'); }}>
                        {isHindi ? 'पुनः प्रयास' : 'Retry'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* MODULE 35: Staff & Role RBAC Management + Account Provisioning + Activity */}
      {tab === 'staff-roles' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="p-4 space-y-2.5">
              <h3 className="font-extrabold text-sm">{isHindi ? 'नया एडमिन स्टाफ खाता बनाएं' : 'Create New Admin Staff Account'}</h3>
              <input value={newStaffForm.fullName} onChange={(e) => setNewStaffForm({ ...newStaffForm, fullName: e.target.value })} placeholder={isHindi ? 'पूरा नाम' : 'Full Name'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input value={newStaffForm.mobile} onChange={(e) => setNewStaffForm({ ...newStaffForm, mobile: e.target.value })} placeholder={isHindi ? '10-अंकीय मोबाइल' : '10-digit Mobile'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input value={newStaffForm.email} onChange={(e) => setNewStaffForm({ ...newStaffForm, email: e.target.value })} placeholder={isHindi ? 'ईमेल (वैकल्पिक)' : 'Email (Optional)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input type="password" value={newStaffForm.password} onChange={(e) => setNewStaffForm({ ...newStaffForm, password: e.target.value })} placeholder={isHindi ? 'पासवर्ड (न्यूनतम 6 अक्षर)' : 'Password (min 6 chars)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <select value={newStaffForm.staffRoleCode} onChange={(e) => setNewStaffForm({ ...newStaffForm, staffRoleCode: e.target.value })} className="w-full px-3 py-2 text-xs rounded-xl border bg-white">
                {(staffRolesQ.data || []).map((r: { code: string; name: string }) => (
                  <option key={r.code} value={r.code}>{r.name}</option>
                ))}
              </select>
              <Button
                size="sm"
                className="w-full"
                onClick={async () => {
                  try {
                    await api.post('/admin/staff', newStaffForm);
                    qc.invalidateQueries({ queryKey: ['admin-staff-assignments'] });
                    setNewStaffForm({ fullName: '', mobile: '', email: '', password: '', staffRoleCode: 'finance_manager' });
                    onNotify(isHindi ? 'नया स्टाफ खाता बनाया गया' : 'Admin staff account created');
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                {isHindi ? '+ स्टाफ खाता बनाएं' : '+ Create Staff Account'}
              </Button>
            </Card>

            <Card className="p-4 space-y-3">
              <h3 className="font-extrabold text-sm">{isHindi ? 'एडमिन स्टाफ भूमिका बनाएं / अनुकूलित करें' : 'Create / Customize Admin Staff Role'}</h3>
              <input value={staffRoleForm.code} onChange={(e) => setStaffRoleForm({ ...staffRoleForm, code: e.target.value })} placeholder={isHindi ? 'भूमिका कोड (जैसे compliance_auditor)' : 'Role Code (e.g. compliance_auditor)'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <input value={staffRoleForm.name} onChange={(e) => setStaffRoleForm({ ...staffRoleForm, name: e.target.value })} placeholder={isHindi ? 'प्रदर्शन नाम' : 'Display Name'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <div className="grid grid-cols-2 gap-1.5 max-h-40 overflow-y-auto p-2 border rounded-xl text-[11px]">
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
              <Button size="sm" onClick={async () => { await api.post('/admin/staff/roles', staffRoleForm); qc.invalidateQueries({ queryKey: ['admin-staff-roles'] }); onNotify(isHindi ? 'स्टाफ भूमिका अनुमतियाँ सहेजी गईं' : 'Staff role permissions saved'); }}>
                {isHindi ? 'भूमिका नीति सहेजें' : 'Save Role Policy'}
              </Button>
            </Card>

            <Card className="p-4 space-y-3">
              <h3 className="font-extrabold text-sm">{isHindi ? 'मौजूदा स्टाफ असाइनमेंट प्रबंधित करें' : 'Manage Staff Role Assignments'}</h3>
              <input value={assignForm.mobile} onChange={(e) => setAssignForm({ ...assignForm, mobile: e.target.value })} placeholder={isHindi ? 'स्टाफ 10-अंकीय मोबाइल' : 'Staff 10-digit Mobile'} className="w-full px-3 py-2 text-xs rounded-xl border" />
              <select value={assignForm.staffRoleCode} onChange={(e) => setAssignForm({ ...assignForm, staffRoleCode: e.target.value })} className="w-full px-3 py-2 text-xs rounded-xl border bg-white">
                {(staffRolesQ.data || []).map((r: { code: string; name: string }) => (
                  <option key={r.code} value={r.code}>{r.name} ({r.code})</option>
                ))}
              </select>
              <Button size="sm" onClick={async () => { try { await api.post('/admin/staff/assignments', assignForm); qc.invalidateQueries({ queryKey: ['admin-staff-assignments'] }); onNotify(isHindi ? 'स्टाफ भूमिका सौंपी गई' : 'Staff role assigned'); } catch (e) { onNotify(getApiError(e)); } }}>
                {isHindi ? 'स्टाफ सदस्य नियुक्त करें' : 'Assign Staff Member'}
              </Button>
              <div className="space-y-1.5 pt-2 max-h-48 overflow-y-auto">
                {(assignQ.data || []).map((a: { _id: string; staffRoleCode: string; isActive?: boolean; userId?: { fullName?: string; mobile?: string } }) => (
                  <div key={a._id} className="p-2 rounded-lg bg-slate-50 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-semibold">{a.userId?.fullName} ({a.userId?.mobile})</p>
                      <Badge tone="blue">{a.staffRoleCode}</Badge>
                    </div>
                    <Button
                      size="sm"
                      variant={a.isActive === false ? 'primary' : 'outline'}
                      onClick={async () => {
                        await api.patch(`/admin/staff/assignments/${a._id}`, { isActive: a.isActive === false });
                        qc.invalidateQueries({ queryKey: ['admin-staff-assignments'] });
                        onNotify(a.isActive === false ? (isHindi ? 'स्टाफ पुनः सक्रिय' : 'Staff activated') : (isHindi ? 'स्टाफ निष्क्रिय' : 'Staff deactivated'));
                      }}
                    >
                      {a.isActive === false ? (isHindi ? 'सक्रिय' : 'Activate') : (isHindi ? 'निष्क्रिय' : 'Deactivate')}
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <Card className="p-4 overflow-x-auto">
            <h3 className="font-extrabold text-sm mb-2">{isHindi ? 'एडमिन स्टाफ गतिविधि लॉग' : 'Admin Staff Activity Log'}</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'स्टाफ' : 'Staff Actor'}</th>
                  <th>{isHindi ? 'कार्रवाई' : 'Action'}</th>
                  <th>{isHindi ? 'संसाधन' : 'Resource'}</th>
                  <th>{isHindi ? 'समय' : 'Timestamp'}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(staffActivityQ.data || []).map((sa: { _id: string; actorId?: { fullName?: string; mobile?: string }; actorRole: string; action: string; resourceType: string; resourceId: string; createdAt: string }) => (
                  <tr key={sa._id}>
                    <td className="py-2 font-semibold">{sa.actorId?.fullName || sa.actorRole}</td>
                    <td className="font-bold">{sa.action}</td>
                    <td>{sa.resourceType} #{sa.resourceId}</td>
                    <td>{formatDateIST(sa.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* MODULE 36: Audit Logs, Sessions, Failed Logins & Outbox */}
      {tab === 'audit-logs' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 overflow-x-auto">
              <h3 className="font-extrabold text-sm mb-2">{isHindi ? 'सक्रिय सुरक्षा सत्र व निरस्तीकरण' : 'Active Security Sessions & Force Revoke'}</h3>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2">{isHindi ? 'उपयोगकर्ता' : 'User'}</th>
                    <th>{isHindi ? 'IP / डिवाइस' : 'IP / Device'}</th>
                    <th>{isHindi ? 'बनाया गया' : 'Created'}</th>
                    <th>{t('common:labels.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(securitySessionsQ.data?.sessions || []).map((ses: { _id: string; userId?: { fullName?: string; mobile?: string; activeRole?: string }; ipAddress?: string; userAgent?: string; createdAt: string }) => (
                    <tr key={ses._id}>
                      <td className="py-2 font-semibold">{ses.userId?.fullName || '—'} ({ses.userId?.activeRole})</td>
                      <td className="max-w-[160px] truncate">{ses.ipAddress || 'local'} • {ses.userAgent?.slice(0, 24)}</td>
                      <td>{formatDateIST(ses.createdAt)}</td>
                      <td>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            await api.delete(`/admin/security/sessions/${ses._id}`);
                            qc.invalidateQueries({ queryKey: ['admin-security-sessions'] });
                            onNotify(isHindi ? 'सत्र रद्द किया गया' : 'Session revoked');
                          }}
                        >
                          {isHindi ? 'रद्द करें' : 'Revoke'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>

            <Card className="p-4 overflow-x-auto">
              <h3 className="font-extrabold text-sm mb-2">{isHindi ? 'लॉगिन इतिहास व विफल लॉगिन प्रयास' : 'Login History & Failed Login Lockouts'}</h3>
              <div className="space-y-2 text-xs max-h-60 overflow-y-auto">
                {(securitySessionsQ.data?.failedAttempts || []).map((fa: { _id: string; fullName: string; mobile: string; failedLoginAttempts: number; lockedUntil?: string }) => (
                  <div key={fa._id} className="p-2 rounded-lg border border-red-200 bg-red-50 flex justify-between">
                    <span className="font-bold text-red-800">{fa.fullName} ({fa.mobile})</span>
                    <Badge tone="red">{fa.failedLoginAttempts} {isHindi ? 'विफल प्रयास' : 'failed attempts'}</Badge>
                  </div>
                ))}
                {(securitySessionsQ.data?.recentLogins || []).slice(0, 8).map((rl: { _id: string; action: string; actorRole: string; createdAt: string }) => (
                  <div key={rl._id} className="p-2 rounded-lg border bg-slate-50 flex justify-between">
                    <span className="font-semibold">{rl.action} ({rl.actorRole})</span>
                    <span className="text-slate-500">{formatDateIST(rl.createdAt)}</span>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <Card className="p-4 overflow-x-auto">
            <h3 className="font-extrabold text-sm mb-2">{isHindi ? 'प्रशासनिक सुरक्षा ऑडिट ट्रेल' : 'Administrative Security Audit Trail'}</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'कार्रवाई' : 'Action'}</th>
                  <th>{isHindi ? 'भूमिका' : 'Role'}</th>
                  <th>{isHindi ? 'संसाधन' : 'Resource'}</th>
                  <th>{isHindi ? 'समय' : 'Time'}</th>
                </tr>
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
            <h3 className="font-extrabold text-sm mb-2">{isHindi ? 'ट्रांज़ैक्शनल डोमेन इवेंट आउटबॉक्स (WebSocket सिंक)' : 'Transactional Domain Event Outbox (WebSocket Sync)'}</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'इवेंट' : 'Event'}</th>
                  <th>{isHindi ? 'समूह' : 'Aggregate'}</th>
                  <th>{isHindi ? 'आउटबॉक्स स्थिति' : 'Outbox Status'}</th>
                  <th>{isHindi ? 'समय' : 'Time'}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(outboxQ.data || []).map((e: { _id: string; eventType: string; aggregateType: string; aggregateId: string; status: string; createdAt: string }) => (
                  <tr key={e._id}>
                    <td className="py-2 font-bold">{e.eventType}</td>
                    <td>{e.aggregateType} #{e.aggregateId}</td>
                    <td><Badge tone={e.status === 'dispatched' ? 'green' : 'amber'}>{translateStatus(e.status, t)}</Badge></td>
                    <td>{formatDateIST(e.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* MODULE 37: Structured System Settings & Platform Health */}
      {tab === 'settings' && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3 border border-blue-100/90">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-extrabold text-sm text-slate-900">
                  {isHindi ? 'लाइव प्लेटफ़ॉर्म व सभी-पोर्टल स्वास्थ्य मॉनिटर' : 'Live Platform & All-Portal Integration Monitor'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {isHindi
                    ? 'डेटाबेस कनेक्टिविटी, आउटबॉक्स क्यू और सभी 6 जुड़े पोर्टल्स की लाइव स्थिति'
                    : 'Database connectivity, event outbox queue & live operational status across all 6 portals'}
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={() => void platformHealthQ.refetch()}>
                {isHindi ? 'रिफ़्रेश करें' : 'Refresh Health'}
              </Button>
            </div>
            {platformHealthQ.data && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200/80">
                    <span className="text-[10px] font-bold uppercase text-emerald-700">Database</span>
                    <div className="font-extrabold text-emerald-950 capitalize">{platformHealthQ.data.database}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200/80">
                    <span className="text-[10px] font-bold uppercase text-blue-700">API Uptime</span>
                    <div className="font-extrabold text-blue-950">{platformHealthQ.data.uptimeSeconds}s ({platformHealthQ.data.memoryMb} MB)</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80">
                    <span className="text-[10px] font-bold uppercase text-amber-800">Outbox Pending / Failed</span>
                    <div className="font-extrabold text-amber-950">
                      {platformHealthQ.data.outbox?.pending ?? 0} / {platformHealthQ.data.outbox?.failed ?? 0}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-[10px] font-bold uppercase text-slate-600">Active Catalog</span>
                    <div className="font-extrabold text-slate-900">{platformHealthQ.data.catalogCount ?? 0} SKUs</div>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                  {(platformHealthQ.data.portals || []).map(
                    (p: { id: string; name: string; port: number; activeEntities: number; status: string }) => (
                      <div key={p.id} className="p-2.5 rounded-xl border border-slate-200/80 bg-white flex items-center justify-between">
                        <div>
                          <div className="font-bold text-slate-900">{p.name}</div>
                          <div className="text-[11px] text-slate-500">Port {p.port} • {p.activeEntities} active</div>
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase">
                          {p.status}
                        </span>
                      </div>
                    )
                  )}
                </div>
              </>
            )}
          </Card>

          <Card className="p-4 space-y-4">
            <h3 className="font-extrabold text-sm">{isHindi ? 'वैश्विक प्लेटफ़ॉर्म कॉन्फ़िगरेशन सेटिंग्स' : 'Global Platform Configuration Settings'}</h3>
          <div className="flex flex-wrap gap-1.5">
            {[
              { k: 'platform_brand_name', v: 'RashanHub', label: isHindi ? 'प्लेटफ़ॉर्म ब्रांडिंग' : 'Platform Branding' },
              { k: 'default_currency', v: 'INR', label: isHindi ? 'मुद्रा (INR)' : 'Currency (INR)' },
              { k: 'default_gst_bps', v: '500', label: isHindi ? 'GST नियम (5%)' : 'GST / Tax Rule' },
              { k: 'payment_gateway_mode', v: 'razorpay_upi', label: isHindi ? 'भुगतान गेटवे' : 'Payment Gateway' },
              { k: 'security_otp_expiry_sec', v: '300', label: isHindi ? 'सुरक्षा OTP नीति' : 'Security Policy' },
              { k: 'notification_sms_provider', v: 'msg91', label: isHindi ? 'सूचना गेटवे' : 'Notification Gateway' },
              { k: 'backup_retention_days', v: '90', label: isHindi ? 'बैकअप नीति' : 'Backup Retention' },
            ].map((preset) => (
              <button
                key={preset.k}
                onClick={() => {
                  setSettingKey(preset.k);
                  setSettingVal(preset.v);
                }}
                className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-blue-50 text-slate-700 border border-slate-200"
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <input value={settingKey} onChange={(e) => setSettingKey(e.target.value)} placeholder={isHindi ? 'सेटिंग कुंजी' : 'Setting Key'} className="px-3 py-2 text-xs rounded-xl border" />
            <input value={settingVal} onChange={(e) => setSettingVal(e.target.value)} placeholder={isHindi ? 'मान' : 'Value'} className="px-3 py-2 text-xs rounded-xl border" />
            <Button size="sm" onClick={async () => { await api.put('/admin/settings', { key: settingKey, value: Number.isNaN(Number(settingVal)) ? settingVal : Number(settingVal) }); qc.invalidateQueries({ queryKey: ['admin-settings'] }); onNotify(isHindi ? 'सिस्टम सेटिंग अपडेट हुई' : 'System setting updated'); }}>
              {isHindi ? 'सेटिंग सहेजें' : 'Save Setting'}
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
        </div>
      )}
    </div>
  );
}
