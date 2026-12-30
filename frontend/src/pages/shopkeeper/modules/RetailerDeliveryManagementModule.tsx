import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  IndianRupee,
  MapPin,
  MapPinned,
  Navigation,
  PackageCheck,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Truck,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, getApiError } from '../../../services/api';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';
import { Badge, Button, Card } from '../../../components/ui/Primitives';
import { ImageUploadInput } from '../../../components/ui/ImageUploadInput';

export type DeliverySubTab =
  | 'dlv_dashboard'
  | 'dlv_staff_mgmt'
  | 'dlv_add_staff'
  | 'dlv_all_staff'
  | 'dlv_active_staff'
  | 'dlv_inactive_staff'
  | 'dlv_assignment'
  | 'dlv_assignment_history'
  | 'dlv_charges'
  | 'dlv_slots'
  | 'dlv_radius_areas'
  | 'dlv_pickup_orders'
  | 'dlv_tracking'
  | 'dlv_pod'
  | 'dlv_failed_returns'
  | 'dlv_performance'
  | 'dlv_notifications'
  | 'dlv_settings';

interface Props {
  activeSection: DeliverySubTab;
  onNavigateSection: (tab: DeliverySubTab) => void;
  isHindi: boolean;
  onNotifySuccess: (msg: string) => void;
  onNotifyError: (msg: string) => void;
}

const DATE_PRESETS = [
  { id: 'today', en: 'Today', hi: 'आज' },
  { id: 'yesterday', en: 'Yesterday', hi: 'कल' },
  { id: 'last_7_days', en: 'Last 7 Days', hi: 'पिछले 7 दिन' },
  { id: 'last_30_days', en: 'Last 30 Days', hi: 'पिछले 30 दिन' },
  { id: 'this_month', en: 'This Month', hi: 'इस माह' },
  { id: 'last_month', en: 'Last Month', hi: 'पिछला माह' },
  { id: 'this_year', en: 'This Year', hi: 'इस वर्ष' },
  { id: 'custom', en: 'Custom Range', hi: 'कस्टम तिथि' },
] as const;

const CHART_COLORS = ['#0284c7', '#10b981', '#f59e0b', '#6366f1', '#ef4444'];

function DeliveryBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    available: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    delivered: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    verified: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    accepted: 'bg-sky-50 text-sky-700 border-sky-200',
    assigned: 'bg-sky-50 text-sky-700 border-sky-200',
    in_transit: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    busy: 'bg-amber-50 text-amber-800 border-amber-200',
    on_break: 'bg-amber-50 text-amber-800 border-amber-200',
    pending: 'bg-amber-50 text-amber-800 border-amber-200',
    offline: 'bg-slate-100 text-slate-600 border-slate-200',
    inactive: 'bg-slate-100 text-slate-600 border-slate-200',
    failed: 'bg-rose-50 text-rose-700 border-rose-200',
    suspended: 'bg-rose-50 text-rose-700 border-rose-200',
    rejected: 'bg-rose-50 text-rose-700 border-rose-200',
  };
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border capitalize ${
        styles[status] || 'bg-slate-100 text-slate-700 border-slate-200'
      }`}
    >
      {String(status || '').replace(/_/g, ' ')}
    </span>
  );
}

export function RetailerDeliveryManagementModule({
  activeSection,
  onNavigateSection,
  isHindi,
  onNotifySuccess,
  onNotifyError,
}: Props) {
  const qc = useQueryClient();
  const [preset, setPreset] = useState<string>('this_month');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [staffSearch, setStaffSearch] = useState('');
  const [selectedStaffProfile, setSelectedStaffProfile] = useState<Record<string, unknown> | null>(null);

  // Add / Edit staff state
  const [staffForm, setStaffForm] = useState({
    fullName: '',
    mobile: '',
    email: '',
    password: '',
    profilePhotoUrl: '',
    address: '',
    city: 'Bhopal',
    state: 'Madhya Pradesh',
    pincode: '462001',
    emergencyContact: '',
    vehicleType: 'bike' as 'bike' | 'scooter' | 'mini_truck' | 'tempo' | 'bicycle' | 'van',
    vehicleNumber: '',
    licenseNumber: '',
    serviceablePincodes: '462001',
  });
  const [savingStaff, setSavingStaff] = useState(false);

  // Assignment state
  const [assignPartnerByOrder, setAssignPartnerByOrder] = useState<Record<string, string>>({});
  const [reassignReasonByOrder, setReassignReasonByOrder] = useState<Record<string, string>>({});

  // Delivery charge rule form
  const [chargeForm, setChargeForm] = useState({
    chargeName: '',
    chargeType: 'fixed' as 'fixed' | 'distance_based' | 'order_value_based' | 'free_above' | 'pincode_based' | 'area_based' | 'pickup_charge',
    pincode: '',
    areaName: '',
    baseRupees: '25',
    perKmRupees: '5',
    minOrderRupees: '0',
    freeAboveRupees: '',
  });
  const [chargePreviewRupees, setChargePreviewRupees] = useState('500');
  const [chargePreviewPin, setChargePreviewPin] = useState('462001');
  const [chargePreviewResult, setChargePreviewResult] = useState<Record<string, unknown> | null>(null);

  // Delivery slot form
  const [slotForm, setSlotForm] = useState({
    slotName: 'Morning Express',
    slotType: 'both' as 'delivery' | 'pickup' | 'both',
    startTime: '08:00',
    endTime: '11:00',
    maxCapacity: '20',
    minPrepTimeMins: '20',
    cutoffMinsBeforeStart: '30',
  });

  // Service area state
  const [radiusInput, setRadiusInput] = useState('6');
  const [pinsInput, setPinsInput] = useState('462001');
  const [restrictedPinsInput, setRestrictedPinsInput] = useState('');

  // Pickup & POD state
  const [pickupCodeInputs, setPickupCodeInputs] = useState<Record<string, string>>({});
  const [podOtpInputs, setPodOtpInputs] = useState<Record<string, string>>({});
  const [podPhotoInputs, setPodPhotoInputs] = useState<Record<string, string>>({});
  const [podRecipientInputs, setPodRecipientInputs] = useState<Record<string, string>>({});

  // Failed & Return state
  const [failNoteInputs, setFailNoteInputs] = useState<Record<string, string>>({});

  // Delivery settings form
  const [settingsForm, setSettingsForm] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    const handler = () => {
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] || '').startsWith('retailer-dlv-') });
    };
    window.addEventListener('rh:retailer-delivery-event', handler);
    return () => window.removeEventListener('rh:retailer-delivery-event', handler);
  }, [qc]);

  const dateParams = {
    preset,
    startDate: preset === 'custom' && startDate ? startDate : undefined,
    endDate: preset === 'custom' && endDate ? endDate : undefined,
  };

  const { data: dashData, isLoading: loadingDash, refetch: refetchDash } = useQuery({
    queryKey: ['retailer-dlv-dashboard', dateParams],
    queryFn: async () => (await api.get('/retailer/delivery/dashboard', { params: dateParams })).data.data,
  });

  const staffFilterParam =
    activeSection === 'dlv_active_staff'
      ? 'active'
      : activeSection === 'dlv_inactive_staff'
      ? 'inactive'
      : 'all';

  const { data: staffList = [], refetch: refetchStaff } = useQuery({
    queryKey: ['retailer-dlv-staff', staffFilterParam, staffSearch],
    queryFn: async () =>
      (
        await api.get('/retailer/delivery/staff', {
          params: { filter: staffFilterParam, search: staffSearch || undefined },
        })
      ).data.data,
    enabled:
      ['dlv_staff_mgmt', 'dlv_all_staff', 'dlv_active_staff', 'dlv_inactive_staff', 'dlv_assignment'].includes(
        activeSection
      ),
  });

  const { data: assignmentData, refetch: refetchAssignments } = useQuery({
    queryKey: ['retailer-dlv-awaiting'],
    queryFn: async () => (await api.get('/retailer/delivery/orders/awaiting-assignment')).data.data,
    enabled: activeSection === 'dlv_assignment',
  });

  const { data: assignmentHistory = [] } = useQuery({
    queryKey: ['retailer-dlv-assign-history'],
    queryFn: async () => (await api.get('/retailer/delivery/assignments/history')).data.data,
    enabled: activeSection === 'dlv_assignment_history',
  });

  const { data: chargesData, refetch: refetchCharges } = useQuery({
    queryKey: ['retailer-dlv-charges'],
    queryFn: async () => (await api.get('/retailer/delivery/charges')).data.data,
    enabled: activeSection === 'dlv_charges',
  });

  const { data: slotsData, refetch: refetchSlots } = useQuery({
    queryKey: ['retailer-dlv-slots'],
    queryFn: async () => (await api.get('/retailer/delivery/slots')).data.data,
    enabled: activeSection === 'dlv_slots',
  });

  const { data: areaData, refetch: refetchAreas } = useQuery({
    queryKey: ['retailer-dlv-areas'],
    queryFn: async () => (await api.get('/retailer/delivery/service-areas')).data.data,
    enabled: activeSection === 'dlv_radius_areas',
  });

  useEffect(() => {
    if (areaData) {
      setRadiusInput(String(areaData.deliveryRadiusKm || 6));
      setPinsInput((areaData.serviceablePincodes || []).join(', '));
      setRestrictedPinsInput((areaData.restrictedPincodes || []).join(', '));
    }
  }, [areaData]);

  const { data: pickupOrders = [], refetch: refetchPickups } = useQuery({
    queryKey: ['retailer-dlv-pickups'],
    queryFn: async () => (await api.get('/retailer/delivery/pickup-orders')).data.data,
    enabled: activeSection === 'dlv_pickup_orders',
  });

  const { data: trackingDeliveries = [], refetch: refetchTracking } = useQuery({
    queryKey: ['retailer-dlv-tracking'],
    queryFn: async () => (await api.get('/retailer/delivery/tracking')).data.data,
    enabled: activeSection === 'dlv_tracking',
  });

  const { data: podData, refetch: refetchPod } = useQuery({
    queryKey: ['retailer-dlv-pod'],
    queryFn: async () => (await api.get('/retailer/delivery/pod')).data.data,
    enabled: activeSection === 'dlv_pod',
  });

  const { data: failedReturns = [], refetch: refetchFailed } = useQuery({
    queryKey: ['retailer-dlv-failed'],
    queryFn: async () => (await api.get('/retailer/delivery/failed-returns')).data.data,
    enabled: activeSection === 'dlv_failed_returns',
  });

  const { data: perfData } = useQuery({
    queryKey: ['retailer-dlv-perf', dateParams],
    queryFn: async () => (await api.get('/retailer/delivery/performance', { params: dateParams })).data.data,
    enabled: activeSection === 'dlv_performance',
  });

  const { data: notifications = [] } = useQuery({
    queryKey: ['retailer-dlv-notifs'],
    queryFn: async () => (await api.get('/retailer/delivery/notifications')).data.data,
    enabled: activeSection === 'dlv_notifications',
  });

  const { data: settingsData, refetch: refetchSettings } = useQuery({
    queryKey: ['retailer-dlv-settings'],
    queryFn: async () => (await api.get('/retailer/delivery/settings')).data.data,
    enabled: activeSection === 'dlv_settings',
  });

  useEffect(() => {
    if (settingsData?.settings && !settingsForm) {
      setSettingsForm(settingsData.settings);
    }
  }, [settingsData?.settings, settingsForm]);

  const kpis = dashData?.kpis || {};
  const charts = dashData?.charts || {};

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingStaff(true);
    try {
      await api.post('/retailer/delivery/staff', {
        ...staffForm,
        serviceablePincodes: staffForm.serviceablePincodes
          .split(',')
          .map((x) => x.trim())
          .filter((x) => /^\d{6}$/.test(x)),
      });
      onNotifySuccess(isHindi ? 'डिलीवरी स्टाफ सफलतापूर्वक जोड़ा गया' : 'Delivery staff registered and linked to your store');
      setStaffForm({
        ...staffForm,
        fullName: '',
        mobile: '',
        email: '',
        password: '',
        vehicleNumber: '',
        licenseNumber: '',
      });
      await refetchStaff();
      await refetchDash();
      onNavigateSection('dlv_all_staff');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setSavingStaff(false);
    }
  };

  const handleAssignOrder = async (orderId: string, method: 'manual' | 'suggested' | 'auto') => {
    try {
      await api.post('/retailer/delivery/assignments', {
        orderId,
        deliveryPartnerId: method === 'manual' ? assignPartnerByOrder[orderId] : undefined,
        assignmentMethod: method,
      });
      onNotifySuccess(isHindi ? 'ऑर्डर डिलीवरी स्टाफ को असाइन किया गया' : 'Order assigned to delivery staff');
      await refetchAssignments();
      await refetchDash();
    } catch (err) {
      onNotifyError(getApiError(err));
    }
  };

  const handleReassignOrder = async (orderId: string) => {
    try {
      await api.post(`/retailer/delivery/assignments/${orderId}/reassign`, {
        newDeliveryPartnerId: assignPartnerByOrder[orderId],
        reason: reassignReasonByOrder[orderId] || 'Store operational reassignment',
      });
      onNotifySuccess(isHindi ? 'डिलीवरी पुनः असाइन की गई' : 'Delivery reassigned cleanly with history logged');
      await refetchAssignments();
    } catch (err) {
      onNotifyError(getApiError(err));
    }
  };

  const handleCreateChargeRule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/retailer/delivery/charges', {
        chargeName: chargeForm.chargeName,
        chargeType: chargeForm.chargeType,
        pincode: chargeForm.pincode || undefined,
        areaName: chargeForm.areaName || undefined,
        baseChargePaise: toPaiseInput(Number(chargeForm.baseRupees || 0)),
        perKmChargePaise: toPaiseInput(Number(chargeForm.perKmRupees || 0)),
        minOrderPaise: toPaiseInput(Number(chargeForm.minOrderRupees || 0)),
        freeDeliveryThresholdPaise: chargeForm.freeAboveRupees ? toPaiseInput(Number(chargeForm.freeAboveRupees)) : undefined,
        isActive: true,
      });
      setChargeForm({ ...chargeForm, chargeName: '' });
      onNotifySuccess(isHindi ? 'डिलीवरी शुल्क नियम बनाया गया' : 'Delivery charge rule saved');
      await refetchCharges();
    } catch (err) {
      onNotifyError(getApiError(err));
    }
  };

  const handleCreateSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/retailer/delivery/slots', {
        slotName: slotForm.slotName,
        slotType: slotForm.slotType,
        startTime: slotForm.startTime,
        endTime: slotForm.endTime,
        maxOrders: Number(slotForm.maxCapacity || 15),
        maxCapacity: Number(slotForm.maxCapacity || 15),
        minPrepTimeMins: Number(slotForm.minPrepTimeMins || 20),
        cutoffMinsBeforeStart: Number(slotForm.cutoffMinsBeforeStart || 30),
        isActive: true,
      });
      onNotifySuccess(isHindi ? 'डिलीवरी स्लॉट बनाया गया' : 'Delivery slot added');
      await refetchSlots();
    } catch (err) {
      onNotifyError(getApiError(err));
    }
  };

  const dashboardCards = [
    { label: isHindi ? 'कुल डिलीवरी स्टाफ' : 'Total Staff', value: kpis.totalDeliveryStaff || 0, tab: 'dlv_all_staff' as DeliverySubTab, tone: 'text-slate-900' },
    { label: isHindi ? 'सक्रिय स्टाफ' : 'Active Staff', value: kpis.activeDeliveryStaff || 0, tab: 'dlv_active_staff' as DeliverySubTab, tone: 'text-emerald-700' },
    { label: isHindi ? 'निष्क्रिय स्टाफ' : 'Inactive Staff', value: kpis.inactiveDeliveryStaff || 0, tab: 'dlv_inactive_staff' as DeliverySubTab, tone: 'text-slate-600' },
    { label: isHindi ? 'उपलब्ध स्टाफ' : 'Available Staff', value: kpis.availableDeliveryStaff || 0, tab: 'dlv_active_staff' as DeliverySubTab, tone: 'text-teal-700' },
    { label: isHindi ? 'व्यस्त स्टाफ' : 'Busy Staff', value: kpis.busyDeliveryStaff || 0, tab: 'dlv_active_staff' as DeliverySubTab, tone: 'text-amber-700' },
    { label: isHindi ? 'असाइनमेंट लंबित' : 'Awaiting Assignment', value: kpis.ordersAwaitingAssignment || 0, tab: 'dlv_assignment' as DeliverySubTab, tone: 'text-blue-700' },
    { label: isHindi ? 'असाइन किए गए ऑर्डर' : 'Assigned Orders', value: kpis.ordersAssigned || 0, tab: 'dlv_assignment' as DeliverySubTab, tone: 'text-sky-700' },
    { label: isHindi ? 'पिकअप के लिए तैयार' : 'Ready for Pickup', value: kpis.ordersReadyForPickup || 0, tab: 'dlv_pickup_orders' as DeliverySubTab, tone: 'text-indigo-700' },
    { label: isHindi ? 'पिक अप हुए' : 'Picked Up', value: kpis.ordersPickedUp || 0, tab: 'dlv_tracking' as DeliverySubTab, tone: 'text-violet-700' },
    { label: isHindi ? 'आउट फॉर डिलीवरी' : 'Out for Delivery', value: kpis.ordersOutForDelivery || 0, tab: 'dlv_tracking' as DeliverySubTab, tone: 'text-cyan-700' },
    { label: isHindi ? 'सफल डिलीवरी' : 'Delivered Orders', value: kpis.successfullyDeliveredOrders || 0, tab: 'dlv_pod' as DeliverySubTab, tone: 'text-emerald-700' },
    { label: isHindi ? 'विफल डिलीवरी' : 'Failed Deliveries', value: kpis.failedDeliveries || 0, tab: 'dlv_failed_returns' as DeliverySubTab, tone: 'text-rose-700' },
    { label: isHindi ? 'रिटर्न डिलीवरी' : 'Returned Deliveries', value: kpis.returnedDeliveries || 0, tab: 'dlv_failed_returns' as DeliverySubTab, tone: 'text-orange-700' },
    { label: isHindi ? 'स्टोर पिकअप ऑर्डर' : 'Customer Pickup Orders', value: kpis.customerPickupOrders || 0, tab: 'dlv_pickup_orders' as DeliverySubTab, tone: 'text-purple-700' },
    { label: isHindi ? 'कुल डिलीवरी शुल्क' : 'Delivery Charges Collected', value: formatINR(kpis.totalDeliveryChargesPaise || 0), tab: 'dlv_charges' as DeliverySubTab, tone: 'text-slate-900' },
    { label: isHindi ? 'औसत डिलीवरी समय' : 'Avg Delivery Time', value: `${kpis.avgDeliveryTimeMins || 0} min`, tab: 'dlv_performance' as DeliverySubTab, tone: 'text-blue-700' },
  ];

  return (
    <div className="space-y-6">
      {/* Header + Attached Light Filter Dock */}
      <div className="space-y-0">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F2A6B] via-[#1D4ED8] to-[#0284C7] p-5 sm:p-6 text-white shadow-xl">
          <div className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-white/10 blur-2xl" />
          <div className="pointer-events-none absolute -bottom-16 left-1/3 h-40 w-40 rounded-full bg-sky-300/15 blur-2xl" />

          <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-sky-100 backdrop-blur-xs">
                <Truck className="w-3.5 h-3.5" />
                {isHindi ? 'मॉड्यूल 14 • डिलीवरी प्रबंधन' : 'Module 14 • Delivery & Fulfillment Control'}
              </div>
              <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white mt-2">
                {isHindi ? 'डिलीवरी स्टाफ, असाइनमेंट, स्लॉट, क्षेत्र व लाइव POD' : 'Fleet Dispatch, Dynamic Charges, Slots & Secure POD'}
              </h2>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => refetchDash()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 px-3.5 py-2 text-xs font-bold text-white border border-white/25 backdrop-blur-xs transition-all cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> {isHindi ? 'रीफ्रेश' : 'Refresh'}
              </button>
              <button
                type="button"
                onClick={() => onNavigateSection('dlv_add_staff')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-sky-50 px-3.5 py-2 text-xs font-extrabold text-blue-900 shadow-sm transition-all cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" /> {isHindi ? 'स्टाफ जोड़ें' : 'Add Rider'}
              </button>
            </div>
          </div>
        </div>

        <Card className="-mt-3 mx-1 sm:mx-2 p-3 sm:p-4 bg-white/95 backdrop-blur-md border-sky-100/90 shadow-lg relative z-10">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="w-4 h-4 text-blue-600 mr-1" />
            {DATE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  preset === p.id
                    ? 'bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-sm'
                    : 'bg-slate-100/90 text-slate-600 hover:bg-sky-50 hover:text-blue-700'
                }`}
              >
                {isHindi ? p.hi : p.en}
              </button>
            ))}
            {preset === 'custom' && (
              <div className="flex gap-2 items-center ml-auto">
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-900 bg-white" />
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-900 bg-white" />
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Quick Sub-nav */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {(
          [
            ['dlv_dashboard', isHindi ? 'डैशबोर्ड' : 'Dashboard'],
            ['dlv_staff_mgmt', isHindi ? 'स्टाफ प्रबंधन' : 'Staff Mgmt'],
            ['dlv_add_staff', isHindi ? 'स्टाफ जोड़ें' : 'Add Staff'],
            ['dlv_all_staff', isHindi ? 'सभी स्टाफ' : 'All Staff'],
            ['dlv_active_staff', isHindi ? 'सक्रिय' : 'Active'],
            ['dlv_inactive_staff', isHindi ? 'निष्क्रिय' : 'Inactive'],
            ['dlv_assignment', isHindi ? 'असाइनमेंट' : 'Assign Orders'],
            ['dlv_assignment_history', isHindi ? 'असाइनमेंट इतिहास' : 'Assign History'],
            ['dlv_charges', isHindi ? 'डिलीवरी शुल्क' : 'Charges'],
            ['dlv_slots', isHindi ? 'स्लॉट' : 'Slots'],
            ['dlv_radius_areas', isHindi ? 'त्रिज्या व क्षेत्र' : 'Radius & Areas'],
            ['dlv_pickup_orders', isHindi ? 'पिकअप ऑर्डर' : 'Pickup Orders'],
            ['dlv_tracking', isHindi ? 'लाइव ट्रैकिंग' : 'Tracking'],
            ['dlv_pod', isHindi ? 'डिलीवरी प्रमाण (POD)' : 'POD Verification'],
            ['dlv_failed_returns', isHindi ? 'विफल व रिटर्न' : 'Failed & Returns'],
            ['dlv_performance', isHindi ? 'प्रदर्शन विश्लेषण' : 'Performance'],
            ['dlv_notifications', isHindi ? 'सूचनाएं' : 'Notifications'],
            ['dlv_settings', isHindi ? 'सेटिंग्स' : 'Settings'],
          ] as Array<[DeliverySubTab, string]>
        ).map(([tabId, label]) => (
          <button
            key={tabId}
            type="button"
            onClick={() => onNavigateSection(tabId)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border ${
              activeSection === tabId ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 1. DELIVERY DASHBOARD (16 KPIs + 8 CHARTS) */}
      {activeSection === 'dlv_dashboard' && (
        <div className="space-y-6">
          {loadingDash && <Card className="p-6 text-center text-xs text-slate-500">Loading live delivery metrics...</Card>}
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
            {dashboardCards.map((c) => (
              <button
                key={c.label}
                type="button"
                onClick={() => onNavigateSection(c.tab)}
                className="text-left p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-blue-400 transition"
              >
                <div className="text-[11px] font-bold text-slate-500 truncate">{c.label}</div>
                <div className={`text-lg font-black mt-1 ${c.tone}`}>{c.value}</div>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-4">
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-2">1. Daily Deliveries</h4>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={charts.dailyDeliveries || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Area type="monotone" dataKey="delivered" stroke="#10b981" fill="#bbf7d0" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-2">2. Weekly Deliveries</h4>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.weeklyDeliveries || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="week" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="delivered" fill="#0284c7" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-2">3. Monthly Deliveries</h4>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.monthlyDeliveries || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="delivered" fill="#6366f1" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-2">4. Successful vs Failed</h4>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.successVsFailed || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="delivered" name="Delivered" fill="#10b981" />
                    <Bar dataKey="failed" name="Failed" fill="#ef4444" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-2">5. Delivery Staff Performance</h4>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.staffPerformance || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="completed" name="Completed" fill="#0ea5e9" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-2">6. Delivery Status Distribution</h4>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={charts.statusDistribution || []} dataKey="count" nameKey="status" cx="50%" cy="50%" outerRadius={60} label>
                      {(charts.statusDistribution || []).map((_: unknown, idx: number) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-2">7. Delivery Charges Collection</h4>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.deliveryChargesCollection || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(v / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: number) => formatINR(v)} />
                    <Bar dataKey="chargesPaise" name="Delivery Fees" fill="#f59e0b" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-2">8. Avg Delivery Time (min)</h4>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={charts.avgDeliveryCompletionTime || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Area type="monotone" dataKey="avgMins" name="Avg Mins" stroke="#6366f1" fill="#e0e7ff" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* 3. ADD DELIVERY STAFF */}
      {activeSection === 'dlv_add_staff' && (
        <Card className="p-5">
          <h3 className="text-sm font-black text-slate-900 mb-4 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-blue-600" /> Register Store Delivery Staff
          </h3>
          <form onSubmit={handleAddStaff} className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <input required placeholder="Full Name" value={staffForm.fullName} onChange={(e) => setStaffForm({ ...staffForm, fullName: e.target.value })} className="px-3 py-2 border rounded-xl" />
            <input required placeholder="Mobile Number (10 digits)" value={staffForm.mobile} onChange={(e) => setStaffForm({ ...staffForm, mobile: e.target.value })} className="px-3 py-2 border rounded-xl" />
            <input placeholder="Email Address (optional)" value={staffForm.email} onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })} className="px-3 py-2 border rounded-xl" />
            <select value={staffForm.vehicleType} onChange={(e) => setStaffForm({ ...staffForm, vehicleType: e.target.value as typeof staffForm.vehicleType })} className="px-3 py-2 border rounded-xl bg-white">
              <option value="bike">Bike</option>
              <option value="scooter">Scooter</option>
              <option value="bicycle">Bicycle</option>
              <option value="mini_truck">Mini Truck</option>
              <option value="tempo">Tempo</option>
              <option value="van">Delivery Van</option>
            </select>
            <input required placeholder="Vehicle Registration Number" value={staffForm.vehicleNumber} onChange={(e) => setStaffForm({ ...staffForm, vehicleNumber: e.target.value.toUpperCase() })} className="px-3 py-2 border rounded-xl uppercase" />
            <input required placeholder="Driving Licence Number" value={staffForm.licenseNumber} onChange={(e) => setStaffForm({ ...staffForm, licenseNumber: e.target.value.toUpperCase() })} className="px-3 py-2 border rounded-xl uppercase" />
            <input placeholder="Address" value={staffForm.address} onChange={(e) => setStaffForm({ ...staffForm, address: e.target.value })} className="px-3 py-2 border rounded-xl" />
            <input placeholder="Emergency Contact" value={staffForm.emergencyContact} onChange={(e) => setStaffForm({ ...staffForm, emergencyContact: e.target.value })} className="px-3 py-2 border rounded-xl" />
            <input placeholder="Serviceable PIN Codes (comma-separated)" value={staffForm.serviceablePincodes} onChange={(e) => setStaffForm({ ...staffForm, serviceablePincodes: e.target.value })} className="px-3 py-2 border rounded-xl" />
            <div className="sm:col-span-3">
              <ImageUploadInput
                folder="kiranasetu/delivery-staff"
                value={staffForm.profilePhotoUrl}
                onUploaded={(url) => setStaffForm({ ...staffForm, profilePhotoUrl: url })}
                label="Staff Profile Photo (optional)"
              />
            </div>
            <div className="sm:col-span-3 flex justify-end">
              <Button type="submit" disabled={savingStaff}>{savingStaff ? 'Saving...' : 'Save Delivery Staff'}</Button>
            </div>
          </form>
        </Card>
      )}

      {/* 2, 4, 5, 6. DELIVERY STAFF LISTS & PROFILE MANAGEMENT */}
      {['dlv_staff_mgmt', 'dlv_all_staff', 'dlv_active_staff', 'dlv_inactive_staff'].includes(activeSection) && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 items-center justify-between">
            <input
              value={staffSearch}
              onChange={(e) => setStaffSearch(e.target.value)}
              placeholder="Search rider name, mobile, vehicle #..."
              className="px-3 py-2 rounded-xl border text-xs bg-white w-72"
            />
            <Button size="sm" onClick={() => onNavigateSection('dlv_add_staff')}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Add Delivery Staff
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {staffList.map((s: Record<string, unknown>) => (
              <Card key={String(s._id)} className="p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-black text-sm text-slate-900">{String(s.fullName)}</div>
                    <div className="text-slate-500">{String(s.staffCode || '')} • {String(s.mobile)}</div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <DeliveryBadge status={String(s.availabilityStatus || 'available')} />
                    <DeliveryBadge status={String(s.employmentStatus || 'active')} />
                  </div>
                </div>
                <div className="text-slate-600 space-y-0.5">
                  <div>Vehicle: <strong>{String(s.vehicleType)}</strong> ({String(s.vehicleNumber)})</div>
                  <div>Delivered: <strong>{Number(s.totalDeliveries || 0)}</strong> • Failed: <strong>{Number(s.failedDeliveries || 0)}</strong> • Avg: <strong>{Number(s.avgDeliveryTimeMins || 0)} min</strong></div>
                  <div>PINs: {(Array.isArray(s.serviceablePincodes) ? s.serviceablePincodes : []).join(', ')}</div>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const prof = (await api.get(`/retailer/delivery/staff/${String(s._id)}/profile`)).data.data;
                      setSelectedStaffProfile(prof);
                    }}
                  >
                    Profile & History
                  </Button>
                  {s.employmentStatus === 'active' ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await api.put(`/retailer/delivery/staff/${String(s._id)}`, { employmentStatus: 'inactive' });
                        onNotifySuccess('Delivery staff deactivated cleanly');
                        await refetchStaff();
                      }}
                    >
                      Deactivate
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      onClick={async () => {
                        await api.put(`/retailer/delivery/staff/${String(s._id)}`, { employmentStatus: 'active' });
                        onNotifySuccess('Delivery staff reactivated cleanly');
                        await refetchStaff();
                      }}
                    >
                      Activate
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
          {!staffList.length && <Card className="p-8 text-center text-xs text-slate-400">No delivery staff matching filter.</Card>}
          {selectedStaffProfile && (
            <Card className="p-5 space-y-2 text-xs bg-slate-50 border-blue-200">
              <div className="flex items-center justify-between">
                <h4 className="font-black text-sm">Staff Delivery History ({String((selectedStaffProfile.staff as Record<string, unknown>)?.fullName || '')})</h4>
                <Button size="sm" variant="outline" onClick={() => setSelectedStaffProfile(null)}>Close</Button>
              </div>
              <p>Total Assignments Logged: <strong>{((selectedStaffProfile.assignments as unknown[]) || []).length}</strong> • Historical Deliveries: <strong>{((selectedStaffProfile.deliveries as unknown[]) || []).length}</strong></p>
            </Card>
          )}
        </div>
      )}

      {/* 7. DELIVERY ASSIGNMENT */}
      {activeSection === 'dlv_assignment' && (
        <Card className="p-5 space-y-4">
          <h3 className="text-sm font-black text-slate-900">Assign & Reassign Eligible Home Delivery Orders</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500">
                  <th className="py-2 pr-3">Order #</th>
                  <th className="py-2 pr-3">Customer / PIN</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2 pr-3">Assign Rider</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(assignmentData?.orders || []).map((o: Record<string, unknown>) => {
                  const deliv = o.deliveryRecord as Record<string, unknown> | null;
                  const alreadyAssigned = deliv && deliv.deliveryPartnerId && deliv.status !== 'unassigned';
                  return (
                    <tr key={String(o._id)}>
                      <td className="py-2.5 pr-3 font-bold">{String(o.orderNumber)}</td>
                      <td className="py-2.5 pr-3">
                        {String(o.customerName)} ({String(o.customerMobile)})
                        <div className="text-slate-400">PIN: {String((o.deliveryAddress as Record<string, unknown>)?.pincode || '-')}</div>
                      </td>
                      <td className="py-2.5 pr-3"><DeliveryBadge status={String(deliv?.status || o.status)} /></td>
                      <td className="py-2.5 pr-3 text-right font-bold">{formatINR(Number(o.totalPaise || 0))}</td>
                      <td className="py-2.5 pr-3">
                        <select
                          value={assignPartnerByOrder[String(o._id)] || ''}
                          onChange={(e) => setAssignPartnerByOrder({ ...assignPartnerByOrder, [String(o._id)]: e.target.value })}
                          className="px-2 py-1.5 border rounded-xl bg-white"
                        >
                          <option value="">Select available rider...</option>
                          {(assignmentData?.availableStaff || []).map((s: Record<string, unknown>) => (
                            <option key={String(s._id)} value={String(s._id)}>
                              {String(s.fullName)} ({String(s.vehicleNumber)})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2.5 space-x-1.5 whitespace-nowrap">
                        {!alreadyAssigned ? (
                          <>
                            <Button size="sm" onClick={() => handleAssignOrder(String(o._id), 'manual')}>Assign</Button>
                            <Button size="sm" variant="outline" onClick={() => handleAssignOrder(String(o._id), 'suggested')}>Auto-Suggest</Button>
                          </>
                        ) : (
                          <>
                            <input
                              placeholder="Reassign reason"
                              value={reassignReasonByOrder[String(o._id)] || ''}
                              onChange={(e) => setReassignReasonByOrder({ ...reassignReasonByOrder, [String(o._id)]: e.target.value })}
                              className="px-2 py-1 border rounded-lg w-32"
                            />
                            <Button size="sm" variant="outline" onClick={() => handleReassignOrder(String(o._id))}>Reassign</Button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!(assignmentData?.orders?.length) && <p className="text-center text-xs text-slate-400 py-8">No orders currently awaiting delivery assignment.</p>}
          </div>
        </Card>
      )}

      {/* 8. ASSIGNMENT HISTORY */}
      {activeSection === 'dlv_assignment_history' && (
        <Card className="p-5">
          <h3 className="text-sm font-black text-slate-900 mb-3">Immutable Order Assignment & Reassignment Ledger</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500">
                  <th className="py-2 pr-3">Ref</th>
                  <th className="py-2 pr-3">Order #</th>
                  <th className="py-2 pr-3">Assigned Staff</th>
                  <th className="py-2 pr-3">Method</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Notes / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {assignmentHistory.map((h: Record<string, unknown>) => (
                  <tr key={String(h._id)}>
                    <td className="py-2.5 pr-3 font-bold">{String(h.assignmentRef)}</td>
                    <td className="py-2.5 pr-3">{String(h.orderNumber)}</td>
                    <td className="py-2.5 pr-3">{String((h.deliveryPartnerId as Record<string, unknown>)?.fullName || 'Rider')}</td>
                    <td className="py-2.5 pr-3 capitalize">{String(h.assignmentMethod)}</td>
                    <td className="py-2.5 pr-3"><DeliveryBadge status={String(h.status)} /></td>
                    <td className="py-2.5 text-slate-500">{String(h.reassignmentReason || h.rejectionReason || h.notes || '-')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 9. DELIVERY CHARGES */}
      {activeSection === 'dlv_charges' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900">Configurable Delivery Charge Rules</h3>
              <span className="text-xs text-slate-500">Admin Policy Max Fee: <strong>{formatINR(chargesData?.policy?.maxDeliveryFeePaise || 50000)}</strong></span>
            </div>
            <form onSubmit={handleCreateChargeRule} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <input required placeholder="Rule Name (e.g. Standard 462001)" value={chargeForm.chargeName} onChange={(e) => setChargeForm({ ...chargeForm, chargeName: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <select value={chargeForm.chargeType} onChange={(e) => setChargeForm({ ...chargeForm, chargeType: e.target.value as typeof chargeForm.chargeType })} className="px-3 py-2 border rounded-xl bg-white">
                <option value="fixed">Fixed Delivery Charge</option>
                <option value="distance_based">Distance-Based (Base + /km)</option>
                <option value="order_value_based">Order-Value Based</option>
                <option value="free_above">Free Above Threshold</option>
                <option value="pincode_based">PIN Code Specific</option>
                <option value="area_based">Area Specific</option>
                <option value="pickup_charge">Store Pickup Fee</option>
              </select>
              <input placeholder="Base Fee (₹)" type="number" min={0} value={chargeForm.baseRupees} onChange={(e) => setChargeForm({ ...chargeForm, baseRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input placeholder="Per-KM Fee (₹)" type="number" min={0} value={chargeForm.perKmRupees} onChange={(e) => setChargeForm({ ...chargeForm, perKmRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input placeholder="PIN Code (optional)" value={chargeForm.pincode} onChange={(e) => setChargeForm({ ...chargeForm, pincode: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input placeholder="Free Above Order (₹ optional)" type="number" min={0} value={chargeForm.freeAboveRupees} onChange={(e) => setChargeForm({ ...chargeForm, freeAboveRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <Button type="submit" className="sm:col-span-2">Create Charge Rule</Button>
            </form>
          </Card>

          <Card className="p-5 space-y-3 text-xs">
            <h4 className="font-black text-sm">Live Backend Charge Calculator Test</h4>
            <div className="flex flex-wrap gap-2 items-center">
              <input type="number" value={chargePreviewRupees} onChange={(e) => setChargePreviewRupees(e.target.value)} className="px-3 py-1.5 border rounded-xl w-32" placeholder="Order ₹" />
              <input value={chargePreviewPin} onChange={(e) => setChargePreviewPin(e.target.value)} className="px-3 py-1.5 border rounded-xl w-32" placeholder="PIN Code" />
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  try {
                    const res = (await api.post('/retailer/delivery/charges/preview', { subtotalPaise: toPaiseInput(Number(chargePreviewRupees)), pincode: chargePreviewPin })).data.data;
                    setChargePreviewResult(res);
                  } catch (err) {
                    onNotifyError(getApiError(err));
                  }
                }}
              >
                Calculate Delivery Fee
              </Button>
              {chargePreviewResult && (
                <span>
                  Calculated Charge: <strong>{formatINR(Number(chargePreviewResult.deliveryChargePaise || 0))}</strong> ({String(chargePreviewResult.appliedRuleName)})
                </span>
              )}
            </div>
            <div className="divide-y divide-slate-100">
              {(chargesData?.rules || []).map((r: Record<string, unknown>) => (
                <div key={String(r._id)} className="py-2 flex items-center justify-between">
                  <div>
                    <strong>{String(r.chargeName)}</strong> • <span className="capitalize">{String(r.chargeType).replace(/_/g, ' ')}</span>
                    {Boolean(r.pincode) && ` • PIN ${String(r.pincode)}`}
                  </div>
                  <div className="flex items-center gap-3">
                    <span>Base: {formatINR(Number(r.baseChargePaise || 0))}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await api.delete(`/retailer/delivery/charges/${String(r._id)}`);
                        await refetchCharges();
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* 10. DELIVERY SLOTS */}
      {activeSection === 'dlv_slots' && (
        <div className="space-y-4">
          <Card className="p-5">
            <h3 className="text-sm font-black text-slate-900 mb-3">Create Custom Delivery / Pickup Time Slot</h3>
            <form onSubmit={handleCreateSlot} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <input required placeholder="Slot Name" value={slotForm.slotName} onChange={(e) => setSlotForm({ ...slotForm, slotName: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <select value={slotForm.slotType} onChange={(e) => setSlotForm({ ...slotForm, slotType: e.target.value as typeof slotForm.slotType })} className="px-3 py-2 border rounded-xl bg-white">
                <option value="both">Delivery & Store Pickup</option>
                <option value="delivery">Home Delivery Only</option>
                <option value="pickup">Store Pickup Only</option>
              </select>
              <input type="time" value={slotForm.startTime} onChange={(e) => setSlotForm({ ...slotForm, startTime: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input type="time" value={slotForm.endTime} onChange={(e) => setSlotForm({ ...slotForm, endTime: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input type="number" placeholder="Max Capacity" value={slotForm.maxCapacity} onChange={(e) => setSlotForm({ ...slotForm, maxCapacity: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input type="number" placeholder="Cutoff Mins Before" value={slotForm.cutoffMinsBeforeStart} onChange={(e) => setSlotForm({ ...slotForm, cutoffMinsBeforeStart: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <Button type="submit" className="sm:col-span-2">Add Slot Window</Button>
            </form>
          </Card>

          <Card className="p-5">
            <h4 className="text-sm font-black text-slate-900 mb-3">Live Slot Capacity Schedule</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {(slotsData?.liveSlots || []).map((sl: Record<string, unknown>) => (
                <div key={String(sl.slotKey)} className="p-3 rounded-xl border border-slate-200 space-y-1">
                  <div className="font-bold text-slate-900">{String(sl.windowLabel)}</div>
                  <div className="text-slate-500">{String(sl.dateLabel)} ({String(sl.date)})</div>
                  <div>Booked: <strong>{Number(sl.bookedCount || 0)}</strong> / {Number(sl.capacity || 0)} • Remaining: <strong>{Number(sl.remainingCapacity || 0)}</strong></div>
                  <DeliveryBadge status={sl.available ? 'available' : 'offline'} />
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* 11. RADIUS & SERVICE AREAS */}
      {activeSection === 'dlv_radius_areas' && (
        <Card className="p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900">Delivery Radius & Geographical Serviceability</h3>
            <span>Admin Cap: <strong>{Number(areaData?.adminPolicy?.maxDeliveryRadiusKm || 50)} km</strong></span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="font-bold block mb-1">Max Delivery Radius (km)</label>
              <input type="number" step="0.5" value={radiusInput} onChange={(e) => setRadiusInput(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
            </div>
            <div>
              <label className="font-bold block mb-1">Serviceable PIN Codes</label>
              <input value={pinsInput} onChange={(e) => setPinsInput(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
            </div>
            <div>
              <label className="font-bold block mb-1">Restricted PIN Codes</label>
              <input value={restrictedPinsInput} onChange={(e) => setRestrictedPinsInput(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={async () => {
                try {
                  await api.put('/retailer/delivery/service-areas', {
                    deliveryRadiusKm: Number(radiusInput || 6),
                    serviceablePincodes: pinsInput.split(',').map((x) => x.trim()).filter((x) => /^\d{6}$/.test(x)),
                    restrictedPincodes: restrictedPinsInput.split(',').map((x) => x.trim()).filter((x) => /^\d{6}$/.test(x)),
                  });
                  onNotifySuccess('Delivery radius and serviceable areas updated');
                  await refetchAreas();
                } catch (err) {
                  onNotifyError(getApiError(err));
                }
              }}
            >
              Save Service Area Policy
            </Button>
          </div>
        </Card>
      )}

      {/* 12. PICKUP ORDERS */}
      {activeSection === 'dlv_pickup_orders' && (
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">Store Pickup Queue & Verification</h3>
          <div className="space-y-2 text-xs">
            {pickupOrders.map((o: Record<string, unknown>) => (
              <div key={String(o._id)} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-black text-sm">{String(o.orderNumber)} • {formatINR(Number(o.totalPaise || 0))}</div>
                  <div className="text-slate-500">Slot: {String(o.deliverySlotWindow || 'Walk-in / Selected Slot')} • Status: <DeliveryBadge status={String(o.status)} /></div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {o.status !== 'ready_for_pickup' && o.status !== 'delivered' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await api.post(`/retailer/delivery/pickup-orders/${String(o._id)}/ready`);
                        onNotifySuccess('Pickup code generated & sent to customer');
                        await refetchPickups();
                      }}
                    >
                      Mark Ready & Send Code
                    </Button>
                  )}
                  {o.status !== 'delivered' && (
                    <>
                      <input
                        placeholder="Customer Pickup Code"
                        value={pickupCodeInputs[String(o._id)] || ''}
                        onChange={(e) => setPickupCodeInputs({ ...pickupCodeInputs, [String(o._id)]: e.target.value })}
                        className="px-2.5 py-1.5 border rounded-xl w-36 font-mono"
                      />
                      <Button
                        size="sm"
                        onClick={async () => {
                          try {
                            await api.post(`/retailer/delivery/pickup-orders/${String(o._id)}/verify-collect`, {
                              pickupCode: pickupCodeInputs[String(o._id)] || '',
                            });
                            onNotifySuccess('Store pickup verified and marked Collected');
                            await refetchPickups();
                          } catch (err) {
                            onNotifyError(getApiError(err));
                          }
                        }}
                      >
                        Verify & Collect
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
            {!pickupOrders.length && <p className="text-center text-slate-400 py-8 text-xs">No Store Pickup orders recorded yet.</p>}
          </div>
        </Card>
      )}

      {/* 13. LIVE DELIVERY TRACKING */}
      {activeSection === 'dlv_tracking' && (
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900">Real-Time Delivery Tracking (Device GPS & Status)</h3>
            <Button size="sm" variant="outline" onClick={() => refetchTracking()}>Refresh Feed</Button>
          </div>
          <div className="space-y-3 text-xs">
            {trackingDeliveries.map((d: Record<string, unknown>) => {
              const ord = d.orderId as Record<string, unknown> | undefined;
              const partner = d.deliveryPartnerId as Record<string, unknown> | undefined;
              const loc = d.latestLocation as Record<string, unknown> | undefined;
              return (
                <div key={String(d._id)} className="p-3.5 rounded-xl border border-slate-200 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-black text-sm">{String(d.deliveryRef)} • Order {String(ord?.orderNumber || '')}</span>
                    <DeliveryBadge status={String(d.status)} />
                  </div>
                  <div className="text-slate-600">
                    Rider: <strong>{String(partner?.fullName || 'Unassigned')}</strong> {partner?.vehicleNumber ? `(${String(partner.vehicleNumber)})` : ''} • Drop: {String(d.dropAddress)}
                  </div>
                  {loc?.lat !== undefined ? (
                    <div className="text-emerald-700 font-bold flex items-center gap-1">
                      <Navigation className="w-3.5 h-3.5" /> Verified GPS: {String(loc.lat)}, {String(loc.lng)} (Captured {loc.capturedAt ? formatDateIST(String(loc.capturedAt)) : ''})
                    </div>
                  ) : (
                    <div className="text-slate-400">No live device GPS location shared yet by rider.</div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* 14. PROOF OF DELIVERY */}
      {activeSection === 'dlv_pod' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-900">Verify Proof of Delivery (Hashed OTP / Photo / Recipient)</h3>
            {(podData?.activeDeliveries || []).map((o: Record<string, unknown>) => (
              <div key={String(o._id)} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center gap-2 text-xs">
                <div className="font-bold mr-auto">{String(o.orderNumber)} • {formatINR(Number(o.totalPaise || 0))} • <DeliveryBadge status={String(o.status)} /></div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await api.post(`/retailer/delivery/pod/${String(o._id)}/generate-otp`);
                    onNotifySuccess('Hashed Delivery OTP sent to customer notification');
                    await refetchPod();
                  }}
                >
                  Generate OTP
                </Button>
                <input
                  placeholder="6-digit OTP"
                  value={podOtpInputs[String(o._id)] || ''}
                  onChange={(e) => setPodOtpInputs({ ...podOtpInputs, [String(o._id)]: e.target.value })}
                  className="px-2.5 py-1.5 border rounded-xl w-28 font-mono"
                />
                <input
                  placeholder="Recipient name"
                  value={podRecipientInputs[String(o._id)] || ''}
                  onChange={(e) => setPodRecipientInputs({ ...podRecipientInputs, [String(o._id)]: e.target.value })}
                  className="px-2.5 py-1.5 border rounded-xl w-32"
                />
                <input
                  placeholder="Photo URL (optional)"
                  value={podPhotoInputs[String(o._id)] || ''}
                  onChange={(e) => setPodPhotoInputs({ ...podPhotoInputs, [String(o._id)]: e.target.value })}
                  className="px-2.5 py-1.5 border rounded-xl w-40"
                />
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      await api.post(`/retailer/delivery/pod/${String(o._id)}/verify`, {
                        verificationMethod: podOtpInputs[String(o._id)] ? 'customer_otp' : 'authorized_staff',
                        otpCode: podOtpInputs[String(o._id)] || undefined,
                        proofImageUrl: podPhotoInputs[String(o._id)] || undefined,
                        recipientName: podRecipientInputs[String(o._id)] || undefined,
                      });
                      onNotifySuccess('POD verified & order marked Delivered');
                      await refetchPod();
                    } catch (err) {
                      onNotifyError(getApiError(err));
                    }
                  }}
                >
                  Verify & Complete
                </Button>
              </div>
            ))}
          </Card>

          <Card className="p-5">
            <h4 className="text-sm font-black text-slate-900 mb-3">POD Audit Log ({(podData?.proofs || []).length})</h4>
            <div className="space-y-2 text-xs">
              {(podData?.proofs || []).map((p: Record<string, unknown>) => (
                <div key={String(p._id)} className="p-2.5 rounded-xl border flex items-center justify-between">
                  <div>
                    <strong>{String(p.proofRef)}</strong> • Order {String(p.orderNumber)} • Method: {String(p.verificationMethod)}
                  </div>
                  <DeliveryBadge status={String(p.verificationStatus)} />
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* 15. FAILED AND RETURNED DELIVERIES */}
      {activeSection === 'dlv_failed_returns' && (
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">Failed & Returned Delivery Resolution</h3>
          <div className="space-y-3 text-xs">
            {failedReturns.map((r: Record<string, unknown>) => (
              <div key={String(r._id)} className="p-3.5 rounded-xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-black text-sm">{String(r.returnRef)} • Order {String(r.orderNumber)}</span>
                  <div className="flex gap-1.5">
                    <DeliveryBadge status={String(r.failureReason)} />
                    <DeliveryBadge status={String(r.returnStatus)} />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 items-center">
                  <input
                    placeholder="Resolution note..."
                    value={failNoteInputs[String(r._id)] || ''}
                    onChange={(e) => setFailNoteInputs({ ...failNoteInputs, [String(r._id)]: e.target.value })}
                    className="px-2.5 py-1.5 border rounded-xl w-52"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await api.patch(`/retailer/delivery/failed-returns/${String(r._id)}/progress`, {
                        decision: 'retry',
                        note: failNoteInputs[String(r._id)] || 'Queued for retry assignment',
                      });
                      onNotifySuccess('Delivery reset for retry assignment');
                      await refetchFailed();
                    }}
                  >
                    Retry Delivery
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await api.patch(`/retailer/delivery/failed-returns/${String(r._id)}/progress`, {
                        returnStatus: 'returned_to_store',
                        note: failNoteInputs[String(r._id)] || 'Returned to store shelf inspection',
                      });
                      await refetchFailed();
                    }}
                  >
                    Mark Returned to Store
                  </Button>
                  <Button
                    size="sm"
                    onClick={async () => {
                      await api.patch(`/retailer/delivery/failed-returns/${String(r._id)}/progress`, {
                        returnStatus: 'return_completed',
                        inventoryReviewPassed: true,
                        note: failNoteInputs[String(r._id)] || 'Physical inspection passed',
                      });
                      onNotifySuccess('Return verified & completed');
                      await refetchFailed();
                    }}
                  >
                    Pass Physical Check & Complete Return
                  </Button>
                </div>
              </div>
            ))}
            {!failedReturns.length && <p className="text-center text-slate-400 py-8 text-xs">No failed or returned deliveries recorded.</p>}
          </div>
        </Card>
      )}

      {/* 16. DELIVERY PERFORMANCE ANALYTICS */}
      {activeSection === 'dlv_performance' && perfData && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            <Card className="p-3.5"><div className="text-[11px] font-bold text-slate-500">Assigned</div><div className="text-lg font-black">{perfData.summary?.totalAssignedDeliveries || 0}</div></Card>
            <Card className="p-3.5"><div className="text-[11px] font-bold text-slate-500">Completed</div><div className="text-lg font-black text-emerald-700">{perfData.summary?.completedDeliveries || 0}</div></Card>
            <Card className="p-3.5"><div className="text-[11px] font-bold text-slate-500">On-Time Rate</div><div className="text-lg font-black text-sky-700">{perfData.summary?.onTimeDeliveryRatePct || 0}%</div></Card>
            <Card className="p-3.5"><div className="text-[11px] font-bold text-slate-500">Completion Rate</div><div className="text-lg font-black text-indigo-700">{perfData.summary?.deliveryCompletionRatePct || 0}%</div></Card>
            <Card className="p-3.5"><div className="text-[11px] font-bold text-slate-500">Staff Utilization</div><div className="text-lg font-black text-amber-700">{perfData.summary?.deliveryStaffUtilizationPct || 0}%</div></Card>
            <Card className="p-3.5"><div className="text-[11px] font-bold text-slate-500">Pickup Completed</div><div className="text-lg font-black text-purple-700">{perfData.summary?.pickupOrdersCompleted || 0}</div></Card>
          </div>
          <Card className="p-5">
            <h4 className="text-sm font-black text-slate-900 mb-3">Staff-Wise Delivery Performance</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 pr-3">Staff Name</th>
                    <th className="py-2 pr-3">Assigned</th>
                    <th className="py-2 pr-3">Completed</th>
                    <th className="py-2 pr-3">Failed</th>
                    <th className="py-2 pr-3">Avg Time (min)</th>
                    <th className="py-2 pr-3">On-Time %</th>
                    <th className="py-2">Availability</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(perfData.staffBreakdown || []).map((r: Record<string, unknown>) => (
                    <tr key={String(r.staffId)}>
                      <td className="py-2.5 pr-3 font-bold">{String(r.staffName)}</td>
                      <td className="py-2.5 pr-3">{Number(r.assignedDeliveries || 0)}</td>
                      <td className="py-2.5 pr-3 text-emerald-700 font-bold">{Number(r.completedDeliveries || 0)}</td>
                      <td className="py-2.5 pr-3 text-rose-700">{Number(r.failedDeliveries || 0)}</td>
                      <td className="py-2.5 pr-3">{Number(r.avgDeliveryTimeMins || 0)} min</td>
                      <td className="py-2.5 pr-3">{Number(r.onTimeRatePct || 0)}%</td>
                      <td className="py-2.5"><DeliveryBadge status={String(r.availabilityStatus)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* 17. DELIVERY NOTIFICATIONS */}
      {activeSection === 'dlv_notifications' && (
        <Card className="p-5 space-y-2 text-xs">
          <h3 className="text-sm font-black text-slate-900 mb-2">Delivery Alerts & Operational Feed</h3>
          {notifications.map((n: Record<string, unknown>) => (
            <div key={String(n._id)} className="p-3 rounded-xl border border-slate-200">
              <div className="font-bold text-slate-900">{String(n.title)}</div>
              <div className="text-slate-600 mt-0.5">{String(n.message)}</div>
              <div className="text-[10px] text-slate-400 mt-1">{n.createdAt ? formatDateIST(String(n.createdAt)) : ''}</div>
            </div>
          ))}
          {!notifications.length && <p className="text-center text-slate-400 py-8">No delivery alerts recorded yet.</p>}
        </Card>
      )}

      {/* 18. DELIVERY SETTINGS */}
      {activeSection === 'dlv_settings' && settingsForm && (
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900">Delivery Automation, Security & OTP Policy</h3>
            <span className="text-xs text-slate-500">Admin Max Radius: {Number(settingsData?.adminPolicy?.maxDeliveryRadiusKm || 50)} km</span>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.put('/retailer/delivery/settings', {
                  autoAssignEnabled: Boolean(settingsForm.autoAssignEnabled),
                  requireAssignmentAcceptance: Boolean(settingsForm.requireAssignmentAcceptance),
                  requireDeliveryOtp: Boolean(settingsForm.requireDeliveryOtp),
                  requireProofPhoto: Boolean(settingsForm.requireProofPhoto),
                  requirePickupVerification: Boolean(settingsForm.requirePickupVerification),
                  allowPickupOrders: Boolean(settingsForm.allowPickupOrders),
                  maxConcurrentDeliveriesPerRider: Number(settingsForm.maxConcurrentDeliveriesPerRider || 2),
                  slaDeliveryMins: Number(settingsForm.slaDeliveryMins || 45),
                });
                onNotifySuccess('Delivery policy settings updated');
                await refetchSettings();
              } catch (err) {
                onNotifyError(getApiError(err));
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs"
          >
            <label className="flex items-center gap-2 font-bold">
              <input type="checkbox" checked={Boolean(settingsForm.requireDeliveryOtp)} onChange={(e) => setSettingsForm({ ...settingsForm, requireDeliveryOtp: e.target.checked })} />
              Require Hashed Customer Delivery OTP
            </label>
            <label className="flex items-center gap-2 font-bold">
              <input type="checkbox" checked={Boolean(settingsForm.requireProofPhoto)} onChange={(e) => setSettingsForm({ ...settingsForm, requireProofPhoto: e.target.checked })} />
              Require Proof Photo on Delivery
            </label>
            <label className="flex items-center gap-2 font-bold">
              <input type="checkbox" checked={Boolean(settingsForm.allowPickupOrders)} onChange={(e) => setSettingsForm({ ...settingsForm, allowPickupOrders: e.target.checked })} />
              Enable Customer Store Pickup
            </label>
            <div>
              <label className="block font-bold mb-1">Max Concurrent Jobs / Rider</label>
              <input type="number" min={1} max={10} value={Number(settingsForm.maxConcurrentDeliveriesPerRider || 2)} onChange={(e) => setSettingsForm({ ...settingsForm, maxConcurrentDeliveriesPerRider: Number(e.target.value) })} className="w-full px-3 py-2 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">Target Delivery SLA (mins)</label>
              <input type="number" min={10} max={480} value={Number(settingsForm.slaDeliveryMins || 45)} onChange={(e) => setSettingsForm({ ...settingsForm, slaDeliveryMins: Number(e.target.value) })} className="w-full px-3 py-2 border rounded-xl" />
            </div>
            <div className="sm:col-span-2 lg:col-span-3 flex justify-end">
              <Button type="submit">Save Delivery Settings</Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
