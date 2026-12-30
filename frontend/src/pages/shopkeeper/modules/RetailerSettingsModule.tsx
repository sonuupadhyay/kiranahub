import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Clock,
  Eye,
  FileCheck2,
  FileText,
  HelpCircle,
  History,
  KeyRound,
  Landmark,
  Lock,
  MapPin,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Store,
  Trash2,
  Truck,
  Upload,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';
import { BankFormValue, BankIfscSelector, IfscState, isBankFormStepValid } from '../../../components/ui/BankIfscSelector';
import { AssignedAgreementsPanel } from '../../../components/AssignedAgreementsPanel';
import { PortalSupportDisputePanel } from '../../../components/PortalSupportDisputePanel';
import { formatDateIST, formatINR } from '../../../utils/format';
import { RetailerStoreModule, StoreSubTab } from './RetailerStoreModule';

export type SettingsSubTab =
  | 'stg_dashboard'
  | 'stg_store_profile'
  | 'stg_bank_details'
  | 'stg_business_documents'
  | 'stg_pincode_coverage'
  | 'stg_notifications'
  | 'stg_delivery'
  | 'stg_legal_agreements'
  | 'stg_support'
  | 'stg_security';

interface Props {
  activeSection: SettingsSubTab;
  onNavigateSection: (sub: SettingsSubTab) => void;
  onNavigateGlobalTab: (tab: string) => void;
  isHindi: boolean;
  onNotifySuccess: (msg: string) => void;
  onNotifyError: (msg: string) => void;
}

const DOC_TYPES: Array<{ id: string; en: string; hi: string }> = [
  { id: 'gst_certificate', en: 'GST Registration Certificate', hi: 'GST पंजीकरण प्रमाणपत्र' },
  { id: 'pan_card', en: 'Business / Owner PAN Card', hi: 'व्यवसाय / मालिक PAN कार्ड' },
  { id: 'business_registration', en: 'Business Registration Certificate', hi: 'व्यवसाय पंजीकरण प्रमाणपत्र' },
  { id: 'shop_license', en: 'Shop & Establishment License', hi: 'दुकान एवं स्थापना लाइसेंस' },
  { id: 'fssai_license', en: 'FSSAI Food License', hi: 'FSSAI खाद्य लाइसेंस' },
  { id: 'other', en: 'Other Verification Document', hi: 'अन्य सत्यापन दस्तावेज़' },
];

const NOTIFICATION_CATEGORIES: Array<{ key: string; en: string; hi: string; mandatory?: boolean }> = [
  { key: 'orders', en: 'New Customer Orders', hi: 'नए ग्राहक ऑर्डर' },
  { key: 'orderAcceptance', en: 'Order Acceptance & Rejection', hi: 'ऑर्डर स्वीकृति एवं अस्वीकृति' },
  { key: 'orderCancellation', en: 'Order Cancellation', hi: 'ऑर्डर रद्दीकरण' },
  { key: 'deliveryUpdates', en: 'Delivery Updates', hi: 'डिलीवरी अपडेट' },
  { key: 'paymentUpdates', en: 'Payment Updates', hi: 'भुगतान अपडेट' },
  { key: 'payouts', en: 'Payout Updates', hi: 'पेआउट अपडेट' },
  { key: 'khataDue', en: 'Customer Credit / Udhaar Updates', hi: 'ग्राहक उधार अपडेट' },
  { key: 'wholesalerCredit', en: 'Wholesaler Credit Updates', hi: 'होलसेलर क्रेडिट अपडेट' },
  { key: 'b2bOrders', en: 'B2B Purchase Order Updates', hi: 'B2B खरीद ऑर्डर अपडेट' },
  { key: 'lowStock', en: 'Low Inventory Alerts', hi: 'कम स्टॉक चेतावनी' },
  { key: 'staffSecurityAlerts', en: 'Staff Activity & Security Alerts (Mandatory)', hi: 'स्टाफ व सुरक्षा अलर्ट (अनिवार्य)', mandatory: true },
  { key: 'documentUpdates', en: 'Business Document Updates', hi: 'व्यवसाय दस्तावेज़ अपडेट' },
  { key: 'promotions', en: 'Platform Announcements', hi: 'प्लेटफ़ॉर्म घोषणाएं' },
];

