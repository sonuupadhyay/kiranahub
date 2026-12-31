import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarOff,
  Camera,
  CheckCircle2,
  Clock,
  Copy,
  Crosshair,
  ExternalLink,
  Eye,
  History,
  Image as ImageIcon,
  IndianRupee,
  Lock,
  MapPin,
  MapPinned,
  PauseCircle,
  Plus,
  Power,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShoppingBag,
  Star,
  Store,
  Trash2,
  Truck,
  Upload,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../../utils/format';

export type StoreSubTab =
  | 'store_overview'
  | 'store_profile'
  | 'store_branding'
  | 'store_address'
  | 'operating_hours'
  | 'store_holidays'
  | 'delivery_settings'
  | 'service_pincodes'
  | 'min_order_charges'
  | 'pickup_settings'
  | 'online_ordering'
  | 'store_preview';

interface DaySession {
  open: string;
  close: string;
  label?: string;
}

interface DaySchedule {
  day: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
  isOpen: boolean;
  sessions: DaySession[];
}

interface GalleryPhoto {
  url: string;
  fileKey?: string;
  caption?: string;
  isPrimary?: boolean;
  sortOrder?: number;
}

interface StoreHoliday {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  closureType: 'one_day' | 'multi_day' | 'festival' | 'temporary' | 'emergency' | 'special_hours';
  description?: string;
  specialOpen?: string;
  specialClose?: string;
  isRecurringAnnual?: boolean;
  isActive?: boolean;
}

interface ServicePinRow {
  pincode: string;
  locality: string;
  city: string;
  state: string;
  isActive: boolean;
  deliveryAvailable: boolean;
  estimatedDeliveryMins: number;
  minOrderPaise: number;
  deliveryChargePaise: number;
  freeDeliveryAbovePaise: number;
  masterB2cServiceable: boolean;
  adminZoneName: string | null;
}

const DAYS_META: Array<{ key: DaySchedule['day']; en: string; hi: string; shortEn: string }> = [
  { key: 'mon', en: 'Monday', hi: 'सोमवार', shortEn: 'Mon' },
  { key: 'tue', en: 'Tuesday', hi: 'मंगलवार', shortEn: 'Tue' },
  { key: 'wed', en: 'Wednesday', hi: 'बुधवार', shortEn: 'Wed' },
  { key: 'thu', en: 'Thursday', hi: 'गुरुवार', shortEn: 'Thu' },
  { key: 'fri', en: 'Friday', hi: 'शुक्रवार', shortEn: 'Fri' },
  { key: 'sat', en: 'Saturday', hi: 'शनिवार', shortEn: 'Sat' },
  { key: 'sun', en: 'Sunday', hi: 'रविवार', shortEn: 'Sun' },
];

const SHOP_TYPES = [
  'Kirana / General Store',
  'Supermarket & Mini Mart',
  'Fresh Fruits & Vegetables',
  'Dairy & Bakery',
  'Organic & Health Store',
  'Staples & Provision Store',
  'Beverages & Snacks',
];

const STORE_ACTION_SECTIONS: Array<{ id: StoreSubTab; en: string; hi: string }> = [
  { id: 'store_overview', en: 'Overview', hi: 'अवलोकन' },
  { id: 'store_profile', en: 'Profile', hi: 'प्रोफ़ाइल' },
  { id: 'store_branding', en: 'Branding', hi: 'ब्रांडिंग' },
  { id: 'store_address', en: 'Address', hi: 'पता' },
  { id: 'operating_hours', en: 'Hours', hi: 'समय' },
  { id: 'store_holidays', en: 'Holidays', hi: 'अवकाश' },
  { id: 'delivery_settings', en: 'Delivery', hi: 'डिलीवरी' },
  { id: 'service_pincodes', en: 'PIN Codes', hi: 'पिन कोड' },
  { id: 'min_order_charges', en: 'Charges', hi: 'शुल्क' },
  { id: 'pickup_settings', en: 'Pickup', hi: 'पिकअप' },
  { id: 'online_ordering', en: 'Ordering', hi: 'ऑर्डरिंग' },
  { id: 'store_preview', en: 'Preview', hi: 'पूर्वावलोकन' },
];

