import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Bell,
  Building2,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCheck2,
  HelpCircle,
  Landmark,
  Lock,
  MapPin,
  Plus,
  RefreshCcw,
  Save,
  ScrollText,
  Settings,
  ShieldCheck,
  Sliders,
  Trash2,
  Truck,
  Upload,
  Warehouse,
} from 'lucide-react';
import { api, API_BASE_URL, getApiError } from '../../../services/api';
import { useLanguage } from '../../../hooks/useLanguage';
import { useAppStore } from '../../../store/useAppStore';
import { Badge, Button, Card } from '../../../components/ui/Primitives';
import { AssignedAgreementsPanel } from '../../../components/AssignedAgreementsPanel';
import { PortalSupportDisputePanel } from '../../../components/PortalSupportDisputePanel';
import { WholesalerSecurityModule } from './WholesalerSecurityModule';
import { formatDateIST } from '../../../utils/format';

export type SettingsSubmenuMode =
  | 'settings_dashboard'
  | 'settings_company'
  | 'settings_documents'
  | 'settings_bank'
  | 'settings_warehouses'
  | 'settings_pincodes'
  | 'settings_delivery'
  | 'settings_notifications'
  | 'settings_legal'
  | 'settings_support'
  | 'settings_security'
  | 'settings_preferences';

interface Props {
  mode: SettingsSubmenuMode;
  onNavigateTab: (tab: string) => void;
  notify: (msg: string) => void;
}

const SUB_TABS: Array<{ id: SettingsSubmenuMode; en: string; hi: string; icon: React.ReactNode }> = [
  { id: 'settings_dashboard', en: 'Dashboard', hi: 'डैशबोर्ड', icon: <Settings className="w-3.5 h-3.5" /> },
  { id: 'settings_company', en: 'Company Profile', hi: 'कंपनी प्रोफ़ाइल', icon: <Building2 className="w-3.5 h-3.5" /> },
  { id: 'settings_documents', en: 'Business Documents', hi: 'व्यावसायिक दस्तावेज़', icon: <FileCheck2 className="w-3.5 h-3.5" /> },
  { id: 'settings_bank', en: 'Bank Details', hi: 'बैंक विवरण', icon: <Landmark className="w-3.5 h-3.5" /> },
  { id: 'settings_warehouses', en: 'Warehouses', hi: 'गोदाम सेटिंग्स', icon: <Warehouse className="w-3.5 h-3.5" /> },
  { id: 'settings_pincodes', en: 'Service PIN Codes', hi: 'सेवा पिन कोड', icon: <MapPin className="w-3.5 h-3.5" /> },
  { id: 'settings_delivery', en: 'Delivery Config', hi: 'डिलीवरी कॉन्फ़िगरेशन', icon: <Truck className="w-3.5 h-3.5" /> },
  { id: 'settings_notifications', en: 'Notifications', hi: 'सूचना सेटिंग्स', icon: <Bell className="w-3.5 h-3.5" /> },
  { id: 'settings_legal', en: 'Legal Agreements', hi: 'कानूनी समझौते', icon: <ScrollText className="w-3.5 h-3.5" /> },
  { id: 'settings_support', en: 'Support Tickets', hi: 'सहायता टिकट', icon: <HelpCircle className="w-3.5 h-3.5" /> },
  { id: 'settings_security', en: 'Security', hi: 'सुरक्षा सेटिंग्स', icon: <Lock className="w-3.5 h-3.5" /> },
  { id: 'settings_preferences', en: 'Preferences', hi: 'खाता प्राथमिकताएँ', icon: <Sliders className="w-3.5 h-3.5" /> },
];

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DELIVERY_METHODS: Array<{ id: 'wholesaler_delivery' | 'third_party_transport' | 'buyer_pickup'; en: string; hi: string }> = [
  { id: 'wholesaler_delivery', en: 'Own Fleet Delivery', hi: 'स्वयं की डिलीवरी फ़्लीट' },
  { id: 'third_party_transport', en: 'Third-Party Transport', hi: 'थर्ड-पार्टी ट्रांसपोर्ट' },
  { id: 'buyer_pickup', en: 'Buyer Self-Pickup', hi: 'रिटेलर स्वयं पिकअप' },
];