export function RetailerSettingsModule({
  activeSection,
  onNavigateSection,
  onNavigateGlobalTab,
  isHindi,
  onNotifySuccess,
  onNotifyError,
}: Props) {
  const qc = useQueryClient();
  const { user, refreshToken, setAuth } = useAppStore();
  const tr = (en: string, hi: string) => (isHindi ? hi : en);

  const [storeSubView, setStoreSubView] = useState<StoreSubTab>('store_profile');
  const [bankForm, setBankForm] = useState<BankFormValue>({
    accountHolderName: '',
    accountNumber: '',
    confirmAccountNumber: '',
    bankName: '',
    bankCode: '',
    ifscCode: '',
    upiId: '',
  });
  const [bankIfscState, setBankIfscState] = useState<IfscState>('idle');
  const [bankAccountType, setBankAccountType] = useState<'current' | 'savings' | 'overdraft'>('current');
  const [editingBankId, setEditingBankId] = useState<string | null>(null);

  const [docType, setDocType] = useState('gst_certificate');
  const [docName, setDocName] = useState('');
  const [docExpiresAt, setDocExpiresAt] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docUploading, setDocUploading] = useState(false);

  const [pinSearchQ, setPinSearchQ] = useState('');
  const [bulkPinsText, setBulkPinsText] = useState('');
  const [bulkPinReport, setBulkPinReport] = useState<{ added: string[]; skipped: Array<{ pincode: string; reason: string }>; rejected: Array<{ pincode: string; reason: string }> } | null>(null);

  const [notifDraft, setNotifDraft] = useState<Record<string, boolean | string>>({});

  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });

  const refreshSettings = () => {
    qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-stg-') });
    qc.invalidateQueries({ queryKey: ['retailer-fin-bank'] });
    qc.invalidateQueries({ queryKey: ['retailer-store-overview'] });
  };

  useEffect(() => {
    const handler = () => refreshSettings();
    window.addEventListener('rh:retailer-settings-event', handler);
    return () => window.removeEventListener('rh:retailer-settings-event', handler);
  });

  const dashQuery = useQuery({
    queryKey: ['retailer-stg-dashboard'],
    queryFn: async () => (await api.get('/retailer/settings/dashboard')).data.data,
    enabled: activeSection === 'stg_dashboard',
  });

  const bankQuery = useQuery({
    queryKey: ['retailer-stg-bank'],
    queryFn: async () => (await api.get('/retailer/finance/bank-details')).data.data,
    enabled: activeSection === 'stg_bank_details',
  });

  const docsQuery = useQuery({
    queryKey: ['retailer-stg-docs'],
    queryFn: async () => (await api.get('/retailer/settings/documents')).data.data,
    enabled: activeSection === 'stg_business_documents',
  });

  const pinSearchQuery = useQuery({
    queryKey: ['retailer-stg-pin-search', pinSearchQ],
    queryFn: async () => (await api.get('/retailer/settings/pincodes/search', { params: { q: pinSearchQ } })).data.data,
    enabled: activeSection === 'stg_pincode_coverage',
  });

  const notifQuery = useQuery({
    queryKey: ['retailer-stg-notifications'],
    queryFn: async () => (await api.get('/retailer/settings/notifications')).data.data,
    enabled: activeSection === 'stg_notifications',
  });

  useEffect(() => {
    if (notifQuery.data?.preferences) {
      setNotifDraft(notifQuery.data.preferences);
    }
  }, [notifQuery.data]);

  const agreementsQuery = useQuery({
    queryKey: ['retailer-stg-agreements'],
    queryFn: async () => (await api.get('/retailer/settings/agreements')).data.data,
    enabled: activeSection === 'stg_legal_agreements',
  });

  const securityQuery = useQuery({
    queryKey: ['retailer-stg-security'],
    queryFn: async () => (await api.get('/retailer/settings/security')).data.data,
    enabled: activeSection === 'stg_security',
  });

  const quickTabs: Array<{ id: SettingsSubTab; en: string; hi: string; Icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'stg_dashboard', en: 'Dashboard', hi: 'डैशबोर्ड', Icon: Settings },
    { id: 'stg_store_profile', en: 'Store Profile', hi: 'स्टोर प्रोफ़ाइल', Icon: Store },
    { id: 'stg_bank_details', en: 'Bank Details', hi: 'बैंक विवरण', Icon: Landmark },
    { id: 'stg_business_documents', en: 'Documents', hi: 'दस्तावेज़', Icon: FileText },
    { id: 'stg_pincode_coverage', en: 'PIN Coverage', hi: 'पिन कोड', Icon: MapPin },
    { id: 'stg_notifications', en: 'Notifications', hi: 'सूचनाएं', Icon: Bell },
    { id: 'stg_delivery', en: 'Delivery', hi: 'डिलीवरी', Icon: Truck },
    { id: 'stg_legal_agreements', en: 'Legal', hi: 'अनुबंध', Icon: FileCheck2 },
    { id: 'stg_support', en: 'Support', hi: 'सपोर्ट', Icon: HelpCircle },
    { id: 'stg_security', en: 'Security', hi: 'सुरक्षा', Icon: ShieldCheck },
  ];

  const handleOpenPrivateDoc = async (docId: string, fileName: string) => {
    try {
      const resp = await api.get(`/retailer/settings/documents/${encodeURIComponent(docId)}/view`, {
        responseType: 'blob',
      });
      const blobUrl = window.URL.createObjectURL(
        new Blob([resp.data], { type: String(resp.headers['content-type'] || 'application/octet-stream') })
      );
      const win = window.open(blobUrl, '_blank', 'noopener,noreferrer');
      if (!win) {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = fileName;
        a.click();
      }
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60_000);
    } catch (err) {
      onNotifyError(getApiError(err));
    }
  };

  return (
    <div className="space-y-5">
      {/* Enterprise Hero Banner + Navigation Dock */}
      <div className="space-y-0">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F2A6B] via-[#1D4ED8] to-[#0284C7] p-5 sm:p-6 text-white shadow-xl">
          <div className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-white/10 blur-2xl" />
          <div className="pointer-events-none absolute -bottom-16 left-1/3 h-40 w-40 rounded-full bg-sky-300/15 blur-2xl" />

          <div className="relative flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-sky-100 backdrop-blur-xs">
                  <Settings className="w-3.5 h-3.5" />
                  {tr('MODULE 17 • CONTROL CENTER', 'मॉड्यूल 17 • स्टोर सेटिंग्स व सुरक्षा')}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/20 border border-emerald-300/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-100">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 animate-pulse" />
                  {tr('MongoDB & Portal Synced', 'डेटाबेस व पोर्टल सिंक')}
                </span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white mt-2">
                {tr('Retailer Settings, Compliance & Account Security', 'रिटेलर सेटिंग्स, दस्तावेज़ और खाता सुरक्षा केंद्र')}
              </h2>
              <p className="text-xs sm:text-sm text-sky-100/85 mt-1">
                {tr(
                  'Configure Store Profile, Encrypted Bank Accounts, KYC Documents, PIN Coverage, Notifications, Delivery Rules & Security',
                  'स्टोर प्रोफ़ाइल, एन्क्रिप्टेड बैंक खाता, KYC दस्तावेज़, पिन कोड, सूचनाएं, डिलीवरी व खाता सुरक्षा प्रबंधित करें'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={refreshSettings}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 px-3.5 py-2 text-xs font-bold text-white border border-white/25 backdrop-blur-xs transition-all cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> {tr('Refresh', 'रीफ्रेश')}
            </button>
          </div>
        </div>

        <Card className="-mt-3 mx-1 sm:mx-2 p-2.5 sm:p-3 bg-white/95 backdrop-blur-md border-sky-100/90 shadow-lg relative z-10">
          <div className="flex flex-wrap items-center gap-1.5">
            {quickTabs.map((tab) => {
              const Icon = tab.Icon;
              const active = activeSection === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onNavigateSection(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    active
                      ? 'bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-sm'
                      : 'bg-slate-100/90 text-slate-600 hover:bg-sky-50 hover:text-blue-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tr(tab.en, tab.hi)}
                </button>
              );
            })}
          </div>
        </Card>
      </div>

      {/* 17.1 SETTINGS DASHBOARD */}
      {activeSection === 'stg_dashboard' && dashQuery.data && (
        <div className="space-y-5">
          {(() => {
            const s = dashQuery.data.summary;
            const cards = [
              { label: tr('Store Profile', 'स्टोर प्रोफ़ाइल'), val: `${s.storeProfileCompletionPct}%`, sub: s.storeOpen ? tr('Open & Accepting', 'खुला है') : tr('Temporarily Closed', 'अस्थायी बंद'), go: 'stg_store_profile' as SettingsSubTab, bar: 'from-blue-600 to-sky-400', Icon: Store },
              { label: tr('Bank Details', 'बैंक विवरण'), val: s.bank.primaryStatus === 'verified' ? tr('Verified', 'सत्यापित') : tr(String(s.bank.primaryStatus).replace(/_/g, ' '), 'सत्यापन लंबित'), sub: s.bank.primaryMasked ? `${s.bank.primaryBankName || ''} ${s.bank.primaryMasked}` : tr('Add settlement bank', 'बैंक खाता जोड़ें'), go: 'stg_bank_details' as SettingsSubTab, bar: s.bank.primaryStatus === 'verified' ? 'from-emerald-600 to-teal-400' : 'from-amber-500 to-orange-400', Icon: Landmark },
              { label: tr('Business Docs', 'दस्तावेज़'), val: `${s.documents.verified}/${s.documents.total}`, sub: `${s.documents.pending} ${tr('Pending', 'लंबित')} • ${s.documents.rejected} ${tr('Rejected', 'अस्वीकृत')}`, go: 'stg_business_documents' as SettingsSubTab, bar: s.documents.rejected > 0 || s.documents.expired > 0 ? 'from-rose-600 to-orange-400' : 'from-indigo-600 to-blue-400', Icon: FileText },
              { label: tr('PIN Coverage', 'पिन कोड कवरेज'), val: String(s.pincodeCoverage.activePincodesCount), sub: `${tr('Primary:', 'मुख्य:')} ${s.pincodeCoverage.primaryPincode}`, go: 'stg_pincode_coverage' as SettingsSubTab, bar: 'from-cyan-600 to-sky-400', Icon: MapPin },
              { label: tr('Notifications', 'सूचना सेटिंग्स'), val: `${[s.notifications.inAppEnabled, s.notifications.emailEnabled, s.notifications.smsEnabled].filter(Boolean).length}/3`, sub: s.notifications.quietHoursEnabled ? tr('Quiet Hours On', 'क्वाइट आवर्स चालू') : tr('Real-Time Alerts Active', 'रियल-टाइम अलर्ट चालू'), go: 'stg_notifications' as SettingsSubTab, bar: 'from-violet-600 to-purple-400', Icon: Bell },
              { label: tr('Delivery Config', 'डिलीवरी सेटिंग्स'), val: s.delivery.homeDeliveryAvailable ? `${s.delivery.deliveryRadiusKm} km` : tr('Pickup Only', 'केवल पिकअप'), sub: `${s.delivery.activeSlotsCount} ${tr('Active Slots', 'सक्रिय स्लॉट')} • ${formatINR(s.delivery.deliveryFeePaise)}`, go: 'stg_delivery' as SettingsSubTab, bar: 'from-emerald-600 to-green-400', Icon: Truck },
              { label: tr('Legal Agreements', 'कानूनी समझौते'), val: `${s.agreements.accepted}/${s.agreements.totalIssued}`, sub: s.agreements.pending > 0 ? `${s.agreements.pending} ${tr('Pending Consent', 'स्वीकृति शेष')}` : tr('All Signed', 'सभी स्वीकृत'), go: 'stg_legal_agreements' as SettingsSubTab, bar: s.agreements.pending > 0 ? 'from-amber-500 to-yellow-400' : 'from-emerald-600 to-teal-400', Icon: FileCheck2 },
              { label: tr('Security Status', 'खाता सुरक्षा'), val: s.security.twoFactorEnabled ? tr('2FA Active', '2FA सक्रिय') : tr('Standard', 'सामान्य'), sub: `${s.security.activeSessionsCount} ${tr('Sessions', 'सत्र')} • ${s.security.failedLogins30d} ${tr('Failed (30d)', 'असफल (30 दिन)')}`, go: 'stg_security' as SettingsSubTab, bar: s.security.twoFactorEnabled ? 'from-emerald-600 to-teal-400' : 'from-slate-600 to-slate-400', Icon: ShieldCheck },
            ];
            return (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {cards.map((c) => {
                  const Icon = c.Icon;
                  return (
                    <button
                      key={c.label}
                      type="button"
                      onClick={() => onNavigateSection(c.go)}
                      className="group text-left p-4 rounded-2xl bg-gradient-to-br from-white via-white to-sky-50/35 border border-sky-100/90 shadow-card hover:shadow-hover hover:-translate-y-0.5 hover:border-blue-300 transition-all cursor-pointer"
                    >
                      <div className={`h-[3px] w-full bg-gradient-to-r ${c.bar} rounded-full mb-3`} />
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{c.label}</span>
                        <Icon className="w-4 h-4 text-blue-600 shrink-0" />
                      </div>
                      <p className="text-xl font-black text-slate-900 mt-1.5 capitalize">{c.val}</p>
                      <div className="flex items-center justify-between gap-1 mt-1">
                        <span className="text-[11px] text-slate-500 truncate">{c.sub}</span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-blue-600 shrink-0" />
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })()}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-600" />
                  {tr('Pending Verification & Action Items', 'लंबित सत्यापन और आवश्यक कार्रवाई')}
                </h3>
                <Badge tone={(dashQuery.data.pendingVerifications || []).length ? 'amber' : 'green'}>
                  {(dashQuery.data.pendingVerifications || []).length}
                </Badge>
              </div>
              {!(dashQuery.data.pendingVerifications || []).length ? (
                <div className="p-5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-800 font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  {tr('All store configuration, KYC, bank, and security checks are complete!', 'सभी स्टोर सेटिंग्स, KYC, बैंक व सुरक्षा जांच पूर्ण हैं!')}
                </div>
              ) : (
                <div className="space-y-2 text-xs">
                  {(dashQuery.data.pendingVerifications || []).map((item: { key: string; title: string; titleHi: string; severity: string; targetSection: SettingsSubTab }) => (
                    <div key={item.key} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
                      <div className="flex items-start gap-2">
                        <Badge tone={item.severity === 'high' ? 'red' : item.severity === 'medium' ? 'amber' : 'blue'}>{item.severity}</Badge>
                        <span className="font-semibold text-slate-800">{tr(item.title, item.titleHi)}</span>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => onNavigateSection(item.targetSection)}>
                        {tr('Resolve', 'ठीक करें')}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-5 space-y-3">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                <History className="w-4 h-4 text-blue-600" />
                {tr('Recent Settings & Security Changes', 'हालिया सेटिंग्स और सुरक्षा परिवर्तन')}
              </h3>
              {!(dashQuery.data.recentChanges || []).length ? (
                <p className="text-xs text-slate-400 py-6 text-center">{tr('No recent configuration changes logged.', 'अभी कोई परिवर्तन लॉग नहीं है।')}</p>
              ) : (
                <div className="space-y-2 text-xs max-h-72 overflow-y-auto">
                  {(dashQuery.data.recentChanges || []).map((c: Record<string, unknown>) => (
                    <div key={String(c._id)} className="p-2.5 rounded-xl border border-slate-100 bg-slate-50/60 flex justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900">{String(c.actorName)}</span> —{' '}
                        <span className="text-slate-600">{String(c.description || c.action)}</span>
                      </div>
                      <span className="text-[11px] text-slate-400 shrink-0">{c.createdAt ? formatDateIST(String(c.createdAt)) : ''}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* 17.2 STORE PROFILE (Reuses RetailerStoreModule cleanly without duplicating forms) */}
      {activeSection === 'stg_store_profile' && (
        <div className="space-y-4">
          <Card className="p-3 flex flex-wrap items-center gap-1.5 bg-white">
            {(
              [
                ['store_profile', 'Store Info', 'स्टोर विवरण'],
                ['store_branding', 'Logo & Photos', 'लोगो व फ़ोटो'],
                ['store_address', 'Address & Map', 'पता व स्थान'],
                ['operating_hours', 'Operating Hours', 'खुलने का समय'],
                ['store_holidays', 'Holidays', 'अवकाश'],
                ['online_ordering', 'Open / Closure', 'ऑनलाइन स्टेटस'],
              ] as Array<[StoreSubTab, string, string]>
            ).map(([sub, en, hi]) => (
              <Button key={sub} size="sm" variant={storeSubView === sub ? 'primary' : 'outline'} onClick={() => setStoreSubView(sub)}>
                {tr(en, hi)}
              </Button>
            ))}
          </Card>
          <RetailerStoreModule
            activeSection={storeSubView}
            onNavigateSection={(s) => setStoreSubView(s)}
            isHindi={isHindi}
            onNotifySuccess={onNotifySuccess}
            onNotifyError={onNotifyError}
          />
        </div>
      )}

      {/* 17.3 BANK DETAILS (Encrypted & Masked Settlement Accounts) */}
      {activeSection === 'stg_bank_details' && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <Landmark className="w-4 h-4 text-blue-600" />
                  {editingBankId
                    ? tr('Update Bank Account (Re-Verification Required)', 'बैंक खाता अपडेट करें (पुनः सत्यापन आवश्यक)')
                    : tr('Add / Manage Settlement Bank Accounts', 'सेटलमेंट बैंक खाते जोड़ें व प्रबंधित करें')}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {tr(
                    'Account numbers are AES-encrypted at rest and masked. Existing verified payout destinations remain protected until Admin verifies changes.',
                    'खाता संख्या सुरक्षित रूप से एन्क्रिप्टेड रहती है। एडमिन सत्यापन तक मौजूदा सत्यापित पेआउट खाता सुरक्षित रहता है।'
                  )}
                </p>
              </div>
              {editingBankId && (
                <Button size="sm" variant="outline" onClick={() => setEditingBankId(null)}>
                  {tr('Cancel Edit', 'संपादन रद्द करें')}
                </Button>
              )}
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (bankForm.accountNumber.trim() !== (bankForm.confirmAccountNumber || '').trim()) {
                  onNotifyError(tr('Account number and confirmation must match', 'खाता संख्या और पुष्टि मेल खानी चाहिए'));
                  return;
                }
                const check = isBankFormStepValid(bankForm, bankIfscState);
                if (!check.valid) {
                  onNotifyError(check.reason || 'Invalid bank details');
                  return;
                }
                try {
                  await api.put('/retailer/finance/bank-details', {
                    ...(editingBankId ? { accountId: editingBankId } : {}),
                    accountHolderName: bankForm.accountHolderName,
                    accountNumber: bankForm.accountNumber,
                    confirmAccountNumber: bankForm.confirmAccountNumber,
                    ifscCode: bankForm.ifscCode,
                    bankName: bankForm.bankName,
                    bankCode: bankForm.bankCode,
                    upiId: bankForm.upiId,
                    accountType: bankAccountType,
                    setPrimary: true,
                  });
                  setEditingBankId(null);
                  setBankForm({ accountHolderName: '', accountNumber: '', confirmAccountNumber: '', bankName: '', bankCode: '', ifscCode: '', upiId: '' });
                  refreshSettings();
                  onNotifySuccess(tr('Bank details saved and queued for verification.', 'बैंक विवरण सत्यापन के लिए सहेजा गया।'));
                } catch (err) {
                  onNotifyError(getApiError(err));
                }
              }}
              className="space-y-3 text-xs"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-600">{tr('Account Type', 'खाता प्रकार')}</span>
                  <select value={bankAccountType} onChange={(e) => setBankAccountType(e.target.value as 'current')} className="w-full h-10 px-3 rounded-xl border bg-white">
                    <option value="current">Current Account</option>
                    <option value="savings">Savings Account</option>
                    <option value="overdraft">Overdraft Account</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-600">{tr('Confirm Account Number *', 'खाता संख्या की पुष्टि करें *')}</span>
                  <input
                    required
                    value={bankForm.confirmAccountNumber || ''}
                    onChange={(e) => setBankForm((b) => ({ ...b, confirmAccountNumber: e.target.value.replace(/\D/g, '') }))}
                    placeholder={tr('Re-enter Account Number', 'खाता संख्या पुनः दर्ज करें')}
                    className="w-full h-10 px-3 rounded-xl border font-mono"
                  />
                </label>
              </div>
              <BankIfscSelector value={bankForm} onChange={setBankForm} onIfscStateChange={setBankIfscState} />
              <Button size="sm" type="submit">
                <Save className="w-3.5 h-3.5 mr-1" />
                {editingBankId ? tr('Update Bank Account', 'बैंक खाता अपडेट करें') : tr('Save & Submit for Verification', 'सत्यापन हेतु सहेजें')}
              </Button>
            </form>
          </Card>

          <Card className="p-5 space-y-3">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
              {tr('Saved Settlement Accounts (Masked)', 'सहेजे गए बैंक खाते (मास्क किए हुए)')}
            </h4>
            <div className="space-y-2.5 text-xs">
              {(bankQuery.data?.accounts || []).length === 0 ? (
                <p className="text-slate-400 text-center py-4">{tr('No bank accounts configured yet.', 'कोई बैंक खाता नहीं जोड़ा गया है।')}</p>
              ) : (
                (bankQuery.data?.accounts || []).map((a: Record<string, unknown>) => (
                  <div key={String(a._id)} className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-black text-slate-900">{String(a.accountHolderName)}</span>
                        {Boolean(a.isPrimary) && <Badge tone="blue">{tr('Primary', 'प्राथमिक')}</Badge>}
                        <StatusPill status={String(a.verificationStatus || 'pending_verification')} />
                      </div>
                      <p className="text-slate-600 mt-0.5">
                        {String(a.bankName)} {a.branchName ? `(${String(a.branchName)})` : ''} • <span className="font-mono">{String(a.accountNumberMasked)}</span> • IFSC: <span className="font-mono">{String(a.ifscCode)}</span>
                      </p>
                      {Boolean(a.verificationNotes) && <p className="text-[11px] text-amber-700 mt-0.5">{String(a.verificationNotes)}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      {!a.isPrimary && a.verificationStatus === 'verified' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            try {
                              await api.post(`/retailer/finance/bank-details/${a._id}/primary`);
                              refreshSettings();
                              onNotifySuccess(tr('Primary bank updated', 'प्राथमिक बैंक अपडेट'));
                            } catch (err) {
                              onNotifyError(getApiError(err));
                            }
                          }}
                        >
                          {tr('Set Primary', 'प्राथमिक बनाएं')}
                        </Button>
                      )}
                      {!a.isPrimary && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            try {
                              await api.post(`/retailer/finance/bank-details/${a._id}/deactivate`);
                              refreshSettings();
                              onNotifySuccess(tr('Bank account deactivated', 'बैंक खाता हटाया गया'));
                            } catch (err) {
                              onNotifyError(getApiError(err));
                            }
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {(bankQuery.data?.bankDetailsHistory || []).length > 0 && (
              <div className="pt-3 border-t space-y-1.5 text-xs">
                <p className="font-bold text-slate-600">{tr('Bank Account Change Audit History', 'बैंक खाता परिवर्तन इतिहास')}</p>
                {(bankQuery.data?.bankDetailsHistory || []).map((h: Record<string, unknown>, idx: number) => (
                  <div key={idx} className="p-2 rounded-lg bg-slate-50 flex justify-between">
                    <span>{String(h.bankName || '')} {String(h.accountNumberMasked || '')} ({String(h.ifscCode || '')}) — {String(h.verificationStatus || h.action)}</span>
                    <span className="text-slate-400">{h.timestamp ? formatDateIST(String(h.timestamp)) : ''}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 17.4 BUSINESS DOCUMENTS (Private KYC Vault + Expiry Reminders) */}
      {activeSection === 'stg_business_documents' && (
        <div className="space-y-5">
          {(docsQuery.data?.expiryReminders || []).length > 0 && (
            <Card className="p-4 border-amber-300 bg-amber-50/90 text-xs text-amber-900 space-y-1">
              <div className="font-black flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                {tr('Document Expiry Reminders', 'दस्तावेज़ समाप्ति चेतावनी')}
              </div>
              {(docsQuery.data?.expiryReminders || []).map((rem: { docId: string; name: string; isExpired: boolean; daysUntilExpiry: number }) => (
                <p key={rem.docId}>
                  • <strong>{rem.name}</strong>:{' '}
                  {rem.isExpired
                    ? tr('Expired — please upload renewed document immediately', 'समाप्त हो चुका है — तुरंत नया दस्तावेज़ अपलोड करें')
                    : tr(`Expires in ${rem.daysUntilExpiry} day(s)`, `${rem.daysUntilExpiry} दिनों में समाप्त होने वाला है`)}
                </p>
              ))}
            </Card>
          )}

          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-600" />
                {tr('Upload / Resubmit Business KYC Document', 'व्यवसाय दस्तावेज़ अपलोड / पुनः सबमिट करें')}
              </h3>
              <StatusPill status={String(docsQuery.data?.verificationStatus || 'pending')} />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
              <select value={docType} onChange={(e) => setDocType(e.target.value)} className="border rounded-xl px-3 py-2 bg-white">
                {DOC_TYPES.map((dt) => (
                  <option key={dt.id} value={dt.id}>{tr(dt.en, dt.hi)}</option>
                ))}
              </select>
              <input value={docName} onChange={(e) => setDocName(e.target.value)} placeholder={tr('Document Title / Label', 'दस्तावेज़ का नाम')} className="border rounded-xl px-3 py-2" />
              <input type="date" value={docExpiresAt} onChange={(e) => setDocExpiresAt(e.target.value)} title={tr('Expiry Date (if applicable)', 'समाप्ति तिथि')} className="border rounded-xl px-3 py-2" />
              <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => setDocFile(e.target.files?.[0] || null)} className="border rounded-xl px-2 py-1.5 bg-white" />
            </div>

            <Button
              size="sm"
              disabled={!docFile || docUploading}
              onClick={async () => {
                if (!docFile) return;
                setDocUploading(true);
                try {
                  const fd = new FormData();
                  fd.append('docType', docType);
                  fd.append('name', docName || docFile.name);
                  if (docExpiresAt) fd.append('expiresAt', docExpiresAt);
                  fd.append('file', docFile);
                  await api.post('/retailer/settings/documents', fd, {
                    headers: { 'Content-Type': 'multipart/form-data' },
                  });
                  setDocFile(null);
                  setDocName('');
                  setDocExpiresAt('');
                  refreshSettings();
                  onNotifySuccess(tr('Document submitted privately for Admin verification.', 'दस्तावेज़ एडमिन सत्यापन हेतु सुरक्षित रूप से अपलोड हुआ।'));
                } catch (err) {
                  onNotifyError(getApiError(err));
                } finally {
                  setDocUploading(false);
                }
              }}
            >
              <Upload className="w-3.5 h-3.5 mr-1" />
              {docUploading ? tr('Uploading...', 'अपलोड हो रहा है...') : tr('Upload Secure Document', 'सुरक्षित दस्तावेज़ अपलोड करें')}
            </Button>
          </Card>

          <Card className="p-5 space-y-3">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
              {tr('Submitted Documents & Verification Status', 'सबमिट दस्तावेज़ एवं सत्यापन स्थिति')}
            </h4>
            {!(docsQuery.data?.documents || []).length ? (
              <p className="text-xs text-slate-400 text-center py-6">{tr('No business verification documents uploaded yet.', 'अभी कोई दस्तावेज़ अपलोड नहीं किया गया है।')}</p>
            ) : (
              <div className="space-y-2.5 text-xs">
                {(docsQuery.data?.documents || []).map((d: Record<string, unknown>) => (
                  <div key={String(d.docId)} className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900">{String(d.name)}</span>
                        <Badge tone="slate">{`v${String(d.version || 1)}`}</Badge>
                        <StatusPill status={String(d.status)} />
                      </div>
                      <p className="text-slate-500 mt-0.5">
                        {DOC_TYPES.find((x) => x.id === d.docType)?.[isHindi ? 'hi' : 'en'] || String(d.docType)} •{' '}
                        {tr('Submitted:', 'दिनांक:')} {d.uploadedAt ? formatDateIST(String(d.uploadedAt)) : '—'}
                        {d.expiresAt ? ` • ${tr('Expires:', 'समाप्ति:')} ${String(d.expiresAt).slice(0, 10)}` : ''}
                      </p>
                      {Boolean(d.rejectionReason) && (
                        <p className="text-rose-700 font-semibold mt-1">{tr('Rejection Reason:', 'अस्वीकृति कारण:')} {String(d.rejectionReason)}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => handleOpenPrivateDoc(String(d.docId), String(d.name))}>
                        <Eye className="w-3.5 h-3.5 mr-1" /> {tr('View', 'देखें')}
                      </Button>
                      {['rejected', 'expired', 'additional_info_required'].includes(String(d.status)) && (
                        <Button size="sm" variant="outline" onClick={() => { setDocType(String(d.docType)); setDocName(String(d.name)); }}>
                          {tr('Resubmit', 'पुनः अपलोड')}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 17.5 PIN CODE COVERAGE */}
      {activeSection === 'stg_pincode_coverage' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-5 space-y-3">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                <Search className="w-4 h-4 text-blue-600" />
                {tr('Search Verified Master PIN Codes', 'सत्यापित पिन कोड खोजें')}
              </h3>
              <input
                value={pinSearchQ}
                onChange={(e) => setPinSearchQ(e.target.value)}
                placeholder={tr('Search PIN code, locality, or city (e.g. 462001)...', 'पिन कोड, क्षेत्र या शहर खोजें...')}
                className="w-full border rounded-xl px-3 py-2 text-xs"
              />
              <div className="max-h-48 overflow-y-auto space-y-1.5 text-xs">
                {(pinSearchQuery.data?.items || []).map((area: { pincode: string; areaName: string; city: string; state: string; b2cServiceable: boolean }) => (
                  <div key={area.pincode} className="p-2 rounded-lg border border-slate-100 bg-slate-50 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-bold text-slate-900">{area.pincode}</span> — {area.areaName}, {area.city}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={area.b2cServiceable === false}
                      onClick={async () => {
                        try {
                          await api.post('/retailer/store/serviceable-pincodes', { pincode: area.pincode, locality: area.areaName, isActive: true });
                          refreshSettings();
                          onNotifySuccess(tr(`Added ${area.pincode}`, `${area.pincode} जोड़ा गया`));
                        } catch (err) {
                          onNotifyError(getApiError(err));
                        }
                      }}
                    >
                      {area.b2cServiceable === false ? tr('Disabled', 'बंद') : tr('Add PIN', 'जोड़ें')}
                    </Button>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5 space-y-3">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                {tr('Bulk Import Serviceable PIN Codes', 'एक साथ कई पिन कोड जोड़ें')}
              </h3>
              <textarea
                rows={4}
                value={bulkPinsText}
                onChange={(e) => setBulkPinsText(e.target.value)}
                placeholder={tr('Enter 6-digit PIN codes separated by commas or new lines (e.g. 462001, 462003, 462016)', 'अल्पविराम या नई पंक्ति में 6-अंकीय पिन कोड लिखें...')}
                className="w-full border rounded-xl p-3 text-xs font-mono"
              />
              <Button
                size="sm"
                onClick={async () => {
                  const pins = bulkPinsText.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
                  if (!pins.length) return;
                  try {
                    const res = await api.post('/retailer/settings/pincodes/bulk', { pincodes: pins });
                    setBulkPinReport(res.data.data);
                    setBulkPinsText('');
                    refreshSettings();
                    onNotifySuccess(res.data.message);
                  } catch (err) {
                    onNotifyError(getApiError(err));
                  }
                }}
              >
                {tr('Validate & Import PIN Codes', 'पिन कोड सत्यापित कर जोड़ें')}
              </Button>
              {bulkPinReport && (
                <div className="p-3 rounded-xl bg-slate-50 border text-xs space-y-1">
                  <p className="font-bold text-emerald-700">{tr('Added:', 'जोड़े गए:')} {bulkPinReport.added.length}</p>
                  {bulkPinReport.skipped.length > 0 && <p className="text-slate-600">{tr('Skipped duplicates:', 'पहले से मौजूद:')} {bulkPinReport.skipped.length}</p>}
                  {bulkPinReport.rejected.length > 0 && <p className="text-rose-600">{tr('Rejected:', 'अमान्य/प्रतिबंधित:')} {bulkPinReport.rejected.map((r) => `${r.pincode} (${r.reason})`).join(', ')}</p>}
                </div>
              )}
            </Card>
          </div>

          <RetailerStoreModule
            activeSection="service_pincodes"
            onNavigateSection={() => undefined}
            isHindi={isHindi}
            onNotifySuccess={onNotifySuccess}
            onNotifyError={onNotifyError}
          />
        </div>
      )}

      {/* 17.6 NOTIFICATION SETTINGS */}
      {activeSection === 'stg_notifications' && notifQuery.data && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <Bell className="w-4 h-4 text-blue-600" />
                {tr('Notification Channels & Provider Status', 'सूचना माध्यम और प्रदाता स्थिति')}
              </h3>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await api.post('/retailer/settings/notifications/reset');
                  refreshSettings();
                  onNotifySuccess(tr('Default notification preferences restored.', 'डिफ़ॉल्ट सूचना प्राथमिकताएं बहाल हुईं।'));
                }}
              >
                <RotateCcw className="w-3.5 h-3.5 mr-1" /> {tr('Restore Defaults', 'डिफ़ॉल्ट बहाल करें')}
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {[
                { key: 'inAppEnabled', en: 'In-App Notifications', hi: 'इन-ऐप सूचनाएं', locked: true, status: notifQuery.data.providerStatus?.inApp?.status },
                { key: 'emailEnabled', en: 'Email Notifications', hi: 'ईमेल सूचनाएं', locked: false, status: notifQuery.data.providerStatus?.email?.status },
                { key: 'smsEnabled', en: 'SMS Notifications', hi: 'SMS सूचनाएं', locked: false, status: notifQuery.data.providerStatus?.sms?.status },
                { key: 'pushEnabled', en: 'Push Notifications', hi: 'पुश सूचनाएं', locked: false, status: notifQuery.data.providerStatus?.push?.status },
              ].map((ch) => (
                <label key={ch.key} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col gap-1.5 cursor-pointer">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900">{tr(ch.en, ch.hi)}</span>
                    <input
                      type="checkbox"
                      disabled={ch.locked}
                      checked={Boolean(notifDraft[ch.key])}
                      onChange={(e) => setNotifDraft((d) => ({ ...d, [ch.key]: e.target.checked }))}
                    />
                  </div>
                  <Badge tone={ch.status === 'operational' || ch.status === 'configured' ? 'green' : 'amber'}>
                    {String(ch.status || 'unconfigured').replace(/_/g, ' ')}
                  </Badge>
                </label>
              ))}
            </div>

            <div className="pt-2 border-t space-y-2.5">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                {tr('Alert Categories', 'अलर्ट श्रेणियां')}
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                {NOTIFICATION_CATEGORIES.map((cat) => (
                  <label key={cat.key} className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-white cursor-pointer">
                    <span className="font-semibold text-slate-800">{tr(cat.en, cat.hi)}</span>
                    <input
                      type="checkbox"
                      disabled={Boolean(cat.mandatory)}
                      checked={cat.mandatory ? true : Boolean(notifDraft[cat.key])}
                      onChange={(e) => setNotifDraft((d) => ({ ...d, [cat.key]: e.target.checked }))}
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="pt-2 border-t flex flex-wrap items-center gap-4 text-xs">
              <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(notifDraft.quietHoursEnabled)}
                  onChange={(e) => setNotifDraft((d) => ({ ...d, quietHoursEnabled: e.target.checked }))}
                />
                {tr('Enable Quiet Hours (Non-urgent promotional alerts paused)', 'क्वाइट आवर्स चालू करें')}
              </label>
              {Boolean(notifDraft.quietHoursEnabled) && (
                <div className="flex items-center gap-2">
                  <input type="time" value={String(notifDraft.quietHoursStart || '22:00')} onChange={(e) => setNotifDraft((d) => ({ ...d, quietHoursStart: e.target.value }))} className="border rounded-lg px-2 py-1" />
                  <span>→</span>
                  <input type="time" value={String(notifDraft.quietHoursEnd || '07:00')} onChange={(e) => setNotifDraft((d) => ({ ...d, quietHoursEnd: e.target.value }))} className="border rounded-lg px-2 py-1" />
                </div>
              )}
            </div>

            <Button
              size="sm"
              onClick={async () => {
                try {
                  await api.put('/retailer/settings/notifications', notifDraft);
                  refreshSettings();
                  onNotifySuccess(tr('Notification preferences saved.', 'सूचना प्राथमिकताएं सहेजी गईं।'));
                } catch (err) {
                  onNotifyError(getApiError(err));
                }
              }}
            >
              <Save className="w-3.5 h-3.5 mr-1" /> {tr('Save Notification Preferences', 'प्राथमिकताएं सहेजें')}
            </Button>
          </Card>
        </div>
      )}

      {/* 17.7 DELIVERY SETTINGS (Reuses Store Delivery Config + Module 14 Link) */}
      {activeSection === 'stg_delivery' && (
        <div className="space-y-4">
          <Card className="p-3.5 flex flex-wrap items-center justify-between gap-2 bg-white text-xs">
            <span className="font-semibold text-slate-600">
              {tr('Integrated with Customer Checkout & Module 14 Delivery Management.', 'ग्राहक चेकआउट और मॉड्यूल 14 डिलीवरी प्रबंधन के साथ जुड़ा हुआ।')}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => onNavigateGlobalTab('dlv_slots')}>
                <Clock className="w-3.5 h-3.5 mr-1" /> {tr('Manage Slots', 'स्लॉट प्रबंधित करें')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => onNavigateGlobalTab('dlv_settings')}>
                <Truck className="w-3.5 h-3.5 mr-1" /> {tr('Rider Auto-Assign & POD', 'राइडर व POD नियम')}
              </Button>
            </div>
          </Card>
          <RetailerStoreModule
            activeSection="delivery_settings"
            onNavigateSection={() => undefined}
            isHindi={isHindi}
            onNotifySuccess={onNotifySuccess}
            onNotifyError={onNotifyError}
          />
        </div>
      )}

      {/* 17.8 LEGAL AGREEMENTS */}
      {activeSection === 'stg_legal_agreements' && (
        <div className="space-y-5">
          <AssignedAgreementsPanel onNotify={onNotifySuccess} />

          {(agreementsQuery.data?.agreements || []).length > 0 && (
            <Card className="p-5 space-y-3">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                {tr('Agreement Version & Digital Acceptance Audit', 'संस्करण इतिहास और डिजिटल स्वीकृति रिकॉर्ड')}
              </h4>
              <div className="space-y-2 text-xs">
                {(agreementsQuery.data?.agreements || []).map((a: Record<string, unknown>) => (
                  <div key={String(a._id)} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-bold text-blue-700">{String(a.agreementRef)} • v{String(a.version)}</span> —{' '}
                      <span className="font-bold">{String(a.title)}</span>
                      <div className="text-slate-500 mt-0.5">
                        {tr('Versions recorded:', 'रिकॉर्ड संस्करण:')} {Array.isArray(a.versions) ? a.versions.length : 1} •{' '}
                        {a.currentAcceptance
                          ? `${tr('Accepted on', 'स्वीकृत तिथि')}: ${formatDateIST(String((a.currentAcceptance as { acceptedAt: string }).acceptedAt))}`
                          : tr('Pending explicit acceptance', 'स्पष्ट स्वीकृति लंबित')}
                      </div>
                    </div>
                    <Badge tone={a.requiresAcceptance ? 'amber' : 'green'}>
                      {a.requiresAcceptance ? tr('Action Needed', 'स्वीकृति आवश्यक') : tr('Compliant', 'अनुपालित')}
                    </Badge>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* 17.9 SUPPORT */}
      {activeSection === 'stg_support' && (
        <PortalSupportDisputePanel portalRole="retailer" onNotify={onNotifySuccess} />
      )}

      {/* 17.10 SECURITY */}
      {activeSection === 'stg_security' && securityQuery.data && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <Card className="p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">{tr('Two-Factor Auth', 'टू-फैक्टर सुरक्षा')}</div>
              <div className="text-lg font-black mt-1 text-slate-900">
                {securityQuery.data.accountSecurity.twoFactorEnabled ? tr('Enabled', 'सक्रिय') : tr('Disabled', 'निष्क्रिय')}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">{tr('Active Sessions', 'सक्रिय सत्र')}</div>
              <div className="text-lg font-black mt-1 text-slate-900">{securityQuery.data.accountSecurity.activeSessionsCount}</div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">{tr('Failed Attempts', 'असफल लॉगिन')}</div>
              <div className="text-lg font-black mt-1 text-slate-900">{securityQuery.data.accountSecurity.failedAttemptsCount}</div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">{tr('Password Updated', 'पासवर्ड अपडेट')}</div>
              <div className="text-xs font-bold mt-2 text-slate-700">
                {securityQuery.data.accountSecurity.passwordUpdatedAt
                  ? formatDateIST(securityQuery.data.accountSecurity.passwordUpdatedAt)
                  : tr('Not recently changed', 'उपलब्ध नहीं')}
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-5 space-y-3">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-blue-600" />
                {tr('Change Account Password', 'खाता पासवर्ड बदलें')}
              </h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (pwForm.newPassword !== pwForm.confirmPassword) {
                    onNotifyError(tr('New password and confirmation do not match', 'नया पासवर्ड मेल नहीं खाता'));
                    return;
                  }
                  try {
                    const res = await api.post('/retailer/settings/security/change-password', {
                      currentPassword: pwForm.currentPassword,
                      newPassword: pwForm.newPassword,
                    });
                    if (res.data.data?.accessToken && user) {
                      setAuth({
                        accessToken: res.data.data.accessToken,
                        refreshToken: res.data.data.refreshToken || refreshToken || undefined,
                        user,
                      });
                    }
                    setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
                    refreshSettings();
                    onNotifySuccess(tr('Password changed & older sessions logged out.', 'पासवर्ड बदल दिया गया और पुराने सत्र समाप्त किए गए।'));
                  } catch (err) {
                    onNotifyError(getApiError(err));
                  }
                }}
                className="space-y-2.5 text-xs"
              >
                <input type="password" required value={pwForm.currentPassword} onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })} placeholder={tr('Current Password *', 'वर्तमान पासवर्ड *')} className="w-full border rounded-xl px-3 py-2" />
                <input type="password" required value={pwForm.newPassword} onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })} placeholder={tr('New Strong Password (8+ chars, Aa1@) *', 'नया मजबूत पासवर्ड *')} className="w-full border rounded-xl px-3 py-2" />
                <input type="password" required value={pwForm.confirmPassword} onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })} placeholder={tr('Confirm New Password *', 'नए पासवर्ड की पुष्टि करें *')} className="w-full border rounded-xl px-3 py-2" />
                <Button size="sm" type="submit">{tr('Update Password', 'पासवर्ड अपडेट करें')}</Button>
              </form>
            </Card>

            <Card className="p-5 space-y-4">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                {tr('Owner Security Controls & 2FA', 'स्टोर मालिक सुरक्षा नियंत्रण व 2FA')}
              </h3>
              <div className="p-3.5 rounded-xl bg-slate-50 border flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-bold text-slate-900">{tr('Two-Factor Authentication (Owner Account)', 'टू-फैक्टर ऑथेंटिकेशन (मालिक खाता)')}</div>
                  <div className="text-slate-500">
                    {securityQuery.data.isOwner
                      ? tr('Extra login verification safeguard', 'लॉगिन पर अतिरिक्त सुरक्षा परत')
                      : tr('Restricted: Only the Store Owner may change owner 2FA', 'केवल स्टोर मालिक इस सेटिंग को बदल सकते हैं')}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant={securityQuery.data.accountSecurity.twoFactorEnabled ? 'outline' : 'primary'}
                  disabled={!securityQuery.data.isOwner}
                  onClick={async () => {
                    try {
                      await api.post('/retailer/settings/security/2fa', {
                        enabled: !securityQuery.data.accountSecurity.twoFactorEnabled,
                      });
                      refreshSettings();
                      onNotifySuccess(tr('Two-Factor status updated.', '2FA स्थिति अपडेट हुई।'));
                    } catch (err) {
                      onNotifyError(getApiError(err));
                    }
                  }}
                >
                  {securityQuery.data.accountSecurity.twoFactorEnabled ? tr('Disable 2FA', 'बंद करें') : tr('Enable 2FA', 'सक्रिय करें')}
                </Button>
              </div>

              <div className="p-3.5 rounded-xl bg-rose-50/70 border border-rose-200 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-bold text-rose-900">{tr('Log Out from All Devices', 'सभी डिवाइस से लॉगआउट करें')}</div>
                  <div className="text-rose-700">{tr('Immediately revokes all active tokens and sessions everywhere.', 'सभी सक्रिय टोकन और सत्र तुरंत रद्द कर देता है।')}</div>
                </div>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    try {
                      await api.post('/retailer/settings/security/logout-all');
                      useAppStore.getState().logout();
                    } catch (err) {
                      onNotifyError(getApiError(err));
                    }
                  }}
                >
                  <Lock className="w-3.5 h-3.5 mr-1" /> {tr('Logout All', 'सभी बंद करें')}
                </Button>
              </div>
            </Card>
          </div>

          <Card className="p-5 space-y-3">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">{tr('Active Sessions', 'सक्रिय लॉगिन सत्र')}</h4>
            <div className="overflow-x-auto text-xs">
              <table className="w-full">
                <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Device</th><th className="py-2 pr-3">IP Address</th><th className="py-2 pr-3">Expires</th><th className="py-2 text-right">Action</th></tr></thead>
                <tbody>
                  {(securityQuery.data.activeSessions || []).map((s: Record<string, unknown>) => (
                    <tr key={String(s._id)} className="border-b">
                      <td className="py-2 pr-3 font-semibold">{String(s.deviceLabel || s.userAgent || 'Browser')}</td>
                      <td className="py-2 pr-3 font-mono">{String(s.ipAddress || '—')}</td>
                      <td className="py-2 pr-3">{s.expiresAt ? formatDateIST(String(s.expiresAt)) : '—'}</td>
                      <td className="py-2 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await api.post(`/retailer/settings/security/sessions/${s._id}/revoke`);
                            refreshSettings();
                            onNotifySuccess(tr('Session revoked', 'सत्र रद्द किया गया'));
                          }}
                        >
                          {tr('Revoke', 'रद्द करें')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">{tr('Recent Login History & Security Events', 'हालिया लॉगिन इतिहास व सुरक्षा लॉग')}</h4>
            <div className="space-y-1.5 text-xs max-h-64 overflow-y-auto">
              {(securityQuery.data.loginHistory || []).map((lh: Record<string, unknown>) => (
                <div key={String(lh._id)} className="p-2 rounded-lg border border-slate-100 bg-slate-50 flex justify-between">
                  <span>{String(lh.device || 'Web')} • {String(lh.browser || '')} ({String(lh.ipAddress || '—')})</span>
                  <div className="flex items-center gap-2">
                    <StatusPill status={String(lh.loginStatus)} />
                    <span className="text-slate-400">{lh.createdAt ? formatDateIST(String(lh.createdAt)) : ''}</span>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