export function RetailerStoreModule({
  activeSection,
  onNavigateSection,
  isHindi,
  onNotifySuccess,
  onNotifyError,
}: {
  activeSection: StoreSubTab;
  onNavigateSection: (tab: StoreSubTab) => void;
  isHindi: boolean;
  onNotifySuccess: (msg: string) => void;
  onNotifyError: (msg: string) => void;
}) {
  const qc = useQueryClient();
  const [hasUnsaved, setHasUnsaved] = useState(false);

  const {
    data: overview,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['retailer-store-overview'],
    queryFn: async () => (await api.get('/retailer/store')).data.data,
    refetchInterval: 30_000,
  });

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsaved) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsaved]);

  const invalidateAllStore = async () => {
    setHasUnsaved(false);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['retailer-store-overview'] }),
      qc.invalidateQueries({ queryKey: ['retailer-store-pincodes'] }),
      qc.invalidateQueries({ queryKey: ['retailer-store-preview'] }),
      qc.invalidateQueries({ queryKey: ['shopkeeper-shop'] }),
      qc.invalidateQueries({ queryKey: ['shopkeeper-erp-context'] }),
      qc.invalidateQueries({ queryKey: ['stores-directory'] }),
      qc.invalidateQueries({ queryKey: ['shops'] }),
    ]);
  };

  if (isLoading || !overview?.store) {
    return (
      <Card className="p-10 text-center text-sm text-slate-500">
        {isHindi ? 'स्टोर प्रबंधन डेटा लोड हो रहा है...' : 'Loading Store Management console from database...'}
      </Card>
    );
  }

  const store = overview.store;
  const liveStatus = overview.liveStatus || {};
  const adminLimits = overview.adminLimits || { adminMaxRadiusKm: 25, zones: [] };
  const canManage = overview.canManageStore !== false;
  const activityHistory = Array.isArray(overview.activityHistory) ? overview.activityHistory : [];

  const switchSectionSafe = (next: StoreSubTab) => {
    if (next === activeSection) return;
    if (hasUnsaved) {
      const okProceed = window.confirm(
        isHindi
          ? 'आपके पास सहेजे न गए परिवर्तन हैं। क्या आप बिना सहेजे आगे बढ़ना चाहते हैं?'
          : 'You have unsaved changes in this section. Switch sections without saving?'
      );
      if (!okProceed) return;
      setHasUnsaved(false);
    }
    onNavigateSection(next);
  };

  return (
    <div className="space-y-4">
      <Card className="p-3 border-blue-200/80 bg-gradient-to-r from-blue-600/5 via-sky-50/60 to-white">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-sky-500 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Store className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-black text-slate-900 truncate">{store.displayName || store.name}</h2>
                <Badge tone={liveStatus.canOrder ? 'green' : liveStatus.adminRestricted ? 'red' : 'amber'}>
                  {liveStatus.canOrder
                    ? isHindi
                      ? 'ऑनलाइन ऑर्डर चालू'
                      : 'Accepting Orders'
                    : liveStatus.unavailableReason || (isHindi ? 'बंद / रुका हुआ' : 'Paused / Closed')}
                </Badge>
                {hasUnsaved && (
                  <Badge tone="amber">{isHindi ? 'असहेजे परिवर्तन' : 'Unsaved Changes'}</Badge>
                )}
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                {store.retailerCode} • PIN {store.pincode} ({store.city}) • {liveStatus.activeProductsCount || 0}{' '}
                {isHindi ? 'सक्रिय उत्पाद' : 'active SKUs'}
                {Number(liveStatus.pendingApprovalProductsCount || 0) > 0
                  ? ` • ${liveStatus.pendingApprovalProductsCount} ${isHindi ? 'स्वीकृति लंबित' : 'pending approval'}`
                  : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => void refetch()}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" />
              {isHindi ? 'ताज़ा करें' : 'Refresh'}
            </Button>
            <Button size="sm" onClick={() => switchSectionSafe('store_preview')}>
              <Eye className="w-3.5 h-3.5 mr-1" />
              {isHindi ? 'स्टोर प्रीव्यू' : 'Store Preview'}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-2.5">
          {STORE_ACTION_SECTIONS.map((sec) => {
            const active = sec.id === activeSection;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => switchSectionSafe(sec.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all ${
                  active
                    ? 'bg-gradient-to-r from-blue-600 to-sky-600 text-white shadow-sm'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-sky-50 hover:text-blue-700'
                }`}
              >
                {isHindi ? sec.hi : sec.en}
              </button>
            );
          })}
        </div>
      </Card>

      {!canManage && (
        <div className="px-4 py-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs flex items-center gap-2 font-semibold">
          <Lock className="w-4 h-4 shrink-0" />
          <span>
            {isHindi
              ? 'आप केवल स्टोर सेटिंग्स देख सकते हैं। बदलाव करने के लिए स्टोर मालिक या "store.manage" अनुमति आवश्यक है।'
              : 'Read-only access: your staff role does not have store.manage permission to modify store configuration.'}
          </span>
        </div>
      )}

      {activeSection === 'store_overview' && (
        <StoreOverviewSection
          store={store}
          liveStatus={liveStatus}
          activityHistory={activityHistory}
          isHindi={isHindi}
          onNavigate={switchSectionSafe}
        />
      )}

      {activeSection === 'store_profile' && (
        <StoreProfileSection
          store={store}
          canManage={canManage}
          isHindi={isHindi}
          onDirtyChange={setHasUnsaved}
          onSaved={async () => {
            await invalidateAllStore();
            onNotifySuccess(isHindi ? 'स्टोर प्रोफ़ाइल सहेजी गई!' : 'Store profile saved to database!');
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'store_branding' && (
        <StoreBrandingSection
          store={store}
          canManage={canManage}
          isHindi={isHindi}
          onDirtyChange={setHasUnsaved}
          onSaved={async () => {
            await invalidateAllStore();
            onNotifySuccess(isHindi ? 'स्टोर ब्रांडिंग और फ़ोटो अपडेट की गईं!' : 'Store branding and gallery photos updated!');
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'store_address' && (
        <StoreAddressSection
          store={store}
          canManage={canManage}
          isHindi={isHindi}
          onDirtyChange={setHasUnsaved}
          onSaved={async (warnMsg) => {
            await invalidateAllStore();
            onNotifySuccess(warnMsg || (isHindi ? 'स्टोर पता व लोकेशन सहेजा गया!' : 'Store address & location saved!'));
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'operating_hours' && (
        <OperatingHoursSection
          store={store}
          liveStatus={liveStatus}
          canManage={canManage}
          isHindi={isHindi}
          onDirtyChange={setHasUnsaved}
          onSaved={async () => {
            await invalidateAllStore();
            onNotifySuccess(isHindi ? 'साप्ताहिक कार्य समय सहेजा गया!' : 'Weekly operating schedule saved!');
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'store_holidays' && (
        <HolidayManagementSection
          holidays={store.holidays || []}
          canManage={canManage}
          isHindi={isHindi}
          onSaved={async (msg) => {
            await invalidateAllStore();
            onNotifySuccess(msg);
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'delivery_settings' && (
        <DeliverySettingsSection
          store={store}
          adminLimits={adminLimits}
          canManage={canManage}
          isHindi={isHindi}
          onDirtyChange={setHasUnsaved}
          onSaved={async () => {
            await invalidateAllStore();
            onNotifySuccess(isHindi ? 'डिलीवरी सेटिंग्स सहेजी गईं!' : 'Delivery radius & service settings saved!');
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'service_pincodes' && (
        <ServiceablePincodesSection
          primaryPincode={store.pincode}
          canManage={canManage}
          isHindi={isHindi}
          onSaved={async (msg) => {
            await invalidateAllStore();
            onNotifySuccess(msg);
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'min_order_charges' && (
        <MinOrderChargesSection
          store={store}
          canManage={canManage}
          isHindi={isHindi}
          onDirtyChange={setHasUnsaved}
          onSaved={async () => {
            await invalidateAllStore();
            onNotifySuccess(isHindi ? 'न्यूनतम ऑर्डर व डिलीवरी शुल्क सहेजे गए!' : 'Minimum order & delivery charges saved!');
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'pickup_settings' && (
        <PickupSettingsSection
          store={store}
          canManage={canManage}
          isHindi={isHindi}
          onDirtyChange={setHasUnsaved}
          onSaved={async () => {
            await invalidateAllStore();
            onNotifySuccess(isHindi ? 'स्टोर पिकअप सेटिंग्स सहेजी गईं!' : 'Store pickup settings saved!');
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'online_ordering' && (
        <OnlineOrderingSection
          store={store}
          liveStatus={liveStatus}
          canManage={canManage}
          isHindi={isHindi}
          onSaved={async (msg) => {
            await invalidateAllStore();
            onNotifySuccess(msg);
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'store_preview' && (
        <StorePreviewSection
          defaultPincode={store.pincode}
          hasUnsaved={hasUnsaved}
          isHindi={isHindi}
          onBackToEdit={() => switchSectionSafe('store_profile')}
        />
      )}
    </div>
  );
}

/* 1. Store Overview */
function StoreOverviewSection({
  store,
  liveStatus,
  activityHistory,
  isHindi,
  onNavigate,
}: {
  store: Record<string, any>;
  liveStatus: Record<string, any>;
  activityHistory: Array<Record<string, any>>;
  isHindi: boolean;
  onNavigate: (tab: StoreSubTab) => void;
}) {
  const quickCards: Array<{ title: string; value: string; sub: string; tab: StoreSubTab; tone?: 'green' | 'amber' | 'red' | 'blue' }> = [
    {
      title: isHindi ? 'ऑनलाइन स्थिति' : 'Online Status',
      value: liveStatus.openNow ? (isHindi ? 'खुला है' : 'Open Now') : isHindi ? 'बंद है' : 'Closed',
      sub: liveStatus.closesAt
        ? `${isHindi ? 'बंद होने का समय' : 'Closes at'} ${liveStatus.closesAt}`
        : liveStatus.nextOpeningTime || (isHindi ? 'शेड्यूल जांचें' : 'Check schedule'),
      tab: 'operating_hours',
      tone: liveStatus.openNow ? 'green' : 'amber',
    },
    {
      title: isHindi ? 'डिलीवरी दायरा और समय' : 'Delivery Coverage',
      value: store.deliveryAvailable !== false ? `${store.deliveryRadiusKm ?? 6} ${store.deliveryUnit || 'km'} • ${store.estimatedDeliveryMins ?? 25}m` : isHindi ? 'बंद' : 'Disabled',
      sub: `${(store.serviceablePincodes || []).length} ${isHindi ? 'पिन कोड सक्रिय' : 'PIN codes active'}`,
      tab: 'service_pincodes',
      tone: 'blue',
    },
    {
      title: isHindi ? 'ऑर्डर सीमा व शुल्क' : 'Order & Charges',
      value: `${isHindi ? 'न्यूनतम' : 'Min'} ${formatINR(store.minOrderPaise || 0)}`,
      sub: `${isHindi ? 'शुल्क' : 'Fee'} ${formatINR(store.deliveryFeePaise || 0)} • ${isHindi ? 'निःशुल्क ≥' : 'Free ≥'} ${formatINR(store.freeDeliveryAbovePaise || 0)}`,
      tab: 'min_order_charges',
      tone: 'blue',
    },
    {
      title: isHindi ? 'स्टोर पिकअप' : 'Store Pickup',
      value: store.pickupSettings?.enabled !== false && store.pickupAvailable !== false ? (isHindi ? 'सक्षम' : 'Enabled') : isHindi ? 'अक्षम' : 'Disabled',
      sub: `${isHindi ? 'तैयारी समय' : 'Prep'} ${store.pickupSettings?.prepTimeMins ?? 15} mins`,
      tab: 'pickup_settings',
      tone: store.pickupAvailable !== false ? 'green' : 'amber',
    },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {quickCards.map((c) => (
          <Card
            key={c.tab}
            onClick={() => onNavigate(c.tab)}
            className="p-4 cursor-pointer hover:border-blue-400 transition-all space-y-1.5"
          >
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
              <span>{c.title}</span>
              <span className="text-blue-600">{isHindi ? 'बदलें →' : 'Edit →'}</span>
            </div>
            <div className="text-lg font-black text-slate-900">{c.value}</div>
            <div className="text-xs text-slate-500">{c.sub}</div>
          </Card>
        ))}
      </div>

      {liveStatus.activeHoliday && (
        <Card className="p-4 border-amber-300 bg-amber-50 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-bold text-amber-950">
            <CalendarOff className="w-4 h-4 text-amber-600" />
            <span>
              {isHindi ? 'आज सक्रिय अवकाश:' : 'Active Holiday Today:'} {liveStatus.activeHoliday.name} (
              {liveStatus.activeHoliday.closureType})
            </span>
          </div>
          <Button size="sm" variant="outline" onClick={() => onNavigate('store_holidays')}>
            {isHindi ? 'अवकाश प्रबंधन' : 'Manage Holidays'}
          </Button>
        </Card>
      )}

      <div className="grid lg:grid-cols-2 gap-4">
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'ग्राहक-दृश्य स्टोर सारांश' : 'Customer-Visible Store Summary'}
            </h3>
            <Badge tone={store.approvalStatus === 'approved' ? 'green' : 'amber'}>{store.approvalStatus}</Badge>
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-2.5 rounded-xl bg-slate-50">
              <div className="text-slate-500">{isHindi ? 'स्टोर नाम' : 'Store Name'}</div>
              <div className="font-bold text-slate-900 mt-0.5">{store.displayName || store.name}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50">
              <div className="text-slate-500">{isHindi ? 'स्टोर श्रेणी' : 'Store Category'}</div>
              <div className="font-bold text-slate-900 mt-0.5">{store.shopType}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 col-span-2">
              <div className="text-slate-500">{isHindi ? 'पूरा पता' : 'Store Address'}</div>
              <div className="font-bold text-slate-900 mt-0.5">
                {store.address}, {store.city}, {store.state} - {store.pincode}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50">
              <div className="text-slate-500">{isHindi ? 'सत्यापन स्थिति' : 'Verification & Discovery'}</div>
              <div className="font-bold text-slate-900 mt-0.5">
                {store.verificationStatus} • {store.discoveryVisible !== false ? (isHindi ? 'दृश्यमान' : 'Listed') : isHindi ? 'छिपा हुआ' : 'Hidden'}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50">
              <div className="text-slate-500">{isHindi ? 'ऑनलाइन ऑर्डर' : 'Online Ordering'}</div>
              <div className="font-bold text-slate-900 mt-0.5">
                {store.acceptingOrders !== false ? (isHindi ? 'सक्रिय' : 'Active') : isHindi ? 'अस्थायी बंद' : 'Paused'}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" onClick={() => onNavigate('store_profile')}>
              {isHindi ? 'प्रोफ़ाइल संपादित करें' : 'Edit Store Profile'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => onNavigate('online_ordering')}>
              {isHindi ? 'ऑर्डर नियंत्रण' : 'Online Ordering Controls'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => onNavigate('store_preview')}>
              {isHindi ? 'लाइव प्रीव्यू' : 'Live Customer Preview'}
            </Button>
          </div>
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <History className="w-4 h-4 text-blue-600" />
              {isHindi ? 'हालिया स्टोर परिवर्तन लॉग' : 'Recent Store Configuration Audit'}
            </h3>
          </div>
          {!activityHistory.length ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              {isHindi ? 'अभी तक कोई स्टोर परिवर्तन लॉग नहीं है।' : 'No recent store configuration changes logged yet.'}
            </p>
          ) : (
            <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1 text-xs">
              {activityHistory.slice(0, 12).map((log, i) => (
                <div key={log._id || i} className="p-2.5 rounded-xl border border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{String(log.action).replace(/_/g, ' ')}</div>
                    <div className="text-[11px] text-slate-500">
                      {log.actorName || 'Retailer'} • {log.actorRole}
                    </div>
                  </div>
                  <div className="text-[10px] text-slate-400 shrink-0">{formatDateIST(log.createdAt)}</div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

/* 2. Store Profile */
function StoreProfileSection({
  store,
  canManage,
  isHindi,
  onDirtyChange,
  onSaved,
  onError,
}: {
  store: Record<string, any>;
  canManage: boolean;
  isHindi: boolean;
  onDirtyChange: (d: boolean) => void;
  onSaved: () => Promise<void>;
  onError: (m: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: store.name || '',
    displayName: store.displayName || store.name || '',
    shopType: store.shopType || 'Kirana / General Store',
    description: store.description || '',
    ownerDisplayName: store.ownerDisplayName || '',
    mobile: store.mobile || '',
    ownerEmail: store.ownerEmail || '',
    showPublicContact: Boolean(store.showPublicContact),
  });

  useEffect(() => {
    setForm({
      name: store.name || '',
      displayName: store.displayName || store.name || '',
      shopType: store.shopType || 'Kirana / General Store',
      description: store.description || '',
      ownerDisplayName: store.ownerDisplayName || '',
      mobile: store.mobile || '',
      ownerEmail: store.ownerEmail || '',
      showPublicContact: Boolean(store.showPublicContact),
    });
    onDirtyChange(false);
  }, [store._id, store.updatedAt]);

  const update = (patch: Partial<typeof form>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    onDirtyChange(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[6-9]\d{9}$/.test(form.mobile.trim())) {
      onError(isHindi ? 'वैध 10-अंकीय भारतीय मोबाइल नंबर दर्ज करें' : 'Enter a valid 10-digit Indian mobile number');
      return;
    }
    setSaving(true);
    try {
      await api.put('/retailer/store/profile', {
        name: form.name.trim(),
        displayName: (form.displayName || form.name).trim(),
        shopType: form.shopType.trim(),
        description: form.description.trim(),
        ownerDisplayName: form.ownerDisplayName.trim() || undefined,
        mobile: form.mobile.trim(),
        ownerEmail: form.ownerEmail.trim() || '',
        showPublicContact: form.showPublicContact,
      });
      await onSaved();
    } catch (err) {
      onError(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid lg:grid-cols-3 gap-4">
      <Card className="p-5 lg:col-span-2">
        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'स्टोर प्रोफ़ाइल विवरण' : 'Store Profile Details'}
            </h3>
            <Button type="submit" disabled={!canManage || saving}>
              <Save className="w-3.5 h-3.5 mr-1" />
              {saving ? (isHindi ? 'सहेजा जा रहा है...' : 'Saving...') : isHindi ? 'प्रोफ़ाइल सहेजें' : 'Save Profile'}
            </Button>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'स्टोर का नाम *' : 'Legal / Store Name *'}</label>
              <input
                required
                disabled={!canManage}
                value={form.name}
                onChange={(e) => update({ name: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'ग्राहक डिस्प्ले नाम' : 'Public Display Name'}</label>
              <input
                disabled={!canManage}
                value={form.displayName}
                onChange={(e) => update({ displayName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'व्यवसाय श्रेणी' : 'Store Category / Type'}</label>
              <select
                disabled={!canManage}
                value={form.shopType}
                onChange={(e) => update({ shopType: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
              >
                {SHOP_TYPES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'मालिक / प्रबंधक नाम' : 'Owner / Manager Display Name'}</label>
              <input
                disabled={!canManage}
                value={form.ownerDisplayName}
                onChange={(e) => update({ ownerDisplayName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'स्टोर संपर्क मोबाइल *' : 'Support / Contact Mobile *'}</label>
              <input
                required
                disabled={!canManage}
                maxLength={10}
                value={form.mobile}
                onChange={(e) => update({ mobile: e.target.value.replace(/\D/g, '') })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'स्टोर ईमेल' : 'Store Contact Email'}</label>
              <input
                type="email"
                disabled={!canManage}
                value={form.ownerEmail}
                onChange={(e) => update({ ownerEmail: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
              />
            </div>
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'स्टोर विवरण' : 'Store Description'}</label>
            <textarea
              rows={3}
              disabled={!canManage}
              value={form.description}
              onChange={(e) => update({ description: e.target.value })}
              placeholder={isHindi ? 'ग्राहकों के लिए अपने स्टोर की विशेषताएँ लिखें...' : 'Describe your grocery store, freshness standards, specialties...'}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
            />
          </div>

          <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canManage}
              checked={form.showPublicContact}
              onChange={(e) => update({ showPublicContact: e.target.checked })}
            />
            <span>{isHindi ? 'ग्राहक स्टोरफ्रंट पर संपर्क नंबर प्रदर्शित करें' : 'Display contact phone number on public storefront'}</span>
          </label>
        </form>
      </Card>

      <Card className="p-5 space-y-3 bg-slate-50/70">
        <div className="flex items-center gap-2 text-slate-900 font-black text-sm">
          <Lock className="w-4 h-4 text-slate-500" />
          <span>{isHindi ? 'पंजीकृत एवं लॉक की गई जानकारी' : 'Verified Platform Identity (Read-Only)'}</span>
        </div>
        <div className="space-y-2.5 text-xs">
          <div className="p-2.5 rounded-xl bg-white border border-slate-200">
            <div className="text-slate-500">{isHindi ? 'रिटेलर कोड' : 'Retailer Code / ID'}</div>
            <div className="font-black text-slate-900">{store.retailerCode}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between">
            <span className="text-slate-500">{isHindi ? 'स्वीकृति स्थिति' : 'Approval Status'}</span>
            <Badge tone={store.approvalStatus === 'approved' ? 'green' : 'amber'}>{store.approvalStatus}</Badge>
          </div>
          <div className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between">
            <span className="text-slate-500">{isHindi ? 'KYC सत्यापन' : 'KYC Verification'}</span>
            <Badge tone={store.verificationStatus === 'verified' ? 'green' : 'amber'}>{store.verificationStatus}</Badge>
          </div>
          <div className="p-2.5 rounded-xl bg-white border border-slate-200">
            <div className="text-slate-500">{isHindi ? 'पंजीकरण तिथि' : 'Registered On'}</div>
            <div className="font-bold text-slate-900">{formatDateIST(store.createdAt)}</div>
          </div>
        </div>
      </Card>
    </div>
  );
}

/* 3. Store Branding */
function StoreBrandingSection({
  store,
  canManage,
  isHindi,
  onDirtyChange,
  onSaved,
  onError,
}: {
  store: Record<string, any>;
  canManage: boolean;
  isHindi: boolean;
  onDirtyChange: (d: boolean) => void;
  onSaved: () => Promise<void>;
  onError: (m: string) => void;
}) {
  const [logoUrl, setLogoUrl] = useState(store.shopPhotoUrl || '');
  const [bannerUrl, setBannerUrl] = useState(store.bannerImage || '');
  const [gallery, setGallery] = useState<GalleryPhoto[]>(Array.isArray(store.galleryPhotos) ? store.galleryPhotos : []);
  const [uploading, setUploading] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLogoUrl(store.shopPhotoUrl || '');
    setBannerUrl(store.bannerImage || '');
    setGallery(Array.isArray(store.galleryPhotos) ? store.galleryPhotos : []);
    onDirtyChange(false);
  }, [store._id, store.updatedAt]);

  const uploadMediaFile = async (file: File): Promise<{ url: string; fileKey: string } | null> => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      onError(isHindi ? 'केवल JPG, PNG या WEBP छवि समर्थित है' : 'Only JPG, PNG, or WEBP images are allowed');
      return null;
    }
    if (file.size > 5 * 1024 * 1024) {
      onError(isHindi ? 'फ़ाइल का आकार 5MB से कम होना चाहिए' : 'File size must be under 5MB');
      return null;
    }
    const fd = new FormData();
    fd.append('file', file);
    const res = await api.post('/retailer/store/media', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data?.data || null;
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.put('/retailer/store/branding', {
        shopPhotoUrl: logoUrl,
        bannerImage: bannerUrl,
        galleryPhotos: gallery.map((g, idx) => ({
          url: g.url,
          fileKey: g.fileKey || undefined,
          caption: g.caption || undefined,
          isPrimary: Boolean(g.isPrimary),
          sortOrder: idx,
        })),
      });
      await onSaved();
    } catch (err) {
      onError(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const moveGallery = (index: number, dir: -1 | 1) => {
    const nextIdx = index + dir;
    if (nextIdx < 0 || nextIdx >= gallery.length) return;
    const copy = [...gallery];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, item);
    setGallery(copy);
    onDirtyChange(true);
  };

  return (
    <div className="space-y-4">
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'स्टोर लोगो, बैनर और गैलरी प्रबंधन' : 'Store Logo, Banner & Gallery Photos'}
            </h3>
            <p className="text-xs text-slate-500">
              {isHindi ? 'JPG/PNG/WEBP (अधिकतम 5MB) अपलोड करें।' : 'Upload JPG, PNG, or WEBP up to 5MB. Primary cover photo appears on customer storefront.'}
            </p>
          </div>
          <Button disabled={!canManage || saving} onClick={() => void handleSave()}>
            <Save className="w-3.5 h-3.5 mr-1" />
            {saving ? (isHindi ? 'सहेजा जा रहा है...' : 'Saving...') : isHindi ? 'ब्रांडिंग सहेजें' : 'Save Branding'}
          </Button>
        </div>

        <div className="grid md:grid-cols-2 gap-4 text-xs">
          <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-800">{isHindi ? 'स्टोर लोगो' : 'Store Logo'}</span>
              {logoUrl && canManage && (
                <button
                  type="button"
                  onClick={() => {
                    setLogoUrl('');
                    onDirtyChange(true);
                  }}
                  className="text-rose-600 font-bold hover:underline"
                >
                  {isHindi ? 'हटाएँ' : 'Remove'}
                </button>
              )}
            </div>
            <div className="flex items-center gap-3">
              {logoUrl ? (
                <img src={logoUrl} alt="Store Logo" className="w-20 h-20 rounded-2xl object-cover border border-slate-200" />
              ) : (
                <div className="w-20 h-20 rounded-2xl bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center text-slate-400">
                  <ImageIcon className="w-6 h-6" />
                </div>
              )}
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-blue-200 bg-blue-50 text-blue-700 font-bold cursor-pointer hover:bg-blue-100">
                <Upload className="w-3.5 h-3.5" />
                <span>{uploading === 'logo' ? (isHindi ? 'अपलोड हो रहा है...' : 'Uploading...') : isHindi ? 'लोगो अपलोड/बदलें' : 'Upload / Replace Logo'}</span>
                <input
                  type="file"
                  disabled={!canManage}
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setUploading('logo');
                    try {
                      const res = await uploadMediaFile(file);
                      if (res?.url) {
                        setLogoUrl(res.url);
                        onDirtyChange(true);
                      }
                    } catch (err) {
                      onError(getApiError(err));
                    } finally {
                      setUploading(null);
                    }
                  }}
                />
              </label>
            </div>
          </div>

          <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-800">{isHindi ? 'स्टोर बैनर फ़ोटो' : 'Storefront Cover Banner'}</span>
              {bannerUrl && canManage && (
                <button
                  type="button"
                  onClick={() => {
                    setBannerUrl('');
                    onDirtyChange(true);
                  }}
                  className="text-rose-600 font-bold hover:underline"
                >
                  {isHindi ? 'हटाएँ' : 'Remove'}
                </button>
              )}
            </div>
            <div className="flex items-center gap-3">
              {bannerUrl ? (
                <img src={bannerUrl} alt="Banner" className="w-32 h-20 rounded-2xl object-cover border border-slate-200" />
              ) : (
                <div className="w-32 h-20 rounded-2xl bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center text-slate-400">
                  <Camera className="w-6 h-6" />
                </div>
              )}
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-blue-200 bg-blue-50 text-blue-700 font-bold cursor-pointer hover:bg-blue-100">
                <Upload className="w-3.5 h-3.5" />
                <span>{uploading === 'banner' ? (isHindi ? 'अपलोड हो रहा है...' : 'Uploading...') : isHindi ? 'बैनर अपलोड/बदलें' : 'Upload / Replace Cover'}</span>
                <input
                  type="file"
                  disabled={!canManage}
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setUploading('banner');
                    try {
                      const res = await uploadMediaFile(file);
                      if (res?.url) {
                        setBannerUrl(res.url);
                        onDirtyChange(true);
                      }
                    } catch (err) {
                      onError(getApiError(err));
                    } finally {
                      setUploading(null);
                    }
                  }}
                />
              </label>
            </div>
          </div>
        </div>
      </Card>

      <Card className="p-5 space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-black text-slate-900">
            {isHindi ? 'स्टोर गैलरी फ़ोटो' : 'Storefront Gallery Photos'} ({gallery.length}/12)
          </h4>
          {canManage && gallery.length < 12 && (
            <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 text-white font-bold cursor-pointer hover:bg-blue-700">
              <Plus className="w-3.5 h-3.5" />
              <span>{uploading === 'gallery' ? (isHindi ? 'अपलोड...' : 'Uploading...') : isHindi ? 'फ़ोटो जोड़ें' : 'Add Gallery Photos'}</span>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={async (e) => {
                  const files = Array.from(e.target.files || []).slice(0, 12 - gallery.length);
                  if (!files.length) return;
                  setUploading('gallery');
                  try {
                    const uploaded: GalleryPhoto[] = [];
                    for (const f of files) {
                      const res = await uploadMediaFile(f);
                      if (res?.url) {
                        uploaded.push({
                          url: res.url,
                          fileKey: res.fileKey,
                          caption: '',
                          isPrimary: gallery.length === 0 && uploaded.length === 0,
                          sortOrder: gallery.length + uploaded.length,
                        });
                      }
                    }
                    if (uploaded.length) {
                      setGallery((prev) => [...prev, ...uploaded]);
                      onDirtyChange(true);
                    }
                  } catch (err) {
                    onError(getApiError(err));
                  } finally {
                    setUploading(null);
                  }
                }}
              />
            </label>
          )}
        </div>

        {!gallery.length ? (
          <p className="text-slate-400 py-8 text-center">
            {isHindi ? 'अभी तक कोई गैलरी फ़ोटो अपलोड नहीं की गई है।' : 'No gallery photos uploaded yet. Add store interior or counter photos.'}
          </p>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {gallery.map((photo, idx) => (
              <div key={`${photo.url}-${idx}`} className="p-3 rounded-2xl border border-slate-200 bg-white space-y-2">
                <div className="relative">
                  <img src={photo.url} alt={photo.caption || `Gallery ${idx + 1}`} className="w-full h-32 rounded-xl object-cover" />
                  {photo.isPrimary && (
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 font-black text-[10px]">
                      {isHindi ? 'मुख्य कवर' : 'Primary'}
                    </span>
                  )}
                </div>
                <input
                  disabled={!canManage}
                  value={photo.caption || ''}
                  placeholder={isHindi ? 'फ़ोटो कैप्शन...' : 'Optional caption...'}
                  onChange={(e) => {
                    const next = [...gallery];
                    next[idx] = { ...next[idx], caption: e.target.value };
                    setGallery(next);
                    onDirtyChange(true);
                  }}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-[11px]"
                />
                {canManage && (
                  <div className="flex items-center justify-between gap-1 pt-1">
                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveGallery(idx, -1)}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40"
                        title="Move Up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === gallery.length - 1}
                        onClick={() => moveGallery(idx, 1)}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40"
                        title="Move Down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setGallery(gallery.map((g, gi) => ({ ...g, isPrimary: gi === idx })));
                          onDirtyChange(true);
                        }}
                        className={`px-2 py-1 rounded-lg border text-[10px] font-bold ${
                          photo.isPrimary ? 'bg-amber-50 border-amber-300 text-amber-800' : 'border-slate-200 text-slate-600'
                        }`}
                      >
                        {isHindi ? 'मुख्य चुनें' : 'Set Primary'}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setGallery(gallery.filter((_, gi) => gi !== idx));
                        onDirtyChange(true);
                      }}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                      title="Delete Photo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

/* 4. Store Address & Location */
function StoreAddressSection({
  store,
  canManage,
  isHindi,
  onDirtyChange,
  onSaved,
  onError,
}: {
  store: Record<string, any>;
  canManage: boolean;
  isHindi: boolean;
  onDirtyChange: (d: boolean) => void;
  onSaved: (warningMsg?: string) => Promise<void>;
  onError: (m: string) => void;
}) {
  const coords = Array.isArray(store.location?.coordinates) ? store.location.coordinates : [];
  const [form, setForm] = useState({
    shopNumber: store.shopNumber || '',
    buildingName: store.buildingName || '',
    street: store.street || '',
    landmark: store.landmark || '',
    areaName: store.areaName || '',
    city: store.city || '',
    district: store.district || '',
    state: store.state || '',
    country: store.country || 'India',
    pincode: store.pincode || '',
    address: store.address || '',
    latitude: coords.length === 2 && Number(coords[1]) !== 0 ? String(coords[1]) : '',
    longitude: coords.length === 2 && Number(coords[0]) !== 0 ? String(coords[0]) : '',
  });
  const [pinLookupStatus, setPinLookupStatus] = useState<string>('');
  const [revalWarnings, setRevalWarnings] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const c = Array.isArray(store.location?.coordinates) ? store.location.coordinates : [];
    setForm({
      shopNumber: store.shopNumber || '',
      buildingName: store.buildingName || '',
      street: store.street || '',
      landmark: store.landmark || '',
      areaName: store.areaName || '',
      city: store.city || '',
      district: store.district || '',
      state: store.state || '',
      country: store.country || 'India',
      pincode: store.pincode || '',
      address: store.address || '',
      latitude: c.length === 2 && Number(c[1]) !== 0 ? String(c[1]) : '',
      longitude: c.length === 2 && Number(c[0]) !== 0 ? String(c[0]) : '',
    });
    onDirtyChange(false);
  }, [store._id, store.updatedAt]);

  const update = (patch: Partial<typeof form>) => {
    setForm((p) => ({ ...p, ...patch }));
    onDirtyChange(true);
  };

  const handlePinLookup = async (pin: string) => {
    if (!/^\d{6}$/.test(pin)) return;
    try {
      const res = await api.get(`/retailer/store/pincode-lookup/${pin}`);
      const d = res.data?.data;
      if (d) {
        update({
          city: d.city?.name || form.city,
          state: d.state?.name || form.state,
          areaName: d.area?.name || form.areaName,
        });
        setPinLookupStatus(
          d.b2cEnabled
            ? `${d.area?.name || ''} ${d.city?.name || ''} (${d.zone?.name || 'Serviceable'})`
            : isHindi
            ? 'मास्टर रिकॉर्ड में यह पिन निष्क्रिय हो सकता है'
            : 'Master directory lookup completed'
        );
      }
    } catch {
      // ignore optional lookup error
    }
  };

  const detectGps = () => {
    if (!navigator.geolocation) {
      onError(isHindi ? 'ब्राउज़र GPS का समर्थन नहीं करता' : 'Geolocation is not supported in your browser');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        update({
          latitude: pos.coords.latitude.toFixed(6),
          longitude: pos.coords.longitude.toFixed(6),
        });
      },
      (err) => onError(err.message || 'Unable to detect GPS coordinates'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(form.pincode.trim())) {
      onError(isHindi ? 'वैध 6-अंकीय पिन कोड दर्ज करें' : 'Enter a valid 6-digit Indian PIN code');
      return;
    }
    setSaving(true);
    try {
      const payload: Record<string, any> = {
        shopNumber: form.shopNumber.trim(),
        buildingName: form.buildingName.trim(),
        street: form.street.trim(),
        landmark: form.landmark.trim(),
        areaName: form.areaName.trim(),
        city: form.city.trim(),
        district: form.district.trim(),
        state: form.state.trim(),
        country: form.country.trim() || 'India',
        pincode: form.pincode.trim(),
        address: form.address.trim() || undefined,
      };
      if (form.latitude.trim() && form.longitude.trim()) {
        payload.latitude = Number(form.latitude);
        payload.longitude = Number(form.longitude);
      }
      const res = await api.put('/retailer/store/address', payload);
      const warns: string[] = res.data?.data?.revalidatedWarnings || [];
      setRevalWarnings(warns);
      await onSaved(
        warns.length
          ? `${isHindi ? 'पता सहेजा गया। चेतावनी:' : 'Address saved. Revalidation alert:'} ${warns[0]}`
          : undefined
      );
    } catch (err) {
      onError(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const hasCoords = Boolean(form.latitude && form.longitude);

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-blue-600" />
                {isHindi ? 'स्टोर पता एवं GPS लोकेशन' : 'Store Address & Geolocation Coordinates'}
              </h3>
              <p className="text-slate-500">
                {isHindi
                  ? 'पता या पिन बदलने पर सेवा योग्य पिन कोड और ज़ोन की पुनः जांच होती है।'
                  : 'Updating address or primary PIN code automatically revalidates serviceable PINs and logs location history.'}
              </p>
            </div>
            <div className="flex gap-2">
              {canManage && (
                <Button type="button" size="sm" variant="outline" onClick={detectGps}>
                  <Crosshair className="w-3.5 h-3.5 mr-1" />
                  {isHindi ? 'वर्तमान GPS पता लगाएँ' : 'Detect GPS Coordinates'}
                </Button>
              )}
              <Button type="submit" disabled={!canManage || saving}>
                <Save className="w-3.5 h-3.5 mr-1" />
                {saving ? (isHindi ? 'सहेजा जा रहा है...' : 'Saving...') : isHindi ? 'पता सहेजें' : 'Save Address'}
              </Button>
            </div>
          </div>

          {revalWarnings.length > 0 && (
            <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 space-y-1">
              {revalWarnings.map((w, idx) => (
                <div key={idx} className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'दुकान नंबर / प्लॉट' : 'Shop / Unit No.'}</label>
              <input disabled={!canManage} value={form.shopNumber} onChange={(e) => update({ shopNumber: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'भवन / कॉम्प्लेक्स' : 'Building / Complex'}</label>
              <input disabled={!canManage} value={form.buildingName} onChange={(e) => update({ buildingName: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'सड़क / मार्ग' : 'Street / Road'}</label>
              <input disabled={!canManage} value={form.street} onChange={(e) => update({ street: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'प्रमुख लैंडमार्क' : 'Landmark'}</label>
              <input disabled={!canManage} value={form.landmark} onChange={(e) => update({ landmark: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'क्षेत्र / मोहल्ला *' : 'Locality / Area *'}</label>
              <input required disabled={!canManage} value={form.areaName} onChange={(e) => update({ areaName: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'पिन कोड (6 अंक) *' : 'PIN Code (6-digit) *'}</label>
              <div className="flex gap-1.5">
                <input
                  required
                  disabled={!canManage}
                  maxLength={6}
                  value={form.pincode}
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, '');
                    update({ pincode: v });
                    if (v.length === 6) void handlePinLookup(v);
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white font-mono font-bold"
                />
              </div>
              {pinLookupStatus && <p className="text-[10px] text-blue-700 font-semibold mt-0.5">{pinLookupStatus}</p>}
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'शहर *' : 'City *'}</label>
              <input required disabled={!canManage} value={form.city} onChange={(e) => update({ city: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'जिला' : 'District'}</label>
              <input disabled={!canManage} value={form.district} onChange={(e) => update({ district: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'राज्य *' : 'State *'}</label>
              <input required disabled={!canManage} value={form.state} onChange={(e) => update({ state: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div className="sm:col-span-1">
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'अक्षांश (Latitude)' : 'Latitude'}</label>
              <input disabled={!canManage} value={form.latitude} onChange={(e) => update({ latitude: e.target.value })} placeholder="23.259933" className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white font-mono" />
            </div>
            <div className="sm:col-span-1">
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'देशांतर (Longitude)' : 'Longitude'}</label>
              <input disabled={!canManage} value={form.longitude} onChange={(e) => update({ longitude: e.target.value })} placeholder="77.412615" className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white font-mono" />
            </div>
            <div className="flex items-end">
              {hasCoords ? (
                <a
                  href={`https://maps.google.com/?q=${encodeURIComponent(`${form.latitude},${form.longitude}`)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 font-bold hover:bg-emerald-100"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{isHindi ? 'मानचित्र पर पिन देखें' : 'Verify Pin on Map'}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <span className="text-[11px] text-amber-600 font-semibold">
                  {isHindi ? 'GPS निर्देशांक अभी सेट नहीं हैं' : 'Coordinates not pinned yet'}
                </span>
              )}
            </div>
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'पूर्ण पता (ग्राहक प्रदर्शन हेतु)' : 'Full Formatted Address (Customer Display)'}</label>
            <input
              disabled={!canManage}
              value={form.address}
              onChange={(e) => update({ address: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
            />
          </div>
        </form>
      </Card>

      {Array.isArray(store.locationHistory) && store.locationHistory.length > 0 && (
        <Card className="p-4 space-y-2 text-xs">
          <h4 className="font-black text-slate-900">{isHindi ? 'पता परिवर्तन इतिहास' : 'Address Change History'}</h4>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {store.locationHistory.map((h: Record<string, any>, idx: number) => (
              <div key={idx} className="p-2 rounded-xl bg-slate-50 border border-slate-100 flex justify-between gap-2">
                <span>
                  {h.address} ({h.pincode})
                </span>
                <span className="text-[10px] text-slate-400 shrink-0">{formatDateIST(h.changedAt)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

/* 5. Operating Hours */
function OperatingHoursSection({
  store,
  liveStatus,
  canManage,
  isHindi,
  onDirtyChange,
  onSaved,
  onError,
}: {
  store: Record<string, any>;
  liveStatus: Record<string, any>;
  canManage: boolean;
  isHindi: boolean;
  onDirtyChange: (d: boolean) => void;
  onSaved: () => Promise<void>;
  onError: (m: string) => void;
}) {
  const [schedule, setSchedule] = useState<DaySchedule[]>(store.weeklySchedule || []);
  const [allowOvernight, setAllowOvernight] = useState(Boolean(store.allowOvernightSchedule));
  const [allowOutside, setAllowOutside] = useState(store.allowScheduledOutsideHours !== false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSchedule(Array.isArray(store.weeklySchedule) ? store.weeklySchedule : []);
    setAllowOvernight(Boolean(store.allowOvernightSchedule));
    setAllowOutside(store.allowScheduledOutsideHours !== false);
    onDirtyChange(false);
  }, [store._id, store.updatedAt]);

  const copyMonday = (target: 'weekdays' | 'all') => {
    const mon = schedule.find((d) => d.day === 'mon');
    if (!mon) return;
    setSchedule((prev) =>
      prev.map((d) =>
        target === 'all' || ['tue', 'wed', 'thu', 'fri'].includes(d.day)
          ? { ...d, isOpen: mon.isOpen, sessions: mon.sessions.map((s) => ({ ...s })) }
          : d
      )
    );
    onDirtyChange(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.put('/retailer/store/operating-hours', {
        weeklySchedule: schedule,
        allowOvernightSchedule: allowOvernight,
        allowScheduledOutsideHours: allowOutside,
      });
      await onSaved();
    } catch (err) {
      onError(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-blue-600" />
            {isHindi ? 'साप्ताहिक कार्य समय एवं सत्र' : 'Weekly Operating Hours & Split Sessions'}
          </h3>
          <p className="text-slate-500">
            {isHindi ? 'वर्तमान स्थिति:' : 'Live Status:'}{' '}
            <strong>{liveStatus.openNow ? (isHindi ? 'अभी खुला है' : 'Open Now') : isHindi ? 'बंद है' : 'Currently Closed'}</strong>
            {liveStatus.nextOpeningTime ? ` • ${isHindi ? 'अगला खुलने का समय:' : 'Next Opening:'} ${liveStatus.nextOpeningTime}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && (
            <>
              <Button size="sm" variant="outline" onClick={() => copyMonday('weekdays')}>
                <Copy className="w-3.5 h-3.5 mr-1" />
                {isHindi ? 'सोमवार → कार्यदिवस' : 'Copy Mon → Weekdays'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => copyMonday('all')}>
                <Copy className="w-3.5 h-3.5 mr-1" />
                {isHindi ? 'सोमवार → सभी दिन' : 'Copy Mon → All 7 Days'}
              </Button>
            </>
          )}
          <Button disabled={!canManage || saving} onClick={() => void handleSave()}>
            <Save className="w-3.5 h-3.5 mr-1" />
            {saving ? (isHindi ? 'सहेजा जा रहा है...' : 'Saving...') : isHindi ? 'शेड्यूल सहेजें' : 'Save Schedule'}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-4 p-3 rounded-xl bg-slate-50 border border-slate-200">
        <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            disabled={!canManage}
            checked={allowOvernight}
            onChange={(e) => {
              setAllowOvernight(e.target.checked);
              onDirtyChange(true);
            }}
          />
          <span>{isHindi ? 'रात्रि-पार समय की अनुमति दें (जैसे 20:00 → 02:00)' : 'Allow overnight closing hours (e.g. 20:00 → 02:00)'}</span>
        </label>
        <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            disabled={!canManage}
            checked={allowOutside}
            onChange={(e) => {
              setAllowOutside(e.target.checked);
              onDirtyChange(true);
            }}
          />
          <span>{isHindi ? 'बंद समय के बाहर शेड्यूल्ड ऑर्डर स्वीकार करें' : 'Allow scheduled slot orders outside operating hours'}</span>
        </label>
      </div>

      <div className="space-y-2.5">
        {schedule.map((dayRow, dIdx) => {
          const meta = DAYS_META.find((m) => m.key === dayRow.day)!;
          return (
            <div key={dayRow.day} className="p-3 rounded-2xl border border-slate-200 bg-white flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-[150px] pt-1">
                <input
                  type="checkbox"
                  disabled={!canManage}
                  checked={dayRow.isOpen}
                  onChange={(e) => {
                    const next = [...schedule];
                    next[dIdx] = {
                      ...dayRow,
                      isOpen: e.target.checked,
                      sessions: e.target.checked && dayRow.sessions.length === 0 ? [{ open: '07:00', close: '22:00' }] : dayRow.sessions,
                    };
                    setSchedule(next);
                    onDirtyChange(true);
                  }}
                />
                <div>
                  <div className="font-bold text-slate-900">{isHindi ? meta.hi : meta.en}</div>
                  <div className={`text-[10px] font-bold ${dayRow.isOpen ? 'text-emerald-600' : 'text-rose-600'}`}>
                    {dayRow.isOpen ? (isHindi ? 'खुला' : 'Open') : isHindi ? 'साप्ताहिक अवकाश' : 'Weekly Off'}
                  </div>
                </div>
              </div>

              {dayRow.isOpen && (
                <div className="flex-1 space-y-2 min-w-[260px]">
                  {dayRow.sessions.map((sess, sIdx) => (
                    <div key={sIdx} className="flex flex-wrap items-center gap-2">
                      <input
                        type="time"
                        disabled={!canManage}
                        value={sess.open}
                        onChange={(e) => {
                          const next = [...schedule];
                          const sessions = [...dayRow.sessions];
                          sessions[sIdx] = { ...sess, open: e.target.value };
                          next[dIdx] = { ...dayRow, sessions };
                          setSchedule(next);
                          onDirtyChange(true);
                        }}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                      />
                      <span className="text-slate-400">→</span>
                      <input
                        type="time"
                        disabled={!canManage}
                        value={sess.close}
                        onChange={(e) => {
                          const next = [...schedule];
                          const sessions = [...dayRow.sessions];
                          sessions[sIdx] = { ...sess, close: e.target.value };
                          next[dIdx] = { ...dayRow, sessions };
                          setSchedule(next);
                          onDirtyChange(true);
                        }}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                      />
                      <input
                        disabled={!canManage}
                        value={sess.label || ''}
                        placeholder={isHindi ? 'सत्र नाम' : 'Session label'}
                        onChange={(e) => {
                          const next = [...schedule];
                          const sessions = [...dayRow.sessions];
                          sessions[sIdx] = { ...sess, label: e.target.value };
                          next[dIdx] = { ...dayRow, sessions };
                          setSchedule(next);
                          onDirtyChange(true);
                        }}
                        className="px-2.5 py-1.5 border border-slate-200 rounded-lg w-32"
                      />
                      {canManage && dayRow.sessions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = [...schedule];
                            next[dIdx] = { ...dayRow, sessions: dayRow.sessions.filter((_, i) => i !== sIdx) };
                            setSchedule(next);
                            onDirtyChange(true);
                          }}
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {canManage && dayRow.isOpen && dayRow.sessions.length < 4 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const next = [...schedule];
                    next[dIdx] = {
                      ...dayRow,
                      sessions: [...dayRow.sessions, { open: '16:00', close: '22:00', label: 'Evening' }],
                    };
                    setSchedule(next);
                    onDirtyChange(true);
                  }}
                >
                  <Plus className="w-3 h-3 mr-1" />
                  {isHindi ? 'सत्र जोड़ें' : 'Add Shift'}
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/* 6. Holiday Management */
function HolidayManagementSection({
  holidays,
  canManage,
  isHindi,
  onSaved,
  onError,
}: {
  holidays: StoreHoliday[];
  canManage: boolean;
  isHindi: boolean;
  onSaved: (msg: string) => Promise<void>;
  onError: (m: string) => void;
}) {
  const today = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [form, setForm] = useState({
    name: '',
    startDate: today,
    endDate: today,
    closureType: 'festival' as StoreHoliday['closureType'],
    description: '',
    specialOpen: '09:00',
    specialClose: '14:00',
    isRecurringAnnual: false,
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setEditingId(null);
    setForm({
      name: '',
      startDate: today,
      endDate: today,
      closureType: 'festival',
      description: '',
      specialOpen: '09:00',
      specialClose: '14:00',
      isRecurringAnnual: false,
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: Record<string, any> = {
        name: form.name.trim(),
        startDate: form.startDate,
        endDate: form.closureType === 'one_day' ? form.startDate : form.endDate,
        closureType: form.closureType,
        description: form.description.trim() || undefined,
        isRecurringAnnual: form.isRecurringAnnual,
        isActive: true,
      };
      if (form.closureType === 'special_hours') {
        payload.specialOpen = form.specialOpen;
        payload.specialClose = form.specialClose;
      }
      if (editingId) {
        await api.put(`/retailer/store/holidays/${editingId}`, payload);
        resetForm();
        await onSaved(isHindi ? 'अवकाश अपडेट किया गया!' : 'Holiday updated!');
      } else {
        await api.post('/retailer/store/holidays', payload);
        resetForm();
        await onSaved(isHindi ? 'नया अवकाश जोड़ा गया!' : 'Store holiday added!');
      }
    } catch (err) {
      onError(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {canManage && (
        <Card className="p-5">
          <form onSubmit={handleSubmit} className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900">
                {editingId
                  ? isHindi
                    ? 'अवकाश संपादित करें'
                    : 'Edit Holiday'
                  : isHindi
                  ? 'नया अवकाश / विशेष समय जोड़ें'
                  : 'Add Store Holiday / Special Closure'}
              </h3>
              {editingId && (
                <Button type="button" size="sm" variant="outline" onClick={resetForm}>
                  {isHindi ? 'रद्द करें' : 'Cancel Edit'}
                </Button>
              )}
            </div>

            <div className="grid sm:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'अवकाश का नाम *' : 'Holiday Title *'}</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Diwali, Stock Audit, Maintenance"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'प्रकार *' : 'Closure Type *'}</label>
                <select
                  value={form.closureType}
                  onChange={(e) => setForm({ ...form, closureType: e.target.value as StoreHoliday['closureType'] })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                >
                  <option value="one_day">Full Day Closure</option>
                  <option value="multi_day">Multi-Day Vacation</option>
                  <option value="festival">Festival Holiday</option>
                  <option value="temporary">Temporary Closure</option>
                  <option value="emergency">Emergency Closure</option>
                  <option value="special_hours">Special Open Hours</option>
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'प्रारंभ तिथि *' : 'Start Date *'}</label>
                <input
                  required
                  type="date"
                  value={form.startDate}
                  onChange={(e) => setForm({ ...form, startDate: e.target.value, endDate: e.target.value > form.endDate ? e.target.value : form.endDate })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                />
              </div>
              {form.closureType !== 'one_day' && (
                <div>
                  <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'अंतिम तिथि *' : 'End Date *'}</label>
                  <input
                    required
                    type="date"
                    min={form.startDate}
                    value={form.endDate}
                    onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                  />
                </div>
              )}
              {form.closureType === 'special_hours' && (
                <>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'विशेष खुलने का समय' : 'Special Open Time'}</label>
                    <input type="time" value={form.specialOpen} onChange={(e) => setForm({ ...form, specialOpen: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'विशेष बंद समय' : 'Special Close Time'}</label>
                    <input type="time" value={form.specialClose} onChange={(e) => setForm({ ...form, specialClose: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
                  </div>
                </>
              )}
              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'टिप्पणी / कारण' : 'Customer Notice / Description'}</label>
                <input
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isRecurringAnnual}
                  onChange={(e) => setForm({ ...form, isRecurringAnnual: e.target.checked })}
                />
                <span>{isHindi ? 'वार्षिक पुनरावृत्ति (हर वर्ष दोहराएँ)' : 'Recurring Annual Holiday'}</span>
              </label>
              <Button type="submit" disabled={saving}>
                <Plus className="w-3.5 h-3.5 mr-1" />
                {saving ? (isHindi ? 'सहेजा जा रहा है...' : 'Saving...') : editingId ? (isHindi ? 'अपडेट करें' : 'Update Holiday') : isHindi ? 'अवकाश जोड़ें' : 'Add Holiday'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card className="p-5 space-y-3 text-xs">
        <h4 className="text-sm font-black text-slate-900">
          {isHindi ? 'निर्धारित अवकाश सूची' : 'Configured Store Holidays'} ({holidays.length})
        </h4>
        {!holidays.length ? (
          <p className="text-slate-400 py-8 text-center">
            {isHindi ? 'कोई अवकाश निर्धारित नहीं है।' : 'No store holidays scheduled yet.'}
          </p>
        ) : (
          <div className="space-y-2">
            {holidays.map((h) => {
              const isCurrent = today >= h.startDate && today <= h.endDate;
              return (
                <div key={h.id} className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${isCurrent ? 'border-amber-300 bg-amber-50/70' : 'border-slate-200 bg-white'}`}>
                  <div>
                    <div className="flex items-center gap-2 font-bold text-slate-900">
                      <span>{h.name}</span>
                      <Badge tone={isCurrent ? 'amber' : 'blue'}>{h.closureType.replace(/_/g, ' ')}</Badge>
                      {h.isRecurringAnnual && <Badge tone="green">Annual</Badge>}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {h.startDate === h.endDate ? h.startDate : `${h.startDate} → ${h.endDate}`}
                      {h.closureType === 'special_hours' && h.specialOpen ? ` • ${h.specialOpen}–${h.specialClose}` : ''}
                      {h.description ? ` • ${h.description}` : ''}
                    </div>
                  </div>
                  {canManage && (
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditingId(h.id);
                          setForm({
                            name: h.name,
                            startDate: h.startDate,
                            endDate: h.endDate,
                            closureType: h.closureType,
                            description: h.description || '',
                            specialOpen: h.specialOpen || '09:00',
                            specialClose: h.specialClose || '14:00',
                            isRecurringAnnual: Boolean(h.isRecurringAnnual),
                          });
                        }}
                      >
                        {isHindi ? 'संपादित' : 'Edit'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          try {
                            await api.delete(`/retailer/store/holidays/${h.id}`);
                            await onSaved(isHindi ? 'अवकाश हटाया गया' : 'Holiday removed');
                          } catch (err) {
                            onError(getApiError(err));
                          }
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}

/* 7. Delivery Settings */
function DeliverySettingsSection({
  store,
  adminLimits,
  canManage,
  isHindi,
  onDirtyChange,
  onSaved,
  onError,
}: {
  store: Record<string, any>;
  adminLimits: { adminMaxRadiusKm: number; zones?: Array<{ name: string; code: string }> };
  canManage: boolean;
  isHindi: boolean;
  onDirtyChange: (d: boolean) => void;
  onSaved: () => Promise<void>;
  onError: (m: string) => void;
}) {
  const [deliveryAvailable, setDeliveryAvailable] = useState(store.deliveryAvailable !== false);
  const [radius, setRadius] = useState(String(store.deliveryRadiusKm ?? 6));
  const [unit, setUnit] = useState<'km' | 'm'>(store.deliveryUnit || 'km');
  const [etaMins, setEtaMins] = useState(String(store.estimatedDeliveryMins ?? 25));
  const [maxDist, setMaxDist] = useState(String(store.maxDeliveryDistanceKm ?? store.deliveryRadiusKm ?? 6));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDeliveryAvailable(store.deliveryAvailable !== false);
    setRadius(String(store.deliveryRadiusKm ?? 6));
    setUnit(store.deliveryUnit || 'km');
    setEtaMins(String(store.estimatedDeliveryMins ?? 25));
    setMaxDist(String(store.maxDeliveryDistanceKm ?? store.deliveryRadiusKm ?? 6));
    onDirtyChange(false);
  }, [store._id, store.updatedAt]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const numRadius = Number(radius);
    if (numRadius > adminLimits.adminMaxRadiusKm) {
      onError(
        isHindi
          ? `डिलीवरी दायरा एडमिन सीमा (${adminLimits.adminMaxRadiusKm} किमी) से अधिक नहीं हो सकता`
          : `Delivery radius cannot exceed Admin limit of ${adminLimits.adminMaxRadiusKm} km`
      );
      return;
    }
    setSaving(true);
    try {
      await api.put('/retailer/store/delivery-settings', {
        deliveryAvailable,
        deliveryRadiusKm: numRadius,
        deliveryUnit: unit,
        estimatedDeliveryMins: Number(etaMins) || 25,
        maxDeliveryDistanceKm: Number(maxDist) || numRadius,
        minOrderPaise: store.minOrderPaise ?? 0,
        deliveryFeePaise: store.deliveryFeePaise ?? 0,
        minDeliveryChargePaise: store.minDeliveryChargePaise ?? 0,
        freeDeliveryAbovePaise: store.freeDeliveryAbovePaise ?? 49900,
        distanceChargePerKmPaise: store.distanceChargePerKmPaise ?? 0,
      });
      await onSaved();
    } catch (err) {
      onError(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-5 text-xs">
      <form onSubmit={handleSubmitWrap(handleSave)} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <Truck className="w-4 h-4 text-blue-600" />
              {isHindi ? 'डिलीवरी दायरा एवं सेवा सेटिंग्स' : 'Delivery Radius & Service Settings'}
            </h3>
            <p className="text-slate-500">
              {isHindi ? 'एडमिन अधिकतम अनुमत दायरा:' : 'Admin Maximum Permitted Radius:'}{' '}
              <strong>{adminLimits.adminMaxRadiusKm} km</strong>
            </p>
          </div>
          <Button type="submit" disabled={!canManage || saving}>
            <Save className="w-3.5 h-3.5 mr-1" />
            {saving ? (isHindi ? 'सहेजा जा रहा है...' : 'Saving...') : isHindi ? 'सहेजें' : 'Save Delivery Settings'}
          </Button>
        </div>

        <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer p-3 rounded-xl bg-slate-50 border border-slate-200">
          <input
            type="checkbox"
            disabled={!canManage}
            checked={deliveryAvailable}
            onChange={(e) => {
              setDeliveryAvailable(e.target.checked);
              onDirtyChange(true);
            }}
          />
          <span>{isHindi ? 'होम डिलीवरी सेवा सक्षम करें' : 'Enable Home Delivery for Customers'}</span>
        </label>

        <div className="grid sm:grid-cols-4 gap-3">
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'डिलीवरी दायरा (किमी)' : 'Delivery Radius (km)'}</label>
            <input
              type="number"
              step="0.5"
              min="0.5"
              max={adminLimits.adminMaxRadiusKm}
              disabled={!canManage}
              value={radius}
              onChange={(e) => {
                setRadius(e.target.value);
                onDirtyChange(true);
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
            />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'इकाई' : 'Radius Display Unit'}</label>
            <select
              disabled={!canManage}
              value={unit}
              onChange={(e) => {
                setUnit(e.target.value as 'km' | 'm');
                onDirtyChange(true);
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
            >
              <option value="km">Kilometers (km)</option>
              <option value="m">Meters (m)</option>
            </select>
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'अनुमानित समय (मिनट)' : 'Estimated ETA (mins)'}</label>
            <input
              type="number"
              min="5"
              max="240"
              disabled={!canManage}
              value={etaMins}
              onChange={(e) => {
                setEtaMins(e.target.value);
                onDirtyChange(true);
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
            />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'अधिकतम दूरी (किमी)' : 'Max Distance Cap (km)'}</label>
            <input
              type="number"
              step="0.5"
              min="0.5"
              max="100"
              disabled={!canManage}
              value={maxDist}
              onChange={(e) => {
                setMaxDist(e.target.value);
                onDirtyChange(true);
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
            />
          </div>
        </div>
      </form>
    </Card>
  );
}

function handleSubmitWrap(fn: (e: React.FormEvent) => Promise<void>) {
  return (e: React.FormEvent) => {
    void fn(e);
  };
}

/* 8. Serviceable PIN Codes */
function ServiceablePincodesSection({
  primaryPincode,
  canManage,
  isHindi,
  onSaved,
  onError,
}: {
  primaryPincode: string;
  canManage: boolean;
  isHindi: boolean;
  onSaved: (msg: string) => Promise<void>;
  onError: (m: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [newPin, setNewPin] = useState('');
  const [newLocality, setNewLocality] = useState('');
  const [newEta, setNewEta] = useState('25');
  const [newFeeRupees, setNewFeeRupees] = useState('0');
  const [newMinOrderRupees, setNewMinOrderRupees] = useState('0');
  const [editingRow, setEditingRow] = useState<ServicePinRow | null>(null);
  const [saving, setSaving] = useState(false);

  const { data: rows = [], isLoading } = useQuery<ServicePinRow[]>({
    queryKey: ['retailer-store-pincodes'],
    queryFn: async () => (await api.get('/retailer/store/serviceable-pincodes')).data.data,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.pincode.includes(q) ||
        (r.locality || '').toLowerCase().includes(q) ||
        (r.city || '').toLowerCase().includes(q)
    );
  }, [rows, search]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(newPin.trim())) {
      onError(isHindi ? '6-अंकीय पिन कोड दर्ज करें' : 'Enter a valid 6-digit Indian PIN code');
      return;
    }
    setSaving(true);
    try {
      await api.post('/retailer/store/serviceable-pincodes', {
        pincode: newPin.trim(),
        locality: newLocality.trim() || undefined,
        estimatedDeliveryMins: Number(newEta) || 25,
        deliveryChargePaise: Math.max(0, Math.round((Number(newFeeRupees) || 0) * 100)),
        minOrderPaise: Math.max(0, Math.round((Number(newMinOrderRupees) || 0) * 100)),
        isActive: true,
      });
      setNewPin('');
      setNewLocality('');
      await onSaved(isHindi ? `पिन कोड ${newPin} जोड़ा गया!` : `Serviceable PIN ${newPin} added!`);
    } catch (err) {
      onError(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      {canManage && (
        <Card className="p-5">
          <form onSubmit={handleAdd} className="space-y-3">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <MapPinned className="w-4 h-4 text-blue-600" />
              {isHindi ? 'नया सेवा योग्य पिन कोड जोड़ें' : 'Add Serviceable PIN Code'}
            </h3>
            <div className="grid sm:grid-cols-6 gap-2.5 items-end">
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'पिन कोड *' : 'PIN Code *'}</label>
                <input
                  required
                  maxLength={6}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="462001"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'क्षेत्र / मोहल्ला' : 'Locality (Optional)'}</label>
                <input
                  value={newLocality}
                  onChange={(e) => setNewLocality(e.target.value)}
                  placeholder="e.g. Arera Colony"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'ETA (मिनट)' : 'ETA (mins)'}</label>
                <input type="number" min="5" max="240" value={newEta} onChange={(e) => setNewEta(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'शुल्क (₹)' : 'Fee (₹)'}</label>
                <input type="number" min="0" value={newFeeRupees} onChange={(e) => setNewFeeRupees(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div>
                <Button type="submit" disabled={saving} className="w-full">
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  {saving ? '...' : isHindi ? 'जोड़ें' : 'Add PIN'}
                </Button>
              </div>
            </div>
          </form>
        </Card>
      )}

      <Card className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-black text-slate-900">
            {isHindi ? 'सेवा योग्य पिन कोड सूची' : 'Serviceable PIN Code Directory'} ({rows.length})
          </h4>
          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isHindi ? 'पिन या क्षेत्र खोजें...' : 'Search PIN or locality...'}
              className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-xl bg-white"
            />
          </div>
        </div>

        {isLoading ? (
          <p className="text-slate-400 py-6 text-center">{isHindi ? 'लोड हो रहा है...' : 'Loading PIN codes...'}</p>
        ) : (
          <div className="space-y-2">
            {filtered.map((row) => (
              <div key={row.pincode} className="p-3 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 font-black text-slate-900">
                    <span className="font-mono">{row.pincode}</span>
                    {row.pincode === primaryPincode && <Badge tone="blue">{isHindi ? 'मुख्य पता' : 'Primary'}</Badge>}
                    <Badge tone={row.isActive ? 'green' : 'red'}>{row.isActive ? (isHindi ? 'सक्रिय' : 'Active') : isHindi ? 'निष्क्रिय' : 'Inactive'}</Badge>
                    {row.adminZoneName && <span className="text-[10px] font-semibold text-slate-500">• {row.adminZoneName}</span>}
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    {row.locality || row.city} • ETA {row.estimatedDeliveryMins}m • Min {formatINR(row.minOrderPaise)} • Fee {formatINR(row.deliveryChargePaise)}
                  </div>
                </div>
                {canManage && (
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await api.put(`/retailer/store/serviceable-pincodes/${row.pincode}`, {
                            isActive: !row.isActive,
                          });
                          await onSaved(isHindi ? `पिन ${row.pincode} स्थिति बदली गई` : `PIN ${row.pincode} ${!row.isActive ? 'activated' : 'deactivated'}`);
                        } catch (err) {
                          onError(getApiError(err));
                        }
                      }}
                    >
                      {row.isActive ? (isHindi ? 'रोकें' : 'Pause') : isHindi ? 'सक्रिय करें' : 'Activate'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setEditingRow(row)}>
                      {isHindi ? 'संपादित' : 'Edit'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await api.delete(`/retailer/store/serviceable-pincodes/${row.pincode}`);
                          await onSaved(isHindi ? `पिन ${row.pincode} हटाया गया` : `PIN ${row.pincode} removed`);
                        } catch (err) {
                          onError(getApiError(err));
                        }
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {editingRow && (
        <PinEditDialog
          row={editingRow}
          isHindi={isHindi}
          onClose={() => setEditingRow(null)}
          onSaved={async () => {
            setEditingRow(null);
            await onSaved(isHindi ? `पिन ${editingRow.pincode} अपडेट हुआ` : `PIN ${editingRow.pincode} settings updated`);
          }}
          onError={onError}
        />
      )}
    </div>
  );
}

function PinEditDialog({
  row,
  isHindi,
  onClose,
  onSaved,
  onError,
}: {
  row: ServicePinRow;
  isHindi: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onError: (m: string) => void;
}) {
  const [locality, setLocality] = useState(row.locality || '');
  const [eta, setEta] = useState(String(row.estimatedDeliveryMins || 25));
  const [minOrder, setMinOrder] = useState(String(Math.round((row.minOrderPaise || 0) / 100)));
  const [fee, setFee] = useState(String(Math.round((row.deliveryChargePaise || 0) / 100)));
  const [freeAbove, setFreeAbove] = useState(String(Math.round((row.freeDeliveryAbovePaise || 49900) / 100)));
  const [saving, setSaving] = useState(false);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
      <Card className="p-5 max-w-md w-full space-y-3 text-xs">
        <h4 className="text-sm font-black text-slate-900">
          {isHindi ? 'पिन कोड सेटिंग्स:' : 'PIN Code Rules:'} {row.pincode}
        </h4>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="font-bold block mb-1">{isHindi ? 'क्षेत्र' : 'Locality'}</label>
            <input value={locality} onChange={(e) => setLocality(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
          </div>
          <div>
            <label className="font-bold block mb-1">{isHindi ? 'ETA (मिनट)' : 'Estimated ETA (mins)'}</label>
            <input type="number" min="5" max="240" value={eta} onChange={(e) => setEta(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
          </div>
          <div>
            <label className="font-bold block mb-1">{isHindi ? 'न्यूनतम ऑर्डर (₹)' : 'Min Order (₹)'}</label>
            <input type="number" min="0" value={minOrder} onChange={(e) => setMinOrder(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
          </div>
          <div>
            <label className="font-bold block mb-1">{isHindi ? 'डिलीवरी शुल्क (₹)' : 'Delivery Fee (₹)'}</label>
            <input type="number" min="0" value={fee} onChange={(e) => setFee(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
          </div>
          <div>
            <label className="font-bold block mb-1">{isHindi ? 'निःशुल्क डिलीवरी सीमा (₹)' : 'Free Delivery ≥ (₹)'}</label>
            <input type="number" min="0" value={freeAbove} onChange={(e) => setFreeAbove(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" size="sm" onClick={onClose}>
            {isHindi ? 'रद्द करें' : 'Cancel'}
          </Button>
          <Button
            size="sm"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              try {
                await api.put(`/retailer/store/serviceable-pincodes/${row.pincode}`, {
                  locality: locality.trim(),
                  estimatedDeliveryMins: Number(eta) || 25,
                  minOrderPaise: Math.max(0, Math.round((Number(minOrder) || 0) * 100)),
                  deliveryChargePaise: Math.max(0, Math.round((Number(fee) || 0) * 100)),
                  freeDeliveryAbovePaise: Math.max(0, Math.round((Number(freeAbove) || 0) * 100)),
                });
                await onSaved();
              } catch (err) {
                onError(getApiError(err));
              } finally {
                setSaving(false);
              }
            }}
          >
            {saving ? '...' : isHindi ? 'सहेजें' : 'Save PIN Rules'}
          </Button>
        </div>
      </Card>
    </div>
  );
}

/* 9. Minimum Order & Charges */
function MinOrderChargesSection({
  store,
  canManage,
  isHindi,
  onDirtyChange,
  onSaved,
  onError,
}: {
  store: Record<string, any>;
  canManage: boolean;
  isHindi: boolean;
  onDirtyChange: (d: boolean) => void;
  onSaved: () => Promise<void>;
  onError: (m: string) => void;
}) {
  const [minOrder, setMinOrder] = useState(String(Math.round((store.minOrderPaise ?? 0) / 100)));
  const [baseFee, setBaseFee] = useState(String(Math.round((store.deliveryFeePaise ?? 0) / 100)));
  const [minFee, setMinFee] = useState(String(Math.round((store.minDeliveryChargePaise ?? 0) / 100)));
  const [freeThreshold, setFreeThreshold] = useState(String(Math.round((store.freeDeliveryAbovePaise ?? 49900) / 100)));
  const [perKmFee, setPerKmFee] = useState(String(Math.round((store.distanceChargePerKmPaise ?? 0) / 100)));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setMinOrder(String(Math.round((store.minOrderPaise ?? 0) / 100)));
    setBaseFee(String(Math.round((store.deliveryFeePaise ?? 0) / 100)));
    setMinFee(String(Math.round((store.minDeliveryChargePaise ?? 0) / 100)));
    setFreeThreshold(String(Math.round((store.freeDeliveryAbovePaise ?? 49900) / 100)));
    setPerKmFee(String(Math.round((store.distanceChargePerKmPaise ?? 0) / 100)));
    onDirtyChange(false);
  }, [store._id, store.updatedAt]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put('/retailer/store/delivery-settings', {
        deliveryAvailable: store.deliveryAvailable !== false,
        deliveryRadiusKm: store.deliveryRadiusKm ?? 6,
        deliveryUnit: store.deliveryUnit || 'km',
        estimatedDeliveryMins: store.estimatedDeliveryMins ?? 25,
        maxDeliveryDistanceKm: store.maxDeliveryDistanceKm ?? 15,
        minOrderPaise: Math.max(0, Math.round((Number(minOrder) || 0) * 100)),
        deliveryFeePaise: Math.max(0, Math.round((Number(baseFee) || 0) * 100)),
        minDeliveryChargePaise: Math.max(0, Math.round((Number(minFee) || 0) * 100)),
        freeDeliveryAbovePaise: Math.max(0, Math.round((Number(freeThreshold) || 0) * 100)),
        distanceChargePerKmPaise: Math.max(0, Math.round((Number(perKmFee) || 0) * 100)),
      });
      await onSaved();
    } catch (err) {
      onError(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-5 text-xs">
      <form onSubmit={handleSubmitWrap(handleSave)} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <IndianRupee className="w-4 h-4 text-blue-600" />
              {isHindi ? 'न्यूनतम ऑर्डर एवं डिलीवरी शुल्क नियम' : 'Minimum Order Value & Delivery Charges'}
            </h3>
            <p className="text-slate-500">
              {isHindi ? 'ये नियम ग्राहक कार्ट और चेकआउट गणना में रीयल-टाइम लागू होते हैं।' : 'Applied dynamically during customer cart and B2C checkout calculations.'}
            </p>
          </div>
          <Button type="submit" disabled={!canManage || saving}>
            <Save className="w-3.5 h-3.5 mr-1" />
            {saving ? (isHindi ? 'सहेजा जा रहा है...' : 'Saving...') : isHindi ? 'शुल्क नियम सहेजें' : 'Save Charge Rules'}
          </Button>
        </div>

        <div className="grid sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'न्यूनतम ऑर्डर मूल्य (₹)' : 'Minimum Order (₹)'}</label>
            <input type="number" min="0" disabled={!canManage} value={minOrder} onChange={(e) => { setMinOrder(e.target.value); onDirtyChange(true); }} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white font-bold" />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'मानक डिलीवरी शुल्क (₹)' : 'Base Delivery Fee (₹)'}</label>
            <input type="number" min="0" disabled={!canManage} value={baseFee} onChange={(e) => { setBaseFee(e.target.value); onDirtyChange(true); }} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white font-bold" />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'न्यूनतम डिलीवरी शुल्क (₹)' : 'Min Delivery Charge (₹)'}</label>
            <input type="number" min="0" disabled={!canManage} value={minFee} onChange={(e) => { setMinFee(e.target.value); onDirtyChange(true); }} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'निःशुल्क डिलीवरी सीमा (₹)' : 'Free Delivery Threshold (₹)'}</label>
            <input type="number" min="0" disabled={!canManage} value={freeThreshold} onChange={(e) => { setFreeThreshold(e.target.value); onDirtyChange(true); }} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white font-bold text-emerald-700" />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'प्रति किमी शुल्क (₹)' : 'Distance Charge / km (₹)'}</label>
            <input type="number" min="0" disabled={!canManage} value={perKmFee} onChange={(e) => { setPerKmFee(e.target.value); onDirtyChange(true); }} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
          </div>
        </div>
      </form>
    </Card>
  );
}

/* 10. Pickup Settings */
function PickupSettingsSection({
  store,
  canManage,
  isHindi,
  onDirtyChange,
  onSaved,
  onError,
}: {
  store: Record<string, any>;
  canManage: boolean;
  isHindi: boolean;
  onDirtyChange: (d: boolean) => void;
  onSaved: () => Promise<void>;
  onError: (m: string) => void;
}) {
  const ps = store.pickupSettings || {};
  const [enabled, setEnabled] = useState(ps.enabled !== false && store.pickupAvailable !== false);
  const [openTime, setOpenTime] = useState(ps.operatingHours?.open || '07:00');
  const [closeTime, setCloseTime] = useState(ps.operatingHours?.close || '22:00');
  const [days, setDays] = useState<string[]>(ps.availableDays || ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
  const [prepMins, setPrepMins] = useState(String(ps.prepTimeMins ?? 15));
  const [maxCapacity, setMaxCapacity] = useState(String(ps.maxCapacityPerSlot ?? 15));
  const [instructions, setInstructions] = useState(ps.instructions || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const p = store.pickupSettings || {};
    setEnabled(p.enabled !== false && store.pickupAvailable !== false);
    setOpenTime(p.operatingHours?.open || '07:00');
    setCloseTime(p.operatingHours?.close || '22:00');
    setDays(p.availableDays || ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
    setPrepMins(String(p.prepTimeMins ?? 15));
    setMaxCapacity(String(p.maxCapacityPerSlot ?? 15));
    setInstructions(p.instructions || '');
    onDirtyChange(false);
  }, [store._id, store.updatedAt]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (days.length === 0) {
      onError(isHindi ? 'कम से कम एक पिकअप दिन चुनें' : 'Select at least one available pickup day');
      return;
    }
    setSaving(true);
    try {
      await api.put('/retailer/store/pickup-settings', {
        enabled,
        operatingHours: { open: openTime, close: closeTime },
        availableDays: days,
        prepTimeMins: Number(prepMins) || 15,
        maxCapacityPerSlot: Number(maxCapacity) || 15,
        instructions: instructions.trim(),
      });
      await onSaved();
    } catch (err) {
      onError(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-5 text-xs">
      <form onSubmit={handleSubmitWrap(handleSave)} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <ShoppingBag className="w-4 h-4 text-blue-600" />
              {isHindi ? 'स्टोर सेल्फ-पिकअप सेटिंग्स' : 'Store Self-Pickup Settings'}
            </h3>
            <p className="text-slate-500">
              {isHindi ? 'ग्राहक चेकआउट में डिलीवरी के बजाय काउंटर पिकअप चुन सकते हैं।' : 'Configure store counter pickup availability, prep SLA, and capacity.'}
            </p>
          </div>
          <Button type="submit" disabled={!canManage || saving}>
            <Save className="w-3.5 h-3.5 mr-1" />
            {saving ? (isHindi ? 'सहेजा जा रहा है...' : 'Saving...') : isHindi ? 'पिकअप सेटिंग्स सहेजें' : 'Save Pickup Settings'}
          </Button>
        </div>

        <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer p-3 rounded-xl bg-slate-50 border border-slate-200">
          <input
            type="checkbox"
            disabled={!canManage}
            checked={enabled}
            onChange={(e) => {
              setEnabled(e.target.checked);
              onDirtyChange(true);
            }}
          />
          <span>{isHindi ? 'स्टोर पिकअप विकल्प सक्षम करें' : 'Enable Customer Store Pickup'}</span>
        </label>

        <div className="grid sm:grid-cols-4 gap-3">
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'पिकअप प्रारंभ समय' : 'Pickup Open Time'}</label>
            <input type="time" disabled={!canManage} value={openTime} onChange={(e) => { setOpenTime(e.target.value); onDirtyChange(true); }} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'पिकअप अंतिम समय' : 'Pickup Close Time'}</label>
            <input type="time" disabled={!canManage} value={closeTime} onChange={(e) => { setCloseTime(e.target.value); onDirtyChange(true); }} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'तैयारी समय (मिनट)' : 'Order Prep Time (mins)'}</label>
            <input type="number" min="5" max="180" disabled={!canManage} value={prepMins} onChange={(e) => { setPrepMins(e.target.value); onDirtyChange(true); }} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'अधिकतम स्लॉट क्षमता' : 'Max Capacity / Slot'}</label>
            <input type="number" min="1" max="200" disabled={!canManage} value={maxCapacity} onChange={(e) => { setMaxCapacity(e.target.value); onDirtyChange(true); }} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white" />
          </div>
        </div>

        <div>
          <label className="font-bold text-slate-700 block mb-1.5">{isHindi ? 'उपलब्ध पिकअप दिन' : 'Available Pickup Days'}</label>
          <div className="flex flex-wrap gap-2">
            {DAYS_META.map((d) => {
              const checked = days.includes(d.key);
              return (
                <label key={d.key} className={`px-3 py-1.5 rounded-xl border cursor-pointer font-bold ${checked ? 'bg-blue-50 border-blue-400 text-blue-800' : 'bg-white border-slate-200 text-slate-500'}`}>
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={checked}
                    className="mr-1.5"
                    onChange={(e) => {
                      const next = e.target.checked ? [...days, d.key] : days.filter((x) => x !== d.key);
                      setDays(next);
                      onDirtyChange(true);
                    }}
                  />
                  {isHindi ? d.hi : d.shortEn}
                </label>
              );
            })}
          </div>
        </div>

        <div>
          <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'ग्राहकों के लिए पिकअप निर्देश' : 'Customer Pickup Counter Instructions'}</label>
          <textarea
            rows={2}
            disabled={!canManage}
            value={instructions}
            onChange={(e) => {
              setInstructions(e.target.value);
              onDirtyChange(true);
            }}
            placeholder={isHindi ? 'जैसे: मुख्य गेट के दाहिनी ओर एक्सप्रेस पिकअप डेस्क पर ऑर्डर कोड दिखाएँ।' : 'e.g. Show your pickup OTP at Express Counter 2 beside main entrance.'}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
          />
        </div>
      </form>
    </Card>
  );
}

/* 11. Online Ordering Settings */
function OnlineOrderingSection({
  store,
  liveStatus,
  canManage,
  isHindi,
  onSaved,
  onError,
}: {
  store: Record<string, any>;
  liveStatus: Record<string, any>;
  canManage: boolean;
  isHindi: boolean;
  onSaved: (msg: string) => Promise<void>;
  onError: (m: string) => void;
}) {
  const [accepting, setAccepting] = useState(store.acceptingOrders !== false);
  const [tempClosed, setTempClosed] = useState(Boolean(store.temporarilyClosed));
  const [discoveryVisible, setDiscoveryVisible] = useState(store.discoveryVisible !== false);
  const [closureReason, setClosureReason] = useState(store.closureReason || '');
  const [confirmDisableModal, setConfirmDisableModal] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setAccepting(store.acceptingOrders !== false);
    setTempClosed(Boolean(store.temporarilyClosed));
    setDiscoveryVisible(store.discoveryVisible !== false);
    setClosureReason(store.closureReason || '');
  }, [store._id, store.updatedAt]);

  const adminRestricted = Boolean(liveStatus.adminRestricted);

  const commitToggle = async (nextAccepting: boolean, nextTempClosed: boolean, reasonText?: string) => {
    setSaving(true);
    try {
      await api.put('/retailer/store/online-ordering', {
        acceptingOrders: nextAccepting,
        temporarilyClosed: nextTempClosed,
        discoveryVisible,
        closureReason: reasonText ?? closureReason,
        reason: reasonText ?? closureReason,
        confirmed: true,
      });
      setConfirmDisableModal(false);
      await onSaved(
        nextAccepting
          ? isHindi
            ? 'ऑनलाइन ऑर्डर स्वीकार करना पुनः चालू हो गया है!'
            : 'Online ordering is now ACTIVE!'
          : isHindi
          ? 'ऑनलाइन ऑर्डर अस्थायी रूप से रोके गए हैं।'
          : 'Online ordering has been paused.'
      );
    } catch (err) {
      onError(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      {adminRestricted && (
        <Card className="p-4 border-rose-300 bg-rose-50 text-rose-900 flex items-center gap-2 font-bold">
          <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0" />
          <span>
            {isHindi
              ? `एडमिन प्रतिबंध सक्रिय (${store.accountStatus || store.approvalStatus}): जब तक एडमिन स्टोर को पुनः सक्रिय नहीं करता, ऑनलाइन ऑर्डर चालू नहीं किए जा सकते।`
              : `Admin restriction active (${store.accountStatus || store.approvalStatus}): Online ordering cannot be enabled until Admin restores store approval.`}
          </span>
        </Card>
      )}

      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <Power className="w-4 h-4 text-blue-600" />
              {isHindi ? 'ऑनलाइन ऑर्डरिंग नियंत्रण' : 'Online Ordering Controls & Discovery Visibility'}
            </h3>
            <p className="text-slate-500">
              {isHindi
                ? 'रियल-टाइम में ऑनलाइन ग्राहक ऑर्डर चालू या अस्थायी रूप से बंद करें।'
                : 'Pause or resume customer checkout intake in real time without affecting POS counter billing.'}
            </p>
          </div>
          <Badge tone={accepting && !tempClosed ? 'green' : 'red'}>
            {accepting && !tempClosed ? (isHindi ? 'ऑनलाइन ऑर्डर चालू' : 'ONLINE ACTIVE') : isHindi ? 'ऑर्डर रुके हुए' : 'PAUSED / CLOSED'}
          </Badge>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3">
            <div className="font-bold text-slate-900">{isHindi ? 'ऑनलाइन ऑर्डर स्वीकार करें' : 'Accept New Online Orders'}</div>
            <p className="text-slate-500">
              {isHindi
                ? 'बंद करने पर ग्राहक कार्ट से ऑर्डर नहीं दे पाएँगे।'
                : 'When paused, customers can still view your store catalogue but cannot complete checkout.'}
            </p>
            {canManage && (
              <Button
                type="button"
                variant={accepting ? 'outline' : 'primary'}
                disabled={saving || (adminRestricted && !accepting)}
                onClick={() => {
                  if (accepting) {
                    setConfirmDisableModal(true);
                  } else {
                    void commitToggle(true, false, 'Resumed by retailer');
                  }
                }}
              >
                {accepting ? (
                  <>
                    <PauseCircle className="w-3.5 h-3.5 mr-1 text-rose-600" />
                    {isHindi ? 'ऑनलाइन ऑर्डर रोकें' : 'Pause Online Orders'}
                  </>
                ) : (
                  <>
                    <Power className="w-3.5 h-3.5 mr-1" />
                    {isHindi ? 'ऑनलाइन ऑर्डर चालू करें' : 'Enable Online Ordering'}
                  </>
                )}
              </Button>
            )}
          </div>

          <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3">
            <div className="font-bold text-slate-900">{isHindi ? 'ग्राहक खोज एवं अस्थायी स्थिति' : 'Storefront Discovery & Reason'}</div>
            <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canManage}
                checked={discoveryVisible}
                onChange={(e) => setDiscoveryVisible(e.target.checked)}
              />
              <span>{isHindi ? 'ग्राहक स्टोर खोज में सूचीबद्ध करें' : 'Show store in public Customer Store Discovery'}</span>
            </label>
            <input
              disabled={!canManage}
              value={closureReason}
              onChange={(e) => setClosureReason(e.target.value)}
              placeholder={isHindi ? 'अस्थायी बंद होने का कारण (वैकल्पिक)' : 'Optional temporary pause message for customers...'}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
            />
            {canManage && (
              <Button size="sm" variant="outline" disabled={saving} onClick={() => void commitToggle(accepting, tempClosed)}>
                {isHindi ? 'दृश्यता सहेजें' : 'Update Visibility'}
              </Button>
            )}
          </div>
        </div>
      </Card>

      <Card className="p-5 space-y-2.5">
        <h4 className="text-sm font-black text-slate-900">
          {isHindi ? 'ऑनलाइन ऑर्डर स्थिति इतिहास' : 'Online Ordering Status Audit Log'}
        </h4>
        {!Array.isArray(store.onlineOrderingHistory) || store.onlineOrderingHistory.length === 0 ? (
          <p className="text-slate-400 py-4 text-center">{isHindi ? 'कोई इतिहास उपलब्ध नहीं है।' : 'No status toggles recorded yet.'}</p>
        ) : (
          <div className="space-y-1.5 max-h-52 overflow-y-auto">
            {store.onlineOrderingHistory.map((h: Record<string, any>, i: number) => (
              <div key={i} className="p-2.5 rounded-xl border border-slate-100 bg-slate-50 flex items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900">
                    {h.newEnabled ? (isHindi ? 'चालू किया गया' : 'Enabled') : isHindi ? 'रोका गया' : 'Disabled'}
                  </span>{' '}
                  <span className="text-slate-500">• {h.changedByName || 'Retailer'}</span>
                  {h.reason && <div className="text-[11px] text-slate-500">{h.reason}</div>}
                </div>
                <span className="text-[10px] text-slate-400 shrink-0">{formatDateIST(h.timestamp)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {confirmDisableModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <Card className="p-5 max-w-md w-full space-y-3 border-rose-200">
            <div className="flex items-center gap-2 text-rose-700 font-black text-sm">
              <AlertTriangle className="w-5 h-5" />
              <span>{isHindi ? 'ऑनलाइन ऑर्डर रोकने की पुष्टि करें' : 'Confirm Pausing Online Ordering'}</span>
            </div>
            <p className="text-xs text-slate-600">
              {isHindi
                ? 'यदि आप ऑनलाइन ऑर्डर बंद करते हैं, तो आपके ग्राहकों को नया ऑनलाइन ऑर्डर करने की अनुमति नहीं मिलेगी जब तक आप इसे पुनः चालू नहीं करते।'
                : 'Customers will immediately be blocked from placing online orders or completing checkout until you re-enable online ordering.'}
            </p>
            <input
              value={closureReason}
              onChange={(e) => setClosureReason(e.target.value)}
              placeholder={isHindi ? 'कारण दर्ज करें (उदा. भारी भीड़ / स्टॉक जांच)' : 'Reason shown to customers (e.g. Heavy rush / Inventory recount)'}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setConfirmDisableModal(false)}>
                {isHindi ? 'रद्द करें' : 'Keep Active'}
              </Button>
              <Button
                size="sm"
                disabled={saving}
                onClick={() => void commitToggle(false, tempClosed, closureReason || 'Paused by retailer')}
              >
                {saving ? '...' : isHindi ? 'हाँ, ऑर्डर रोकें' : 'Confirm Pause'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

/* 12. Store Preview */
function StorePreviewSection({
  defaultPincode,
  hasUnsaved,
  isHindi,
  onBackToEdit,
}: {
  defaultPincode: string;
  hasUnsaved: boolean;
  isHindi: boolean;
  onBackToEdit: () => void;
}) {
  const [simPin, setSimPin] = useState(defaultPincode || '462001');
  const [queryPin, setQueryPin] = useState(defaultPincode || '462001');

  const { data, isLoading } = useQuery({
    queryKey: ['retailer-store-preview', queryPin],
    queryFn: async () => (await api.get(`/retailer/store/preview?pincode=${encodeURIComponent(queryPin)}`)).data.data,
  });

  const s = data?.storefront;
  const products = Array.isArray(data?.products) ? data.products : [];

  return (
    <div className="space-y-4 text-xs">
      {hasUnsaved && (
        <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 flex items-center justify-between gap-2 font-semibold">
          <span>
            {isHindi
              ? 'चेतावनी: ग्राहक प्रीव्यू केवल डेटाबेस में सहेजे गए मान दिखाता है।'
              : 'Notice: Customer Preview reflects saved database records only.'}
          </span>
          <Button size="sm" variant="outline" onClick={onBackToEdit}>
            {isHindi ? 'संपादन पर लौटें' : 'Back to Edit'}
          </Button>
        </div>
      )}

      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-900">
            {isHindi ? 'ग्राहक स्टोरफ्रंट लाइव प्रीव्यू' : 'Live Customer Storefront Preview'}
          </h3>
          <p className="text-slate-500">
            {isHindi
              ? 'सटीक पिन कोड नियम, डिलीवरी शुल्क और सक्रिय उत्पाद देख रहे हैं।'
              : 'Simulate how customers in any PIN code experience your store profile, hours, charges & stock.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            maxLength={6}
            value={simPin}
            onChange={(e) => setSimPin(e.target.value.replace(/\D/g, ''))}
            placeholder="462001"
            className="w-28 px-3 py-1.5 border border-slate-300 rounded-xl font-mono font-bold"
          />
          <Button size="sm" onClick={() => setQueryPin(simPin.length === 6 ? simPin : defaultPincode)}>
            {isHindi ? 'पिन कोड टेस्ट करें' : 'Test PIN Code'}
          </Button>
          <Button size="sm" variant="outline" onClick={onBackToEdit}>
            {isHindi ? 'वापस संपादित करें' : 'Back to Edit'}
          </Button>
        </div>
      </Card>

      {isLoading || !s ? (
        <Card className="p-8 text-center text-slate-400">{isHindi ? 'प्रीव्यू लोड हो रहा है...' : 'Rendering storefront preview...'}</Card>
      ) : (
        <Card className="overflow-hidden">
          {s.bannerImage && (
            <img src={s.bannerImage} alt={s.displayName || s.name} className="w-full h-44 object-cover" />
          )}
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                {s.shopPhotoUrl ? (
                  <img src={s.shopPhotoUrl} alt={s.name} className="w-16 h-16 rounded-2xl object-cover border border-slate-200" />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-blue-600 text-white font-black text-xl flex items-center justify-center">
                    {(s.name || 'S')[0]}
                  </div>
                )}
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-lg font-black text-slate-900">{s.displayName || s.name}</h4>
                    <Badge tone={s.canOrder ? 'green' : 'red'}>
                      {s.canOrder ? (isHindi ? 'ऑर्डर उपलब्ध' : 'Open for Orders') : s.unavailableReason || 'Unavailable'}
                    </Badge>
                  </div>
                  <p className="text-slate-500 mt-0.5">
                    {s.shopType} • {s.address}, {s.city} - {s.pincode}
                  </p>
                  {s.description && <p className="text-slate-600 mt-1 max-w-2xl">{s.description}</p>}
                </div>
              </div>
              <div className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 font-black">
                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                <span>{Number(s.ratingAvg || 4.5).toFixed(1)}</span>
              </div>
            </div>

            <div className="grid sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
              <div className="p-3 rounded-xl bg-slate-50">
                <div className="text-slate-500">{isHindi ? 'चयनित पिन सेवा' : `Service in ${data.simulatedPincode}`}</div>
                <div className="font-black text-slate-900 mt-0.5">
                  {s.isServiceableForPincode ? (isHindi ? 'डिलीवरी उपलब्ध' : 'Serviceable ✓') : isHindi ? 'क्षेत्र से बाहर' : 'Not Serviceable ✕'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50">
                <div className="text-slate-500">{isHindi ? 'अनुमानित डिलीवरी' : 'Delivery ETA & Fee'}</div>
                <div className="font-black text-slate-900 mt-0.5">
                  {s.estimatedDeliveryMins} mins • {formatINR(s.deliveryFeePaise || 0)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50">
                <div className="text-slate-500">{isHindi ? 'न्यूनतम ऑर्डर / मुफ्त' : 'Min Order / Free ≥'}</div>
                <div className="font-black text-slate-900 mt-0.5">
                  {formatINR(s.minOrderPaise || 0)} / {formatINR(s.freeDeliveryAbovePaise || 0)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50">
                <div className="text-slate-500">{isHindi ? 'पिकअप एवं समय' : 'Pickup & Hours'}</div>
                <div className="font-black text-slate-900 mt-0.5">
                  {s.pickupEnabled ? (isHindi ? 'पिकअप चालू' : 'Pickup Available') : isHindi ? 'पिकअप बंद' : 'No Pickup'} •{' '}
                  {s.opensAt ? `${s.opensAt}–${s.closesAt}` : s.operatingHours?.open ? `${s.operatingHours.open}–${s.operatingHours.close}` : 'Schedule'}
                </div>
              </div>
            </div>

            <div>
              <h5 className="font-black text-slate-900 mb-2">
                {isHindi ? 'ग्राहक कैटलॉग (इन-स्टॉक)' : 'Customer-Visible In-Stock Products'} ({products.length})
              </h5>
              {!products.length ? (
                <p className="text-slate-400 py-4">{isHindi ? 'अभी कोई सक्रिय इन-स्टॉक उत्पाद नहीं है।' : 'No active in-stock products visible to customers yet.'}</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {products.slice(0, 8).map((p: Record<string, any>) => (
                    <div key={p._id} className="p-3 rounded-xl border border-slate-200 bg-white space-y-1">
                      {p.images?.[0] && (
                        <img src={p.images[0]} alt={p.name} className="w-full h-24 object-cover rounded-lg mb-1" />
                      )}
                      <div className="font-bold text-slate-900 truncate">{p.name}</div>
                      <div className="text-[11px] text-slate-500">{p.packSize} • Stock {p.availableStock}</div>
                      <div className="font-black text-blue-700">{formatINR(p.sellingPricePaise)}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