export function WholesalerSettingsModule({ mode, onNavigateTab, notify }: Props) {
  const { isHindi, changeLanguage } = useLanguage();
  const { accessToken } = useAppStore();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);

  const label = (en: string, hi: string) => (isHindi ? hi : en);

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ['ws-settings-dashboard'] });
    void qc.invalidateQueries({ queryKey: ['ws-settings-company'] });
    void qc.invalidateQueries({ queryKey: ['ws-settings-documents'] });
    void qc.invalidateQueries({ queryKey: ['ws-settings-banks'] });
    void qc.invalidateQueries({ queryKey: ['ws-settings-warehouses'] });
    void qc.invalidateQueries({ queryKey: ['ws-settings-service-areas'] });
    void qc.invalidateQueries({ queryKey: ['ws-settings-delivery'] });
    void qc.invalidateQueries({ queryKey: ['ws-settings-notifications'] });
    void qc.invalidateQueries({ queryKey: ['ws-settings-legal'] });
    void qc.invalidateQueries({ queryKey: ['ws-settings-support'] });
    void qc.invalidateQueries({ queryKey: ['ws-settings-security'] });
    void qc.invalidateQueries({ queryKey: ['ws-settings-preferences'] });
    void qc.invalidateQueries({ queryKey: ['ws-profile'] });
  };

  // ── Queries ──────────────────────────────────────────────────────────────────
  const dashQ = useQuery({
    queryKey: ['ws-settings-dashboard'],
    queryFn: async () => (await api.get('/wholesalers/settings')).data.data,
    enabled: mode === 'settings_dashboard',
  });

  const companyQ = useQuery({
    queryKey: ['ws-settings-company'],
    queryFn: async () => (await api.get('/wholesalers/settings/company-profile')).data.data,
    enabled: mode === 'settings_company',
  });

  const docsQ = useQuery({
    queryKey: ['ws-settings-documents'],
    queryFn: async () => (await api.get('/wholesalers/settings/documents')).data.data,
    enabled: mode === 'settings_documents',
  });

  const banksQ = useQuery({
    queryKey: ['ws-settings-banks'],
    queryFn: async () => (await api.get('/wholesalers/settings/bank-accounts')).data.data,
    enabled: mode === 'settings_bank',
  });

  const warehousesQ = useQuery({
    queryKey: ['ws-settings-warehouses'],
    queryFn: async () => (await api.get('/wholesalers/settings/warehouses')).data.data,
    enabled: mode === 'settings_warehouses',
  });

  const areasQ = useQuery({
    queryKey: ['ws-settings-service-areas'],
    queryFn: async () => (await api.get('/wholesalers/settings/service-areas')).data.data,
    enabled: mode === 'settings_pincodes',
  });

  const deliveryQ = useQuery({
    queryKey: ['ws-settings-delivery'],
    queryFn: async () => (await api.get('/wholesalers/settings/delivery')).data.data,
    enabled: mode === 'settings_delivery',
  });

  const notifQ = useQuery({
    queryKey: ['ws-settings-notifications'],
    queryFn: async () => (await api.get('/wholesalers/settings/notifications')).data.data,
    enabled: mode === 'settings_notifications',
  });

  const legalQ = useQuery({
    queryKey: ['ws-settings-legal'],
    queryFn: async () => (await api.get('/wholesalers/settings/legal-agreements')).data.data,
    enabled: mode === 'settings_legal',
  });

  const prefsQ = useQuery({
    queryKey: ['ws-settings-preferences'],
    queryFn: async () => (await api.get('/wholesalers/settings/preferences')).data.data,
    enabled: mode === 'settings_preferences',
  });

  // ── Local form state synced cleanly with fetched data ────────────────────────
  const [companyForm, setCompanyForm] = useState<Record<string, string>>({});
  useEffect(() => {
    const p = companyQ.data?.profile;
    if (p) {
      setCompanyForm({
        companyName: p.companyName || '',
        businessType: p.businessType || '',
        registrationType: p.registrationType || '',
        gstin: p.gstin || '',
        panNumber: p.panNumber || '',
        cinNumber: p.cinNumber || '',
        fssaiNumber: p.fssaiNumber || '',
        establishmentDate: p.establishmentDate ? String(p.establishmentDate).slice(0, 10) : '',
        businessDescription: p.businessDescription || '',
        website: p.website || '',
        email: p.email || '',
        alternateEmail: p.alternateEmail || '',
        alternateMobile: p.alternateMobile || '',
        ownerName: p.ownerName || '',
        address: p.address || '',
        city: p.city || '',
        state: p.state || '',
        pincode: p.pincode || '',
        profileImageUrl: p.profileImageUrl || '',
      });
    }
  }, [companyQ.data]);

  const [docForm, setDocForm] = useState({
    docType: 'gst',
    name: '',
    documentNumber: '',
    expiryDate: '',
  });
  const [docFile, setDocFile] = useState<File | null>(null);

  const [bankForm, setBankForm] = useState({
    holderName: '',
    bankName: '',
    accountNumber: '',
    ifscCode: '',
    branchName: '',
    accountType: 'current' as 'current' | 'savings' | 'od_cc',
    isPrimary: false,
  });
  const [editingBankId, setEditingBankId] = useState<string | null>(null);

  const [whEdits, setWhEdits] = useState<Record<string, Record<string, unknown>>>({});
  useEffect(() => {
    if (Array.isArray(warehousesQ.data)) {
      const next: Record<string, Record<string, unknown>> = {};
      for (const w of warehousesQ.data) {
        next[w._id] = {
          name: w.name || '',
          address: w.address || '',
          city: w.city || '',
          state: w.state || '',
          pincode: w.pincode || '',
          managerName: w.managerName || '',
          managerMobile: w.managerMobile || '',
          contactEmail: w.contactEmail || '',
          openHour: w.operatingHours?.open || '08:00',
          closeHour: w.operatingHours?.close || '20:00',
          dispatchCutoffTime: w.dispatchCutoffTime || '17:00',
          isPrimary: Boolean(w.isPrimary),
          isActive: w.isActive !== false,
        };
      }
      setWhEdits(next);
    }
  }, [warehousesQ.data]);

  const [pinForm, setPinForm] = useState({
    pincode: '',
    city: '',
    state: '',
    estimatedDeliveryHours: '24',
    minOrderInr: '2500',
    deliveryChargeInr: '0',
    warehouseId: '',
  });
  const [csvImportText, setCsvImportText] = useState('');

  const [deliveryForm, setDeliveryForm] = useState<{
    enabledMethods: Array<'wholesaler_delivery' | 'third_party_transport' | 'buyer_pickup'>;
    deliveryPartnersText: string;
    deliveryRadiusKm: string;
    deliveryWorkingDays: string[];
    minOrderInr: string;
    defaultDeliveryChargeInr: string;
    freeDeliveryAboveInr: string;
    dispatchCutoffHour: string;
    estimatedDaysDefault: string;
    requireProofOfDelivery: boolean;
    requireOtpConfirmation: boolean;
    allowPartialDelivery: boolean;
    deliveryAvailable: boolean;
  }>({
    enabledMethods: ['wholesaler_delivery'],
    deliveryPartnersText: 'Own Fleet',
    deliveryRadiusKm: '25',
    deliveryWorkingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    minOrderInr: '2500',
    defaultDeliveryChargeInr: '0',
    freeDeliveryAboveInr: '15000',
    dispatchCutoffHour: '17',
    estimatedDaysDefault: '2',
    requireProofOfDelivery: true,
    requireOtpConfirmation: false,
    allowPartialDelivery: true,
    deliveryAvailable: true,
  });

  useEffect(() => {
    const s = deliveryQ.data?.settings;
    const d = deliveryQ.data?.wholesalerDefaults;
    if (s) {
      setDeliveryForm({
        enabledMethods: s.enabledMethods?.length ? s.enabledMethods : ['wholesaler_delivery'],
        deliveryPartnersText: (s.deliveryPartners || ['Own Fleet']).join(', '),
        deliveryRadiusKm: String(s.deliveryRadiusKm ?? d?.deliveryRadiusKm ?? 25),
        deliveryWorkingDays: s.deliveryWorkingDays?.length ? s.deliveryWorkingDays : WEEKDAYS.slice(0, 6),
        minOrderInr: String(((s.minOrderPaise ?? d?.minOrderPaise ?? 0) / 100).toFixed(0)),
        defaultDeliveryChargeInr: String(((s.defaultDeliveryChargePaise ?? d?.deliveryChargePaise ?? 0) / 100).toFixed(0)),
        freeDeliveryAboveInr: String(((s.freeDeliveryAbovePaise ?? d?.freeDeliveryAbovePaise ?? 0) / 100).toFixed(0)),
        dispatchCutoffHour: String(s.dispatchCutoffHour ?? 17),
        estimatedDaysDefault: String(s.estimatedDaysDefault ?? 2),
        requireProofOfDelivery: Boolean(s.requireProofOfDelivery),
        requireOtpConfirmation: Boolean(s.requireOtpConfirmation),
        allowPartialDelivery: s.allowPartialDelivery !== false,
        deliveryAvailable: d?.deliveryAvailable !== false,
      });
    }
  }, [deliveryQ.data]);

  const [notifState, setNotifState] = useState<any>(null);
  useEffect(() => {
    if (notifQ.data) setNotifState(notifQ.data);
  }, [notifQ.data]);

  const [tplDeclMap, setTplDeclMap] = useState<Record<string, boolean>>({});

  const [prefForm, setPrefForm] = useState({
    language: 'en' as 'en' | 'hi',
    timezone: 'Asia/Kolkata',
    dateFormat: 'DD/MM/YYYY' as 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'MM/DD/YYYY',
    currencyDisplay: 'INR' as 'INR' | 'INR_LAKHS',
    defaultDashboardRange: 'this_month' as 'today' | '7d' | '30d' | 'this_month',
    compactTables: false,
    showDashboardCharts3D: true,
  });

  useEffect(() => {
    const p = prefsQ.data;
    if (p) {
      setPrefForm({
        language: p.language === 'hi' ? 'hi' : 'en',
        timezone: p.timezone || 'Asia/Kolkata',
        dateFormat: p.dateFormat || 'DD/MM/YYYY',
        currencyDisplay: p.currencyDisplay || 'INR',
        defaultDashboardRange: p.defaultDashboardRange || 'this_month',
        compactTables: Boolean(p.compactTables),
        showDashboardCharts3D: p.showDashboardCharts3D !== false,
      });
    }
  }, [prefsQ.data]);

  // ── Handlers ─────────────────────────────────────────────────────────────────
  const saveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api.patch('/wholesalers/settings/company-profile', {
        ...companyForm,
        establishmentDate: companyForm.establishmentDate || null,
      });
      notify(res.data.message || label('Company profile saved', 'कंपनी प्रोफ़ाइल सहेजी गई'));
      invalidateAll();
    } catch (err) {
      notify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const uploadAndAttachDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docFile) {
      notify(label('Select a JPG, PNG, WEBP, or PDF file first', 'कृपया पहले दस्तावेज़ फ़ाइल चुनें'));
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', docFile);
      const upRes = await api.post('/wholesalers/settings/documents/upload', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const uploaded = upRes.data.data;
      await api.post('/wholesalers/settings/documents', {
        docType: docForm.docType,
        name: docForm.name.trim() || docFile.name,
        fileKey: uploaded.fileKey,
        url: uploaded.url,
        storageType: uploaded.storageType || 'local_private',
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        documentNumber: docForm.documentNumber.trim() || undefined,
        expiryDate: docForm.expiryDate || undefined,
        submitNow: true,
      });
      setDocFile(null);
      setDocForm({ docType: 'gst', name: '', documentNumber: '', expiryDate: '' });
      notify(label('Document uploaded and submitted for verification', 'दस्तावेज़ अपलोड और सत्यापन के लिए सबमिट किया गया'));
      invalidateAll();
    } catch (err) {
      notify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const saveBankAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingBankId) {
        const payload: Record<string, unknown> = {
          holderName: bankForm.holderName,
          bankName: bankForm.bankName,
          ifscCode: bankForm.ifscCode,
          branchName: bankForm.branchName,
          accountType: bankForm.accountType,
        };
        if (bankForm.accountNumber.trim()) payload.accountNumber = bankForm.accountNumber.trim();
        const res = await api.patch(`/wholesalers/settings/bank-accounts/${editingBankId}`, payload);
        notify(res.data.message || label('Bank account updated', 'बैंक खाता अपडेट किया गया'));
      } else {
        const res = await api.post('/wholesalers/settings/bank-accounts', bankForm);
        notify(res.data.message || label('Bank account added', 'बैंक खाता जोड़ा गया'));
      }
      setEditingBankId(null);
      setBankForm({ holderName: '', bankName: '', accountNumber: '', ifscCode: '', branchName: '', accountType: 'current', isPrimary: false });
      invalidateAll();
    } catch (err) {
      notify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const saveWarehouse = async (whId: string) => {
    const ed = whEdits[whId];
    if (!ed) return;
    setBusy(true);
    try {
      await api.patch(`/wholesalers/settings/warehouses/${whId}`, {
        name: ed.name,
        address: ed.address,
        city: ed.city,
        state: ed.state,
        pincode: ed.pincode,
        managerName: ed.managerName,
        managerMobile: ed.managerMobile,
        contactEmail: ed.contactEmail,
        operatingHours: { open: String(ed.openHour || '08:00'), close: String(ed.closeHour || '20:00') },
        dispatchCutoffTime: ed.dispatchCutoffTime,
        isPrimary: Boolean(ed.isPrimary),
        isActive: Boolean(ed.isActive),
      });
      notify(label('Warehouse settings updated', 'गोदाम सेटिंग्स अपडेट की गईं'));
      invalidateAll();
    } catch (err) {
      notify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const addServicePincode = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/wholesalers/settings/service-areas', {
        pincode: pinForm.pincode.trim(),
        city: pinForm.city.trim() || undefined,
        state: pinForm.state.trim() || undefined,
        estimatedDeliveryHours: Number(pinForm.estimatedDeliveryHours) || 24,
        minOrderPaise: Math.round((Number(pinForm.minOrderInr) || 0) * 100),
        deliveryChargePaise: Math.round((Number(pinForm.deliveryChargeInr) || 0) * 100),
        warehouseId: pinForm.warehouseId || undefined,
        deliveryAvailable: true,
        isActive: true,
      });
      setPinForm({ ...pinForm, pincode: '' });
      notify(label('Service PIN code added and synced', 'सेवा पिन कोड जोड़ा और सिंक किया गया'));
      invalidateAll();
    } catch (err) {
      notify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const exportPincodesCsv = async () => {
    try {
      const resp = await fetch(`${API_BASE_URL}/wholesalers/settings/service-areas/export`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'wholesaler-service-pincodes.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(getApiError(err));
    }
  };

  const saveDeliveryConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.patch('/wholesalers/settings/delivery', {
        enabledMethods: deliveryForm.enabledMethods,
        deliveryPartners: deliveryForm.deliveryPartnersText.split(',').map((s) => s.trim()).filter(Boolean),
        deliveryRadiusKm: Number(deliveryForm.deliveryRadiusKm) || 25,
        deliveryWorkingDays: deliveryForm.deliveryWorkingDays,
        minOrderPaise: Math.round((Number(deliveryForm.minOrderInr) || 0) * 100),
        defaultDeliveryChargePaise: Math.round((Number(deliveryForm.defaultDeliveryChargeInr) || 0) * 100),
        freeDeliveryAbovePaise: Math.round((Number(deliveryForm.freeDeliveryAboveInr) || 0) * 100),
        dispatchCutoffHour: Number(deliveryForm.dispatchCutoffHour) || 17,
        estimatedDaysDefault: Number(deliveryForm.estimatedDaysDefault) || 2,
        requireProofOfDelivery: deliveryForm.requireProofOfDelivery,
        requireOtpConfirmation: deliveryForm.requireOtpConfirmation,
        allowPartialDelivery: deliveryForm.allowPartialDelivery,
        deliveryAvailable: deliveryForm.deliveryAvailable,
      });
      notify(label('Delivery configuration saved & synced', 'डिलीवरी कॉन्फ़िगरेशन सहेजा और सिंक किया गया'));
      invalidateAll();
    } catch (err) {
      notify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const saveNotifications = async () => {
    if (!notifState) return;
    setBusy(true);
    try {
      await api.patch('/wholesalers/settings/notifications', {
        channels: notifState.channels,
        frequencyLimitPerHour: Number(notifState.frequencyLimitPerHour) || 60,
        events: notifState.events,
      });
      notify(label('Notification preferences updated', 'सूचना प्राथमिकताएँ अपडेट की गईं'));
      invalidateAll();
    } catch (err) {
      notify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const savePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.patch('/wholesalers/settings/preferences', prefForm);
      if (prefForm.language === 'en' || prefForm.language === 'hi') {
        await changeLanguage(prefForm.language);
      }
      notify(label('Account preferences saved', 'खाता प्राथमिकताएँ सहेजी गईं'));
      invalidateAll();
    } catch (err) {
      notify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation bar */}
      <Card className="p-2.5 bg-white/95 border border-slate-200/80 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {SUB_TABS.map((t) => {
            const active = mode === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onNavigateTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  active
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                    : 'bg-slate-100/80 text-slate-700 hover:bg-blue-50 hover:text-blue-700'
                }`}
              >
                {t.icon}
                <span>{label(t.en, t.hi)}</span>
              </button>
            );
          })}
        </div>
      </Card>

      {/* 1. SETTINGS DASHBOARD */}
      {mode === 'settings_dashboard' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <Card className="p-4 bg-gradient-to-br from-blue-600 via-indigo-600 to-blue-800 text-white shadow-md">
              <div className="text-xs font-bold uppercase tracking-wider text-blue-100">
                {label('Profile Completeness', 'प्रोफ़ाइल पूर्णता')}
              </div>
              <div className="text-3xl font-black mt-1">{dashQ.data?.completenessPct ?? 0}%</div>
              <div className="text-xs text-blue-100 mt-1">
                {label('KYC Status:', 'KYC स्थिति:')} <span className="font-bold uppercase">{dashQ.data?.companySummary?.verificationStatus || 'pending'}</span>
              </div>
            </Card>
            <Card className="p-4 border border-slate-200">
              <div className="text-xs font-bold text-slate-500 uppercase">{label('Documents & Bank', 'दस्तावेज़ व बैंक')}</div>
              <div className="text-lg font-black text-slate-900 mt-1">
                {dashQ.data?.counts?.documentsVerified ?? 0}/{dashQ.data?.counts?.documentsTotal ?? 0} {label('Docs', 'दस्तावेज़')}
              </div>
              <div className="text-xs text-slate-600 mt-0.5">
                {dashQ.data?.counts?.bankAccountsVerified ?? 0}/{dashQ.data?.counts?.bankAccountsTotal ?? 0} {label('Verified Banks', 'सत्यापित बैंक')}
              </div>
            </Card>
            <Card className="p-4 border border-slate-200">
              <div className="text-xs font-bold text-slate-500 uppercase">{label('Coverage & Godowns', 'कवरेज व गोदाम')}</div>
              <div className="text-lg font-black text-slate-900 mt-1">
                {dashQ.data?.counts?.servicePincodesCount ?? 0} {label('PIN Codes', 'पिन कोड')}
              </div>
              <div className="text-xs text-slate-600 mt-0.5">
                {dashQ.data?.counts?.warehousesActive ?? 0}/{dashQ.data?.counts?.warehousesTotal ?? 0} {label('Active Warehouses', 'सक्रिय गोदाम')}
              </div>
            </Card>
            <Card className="p-4 border border-slate-200">
              <div className="text-xs font-bold text-slate-500 uppercase">{label('Security & Compliance', 'सुरक्षा व अनुपालन')}</div>
              <div className="flex items-center gap-2 mt-1">
                <Badge tone={dashQ.data?.securitySummary?.twoFactorEnabled ? 'green' : 'amber'}>
                  2FA {dashQ.data?.securitySummary?.twoFactorEnabled ? label('Enabled', 'सक्रिय') : label('Off', 'बंद')}
                </Badge>
                <span className="text-xs font-bold text-slate-700">
                  {dashQ.data?.counts?.activeSessions ?? 0} {label('Sessions', 'सत्र')}
                </span>
              </div>
              <div className="text-xs text-slate-600 mt-1">
                {dashQ.data?.counts?.pendingAgreements ?? 0} {label('Pending Agreements', 'लंबित समझौते')} • {dashQ.data?.counts?.openSupportTickets ?? 0} {label('Open Tickets', 'खुले टिकट')}
              </div>
            </Card>
          </div>

          <Card className="p-4 border border-slate-200">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-sm text-slate-900">{label('Quick Settings Shortcuts', 'त्वरित सेटिंग्स शॉर्टकट')}</h3>
              <Button variant="ghost" size="sm" onClick={() => dashQ.refetch()}>
                <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {label('Refresh', 'रीफ़्रेश')}
              </Button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
              {SUB_TABS.filter((s) => s.id !== 'settings_dashboard').map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onNavigateTab(s.id)}
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-blue-50 hover:border-blue-300 text-left transition-all"
                >
                  <div className="text-blue-600 mb-1">{s.icon}</div>
                  <div className="text-xs font-bold text-slate-900">{label(s.en, s.hi)}</div>
                </button>
              ))}
            </div>
          </Card>

          <Card className="p-4 border border-slate-200">
            <h3 className="font-bold text-sm text-slate-900 mb-3">{label('Recent Settings Audit Trail', 'हालिया सेटिंग्स ऑडिट लॉग')}</h3>
            {Array.isArray(dashQ.data?.recentAudit) && dashQ.data.recentAudit.length > 0 ? (
              <div className="divide-y divide-slate-100">
                {dashQ.data.recentAudit.map((a: any) => (
                  <div key={a._id} className="py-2 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <span className="font-bold text-slate-800">{a.summary}</span>
                      <div className="text-slate-500">{a.section} • {a.actorName}</div>
                    </div>
                    <span className="text-slate-500 whitespace-nowrap">{formatDateIST(a.createdAt)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-4 text-center">{label('No configuration changes logged yet.', 'अभी तक कोई सेटिंग परिवर्तन दर्ज नहीं हुआ है।')}</div>
            )}
          </Card>
        </div>
      )}

      {/* 2. COMPANY PROFILE */}
      {mode === 'settings_company' && (
        <Card className="p-5 border border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-base font-black text-slate-900">{label('Company Profile & Legal Identity', 'कंपनी प्रोफ़ाइल और कानूनी पहचान')}</h2>
              <p className="text-xs text-slate-600">
                {label(
                  'Modifying sensitive legal identifiers (Company Name, GSTIN, PAN, CIN) automatically triggers Admin KYC re-verification.',
                  'संवेदनशील कानूनी विवरण (कंपनी नाम, GSTIN, PAN, CIN) बदलने पर एडमिन पुनः सत्यापन आवश्यक होगा।'
                )}
              </p>
            </div>
            <Badge tone={companyQ.data?.profile?.verificationStatus === 'verified' ? 'green' : 'amber'}>
              {companyQ.data?.profile?.verificationStatus || 'pending'}
            </Badge>
          </div>

          <form onSubmit={saveCompany} className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            {[
              ['companyName', label('Company / Legal Name *', 'कंपनी नाम *')],
              ['businessType', label('Business Type', 'व्यवसाय प्रकार')],
              ['registrationType', label('Registration Type', 'पंजीकरण प्रकार')],
              ['gstin', 'GSTIN'],
              ['panNumber', label('PAN Number', 'पैन नंबर')],
              ['cinNumber', label('CIN Number', 'CIN नंबर')],
              ['fssaiNumber', label('FSSAI License No.', 'FSSAI लाइसेंस')],
              ['establishmentDate', label('Establishment Date', 'स्थापना तिथि'), 'date'],
              ['ownerName', label('Owner / Authorized Signatory', 'मालिक / अधिकृत हस्ताक्षरकर्ता')],
              ['email', label('Primary Email', 'प्राथमिक ईमेल'), 'email'],
              ['alternateEmail', label('Alternate Email', 'वैकल्पिक ईमेल'), 'email'],
              ['alternateMobile', label('Alternate Mobile', 'वैकल्पिक मोबाइल')],
              ['website', label('Website URL', 'वेबसाइट URL')],
              ['profileImageUrl', label('Company Logo URL', 'कंपनी लोगो URL')],
              ['address', label('Registered Address *', 'पंजीकृत पता *')],
              ['city', label('City *', 'शहर *')],
              ['state', label('State *', 'राज्य *')],
              ['pincode', label('PIN Code *', 'पिन कोड *')],
            ].map(([key, lbl, type]) => (
              <label key={key} className="block space-y-1">
                <span className="font-bold text-slate-700">{lbl}</span>
                <input
                  type={type || 'text'}
                  value={companyForm[key] ?? ''}
                  onChange={(e) => setCompanyForm((prev) => ({ ...prev, [key]: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:ring-2 focus:ring-blue-500/30"
                />
              </label>
            ))}
            <label className="block space-y-1 md:col-span-3">
              <span className="font-bold text-slate-700">{label('Business Description', 'व्यवसाय विवरण')}</span>
              <textarea
                rows={3}
                value={companyForm.businessDescription ?? ''}
                onChange={(e) => setCompanyForm((prev) => ({ ...prev, businessDescription: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:ring-2 focus:ring-blue-500/30"
              />
            </label>
            <div className="md:col-span-3 flex justify-end pt-2">
              <Button type="submit" disabled={busy}>
                <Save className="w-4 h-4 mr-1.5" /> {label('Save Company Profile', 'कंपनी प्रोफ़ाइल सहेजें')}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* 3. BUSINESS DOCUMENTS */}
      {mode === 'settings_documents' && (
        <div className="space-y-4">
          <Card className="p-5 border border-slate-200">
            <h2 className="text-base font-black text-slate-900 mb-3">{label('Upload / Renew KYC Document', 'KYC दस्तावेज़ अपलोड / नवीनीकरण')}</h2>
            <form onSubmit={uploadAndAttachDoc} className="grid grid-cols-1 md:grid-cols-5 gap-3 text-xs items-end">
              <label className="block space-y-1">
                <span className="font-bold text-slate-700">{label('Document Type', 'दस्तावेज़ प्रकार')}</span>
                <select
                  value={docForm.docType}
                  onChange={(e) => setDocForm((p) => ({ ...p, docType: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="gst">GST Certificate</option>
                  <option value="pan">Company PAN Card</option>
                  <option value="fssai">FSSAI License</option>
                  <option value="trade_license">Trade License</option>
                  <option value="incorporation">Incorporation Certificate</option>
                  <option value="address_proof">Address Proof</option>
                  <option value="bank_proof">Cancelled Cheque / Bank Proof</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-slate-700">{label('Document Label', 'दस्तावेज़ नाम')}</span>
                <input
                  value={docForm.name}
                  onChange={(e) => setDocForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="GST Cert 2026"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-slate-700">{label('Document No.', 'दस्तावेज़ संख्या')}</span>
                <input
                  value={docForm.documentNumber}
                  onChange={(e) => setDocForm((p) => ({ ...p, documentNumber: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-slate-700">{label('Select File (JPG/PNG/PDF)', 'फ़ाइल चुनें')}</span>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.pdf"
                  onChange={(e) => setDocFile(e.target.files?.[0] || null)}
                  className="w-full text-[11px]"
                />
              </label>
              <Button type="submit" disabled={busy}>
                <Upload className="w-4 h-4 mr-1.5" /> {label('Upload & Submit', 'अपलोड और सबमिट')}
              </Button>
            </form>
          </Card>

          <Card className="p-4 border border-slate-200">
            <h3 className="font-bold text-sm text-slate-900 mb-3">{label('Submitted Business Documents', 'सबमिट किए गए व्यावसायिक दस्तावेज़')}</h3>
            <div className="space-y-2">
              {(docsQ.data?.documents || []).map((doc: any) => {
                const isVerified = doc.verified || doc.status === 'verified';
                return (
                  <div key={doc.docId || doc.fileKey} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-bold text-slate-900">{doc.name} <span className="text-slate-500 font-normal">({doc.docType})</span></div>
                      <div className="text-slate-600">
                        {doc.documentNumber ? `#${doc.documentNumber} • ` : ''}v{doc.version || 1} • {formatDateIST(doc.uploadedAt)}
                      </div>
                      {doc.rejectionReason && <div className="text-rose-600 font-semibold mt-0.5">{doc.rejectionReason}</div>}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={isVerified ? 'green' : doc.status === 'rejected' ? 'red' : 'amber'}>
                        {doc.status || (isVerified ? 'verified' : 'submitted')}
                      </Badge>
                      {doc.previewUrl && (
                        <a
                          href={doc.previewUrl.startsWith('http') ? doc.previewUrl : `${API_BASE_URL.replace(/\/api$/, '')}${doc.previewUrl}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-slate-700 font-semibold"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> {label('View', 'देखें')}
                        </a>
                      )}
                      {!isVerified && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={async () => {
                            try {
                              await api.delete(`/wholesalers/settings/documents/${doc.docId || doc._id}`);
                              notify(label('Document removed', 'दस्तावेज़ हटाया गया'));
                              invalidateAll();
                            } catch (err) {
                              notify(getApiError(err));
                            }
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
              {(!docsQ.data?.documents || docsQ.data.documents.length === 0) && (
                <div className="text-xs text-slate-500 py-4 text-center">{label('No documents uploaded yet.', 'अभी तक कोई दस्तावेज़ अपलोड नहीं किया गया है।')}</div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* 4. BANK DETAILS */}
      {mode === 'settings_bank' && (
        <div className="space-y-4">
          <Card className="p-5 border border-slate-200">
            <h2 className="text-base font-black text-slate-900 mb-1">
              {editingBankId ? label('Edit Settlement Bank Account', 'सेटलमेंट बैंक खाता संपादित करें') : label('Add Settlement Bank Account', 'नया बैंक खाता जोड़ें')}
            </h2>
            <p className="text-xs text-slate-600 mb-3">
              {label(
                'Account numbers are AES-256 encrypted and masked. Editing an account resets verification status until Admin re-approves.',
                'खाता संख्या AES-256 एन्क्रिप्टेड और मास्क्ड रहती है। संपादन करने पर पुनः सत्यापन आवश्यक होगा।'
              )}
            </p>
            <form onSubmit={saveBankAccount} className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <input
                required
                placeholder={label('Account Holder Name *', 'खाताधारक का नाम *')}
                value={bankForm.holderName}
                onChange={(e) => setBankForm((p) => ({ ...p, holderName: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-300"
              />
              <input
                required
                placeholder={label('Bank Name *', 'बैंक का नाम *')}
                value={bankForm.bankName}
                onChange={(e) => setBankForm((p) => ({ ...p, bankName: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-300"
              />
              <input
                required={!editingBankId}
                placeholder={editingBankId ? label('New Account Number (optional)', 'नया खाता नंबर (वैकल्पिक)') : label('Bank Account Number *', 'बैंक खाता नंबर *')}
                value={bankForm.accountNumber}
                onChange={(e) => setBankForm((p) => ({ ...p, accountNumber: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-300"
              />
              <input
                required
                placeholder="IFSC Code * (e.g. HDFC0001234)"
                value={bankForm.ifscCode}
                onChange={(e) => setBankForm((p) => ({ ...p, ifscCode: e.target.value.toUpperCase() }))}
                className="px-3 py-2 rounded-lg border border-slate-300 uppercase"
              />
              <input
                required
                placeholder={label('Branch Name *', 'शाखा का नाम *')}
                value={bankForm.branchName}
                onChange={(e) => setBankForm((p) => ({ ...p, branchName: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-300"
              />
              <select
                value={bankForm.accountType}
                onChange={(e) => setBankForm((p) => ({ ...p, accountType: e.target.value as 'current' | 'savings' | 'od_cc' }))}
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white"
              >
                <option value="current">Current Account</option>
                <option value="savings">Savings Account</option>
                <option value="od_cc">OD / CC Account</option>
              </select>
              <div className="md:col-span-3 flex items-center justify-end gap-2">
                {editingBankId && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setEditingBankId(null);
                      setBankForm({ holderName: '', bankName: '', accountNumber: '', ifscCode: '', branchName: '', accountType: 'current', isPrimary: false });
                    }}
                  >
                    {label('Cancel', 'रद्द करें')}
                  </Button>
                )}
                <Button type="submit" disabled={busy}>
                  <Save className="w-4 h-4 mr-1.5" /> {editingBankId ? label('Update Bank Account', 'अपडेट करें') : label('Save Encrypted Bank', 'सुरक्षित सहेजें')}
                </Button>
              </div>
            </form>
          </Card>

          <Card className="p-4 border border-slate-200 space-y-2">
            <h3 className="font-bold text-sm text-slate-900">{label('Registered Bank Accounts', 'पंजीकृत बैंक खाते')}</h3>
            {(banksQ.data || []).map((b: any) => (
              <div key={b._id} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-bold text-slate-900">
                    {b.bankName} • <span className="font-mono">{b.accountNumberMasked}</span>
                    {b.isPrimary && <Badge tone="blue" className="ml-2">{label('Primary', 'प्राथमिक')}</Badge>}
                  </div>
                  <div className="text-slate-600">{b.holderName} • IFSC: {b.ifscCode} • {b.branchName}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={b.verificationStatus === 'verified' ? 'green' : b.verificationStatus === 'reverification_required' || b.verificationStatus === 'rejected' ? 'red' : 'amber'}>
                    {b.verificationStatus}
                  </Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEditingBankId(b._id);
                      setBankForm({
                        holderName: b.holderName,
                        bankName: b.bankName,
                        accountNumber: '',
                        ifscCode: b.ifscCode,
                        branchName: b.branchName,
                        accountType: b.accountType || 'current',
                        isPrimary: Boolean(b.isPrimary),
                      });
                    }}
                  >
                    {label('Edit', 'संपादित करें')}
                  </Button>
                  {!b.isPrimary && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={async () => {
                        try {
                          await api.post(`/wholesalers/settings/bank-accounts/${b._id}/set-primary`);
                          notify(label('Primary account updated', 'प्राथमिक खाता अपडेट किया गया'));
                          invalidateAll();
                        } catch (err) {
                          notify(getApiError(err));
                        }
                      }}
                    >
                      {label('Set Primary', 'प्राथमिक चुनें')}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* 5. WAREHOUSE SETTINGS */}
      {mode === 'settings_warehouses' && (
        <div className="space-y-3">
          {(warehousesQ.data || []).map((w: any) => {
            const ed = whEdits[w._id] || {};
            return (
              <Card key={w._id} className="p-4 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-black text-sm text-slate-900">{w.name} ({w.code})</div>
                    <div className="text-xs text-slate-500">{w.city}, {w.state} • {w.pincode}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    {w.isPrimary && <Badge tone="blue">{label('Primary', 'प्राथमिक')}</Badge>}
                    <Badge tone={w.isActive !== false ? 'green' : 'slate'}>{w.isActive !== false ? label('Active', 'सक्रिय') : label('Inactive', 'निष्क्रिय')}</Badge>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs">
                  <input value={String(ed.name ?? '')} onChange={(e) => setWhEdits((p) => ({ ...p, [w._id]: { ...p[w._id], name: e.target.value } }))} placeholder="Warehouse Name" className="px-3 py-2 rounded-lg border border-slate-300" />
                  <input value={String(ed.managerName ?? '')} onChange={(e) => setWhEdits((p) => ({ ...p, [w._id]: { ...p[w._id], managerName: e.target.value } }))} placeholder="Manager Name" className="px-3 py-2 rounded-lg border border-slate-300" />
                  <input value={String(ed.managerMobile ?? '')} onChange={(e) => setWhEdits((p) => ({ ...p, [w._id]: { ...p[w._id], managerMobile: e.target.value } }))} placeholder="Manager Phone" className="px-3 py-2 rounded-lg border border-slate-300" />
                  <input value={String(ed.dispatchCutoffTime ?? '17:00')} onChange={(e) => setWhEdits((p) => ({ ...p, [w._id]: { ...p[w._id], dispatchCutoffTime: e.target.value } }))} placeholder="Cutoff (17:00)" className="px-3 py-2 rounded-lg border border-slate-300" />
                  <input value={String(ed.address ?? '')} onChange={(e) => setWhEdits((p) => ({ ...p, [w._id]: { ...p[w._id], address: e.target.value } }))} placeholder="Address" className="px-3 py-2 rounded-lg border border-slate-300 md:col-span-2" />
                  <input value={String(ed.openHour ?? '08:00')} onChange={(e) => setWhEdits((p) => ({ ...p, [w._id]: { ...p[w._id], openHour: e.target.value } }))} placeholder="Open (08:00)" className="px-3 py-2 rounded-lg border border-slate-300" />
                  <input value={String(ed.closeHour ?? '20:00')} onChange={(e) => setWhEdits((p) => ({ ...p, [w._id]: { ...p[w._id], closeHour: e.target.value } }))} placeholder="Close (20:00)" className="px-3 py-2 rounded-lg border border-slate-300" />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-4">
                    <label className="inline-flex items-center gap-1.5 font-semibold">
                      <input type="checkbox" checked={Boolean(ed.isPrimary)} onChange={(e) => setWhEdits((p) => ({ ...p, [w._id]: { ...p[w._id], isPrimary: e.target.checked } }))} />
                      {label('Primary Dispatch Hub', 'प्राथमिक डिस्पैच हब')}
                    </label>
                    <label className="inline-flex items-center gap-1.5 font-semibold">
                      <input type="checkbox" checked={ed.isActive !== false} onChange={(e) => setWhEdits((p) => ({ ...p, [w._id]: { ...p[w._id], isActive: e.target.checked } }))} />
                      {label('Active', 'सक्रिय')}
                    </label>
                  </div>
                  <Button size="sm" disabled={busy} onClick={() => saveWarehouse(w._id)}>
                    <Save className="w-3.5 h-3.5 mr-1" /> {label('Save Warehouse', 'गोदाम सहेजें')}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* 6. SERVICE PIN CODES */}
      {mode === 'settings_pincodes' && (
        <div className="space-y-4">
          <Card className="p-4 border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-black text-slate-900">{label('Serviceable PIN Codes & Delivery SLAs', 'सेवा पिन कोड और डिलीवरी SLA')}</h2>
              <Button size="sm" variant="ghost" onClick={exportPincodesCsv}>
                <Download className="w-3.5 h-3.5 mr-1" /> {label('Export CSV', 'CSV निर्यात')}
              </Button>
            </div>
            <form onSubmit={addServicePincode} className="grid grid-cols-2 md:grid-cols-6 gap-2 text-xs">
              <input required placeholder="6-digit PIN *" value={pinForm.pincode} onChange={(e) => setPinForm((p) => ({ ...p, pincode: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <input placeholder={label('City', 'शहर')} value={pinForm.city} onChange={(e) => setPinForm((p) => ({ ...p, city: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <input placeholder={label('Est Hours', 'अनुमानित घंटे')} value={pinForm.estimatedDeliveryHours} onChange={(e) => setPinForm((p) => ({ ...p, estimatedDeliveryHours: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <input placeholder={label('Min Order ₹', 'न्यूनतम ऑर्डर ₹')} value={pinForm.minOrderInr} onChange={(e) => setPinForm((p) => ({ ...p, minOrderInr: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <input placeholder={label('Delivery Fee ₹', 'डिलीवरी शुल्क ₹')} value={pinForm.deliveryChargeInr} onChange={(e) => setPinForm((p) => ({ ...p, deliveryChargeInr: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <Button type="submit" disabled={busy}><Plus className="w-3.5 h-3.5 mr-1" /> {label('Add PIN', 'जोड़ें')}</Button>
            </form>
            <div className="flex flex-col md:flex-row gap-2 text-xs pt-2 border-t border-slate-100">
              <textarea
                rows={2}
                placeholder={label('Bulk CSV import: pincode,city,state,hours,minOrderInr,deliveryChargeInr', 'बल्क CSV आयात: 462001,Bhopal,MP,24,2500,0')}
                value={csvImportText}
                onChange={(e) => setCsvImportText(e.target.value)}
                className="flex-1 px-3 py-2 rounded-lg border border-slate-300"
              />
              <Button
                size="sm"
                disabled={busy || !csvImportText.trim()}
                onClick={async () => {
                  try {
                    const res = await api.post('/wholesalers/settings/service-areas/import', { csvText: csvImportText });
                    setCsvImportText('');
                    notify(res.data.message);
                    invalidateAll();
                  } catch (err) {
                    notify(getApiError(err));
                  }
                }}
              >
                <Upload className="w-3.5 h-3.5 mr-1" /> {label('Import CSV', 'CSV आयात')}
              </Button>
            </div>
          </Card>

          <Card className="p-4 border border-slate-200">
            <div className="space-y-2">
              {(areasQ.data?.areas || []).map((a: any) => (
                <div key={a.pincode} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-mono font-black text-slate-900 text-sm">{a.pincode}</span>
                    <span className="ml-2 font-semibold text-slate-700">{a.city}, {a.state}</span>
                    <span className="ml-3 text-slate-500">ETA {a.estimatedDeliveryHours || 24}h • Min ₹{((a.minOrderPaise || 0) / 100).toFixed(0)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={a.isActive !== false && a.deliveryAvailable !== false ? 'green' : 'red'}>
                      {a.isActive !== false && a.deliveryAvailable !== false ? label('Serviceable', 'सेवा उपलब्ध') : label('Disabled', 'बंद')}
                    </Badge>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={async () => {
                        try {
                          await api.patch(`/wholesalers/settings/service-areas/${a.pincode}`, {
                            isActive: !(a.isActive !== false),
                            deliveryAvailable: !(a.isActive !== false),
                          });
                          invalidateAll();
                        } catch (err) {
                          notify(getApiError(err));
                        }
                      }}
                    >
                      {a.isActive !== false ? label('Disable', 'बंद करें') : label('Enable', 'सक्रिय करें')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* 7. DELIVERY CONFIGURATION */}
      {mode === 'settings_delivery' && (
        <Card className="p-5 border border-slate-200">
          <h2 className="text-base font-black text-slate-900 mb-3">{label('B2B Delivery Configuration & SLA Rules', 'B2B डिलीवरी कॉन्फ़िगरेशन व नियम')}</h2>
          <form onSubmit={saveDeliveryConfig} className="space-y-4 text-xs">
            <div>
              <div className="font-bold text-slate-700 mb-1.5">{label('Enabled Delivery Modes', 'सक्रिय डिलीवरी माध्यम')}</div>
              <div className="flex flex-wrap gap-2">
                {DELIVERY_METHODS.map((m) => {
                  const checked = deliveryForm.enabledMethods.includes(m.id);
                  return (
                    <label key={m.id} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer ${checked ? 'bg-blue-50 border-blue-400 font-bold text-blue-800' : 'border-slate-300'}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setDeliveryForm((p) => ({
                            ...p,
                            enabledMethods: e.target.checked
                              ? [...p.enabledMethods, m.id]
                              : p.enabledMethods.filter((x) => x !== m.id),
                          }));
                        }}
                      />
                      {label(m.en, m.hi)}
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="font-bold text-slate-700">{label('Minimum Order Value (₹)', 'न्यूनतम ऑर्डर मूल्य (₹)')}</span>
                <input type="number" value={deliveryForm.minOrderInr} onChange={(e) => setDeliveryForm((p) => ({ ...p, minOrderInr: e.target.value }))} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-slate-700">{label('Standard Delivery Charge (₹)', 'मानक डिलीवरी शुल्क (₹)')}</span>
                <input type="number" value={deliveryForm.defaultDeliveryChargeInr} onChange={(e) => setDeliveryForm((p) => ({ ...p, defaultDeliveryChargeInr: e.target.value }))} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-slate-700">{label('Free Delivery Above (₹)', 'मुफ्त डिलीवरी सीमा (₹)')}</span>
                <input type="number" value={deliveryForm.freeDeliveryAboveInr} onChange={(e) => setDeliveryForm((p) => ({ ...p, freeDeliveryAboveInr: e.target.value }))} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-slate-700">{label('Delivery Radius (km)', 'डिलीवरी दायरा (किमी)')}</span>
                <input type="number" value={deliveryForm.deliveryRadiusKm} onChange={(e) => setDeliveryForm((p) => ({ ...p, deliveryRadiusKm: e.target.value }))} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-slate-700">{label('Dispatch Cutoff Hour (0-23)', 'डिस्पैच कटऑफ समय (0-23)')}</span>
                <input type="number" min={0} max={23} value={deliveryForm.dispatchCutoffHour} onChange={(e) => setDeliveryForm((p) => ({ ...p, dispatchCutoffHour: e.target.value }))} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-slate-700">{label('Delivery Partners', 'डिलीवरी पार्टनर्स')}</span>
                <input value={deliveryForm.deliveryPartnersText} onChange={(e) => setDeliveryForm((p) => ({ ...p, deliveryPartnersText: e.target.value }))} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
              </label>
            </div>

            <div className="flex flex-wrap gap-3">
              <label className="inline-flex items-center gap-1.5 font-semibold">
                <input type="checkbox" checked={deliveryForm.requireProofOfDelivery} onChange={(e) => setDeliveryForm((p) => ({ ...p, requireProofOfDelivery: e.target.checked }))} />
                {label('Require Proof of Delivery (POD)', 'POD अनिवार्य')}
              </label>
              <label className="inline-flex items-center gap-1.5 font-semibold">
                <input type="checkbox" checked={deliveryForm.requireOtpConfirmation} onChange={(e) => setDeliveryForm((p) => ({ ...p, requireOtpConfirmation: e.target.checked }))} />
                {label('Require Delivery OTP Confirmation', 'डिलीवरी OTP सत्यापन')}
              </label>
              <label className="inline-flex items-center gap-1.5 font-semibold">
                <input type="checkbox" checked={deliveryForm.allowPartialDelivery} onChange={(e) => setDeliveryForm((p) => ({ ...p, allowPartialDelivery: e.target.checked }))} />
                {label('Allow Partial Dispatch / Delivery', 'आंशिक डिलीवरी की अनुमति')}
              </label>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={busy}><Save className="w-4 h-4 mr-1.5" /> {label('Save Delivery Config', 'सहेजें')}</Button>
            </div>
          </form>
        </Card>
      )}

      {/* 8. NOTIFICATION SETTINGS */}
      {mode === 'settings_notifications' && notifState && (
        <Card className="p-5 border border-slate-200 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-black text-slate-900">{label('Notification Channels & Alert Rules', 'सूचना चैनल व अलर्ट नियम')}</h2>
            <Button size="sm" disabled={busy} onClick={saveNotifications}>
              <Save className="w-3.5 h-3.5 mr-1" /> {label('Save Preferences', 'सहेजें')}
            </Button>
          </div>
          <div className="flex flex-wrap gap-4 p-3 rounded-xl bg-slate-50 border border-slate-200">
            {(['inApp', 'email', 'sms', 'whatsapp'] as const).map((ch) => (
              <label key={ch} className="inline-flex items-center gap-2 font-bold text-slate-800 uppercase">
                <input
                  type="checkbox"
                  checked={Boolean(notifState.channels?.[ch])}
                  onChange={(e) => setNotifState((p: any) => ({ ...p, channels: { ...p.channels, [ch]: e.target.checked } }))}
                />
                {ch}
              </label>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {Object.entries(notifState.events || {}).map(([group, evts]: [string, any]) => (
              <div key={group} className="p-3 rounded-xl border border-slate-200 space-y-1.5">
                <div className="font-black uppercase text-slate-800">{group}</div>
                {Object.entries(evts || {}).map(([evtKey, enabled]: [string, any]) => (
                  <label key={evtKey} className="flex items-center justify-between py-0.5 cursor-pointer">
                    <span className="text-slate-700">{evtKey}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(enabled)}
                      onChange={(e) =>
                        setNotifState((p: any) => ({
                          ...p,
                          events: { ...p.events, [group]: { ...p.events[group], [evtKey]: e.target.checked } },
                        }))
                      }
                    />
                  </label>
                ))}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 9. LEGAL AGREEMENTS */}
      {mode === 'settings_legal' && (
        <div className="space-y-4">
          <AssignedAgreementsPanel onNotify={notify} />

          <Card className="p-4 border border-slate-200 space-y-3">
            <h3 className="font-bold text-sm text-slate-900">{label('Platform Policies & Wholesaler Agreements', 'प्लेटफ़ॉर्म नीतियाँ और थोक समझौते')}</h3>
            {(legalQ.data?.templates || []).map((tpl: any) => {
              const signed = (legalQ.data?.signed || []).find(
                (s: any) => String(s.templateId) === String(tpl._id) && s.templateVersion === tpl.version
              );
              return (
                <div key={tpl._id} className="p-3 rounded-xl border border-slate-200 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900">{tpl.title} (v{tpl.version})</div>
                      <div className="text-slate-600">{tpl.agreementType}</div>
                    </div>
                    {signed ? (
                      <Badge tone="green">
                        <CheckCircle2 className="w-3 h-3 mr-1 inline" />
                        {label('Accepted', 'स्वीकृत')} • {formatDateIST(signed.signedAt)}
                      </Badge>
                    ) : (
                      <Badge tone="amber">
                        <AlertCircle className="w-3 h-3 mr-1 inline" />
                        {label('Acceptance Required', 'स्वीकृति आवश्यक')}
                      </Badge>
                    )}
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 text-slate-700 max-h-28 overflow-y-auto whitespace-pre-wrap">
                    {tpl.body}
                  </div>
                  {!signed && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          checked={Boolean(tplDeclMap[tpl._id])}
                          onChange={(e) => setTplDeclMap((p) => ({ ...p, [tpl._id]: e.target.checked }))}
                        />
                        {label('I confirm I have read and accept this agreement version.', 'मैं पुष्टि करता हूँ कि मैंने यह समझौता पढ़कर स्वीकार किया है।')}
                      </label>
                      <Button
                        size="sm"
                        disabled={busy || !tplDeclMap[tpl._id]}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await api.post(`/wholesalers/settings/legal-agreements/${tpl._id}/accept`, { declarationChecked: true });
                            notify(label('Legal agreement accepted & recorded', 'कानूनी समझौता स्वीकृत और दर्ज किया गया'));
                            invalidateAll();
                          } catch (err) {
                            notify(getApiError(err));
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <ShieldCheck className="w-3.5 h-3.5 mr-1" /> {label('Accept & Record', 'स्वीकार करें')}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </Card>
        </div>
      )}

      {/* 10. SUPPORT TICKETS */}
      {mode === 'settings_support' && <PortalSupportDisputePanel portalRole="wholesaler" onNotify={notify} />}

      {/* 11. SECURITY SETTINGS */}
      {mode === 'settings_security' && <WholesalerSecurityModule notify={notify} />}

      {/* 12. ACCOUNT PREFERENCES */}
      {mode === 'settings_preferences' && (
        <Card className="p-5 border border-slate-200">
          <h2 className="text-base font-black text-slate-900 mb-3">{label('Account Display & Regional Preferences', 'खाता प्रदर्शन व क्षेत्रीय प्राथमिकताएँ')}</h2>
          <form onSubmit={savePreferences} className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <label className="block space-y-1">
              <span className="font-bold text-slate-700">{label('Portal Language', 'पोर्टल भाषा')}</span>
              <select
                value={prefForm.language}
                onChange={(e) => setPrefForm((p) => ({ ...p, language: e.target.value as 'en' | 'hi' }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
              >
                <option value="en">English</option>
                <option value="hi">हिन्दी (Hindi)</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-bold text-slate-700">{label('Timezone', 'समय क्षेत्र')}</span>
              <input value={prefForm.timezone} onChange={(e) => setPrefForm((p) => ({ ...p, timezone: e.target.value }))} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
            </label>
            <label className="block space-y-1">
              <span className="font-bold text-slate-700">{label('Date Format', 'तिथि प्रारूप')}</span>
              <select value={prefForm.dateFormat} onChange={(e) => setPrefForm((p) => ({ ...p, dateFormat: e.target.value as 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'MM/DD/YYYY' }))} className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white">
                <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                <option value="MM/DD/YYYY">MM/DD/YYYY</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-bold text-slate-700">{label('Currency Display', 'मुद्रा प्रदर्शन')}</span>
              <select value={prefForm.currencyDisplay} onChange={(e) => setPrefForm((p) => ({ ...p, currencyDisplay: e.target.value as 'INR' | 'INR_LAKHS' }))} className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white">
                <option value="INR">Standard INR (₹1,25,000)</option>
                <option value="INR_LAKHS">INR Lakhs / Cr</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-bold text-slate-700">{label('Default Dashboard Range', 'डिफ़ॉल्ट डैशबोर्ड अवधि')}</span>
              <select value={prefForm.defaultDashboardRange} onChange={(e) => setPrefForm((p) => ({ ...p, defaultDashboardRange: e.target.value as 'today' | '7d' | '30d' | 'this_month' }))} className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white">
                <option value="today">Today</option>
                <option value="7d">Last 7 Days</option>
                <option value="30d">Last 30 Days</option>
                <option value="this_month">This Month</option>
              </select>
            </label>
            <div className="flex flex-col justify-end gap-2">
              <label className="inline-flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={prefForm.compactTables} onChange={(e) => setPrefForm((p) => ({ ...p, compactTables: e.target.checked }))} />
                {label('Compact Data Tables', 'कॉम्पैक्ट डेटा तालिका')}
              </label>
              <label className="inline-flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={prefForm.showDashboardCharts3D} onChange={(e) => setPrefForm((p) => ({ ...p, showDashboardCharts3D: e.target.checked }))} />
                {label('3D Visual Chart Effects', '3D चार्ट प्रभाव दिखाएं')}
              </label>
            </div>
            <div className="md:col-span-3 flex justify-end pt-2">
              <Button type="submit" disabled={busy}><Save className="w-4 h-4 mr-1.5" /> {label('Save Account Preferences', 'प्राथमिकताएँ सहेजें')}</Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
