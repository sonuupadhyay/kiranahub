import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Box,
  Building2,
  CheckCircle2,
  Download,
  Globe,
  Layers,
  MapPin,
  Plus,
  Radar,
  RefreshCcw,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  Truck,
  Upload,
  Warehouse,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { AdminPagination, ConfirmDialog } from './AdminShared';
import { LocationZoneCoverageMap } from './AdminLocationZoneMap';
import { Bar3DChart, DonutPie3DChart } from '../../components/charts3d/Chart3D';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export const LOCATION_TABS = new Set([
  'loc-countries',
  'loc-states',
  'loc-cities',
  'loc-areas',
  'loc-pincodes',
  'loc-zones',
  'loc-serviceability',
  'loc-analytics',
]);

export function AdminLocationManagement({
  tab,
  onNotify,
}: {
  tab: string;
  onNotify: (msg: string) => void;
}) {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [countryFilter, setCountryFilter] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [zoneFilter, setZoneFilter] = useState('');
  const [portalFilter, setPortalFilter] = useState<'all' | 'b2c' | 'b2b'>('all');
  const [page, setPage] = useState(1);

  // Selected PIN detail modal / page
  const [inspectPincode, setInspectPincode] = useState<string | null>(null);
  const [pinDetailTab, setPinDetailTab] = useState<string>('overview');

  // Confirmation modal (especially for deactivating active sellers/pending orders)
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    desc: string;
    onConfirm: (reason: string) => Promise<void>;
  } | null>(null);

  // Country form
  const [countryForm, setCountryForm] = useState({
    id: '',
    code: 'IN',
    name: '',
    nameHi: '',
    iso2: 'IN',
    iso3: 'IND',
    dialCode: '+91',
    currency: 'INR',
    currencySymbol: '₹',
    timezone: 'Asia/Kolkata',
    isActive: true,
  });

  // State form
  const [stateForm, setStateForm] = useState({
    id: '',
    code: '',
    name: '',
    nameHi: '',
    country: 'India',
    isActive: true,
  });

  // City form
  const [cityForm, setCityForm] = useState({
    id: '',
    code: '',
    name: '',
    nameHi: '',
    country: 'India',
    state: 'Madhya Pradesh',
    district: '',
    cityType: 'tier_1' as 'metro' | 'tier_1' | 'tier_2' | 'tier_3' | 'town' | 'rural',
    population: '',
    isActive: true,
  });

  // Area form
  const [areaForm, setAreaForm] = useState({
    id: '',
    code: '',
    name: '',
    nameHi: '',
    country: 'India',
    state: 'Madhya Pradesh',
    city: 'Bhopal',
    district: 'Bhopal',
    pincodesCsv: '',
    zoneName: '',
    lat: '23.2332',
    lng: '77.4126',
    estimatedDeliveryMins: '20',
    deliveryChargeRupees: '19',
    minOrderRupees: '99',
    isActive: true,
  });

  // PIN code form + bulk CSV paste
  const [pinForm, setPinForm] = useState({
    id: '',
    pincode: '',
    areaName: '',
    district: 'Bhopal',
    city: 'Bhopal',
    state: 'Madhya Pradesh',
    country: 'India',
    assignedZoneCode: '',
    isServiceable: true,
    b2cServiceable: true,
    b2bServiceable: true,
    pickupAvailable: true,
    homeDeliveryAvailable: true,
    codAvailable: true,
    onlinePaymentAvailable: true,
    estimatedDeliveryMins: '20',
    minOrderRupees: '99',
    deliveryChargeRupees: '19',
    freeDeliveryAboveRupees: '399',
    lat: '23.2332',
    lng: '77.4126',
  });
  const [selectedPins, setSelectedPins] = useState<string[]>([]);
  const [bulkCsvText, setBulkCsvText] = useState('');
  const [showBulkImport, setShowBulkImport] = useState(false);

  // Delivery zone form
  const [zoneForm, setZoneForm] = useState({
    id: '',
    code: '',
    name: '',
    nameHi: '',
    description: '',
    country: 'India',
    state: 'Madhya Pradesh',
    city: 'Bhopal',
    pincodesCsv: '',
    radiusKm: '8',
    lat: '23.2332',
    lng: '77.4126',
    estimatedDeliveryMins: '20',
    deliveryChargeRupees: '15',
    expressDeliveryChargeRupees: '35',
    minOrderRupees: '99',
    freeDeliveryAboveRupees: '399',
    priority: '1',
    b2cAvailable: true,
    b2bAvailable: true,
    isActive: true,
  });

  // Serviceability check tester + Seller/Warehouse mapping
  const [checkPin, setCheckPin] = useState('462001');
  const [checkPortal, setCheckPortal] = useState<'all' | 'b2c' | 'b2b'>('all');
  const [checkResult, setCheckResult] = useState<Record<string, unknown> | null>(null);
  const [sellerTypeMap, setSellerTypeMap] = useState<'shop' | 'wholesaler'>('shop');
  const [selectedSellerId, setSelectedSellerId] = useState('');
  const [sellerMapForm, setSellerMapForm] = useState({
    city: 'Bhopal',
    state: 'Madhya Pradesh',
    areaName: '',
    pincode: '462001',
    primaryZoneCode: '',
    serviceablePincodesCsv: '462001, 462011',
  });
  const [whForm, setWhForm] = useState({
    name: '',
    code: '',
    address: '',
    city: 'Bhopal',
    state: 'Madhya Pradesh',
    pincode: '462001',
    assignedZoneCode: '',
    serviceablePincodesCsv: '462001',
    managerName: '',
    managerMobile: '',
  });

  const [chartDim, setChartDim] = useState<'3d' | '2d'>('3d');

  useEffect(() => {
    setPage(1);
    setInspectPincode(null);
  }, [tab]);

  // Queries
  const cascadeQ = useQuery({
    queryKey: ['admin-loc-cascade', countryFilter, stateFilter, cityFilter],
    queryFn: async () =>
      (
        await api.get('/admin/locations/cascade', {
          params: {
            country: countryFilter || undefined,
            state: stateFilter || undefined,
            city: cityFilter || undefined,
          },
        })
      ).data.data,
  });

  const countriesQ = useQuery({
    queryKey: ['admin-loc-countries', search, statusFilter],
    queryFn: async () =>
      (
        await api.get('/admin/locations/countries', {
          params: { search: search || undefined, status: statusFilter || undefined },
        })
      ).data.data,
    enabled: tab === 'loc-countries',
  });

  const statesQ = useQuery({
    queryKey: ['admin-loc-states', search, countryFilter, statusFilter],
    queryFn: async () =>
      (
        await api.get('/admin/locations/states', {
          params: {
            search: search || undefined,
            country: countryFilter || undefined,
            status: statusFilter || undefined,
          },
        })
      ).data.data,
    enabled: tab === 'loc-states',
  });

  const citiesQ = useQuery({
    queryKey: ['admin-loc-cities', search, countryFilter, stateFilter],
    queryFn: async () =>
      (
        await api.get('/admin/locations/cities', {
          params: {
            search: search || undefined,
            country: countryFilter || undefined,
            state: stateFilter || undefined,
          },
        })
      ).data.data,
    enabled: tab === 'loc-cities',
  });

  const areasQ = useQuery({
    queryKey: ['admin-loc-areas', search, cityFilter],
    queryFn: async () =>
      (
        await api.get('/admin/locations/areas', {
          params: { search: search || undefined, city: cityFilter || undefined },
        })
      ).data.data,
    enabled: tab === 'loc-areas',
  });

  const pincodesQ = useQuery({
    queryKey: ['admin-loc-pincodes', search, cityFilter, stateFilter, zoneFilter, statusFilter, portalFilter, page],
    queryFn: async () =>
      (
        await api.get('/admin/locations/pincodes', {
          params: {
            search: search || undefined,
            city: cityFilter || undefined,
            state: stateFilter || undefined,
            zoneCode: zoneFilter || undefined,
            serviceable: statusFilter || undefined,
            portal: portalFilter !== 'all' ? portalFilter : undefined,
            page,
            limit: 15,
          },
        })
      ).data.data,
    enabled: tab === 'loc-pincodes',
  });

  const pinDetailQ = useQuery({
    queryKey: ['admin-loc-pin-detail', inspectPincode],
    queryFn: async () => (await api.get(`/admin/locations/pincodes/${inspectPincode}/detail`)).data.data,
    enabled: Boolean(inspectPincode),
  });

  const coverageMapQ = useQuery({
    queryKey: ['admin-loc-coverage-map'],
    queryFn: async () => (await api.get('/admin/locations/zones/coverage-map')).data.data,
    enabled: tab === 'loc-zones',
  });

  const zonesQ = useQuery({
    queryKey: ['admin-loc-zones', search, cityFilter],
    queryFn: async () =>
      (
        await api.get('/admin/locations/zones', {
          params: { search: search || undefined, city: cityFilter || undefined },
        })
      ).data.data,
    enabled: tab === 'loc-zones',
  });

  const serviceabilityQ = useQuery({
    queryKey: ['admin-loc-serviceability', search, portalFilter],
    queryFn: async () =>
      (
        await api.get('/admin/locations/serviceability', {
          params: { search: search || undefined, portal: portalFilter },
        })
      ).data.data,
    enabled: tab === 'loc-serviceability',
  });

  const sellersListQ = useQuery({
    queryKey: ['admin-loc-sellers', sellerTypeMap],
    queryFn: async () =>
      (
        await api.get(`/admin/entities/${sellerTypeMap === 'shop' ? 'shops' : 'wholesalers'}`, {
          params: { limit: 50 },
        })
      ).data.data,
    enabled: tab === 'loc-serviceability',
  });

  const warehousesQ = useQuery({
    queryKey: ['admin-loc-ws-warehouses', selectedSellerId],
    queryFn: async () => (await api.get(`/admin/locations/wholesalers/${selectedSellerId}/warehouses`)).data.data,
    enabled: tab === 'loc-serviceability' && sellerTypeMap === 'wholesaler' && Boolean(selectedSellerId),
  });

  const perfQ = useQuery({
    queryKey: ['admin-loc-performance', cityFilter, stateFilter, portalFilter],
    queryFn: async () =>
      (
        await api.get('/admin/locations/performance', {
          params: {
            city: cityFilter || undefined,
            state: stateFilter || undefined,
            portal: portalFilter,
          },
        })
      ).data.data,
    enabled: tab === 'loc-analytics',
  });

  const refreshLocations = () => {
    qc.invalidateQueries({ queryKey: ['admin-loc-'] });
    qc.invalidateQueries({ queryKey: ['admin-pincodes'] });
  };

  const cascade = cascadeQ.data || { countries: [], states: [], cities: [], areas: [], pincodes: [], zones: [] };

  const safeUpdateWithConfirm = async (fn: (force: boolean) => Promise<void>, confirmTitle: string) => {
    try {
      await fn(false);
    } catch (e: unknown) {
      const msg = getApiError(e);
      if (msg.toLowerCase().includes('confirmation required') || msg.toLowerCase().includes('forceconfirmed')) {
        setConfirmAction({
          title: confirmTitle,
          desc: msg,
          onConfirm: async () => {
            await fn(true);
            setConfirmAction(null);
          },
        });
      } else {
        onNotify(msg);
      }
    }
  };

  // Sub-component: PIN CODE DETAIL VIEW (12 TABS)
  if (tab === 'loc-pincodes' && inspectPincode) {
    const pd = pinDetailQ.data;
    const svc = pd?.serviceability;
    const pinTabs = [
      { id: 'overview', label: isHindi ? 'सारांश' : 'Overview' },
      { id: 'geography', label: isHindi ? 'भूगोल' : 'Geography' },
      { id: 'zone', label: isHindi ? 'डिलीवरी ज़ोन' : 'Delivery Zone' },
      { id: 'serviceability', label: isHindi ? 'सेवा नियम' : 'Serviceability' },
      { id: 'retailers', label: `${isHindi ? 'रिटेलर' : 'Retailers'} (${pd?.retailers?.length || 0})` },
      { id: 'wholesalers', label: `${isHindi ? 'थोक विक्रेता' : 'Wholesalers'} (${pd?.wholesalers?.length || 0})` },
      { id: 'customers', label: `${isHindi ? 'ग्राहक' : 'Customers'} (${pd?.customers?.length || 0})` },
      { id: 'orders', label: `${isHindi ? 'ऑर्डर' : 'Orders'} (${pd?.orders?.length || 0})` },
      { id: 'deliveryPartners', label: `${isHindi ? 'डिलीवरी पार्टनर' : 'Delivery Partners'} (${pd?.deliveryPartners?.length || 0})` },
      { id: 'revenue', label: isHindi ? 'राजस्व विश्लेषण' : 'Revenue Analytics' },
      { id: 'deliveryPerf', label: isHindi ? 'डिलीवरी प्रदर्शन' : 'Delivery Performance' },
      { id: 'activity', label: isHindi ? 'गतिविधि इतिहास' : 'Activity History' },
    ];

    return (
      <div className="space-y-4">
        <Card className="p-5 space-y-4 border border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setInspectPincode(null)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700 hover:underline"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> {isHindi ? 'पिनकोड सूची पर वापस जाएँ' : 'Back to PIN Code List'}
              </button>
              <h2 className="text-xl font-black text-slate-900">
                PIN {inspectPincode} — {pd?.record?.areaName || inspectPincode}
              </h2>
              <p className="text-xs text-slate-500">
                {[pd?.record?.district, pd?.record?.city, pd?.record?.state, pd?.record?.country].filter(Boolean).join(', ')}
              </p>
            </div>
            <Badge tone={svc?.isServiceable ? 'green' : 'red'}>
              {svc?.isServiceable ? (isHindi ? 'सेवा योग्य' : 'Serviceable') : (isHindi ? 'गैर-सेवा योग्य' : 'Non-Serviceable')}
            </Badge>
          </div>

          <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-3">
            {pinTabs.map((pt) => (
              <button
                key={pt.id}
                onClick={() => setPinDetailTab(pt.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                  pinDetailTab === pt.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {pt.label}
              </button>
            ))}
          </div>
        </Card>

        <Card className="p-5 text-xs space-y-3">
          {pinDetailQ.isLoading ? (
            <div className="h-36 bg-slate-100 animate-pulse rounded-xl" />
          ) : (
            <>
              {pinDetailTab === 'overview' && (
                <div className="grid sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-100">
                    <div className="text-[10px] font-bold uppercase text-blue-700">{isHindi ? 'प्राथमिक ज़ोन' : 'Primary Zone'}</div>
                    <div className="font-black text-sm mt-1">{svc?.zone?.name || 'Unassigned'}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100">
                    <div className="text-[10px] font-bold uppercase text-emerald-700">{isHindi ? 'अनुमानित डिलीवरी' : 'Estimated Delivery'}</div>
                    <div className="font-black text-sm mt-1">{svc?.estimatedDeliveryMins} mins</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'डिलीवरी शुल्क' : 'Delivery Charge'}</div>
                    <div className="font-black text-sm mt-1">{formatINR(svc?.deliveryChargePaise || 0)}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-100">
                    <div className="text-[10px] font-bold uppercase text-amber-800">GMV</div>
                    <div className="font-black text-sm mt-1">{formatINR(pd?.revenueAnalytics?.gmvPaise || 0)}</div>
                  </div>
                </div>
              )}

              {pinDetailTab === 'geography' && (
                <div className="grid sm:grid-cols-2 gap-3">
                  <div><strong>Country:</strong> {svc?.country?.name}</div>
                  <div><strong>State:</strong> {svc?.state?.name}</div>
                  <div><strong>City:</strong> {svc?.city?.name}</div>
                  <div><strong>District / Area:</strong> {pd?.record?.district} / {pd?.record?.areaName}</div>
                  <div><strong>Coordinates:</strong> {svc?.area?.lat}, {svc?.area?.lng}</div>
                </div>
              )}

              {pinDetailTab === 'zone' && (
                <div className="space-y-2">
                  {(pd?.matchingZones || []).map((z: { _id: string; code: string; name: string; priority: number; deliveryChargePaise: number; estimatedDeliveryMins: number }) => (
                    <div key={z._id} className="p-3 rounded-xl border flex items-center justify-between">
                      <div>
                        <div className="font-bold">{z.name} ({z.code})</div>
                        <div className="text-slate-500">Priority #{z.priority} • ETA {z.estimatedDeliveryMins}m</div>
                      </div>
                      <strong>{formatINR(z.deliveryChargePaise)}</strong>
                    </div>
                  ))}
                  {(!pd?.matchingZones || pd.matchingZones.length === 0) && <p className="text-slate-400">No zone assigned yet.</p>}
                </div>
              )}

              {pinDetailTab === 'serviceability' && (
                <div className="grid sm:grid-cols-3 gap-3">
                  <div><strong>B2C Serviceable:</strong> {svc?.b2cEnabled ? 'Yes' : 'No'}</div>
                  <div><strong>B2B Serviceable:</strong> {svc?.b2bEnabled ? 'Yes' : 'No'}</div>
                  <div><strong>Home Delivery:</strong> {svc?.homeDeliveryEnabled ? 'Yes' : 'No'}</div>
                  <div><strong>Store Pickup:</strong> {svc?.pickupEnabled ? 'Yes' : 'No'}</div>
                  <div><strong>COD Available:</strong> {svc?.codAvailable ? 'Yes' : 'No'}</div>
                  <div><strong>Free Delivery Above:</strong> {formatINR(svc?.freeDeliveryAbovePaise || 0)}</div>
                </div>
              )}

              {pinDetailTab === 'retailers' && (
                <div className="space-y-2">
                  {(pd?.retailers || []).map((r: { _id: string; name: string; mobile: string; approvalStatus: string }) => (
                    <div
                      key={r._id}
                      onClick={() => navigate(`/admin/records/shop/${r._id}`)}
                      className="p-3 rounded-xl border hover:bg-blue-50/40 cursor-pointer flex items-center justify-between"
                    >
                      <div><strong className="text-blue-700">{r.name}</strong> • {r.mobile}</div>
                      <Badge tone={r.approvalStatus === 'approved' ? 'green' : 'amber'}>{r.approvalStatus}</Badge>
                    </div>
                  ))}
                </div>
              )}

              {pinDetailTab === 'wholesalers' && (
                <div className="space-y-2">
                  {(pd?.wholesalers || []).map((w: { _id: string; companyName: string; mobile: string; approvalStatus: string }) => (
                    <div
                      key={w._id}
                      onClick={() => navigate(`/admin/records/wholesaler/${w._id}`)}
                      className="p-3 rounded-xl border hover:bg-blue-50/40 cursor-pointer flex items-center justify-between"
                    >
                      <div><strong className="text-blue-700">{w.companyName}</strong> • {w.mobile}</div>
                      <Badge tone={w.approvalStatus === 'approved' ? 'green' : 'amber'}>{w.approvalStatus}</Badge>
                    </div>
                  ))}
                </div>
              )}

              {pinDetailTab === 'customers' && (
                <div className="space-y-2">
                  {(pd?.customers || []).map((c: { _id: string; fullName: string; mobile: string; status: string }) => (
                    <div
                      key={c._id}
                      onClick={() => navigate(`/admin/records/customer/${c._id}`)}
                      className="p-3 rounded-xl border hover:bg-blue-50/40 cursor-pointer flex items-center justify-between"
                    >
                      <div><strong className="text-blue-700">{c.fullName}</strong> • {c.mobile}</div>
                      <Badge tone="green">{c.status}</Badge>
                    </div>
                  ))}
                </div>
              )}

              {pinDetailTab === 'orders' && (
                <div className="space-y-2">
                  {(pd?.orders || []).map((o: { _id: string; orderNumber: string; orderType: string; totalPaise: number; status: string }) => (
                    <div
                      key={o._id}
                      onClick={() => navigate(`/admin/records/order/${o._id}`)}
                      className="p-3 rounded-xl border hover:bg-blue-50/40 cursor-pointer flex items-center justify-between"
                    >
                      <div><strong className="text-blue-700">{o.orderNumber}</strong> ({o.orderType.toUpperCase()})</div>
                      <div className="flex items-center gap-2">
                        <strong>{formatINR(o.totalPaise)}</strong>
                        <Badge tone="blue">{o.status}</Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {pinDetailTab === 'deliveryPartners' && (
                <div className="space-y-2">
                  {(pd?.deliveryPartners || []).map((dp: { _id: string; vehicleType: string; vehicleNumber: string; userId?: { fullName?: string; mobile?: string } }) => (
                    <div
                      key={dp._id}
                      onClick={() => navigate(`/admin/records/delivery/${dp._id}`)}
                      className="p-3 rounded-xl border hover:bg-blue-50/40 cursor-pointer flex items-center justify-between"
                    >
                      <div><strong className="text-blue-700">{dp.userId?.fullName || 'Partner'}</strong> • {dp.vehicleType} ({dp.vehicleNumber})</div>
                      <span>{dp.userId?.mobile}</span>
                    </div>
                  ))}
                </div>
              )}

              {pinDetailTab === 'revenue' && (
                <div className="grid sm:grid-cols-3 gap-3">
                  <div><strong>Total Orders:</strong> {pd?.revenueAnalytics?.totalOrders} (B2C: {pd?.revenueAnalytics?.b2cOrders}, B2B: {pd?.revenueAnalytics?.b2bOrders})</div>
                  <div><strong>Location GMV:</strong> {formatINR(pd?.revenueAnalytics?.gmvPaise)}</div>
                  <div><strong>Platform Revenue:</strong> {formatINR(pd?.revenueAnalytics?.platformRevenuePaise)}</div>
                </div>
              )}

              {pinDetailTab === 'deliveryPerf' && (
                <div className="grid sm:grid-cols-4 gap-3">
                  <div><strong>Total:</strong> {pd?.deliveryPerformance?.total}</div>
                  <div className="text-emerald-700"><strong>Delivered:</strong> {pd?.deliveryPerformance?.delivered}</div>
                  <div className="text-blue-700"><strong>In Transit:</strong> {pd?.deliveryPerformance?.inTransit}</div>
                  <div className="text-rose-700"><strong>Failed:</strong> {pd?.deliveryPerformance?.failed}</div>
                </div>
              )}

              {pinDetailTab === 'activity' && (
                <div className="space-y-2">
                  {(pd?.auditLogs || []).map((l: { _id: string; action: string; createdAt: string }) => (
                    <div key={l._id} className="p-2.5 rounded-xl border flex justify-between">
                      <strong>{l.action}</strong>
                      <span className="text-slate-500">{formatDateIST(l.createdAt)}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        description={confirmAction?.desc || ''}
        requireReason
        tone="danger"
        onCancel={() => setConfirmAction(null)}
        onConfirm={async (reason) => {
          if (confirmAction) await confirmAction.onConfirm(reason);
        }}
      />

      {/* Top Location Search & Cascade Filter Strip */}
      <Card className="p-4 border border-slate-200/80 flex flex-wrap items-center justify-between gap-3 bg-linear-to-r from-white via-sky-50/40 to-amber-50/20">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={isHindi ? 'देश, राज्य, शहर, क्षेत्र, पिन या ज़ोन खोजें...' : 'Search country, state, city, area, PIN, or zone...'}
              className="w-full outline-none bg-transparent text-slate-800"
            />
          </div>

          {['loc-states', 'loc-cities', 'loc-pincodes'].includes(tab) && (
            <select
              value={countryFilter}
              onChange={(e) => {
                setCountryFilter(e.target.value);
                setStateFilter('');
                setCityFilter('');
              }}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
            >
              <option value="">{isHindi ? 'सभी देश' : 'All Countries'}</option>
              {(cascade.countries || []).map((c: { _id: string; name: string }) => (
                <option key={c._id} value={c.name}>{c.name}</option>
              ))}
            </select>
          )}

          {['loc-cities', 'loc-pincodes', 'loc-analytics'].includes(tab) && (
            <select
              value={stateFilter}
              onChange={(e) => {
                setStateFilter(e.target.value);
                setCityFilter('');
              }}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
            >
              <option value="">{isHindi ? 'सभी राज्य' : 'All States'}</option>
              {(cascade.states || []).map((s: { _id: string; name: string }) => (
                <option key={s._id} value={s.name}>{s.name}</option>
              ))}
            </select>
          )}

          {['loc-areas', 'loc-pincodes', 'loc-zones', 'loc-analytics'].includes(tab) && (
            <select
              value={cityFilter}
              onChange={(e) => {
                setCityFilter(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
            >
              <option value="">{isHindi ? 'सभी शहर' : 'All Cities'}</option>
              {(cascade.cities || []).map((ct: { _id: string; name: string }) => (
                <option key={ct._id} value={ct.name}>{ct.name}</option>
              ))}
            </select>
          )}
        </div>

        <Button size="sm" variant="outline" onClick={refreshLocations}>
          <RefreshCcw className="w-3.5 h-3.5" /> {t('common:actions.refresh')}
        </Button>
      </Card>

      {/* SUBMODULE 1: COUNTRY MANAGEMENT */}
      {tab === 'loc-countries' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-2.5">
            <h3 className="font-extrabold text-sm flex items-center gap-2">
              <Globe className="w-4 h-4 text-blue-600" />
              {countryForm.id ? (isHindi ? 'देश संपादित करें' : 'Edit Country') : (isHindi ? 'नया देश जोड़ें' : 'Add Country')}
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={countryForm.name} onChange={(e) => setCountryForm({ ...countryForm, name: e.target.value })} placeholder="Country Name" className="px-3 py-2 text-xs rounded-xl border" />
              <input value={countryForm.nameHi} onChange={(e) => setCountryForm({ ...countryForm, nameHi: e.target.value })} placeholder="Hindi Name" className="px-3 py-2 text-xs rounded-xl border" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input value={countryForm.code} onChange={(e) => setCountryForm({ ...countryForm, code: e.target.value })} placeholder="Code (IN)" className="px-3 py-2 text-xs rounded-xl border uppercase" />
              <input value={countryForm.iso2} onChange={(e) => setCountryForm({ ...countryForm, iso2: e.target.value })} maxLength={2} placeholder="ISO-2" className="px-3 py-2 text-xs rounded-xl border uppercase" />
              <input value={countryForm.iso3} onChange={(e) => setCountryForm({ ...countryForm, iso3: e.target.value })} maxLength={3} placeholder="ISO-3" className="px-3 py-2 text-xs rounded-xl border uppercase" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input value={countryForm.dialCode} onChange={(e) => setCountryForm({ ...countryForm, dialCode: e.target.value })} placeholder="+91" className="px-3 py-2 text-xs rounded-xl border" />
              <input value={countryForm.currency} onChange={(e) => setCountryForm({ ...countryForm, currency: e.target.value })} placeholder="INR" className="px-3 py-2 text-xs rounded-xl border uppercase" />
              <input value={countryForm.currencySymbol} onChange={(e) => setCountryForm({ ...countryForm, currencySymbol: e.target.value })} placeholder="₹" className="px-3 py-2 text-xs rounded-xl border" />
            </div>
            <input value={countryForm.timezone} onChange={(e) => setCountryForm({ ...countryForm, timezone: e.target.value })} placeholder="Asia/Kolkata" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <div className="flex gap-2">
              <Button
                size="sm"
                className="flex-1"
                onClick={async () => {
                  try {
                    const { id, ...body } = countryForm;
                    if (id) await api.put(`/admin/locations/countries/${id}`, body);
                    else await api.post('/admin/locations/countries', body);
                    onNotify(isHindi ? 'देश सहेजा गया' : 'Country saved');
                    setCountryForm({ ...countryForm, id: '', name: '', nameHi: '' });
                    refreshLocations();
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                <Plus className="w-3.5 h-3.5" /> {countryForm.id ? 'Update Country' : 'Save Country'}
              </Button>
              {countryForm.id && (
                <Button size="sm" variant="outline" onClick={() => setCountryForm({ ...countryForm, id: '', name: '', nameHi: '' })}>
                  Reset
                </Button>
              )}
            </div>
          </Card>

          <Card className="p-4 lg:col-span-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Country &amp; ISO</th>
                  <th>Dial / Currency</th>
                  <th>Timezone</th>
                  <th>States / Cities / PINs</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(countriesQ.data || []).map((c: Record<string, unknown>) => (
                  <tr key={String(c._id)}>
                    <td className="py-2.5 font-bold">
                      {String(c.name)} <span className="text-[11px] font-mono text-slate-500">({String(c.iso2)}/{String(c.iso3)})</span>
                    </td>
                    <td>{String(c.dialCode)} • {String(c.currency)} ({String(c.currencySymbol)})</td>
                    <td>{String(c.timezone)}</td>
                    <td>{String(c.totalStates || 0)}S • {String(c.totalCities || 0)}C • {String(c.totalPincodes || 0)}P</td>
                    <td><Badge tone={c.isActive ? 'green' : 'red'}>{c.isActive ? 'Active' : 'Inactive'}</Badge></td>
                    <td className="flex gap-1.5 py-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setCountryForm({
                            id: String(c._id),
                            code: String(c.code || ''),
                            name: String(c.name || ''),
                            nameHi: String(c.nameHi || ''),
                            iso2: String(c.iso2 || 'IN'),
                            iso3: String(c.iso3 || 'IND'),
                            dialCode: String(c.dialCode || '+91'),
                            currency: String(c.currency || 'INR'),
                            currencySymbol: String(c.currencySymbol || '₹'),
                            timezone: String(c.timezone || 'Asia/Kolkata'),
                            isActive: Boolean(c.isActive),
                          })
                        }
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant={c.isActive ? 'danger' : 'primary'}
                        onClick={() =>
                          void safeUpdateWithConfirm(
                            async (forceConfirmed) => {
                              await api.put(`/admin/locations/countries/${c._id}`, {
                                isActive: !c.isActive,
                                forceConfirmed,
                              });
                              refreshLocations();
                              onNotify('Country status updated');
                            },
                            `Deactivate ${String(c.name)}?`
                          )
                        }
                      >
                        {c.isActive ? 'Deactivate' : 'Activate'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* SUBMODULE 2: STATE MANAGEMENT */}
      {tab === 'loc-states' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-2.5">
            <h3 className="font-extrabold text-sm">{isHindi ? 'राज्य जोड़ें / संपादित करें' : 'Add / Edit State'}</h3>
            <select value={stateForm.country} onChange={(e) => setStateForm({ ...stateForm, country: e.target.value })} className="w-full px-3 py-2 text-xs rounded-xl border bg-white">
              {(cascade.countries || []).map((c: { _id: string; name: string }) => (
                <option key={c._id} value={c.name}>{c.name}</option>
              ))}
            </select>
            <input value={stateForm.code} onChange={(e) => setStateForm({ ...stateForm, code: e.target.value })} placeholder="State Code (e.g. IN-MH)" className="w-full px-3 py-2 text-xs rounded-xl border uppercase" />
            <input value={stateForm.name} onChange={(e) => setStateForm({ ...stateForm, name: e.target.value })} placeholder="State Name" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <input value={stateForm.nameHi} onChange={(e) => setStateForm({ ...stateForm, nameHi: e.target.value })} placeholder="Hindi Name" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <Button
              size="sm"
              className="w-full"
              onClick={async () => {
                try {
                  const { id, ...body } = stateForm;
                  if (id) await api.put(`/admin/locations/states/${id}`, body);
                  else await api.post('/admin/locations/states', body);
                  onNotify('State saved');
                  setStateForm({ ...stateForm, id: '', code: '', name: '', nameHi: '' });
                  refreshLocations();
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              {stateForm.id ? 'Update State' : 'Add State'}
            </Button>
          </Card>

          <Card className="p-4 lg:col-span-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">State &amp; Code</th>
                  <th>Country</th>
                  <th>Cities / Areas / PINs</th>
                  <th>Retailers / Wholesalers</th>
                  <th>Orders / Revenue</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(statesQ.data || []).map((s: Record<string, unknown>) => (
                  <tr key={String(s._id)}>
                    <td className="py-2.5 font-bold">{String(s.name)} <span className="font-mono text-slate-500">({String(s.code)})</span></td>
                    <td>{String(s.country)}</td>
                    <td>{String(s.totalCities || 0)}C • {String(s.totalAreas || 0)}A • {String(s.totalPincodes || 0)}P</td>
                    <td>{String(s.totalRetailers || 0)} Ret • {String(s.totalWholesalers || 0)} WS</td>
                    <td>{String(s.totalOrders || 0)} • <strong className="text-emerald-700">{formatINR(Number(s.totalRevenuePaise || 0))}</strong></td>
                    <td><Badge tone={s.isActive ? 'green' : 'red'}>{s.isActive ? 'Active' : 'Inactive'}</Badge></td>
                    <td className="flex gap-1.5 py-2">
                      <Button size="sm" variant="outline" onClick={() => setStateForm({ id: String(s._id), code: String(s.code), name: String(s.name), nameHi: String(s.nameHi || ''), country: String(s.country), isActive: Boolean(s.isActive) })}>Edit</Button>
                      <Button
                        size="sm"
                        variant={s.isActive ? 'danger' : 'primary'}
                        onClick={() =>
                          void safeUpdateWithConfirm(
                            async (forceConfirmed) => {
                              await api.put(`/admin/locations/states/${s._id}`, { isActive: !s.isActive, forceConfirmed });
                              refreshLocations();
                              onNotify('State updated');
                            },
                            `Deactivate ${String(s.name)}?`
                          )
                        }
                      >
                        {s.isActive ? 'Deactivate' : 'Activate'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* SUBMODULE 3: CITY MANAGEMENT */}
      {tab === 'loc-cities' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-2.5">
            <h3 className="font-extrabold text-sm">{isHindi ? 'शहर जोड़ें / संपादित करें' : 'Add / Edit City'}</h3>
            <div className="grid grid-cols-2 gap-2">
              <select value={cityForm.country} onChange={(e) => setCityForm({ ...cityForm, country: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                {(cascade.countries || []).map((c: { _id: string; name: string }) => <option key={c._id} value={c.name}>{c.name}</option>)}
              </select>
              <select value={cityForm.state} onChange={(e) => setCityForm({ ...cityForm, state: e.target.value })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                {(cascade.states || []).map((s: { _id: string; name: string }) => <option key={s._id} value={s.name}>{s.name}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input value={cityForm.code} onChange={(e) => setCityForm({ ...cityForm, code: e.target.value })} placeholder="City Code (MP-IND)" className="px-3 py-2 text-xs rounded-xl border uppercase" />
              <input value={cityForm.name} onChange={(e) => setCityForm({ ...cityForm, name: e.target.value })} placeholder="City Name" className="px-3 py-2 text-xs rounded-xl border" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input value={cityForm.district} onChange={(e) => setCityForm({ ...cityForm, district: e.target.value })} placeholder="District" className="px-3 py-2 text-xs rounded-xl border" />
              <select value={cityForm.cityType} onChange={(e) => setCityForm({ ...cityForm, cityType: e.target.value as typeof cityForm.cityType })} className="px-3 py-2 text-xs rounded-xl border bg-white">
                <option value="metro">Metro</option>
                <option value="tier_1">Tier 1</option>
                <option value="tier_2">Tier 2</option>
                <option value="tier_3">Tier 3</option>
                <option value="town">Town</option>
              </select>
            </div>
            <input type="number" value={cityForm.population} onChange={(e) => setCityForm({ ...cityForm, population: e.target.value })} placeholder="Population (optional)" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <Button
              size="sm"
              className="w-full"
              onClick={async () => {
                try {
                  const { id, population, ...rest } = cityForm;
                  const payload = { ...rest, ...(population ? { population: Number(population) } : {}) };
                  if (id) await api.put(`/admin/locations/cities/${id}`, payload);
                  else await api.post('/admin/locations/cities', payload);
                  onNotify('City saved');
                  setCityForm({ ...cityForm, id: '', code: '', name: '', district: '', population: '' });
                  refreshLocations();
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              {cityForm.id ? 'Update City' : 'Add City'}
            </Button>
          </Card>

          <Card className="p-4 lg:col-span-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">City &amp; Type</th>
                  <th>State / Country</th>
                  <th>PINs &amp; Areas</th>
                  <th>Retail / WS / Cust</th>
                  <th>B2C / B2B &amp; GMV</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(citiesQ.data || []).map((ct: Record<string, unknown>) => (
                  <tr key={String(ct._id)}>
                    <td className="py-2.5 font-bold">{String(ct.name)} <span className="text-[10px] font-mono text-slate-500">({String(ct.cityType || 'tier_2')})</span></td>
                    <td>{String(ct.state)}, {String(ct.country)}</td>
                    <td>{String(ct.totalPincodes || 0)} PIN • {String(ct.totalServiceableAreas || 0)} Areas</td>
                    <td>{String(ct.totalRetailers || 0)}R • {String(ct.totalWholesalers || 0)}W • {String(ct.totalCustomers || 0)}C</td>
                    <td>{String(ct.totalB2cOrders || 0)}/{String(ct.totalB2bOrders || 0)} • <strong>{formatINR(Number(ct.totalGmvPaise || 0))}</strong></td>
                    <td><Badge tone={ct.isActive ? 'green' : 'red'}>{ct.isActive ? 'Active' : 'Inactive'}</Badge></td>
                    <td className="flex gap-1.5 py-2">
                      <Button size="sm" variant="outline" onClick={() => setCityForm({ id: String(ct._id), code: String(ct.code), name: String(ct.name), nameHi: String(ct.nameHi || ''), country: String(ct.country), state: String(ct.state), district: String(ct.district || ''), cityType: (ct.cityType as typeof cityForm.cityType) || 'tier_2', population: ct.population ? String(ct.population) : '', isActive: Boolean(ct.isActive) })}>Edit</Button>
                      <Button
                        size="sm"
                        variant={ct.isActive ? 'danger' : 'primary'}
                        onClick={() =>
                          void safeUpdateWithConfirm(
                            async (forceConfirmed) => {
                              await api.put(`/admin/locations/cities/${ct._id}`, { isActive: !ct.isActive, forceConfirmed });
                              refreshLocations();
                              onNotify('City updated');
                            },
                            `Deactivate ${String(ct.name)}?`
                          )
                        }
                      >
                        {ct.isActive ? 'Deactivate' : 'Activate'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* SUBMODULE 4: AREA MANAGEMENT */}
      {tab === 'loc-areas' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-2">
            <h3 className="font-extrabold text-sm">{isHindi ? 'क्षेत्र जोड़ें / संपादित करें' : 'Add / Edit Area'}</h3>
            <div className="grid grid-cols-2 gap-2">
              <select value={areaForm.state} onChange={(e) => setAreaForm({ ...areaForm, state: e.target.value })} className="px-2.5 py-2 text-xs rounded-xl border bg-white">
                {(cascade.states || []).map((s: { _id: string; name: string }) => <option key={s._id} value={s.name}>{s.name}</option>)}
              </select>
              <select value={areaForm.city} onChange={(e) => setAreaForm({ ...areaForm, city: e.target.value })} className="px-2.5 py-2 text-xs rounded-xl border bg-white">
                {(cascade.cities || []).map((c: { _id: string; name: string }) => <option key={c._id} value={c.name}>{c.name}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input value={areaForm.code} onChange={(e) => setAreaForm({ ...areaForm, code: e.target.value })} placeholder="Code (AREA-462003)" className="px-2.5 py-2 text-xs rounded-xl border uppercase" />
              <input value={areaForm.name} onChange={(e) => setAreaForm({ ...areaForm, name: e.target.value })} placeholder="Area Name" className="px-2.5 py-2 text-xs rounded-xl border" />
            </div>
            <input value={areaForm.pincodesCsv} onChange={(e) => setAreaForm({ ...areaForm, pincodesCsv: e.target.value })} placeholder="PIN Codes (462001, 462002)" className="w-full px-2.5 py-2 text-xs rounded-xl border" />
            <div className="grid grid-cols-3 gap-2">
              <input type="number" value={areaForm.estimatedDeliveryMins} onChange={(e) => setAreaForm({ ...areaForm, estimatedDeliveryMins: e.target.value })} placeholder="ETA min" className="px-2.5 py-2 text-xs rounded-xl border" />
              <input type="number" value={areaForm.deliveryChargeRupees} onChange={(e) => setAreaForm({ ...areaForm, deliveryChargeRupees: e.target.value })} placeholder="Fee ₹" className="px-2.5 py-2 text-xs rounded-xl border" />
              <input type="number" value={areaForm.minOrderRupees} onChange={(e) => setAreaForm({ ...areaForm, minOrderRupees: e.target.value })} placeholder="Min ₹" className="px-2.5 py-2 text-xs rounded-xl border" />
            </div>
            <Button
              size="sm"
              className="w-full"
              onClick={async () => {
                try {
                  const pincodes = areaForm.pincodesCsv.split(',').map((s) => s.trim()).filter((s) => /^\d{6}$/.test(s));
                  const payload = {
                    code: areaForm.code,
                    name: areaForm.name,
                    nameHi: areaForm.nameHi,
                    country: areaForm.country,
                    state: areaForm.state,
                    city: areaForm.city,
                    district: areaForm.district,
                    pincodes,
                    zoneName: areaForm.zoneName,
                    lat: Number(areaForm.lat || 23.23),
                    lng: Number(areaForm.lng || 77.41),
                    estimatedDeliveryMins: Number(areaForm.estimatedDeliveryMins || 25),
                    deliveryChargePaise: Math.round(Number(areaForm.deliveryChargeRupees || 0) * 100),
                    minOrderPaise: Math.round(Number(areaForm.minOrderRupees || 0) * 100),
                    isActive: areaForm.isActive,
                  };
                  if (areaForm.id) await api.put(`/admin/locations/areas/${areaForm.id}`, payload);
                  else await api.post('/admin/locations/areas', payload);
                  onNotify('Area saved');
                  setAreaForm({ ...areaForm, id: '', code: '', name: '', pincodesCsv: '' });
                  refreshLocations();
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              {areaForm.id ? 'Update Area' : 'Add Area'}
            </Button>
          </Card>

          <Card className="p-4 lg:col-span-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Area</th>
                  <th>City / PINs</th>
                  <th>Zone &amp; Terms</th>
                  <th>Retail / WS / Ord / Rev</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(areasQ.data || []).map((a: Record<string, unknown>) => (
                  <tr key={String(a._id)}>
                    <td className="py-2.5 font-bold">{String(a.name)}</td>
                    <td>{String(a.city)} • <span className="font-mono text-[11px]">{((a.pincodes as string[]) || []).join(', ')}</span></td>
                    <td>{String(a.zoneName || '—')} • {String(a.estimatedDeliveryMins || 25)}m / {formatINR(Number(a.deliveryChargePaise || 0))}</td>
                    <td>{String(a.totalRetailers || 0)}R / {String(a.totalWholesalers || 0)}W / {String(a.totalOrders || 0)} Ord / <strong>{formatINR(Number(a.totalRevenuePaise || 0))}</strong></td>
                    <td><Badge tone={a.isActive ? 'green' : 'red'}>{a.isActive ? 'Active' : 'Inactive'}</Badge></td>
                    <td className="flex gap-1.5 py-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await api.put(`/admin/locations/areas/${a._id}`, { isActive: !a.isActive });
                          refreshLocations();
                          onNotify('Area status toggled');
                        }}
                      >
                        {a.isActive ? 'Deactivate' : 'Activate'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* SUBMODULE 5: PIN CODE MANAGEMENT */}
      {tab === 'loc-pincodes' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select value={zoneFilter} onChange={(e) => { setZoneFilter(e.target.value); setPage(1); }} className="px-2.5 py-1.5 rounded-xl border bg-white font-semibold">
                <option value="">All Zones</option>
                {(cascade.zones || []).map((z: { _id: string; code: string; name: string }) => <option key={z._id} value={z.code}>{z.name}</option>)}
              </select>
              <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="px-2.5 py-1.5 rounded-xl border bg-white font-semibold">
                <option value="">All Serviceability</option>
                <option value="true">Serviceable Only</option>
                <option value="false">Non-Serviceable Only</option>
              </select>
              <select value={portalFilter} onChange={(e) => { setPortalFilter(e.target.value as 'all' | 'b2c' | 'b2b'); setPage(1); }} className="px-2.5 py-1.5 rounded-xl border bg-white font-semibold">
                <option value="all">B2C &amp; B2B</option>
                <option value="b2c">B2C Enabled</option>
                <option value="b2b">B2B Enabled</option>
              </select>
            </div>
            <div className="flex flex-wrap gap-2">
              {selectedPins.length > 0 && (
                <>
                  <Button
                    size="sm"
                    onClick={async () => {
                      await api.patch('/admin/locations/pincodes/bulk-status', { pincodes: selectedPins, isServiceable: true });
                      setSelectedPins([]);
                      refreshLocations();
                      onNotify('Bulk activated');
                    }}
                  >
                    Activate ({selectedPins.length})
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={async () => {
                      await api.patch('/admin/locations/pincodes/bulk-status', { pincodes: selectedPins, isServiceable: false });
                      setSelectedPins([]);
                      refreshLocations();
                      onNotify('Bulk deactivated');
                    }}
                  >
                    Deactivate ({selectedPins.length})
                  </Button>
                </>
              )}
              <Button size="sm" variant="outline" onClick={() => setShowBulkImport((s) => !s)}>
                <Upload className="w-3.5 h-3.5" /> Bulk Import CSV
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  const res = await api.get('/admin/locations/pincodes/export', { responseType: 'blob' });
                  const url = URL.createObjectURL(res.data);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `rashanhub-pincodes-${new Date().toISOString().slice(0, 10)}.csv`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                <Download className="w-3.5 h-3.5" /> Export PINs
              </Button>
            </div>
          </Card>

          {showBulkImport && (
            <Card className="p-4 space-y-2 border border-blue-200 bg-sky-50/40 text-xs">
              <div className="font-bold">Paste CSV Rows (pincode,areaName,city,state,deliveryChargeRupees,isServiceable)</div>
              <textarea
                rows={4}
                value={bulkCsvText}
                onChange={(e) => setBulkCsvText(e.target.value)}
                placeholder={'462003, TT Nagar, Bhopal, Madhya Pradesh, 15, true\n462008, Jahangirabad, Bhopal, Madhya Pradesh, 19, true'}
                className="w-full p-2.5 rounded-xl border bg-white font-mono text-xs"
              />
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const rows = bulkCsvText
                      .split(/\r?\n/)
                      .map((line) => line.trim())
                      .filter(Boolean)
                      .map((line) => {
                        const [pincode, areaName, city = 'Bhopal', state = 'Madhya Pradesh', feeRs = '19', svc = 'true'] = line.split(',').map((s) => s.trim());
                        return {
                          pincode,
                          areaName: areaName || `Area ${pincode}`,
                          city,
                          state,
                          country: 'India',
                          deliveryChargePaise: Math.round(Number(feeRs || 19) * 100),
                          isServiceable: svc.toLowerCase() !== 'false',
                        };
                      });
                    const res = await api.post('/admin/locations/pincodes/bulk-import', { rows });
                    onNotify(`Imported: ${res.data.data.created} created, ${res.data.data.updated} updated`);
                    setShowBulkImport(false);
                    setBulkCsvText('');
                    refreshLocations();
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Run Bulk Import
              </Button>
            </Card>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="p-4 space-y-2">
              <h3 className="font-extrabold text-sm">{pinForm.id ? 'Edit PIN Code' : 'Add PIN Code'}</h3>
              <div className="grid grid-cols-2 gap-2">
                <input value={pinForm.pincode} onChange={(e) => setPinForm({ ...pinForm, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })} placeholder="6-digit PIN" className="px-2.5 py-2 text-xs rounded-xl border font-mono" />
                <input value={pinForm.areaName} onChange={(e) => setPinForm({ ...pinForm, areaName: e.target.value })} placeholder="Area Name" className="px-2.5 py-2 text-xs rounded-xl border" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input value={pinForm.city} onChange={(e) => setPinForm({ ...pinForm, city: e.target.value })} placeholder="City" className="px-2.5 py-2 text-xs rounded-xl border" />
                <input value={pinForm.state} onChange={(e) => setPinForm({ ...pinForm, state: e.target.value })} placeholder="State" className="px-2.5 py-2 text-xs rounded-xl border" />
              </div>
              <select value={pinForm.assignedZoneCode} onChange={(e) => setPinForm({ ...pinForm, assignedZoneCode: e.target.value })} className="w-full px-2.5 py-2 text-xs rounded-xl border bg-white">
                <option value="">Select Delivery Zone...</option>
                {(cascade.zones || []).map((z: { _id: string; code: string; name: string }) => <option key={z._id} value={z.code}>{z.name} ({z.code})</option>)}
              </select>
              <div className="grid grid-cols-3 gap-2">
                <input type="number" value={pinForm.estimatedDeliveryMins} onChange={(e) => setPinForm({ ...pinForm, estimatedDeliveryMins: e.target.value })} placeholder="ETA min" className="px-2.5 py-2 text-xs rounded-xl border" />
                <input type="number" value={pinForm.deliveryChargeRupees} onChange={(e) => setPinForm({ ...pinForm, deliveryChargeRupees: e.target.value })} placeholder="Fee ₹" className="px-2.5 py-2 text-xs rounded-xl border" />
                <input type="number" value={pinForm.minOrderRupees} onChange={(e) => setPinForm({ ...pinForm, minOrderRupees: e.target.value })} placeholder="Min ₹" className="px-2.5 py-2 text-xs rounded-xl border" />
              </div>
              <div className="flex flex-wrap gap-3 text-xs pt-1">
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={pinForm.isServiceable} onChange={(e) => setPinForm({ ...pinForm, isServiceable: e.target.checked })} /> Serviceable</label>
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={pinForm.b2cServiceable} onChange={(e) => setPinForm({ ...pinForm, b2cServiceable: e.target.checked })} /> B2C</label>
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={pinForm.b2bServiceable} onChange={(e) => setPinForm({ ...pinForm, b2bServiceable: e.target.checked })} /> B2B</label>
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={pinForm.codAvailable} onChange={(e) => setPinForm({ ...pinForm, codAvailable: e.target.checked })} /> COD</label>
              </div>
              <Button
                size="sm"
                className="w-full"
                onClick={async () => {
                  try {
                    const payload = {
                      pincode: pinForm.pincode,
                      areaName: pinForm.areaName,
                      district: pinForm.district,
                      city: pinForm.city,
                      state: pinForm.state,
                      country: pinForm.country,
                      assignedZoneCode: pinForm.assignedZoneCode || undefined,
                      isServiceable: pinForm.isServiceable,
                      b2cServiceable: pinForm.b2cServiceable,
                      b2bServiceable: pinForm.b2bServiceable,
                      pickupAvailable: pinForm.pickupAvailable,
                      homeDeliveryAvailable: pinForm.homeDeliveryAvailable,
                      codAvailable: pinForm.codAvailable,
                      onlinePaymentAvailable: pinForm.onlinePaymentAvailable,
                      estimatedDeliveryMins: Number(pinForm.estimatedDeliveryMins || 20),
                      minOrderPaise: Math.round(Number(pinForm.minOrderRupees || 0) * 100),
                      deliveryChargePaise: Math.round(Number(pinForm.deliveryChargeRupees || 0) * 100),
                      freeDeliveryAbovePaise: Math.round(Number(pinForm.freeDeliveryAboveRupees || 399) * 100),
                      lat: Number(pinForm.lat || 23.2332),
                      lng: Number(pinForm.lng || 77.4126),
                    };
                    if (pinForm.id) await api.put(`/admin/locations/pincodes/${pinForm.id}`, payload);
                    else await api.post('/admin/locations/pincodes', payload);
                    onNotify('PIN Code saved');
                    setPinForm({ ...pinForm, id: '', pincode: '', areaName: '' });
                    refreshLocations();
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                {pinForm.id ? 'Update PIN Code' : 'Add PIN Code'}
              </Button>
            </Card>

            <Card className="p-4 lg:col-span-2 overflow-x-auto space-y-3">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 w-6"><input type="checkbox" onChange={(e) => setSelectedPins(e.target.checked ? (pincodesQ.data?.items || []).map((x: { pincode: string }) => x.pincode) : [])} /></th>
                    <th>PIN &amp; Area</th>
                    <th>City / State</th>
                    <th>Zone &amp; SLA</th>
                    <th>B2C / B2B &amp; Sellers</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(pincodesQ.data?.items || []).map((p: Record<string, unknown>) => (
                    <tr key={String(p._id)} className="hover:bg-slate-50/70">
                      <td><input type="checkbox" checked={selectedPins.includes(String(p.pincode))} onChange={(e) => setSelectedPins((prev) => e.target.checked ? [...prev, String(p.pincode)] : prev.filter((x) => x !== String(p.pincode)))} /></td>
                      <td className="py-2.5">
                        <button type="button" onClick={() => setInspectPincode(String(p.pincode))} className="font-mono font-extrabold text-blue-700 hover:underline">
                          {String(p.pincode)}
                        </button>
                        <div className="text-[11px] text-slate-600">{String(p.areaName)}</div>
                      </td>
                      <td>{String(p.city)}, {String(p.state)}</td>
                      <td>
                        <div className="font-semibold">{String(p.zoneName || p.assignedZoneCode || 'Unassigned')}</div>
                        <div className="text-[10px] text-slate-500">{String(p.estimatedDeliveryMins || 20)}m • Fee {formatINR(Number(p.deliveryChargePaise || 0))}</div>
                      </td>
                      <td>
                        <div className="text-[11px]">{p.b2cServiceable !== false ? 'B2C ✓' : 'B2C ✗'} • {p.b2bServiceable !== false ? 'B2B ✓' : 'B2B ✗'}</div>
                        <div className="text-[10px] text-slate-500">{String(p.retailerCount || 0)}R • {String(p.wholesalerCount || 0)}W</div>
                      </td>
                      <td><Badge tone={p.isServiceable ? 'green' : 'red'}>{p.isServiceable ? 'Serviceable' : 'Inactive'}</Badge></td>
                      <td className="flex gap-1 py-2">
                        <Button size="sm" variant="outline" onClick={() => setInspectPincode(String(p.pincode))}>View</Button>
                        <Button
                          size="sm"
                          variant={p.isServiceable ? 'danger' : 'primary'}
                          onClick={() =>
                            void safeUpdateWithConfirm(
                              async (forceConfirmed) => {
                                await api.put(`/admin/locations/pincodes/${p._id}`, { isServiceable: !p.isServiceable, forceConfirmed });
                                refreshLocations();
                                onNotify('PIN code status updated');
                              },
                              `Deactivate PIN ${String(p.pincode)}?`
                            )
                          }
                        >
                          {p.isServiceable ? 'Disable' : 'Enable'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            try {
                              await api.delete(`/admin/locations/pincodes/${p._id}`);
                              refreshLocations();
                              onNotify('PIN deleted');
                            } catch (e) {
                              onNotify(getApiError(e));
                            }
                          }}
                        >
                          <Trash2 className="w-3 h-3 text-rose-600" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pincodesQ.data?.pagination && (
                <AdminPagination
                  page={pincodesQ.data.pagination.page}
                  totalPages={pincodesQ.data.pagination.pages}
                  total={pincodesQ.data.pagination.total}
                  onPageChange={(np: number) => setPage(np)}
                />
              )}
            </Card>
          </div>
        </div>
      )}

      {/* SUBMODULE 6: DELIVERY ZONE MANAGEMENT + COVERAGE MAP */}
      {tab === 'loc-zones' && (
        <div className="space-y-4">
          {coverageMapQ.data && (
            <LocationZoneCoverageMap
              zones={coverageMapQ.data.zones || []}
              pincodes={coverageMapQ.data.pincodes || []}
              overlappingPincodes={coverageMapQ.data.overlappingPincodes || []}
              unassignedPincodes={coverageMapQ.data.unassignedPincodes || []}
              onInspectPincode={(pin) => {
                setInspectPincode(pin);
              }}
              onAssignPinToZone={async (pincode, zoneId) => {
                try {
                  await api.post(`/admin/locations/zones/${zoneId}/assign-pincodes`, {
                    pincodes: [pincode],
                    setAsPrimary: true,
                    mode: 'add',
                  });
                  onNotify(`Assigned PIN ${pincode} cleanly`);
                  refreshLocations();
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            />
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="p-4 space-y-2">
              <h3 className="font-extrabold text-sm flex items-center gap-1.5">
                <Radar className="w-4 h-4 text-blue-600" /> {zoneForm.id ? 'Edit Delivery Zone' : 'Create Delivery Zone'}
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <input value={zoneForm.code} onChange={(e) => setZoneForm({ ...zoneForm, code: e.target.value })} placeholder="Code (ZONE-BHO-EAST)" className="px-2.5 py-2 text-xs rounded-xl border uppercase" />
                <input value={zoneForm.name} onChange={(e) => setZoneForm({ ...zoneForm, name: e.target.value })} placeholder="Zone Name" className="px-2.5 py-2 text-xs rounded-xl border" />
              </div>
              <input value={zoneForm.pincodesCsv} onChange={(e) => setZoneForm({ ...zoneForm, pincodesCsv: e.target.value })} placeholder="Included PINs (462001, 462011)" className="w-full px-2.5 py-2 text-xs rounded-xl border" />
              <div className="grid grid-cols-3 gap-2">
                <input type="number" value={zoneForm.estimatedDeliveryMins} onChange={(e) => setZoneForm({ ...zoneForm, estimatedDeliveryMins: e.target.value })} placeholder="ETA min" className="px-2.5 py-2 text-xs rounded-xl border" />
                <input type="number" value={zoneForm.deliveryChargeRupees} onChange={(e) => setZoneForm({ ...zoneForm, deliveryChargeRupees: e.target.value })} placeholder="Std ₹" className="px-2.5 py-2 text-xs rounded-xl border" />
                <input type="number" value={zoneForm.expressDeliveryChargeRupees} onChange={(e) => setZoneForm({ ...zoneForm, expressDeliveryChargeRupees: e.target.value })} placeholder="Exp ₹" className="px-2.5 py-2 text-xs rounded-xl border" />
              </div>
              <Button
                size="sm"
                className="w-full"
                onClick={async () => {
                  try {
                    const pincodes = zoneForm.pincodesCsv.split(',').map((s) => s.trim()).filter((s) => /^\d{6}$/.test(s));
                    const payload = {
                      code: zoneForm.code,
                      name: zoneForm.name,
                      nameHi: zoneForm.nameHi,
                      description: zoneForm.description,
                      country: zoneForm.country,
                      state: zoneForm.state,
                      city: zoneForm.city,
                      pincodes,
                      radiusKm: Number(zoneForm.radiusKm || 8),
                      lat: Number(zoneForm.lat || 23.23),
                      lng: Number(zoneForm.lng || 77.41),
                      estimatedDeliveryMins: Number(zoneForm.estimatedDeliveryMins || 20),
                      deliveryChargePaise: Math.round(Number(zoneForm.deliveryChargeRupees || 0) * 100),
                      expressDeliveryChargePaise: Math.round(Number(zoneForm.expressDeliveryChargeRupees || 0) * 100),
                      minOrderPaise: Math.round(Number(zoneForm.minOrderRupees || 99) * 100),
                      freeDeliveryAbovePaise: Math.round(Number(zoneForm.freeDeliveryAboveRupees || 399) * 100),
                      priority: Number(zoneForm.priority || 10),
                      b2cAvailable: zoneForm.b2cAvailable,
                      b2bAvailable: zoneForm.b2bAvailable,
                      isActive: zoneForm.isActive,
                    };
                    if (zoneForm.id) await api.put(`/admin/locations/zones/${zoneForm.id}`, payload);
                    else await api.post('/admin/locations/zones', payload);
                    onNotify('Delivery zone saved');
                    setZoneForm({ ...zoneForm, id: '', code: '', name: '', pincodesCsv: '' });
                    refreshLocations();
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                {zoneForm.id ? 'Update Zone' : 'Create Delivery Zone'}
              </Button>
            </Card>

            <Card className="p-4 lg:col-span-2 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2">Zone &amp; Priority</th>
                    <th>City &amp; Included PINs</th>
                    <th>SLA / Std / Exp Fees</th>
                    <th>B2C / B2B</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(zonesQ.data || []).map((z: Record<string, unknown>) => (
                    <tr key={String(z._id)}>
                      <td className="py-2.5 font-bold">{String(z.name)} <div className="text-[10px] font-mono text-slate-500">{String(z.code)} • P#{String(z.priority || 10)}</div></td>
                      <td>{String(z.city)} <div className="font-mono text-[11px] text-slate-500">{((z.pincodes as string[]) || []).join(', ')}</div></td>
                      <td>{String(z.estimatedDeliveryMins || 20)}m • {formatINR(Number(z.deliveryChargePaise || 0))} / {formatINR(Number(z.expressDeliveryChargePaise || 0))}</td>
                      <td>{z.b2cAvailable !== false ? 'B2C ✓' : '✗'} • {z.b2bAvailable !== false ? 'B2B ✓' : '✗'}</td>
                      <td><Badge tone={z.isActive ? 'green' : 'red'}>{z.isActive ? 'Active' : 'Inactive'}</Badge></td>
                      <td className="flex gap-1 py-2">
                        <Button size="sm" variant="outline" onClick={async () => { await api.put(`/admin/locations/zones/${z._id}`, { isActive: !z.isActive }); refreshLocations(); onNotify('Zone toggled'); }}>{z.isActive ? 'Disable' : 'Enable'}</Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        </div>
      )}

      {/* SUBMODULE 7: SERVICEABLE LOCATIONS + CENTRAL CHECKER + SELLER/WAREHOUSE MAPPING */}
      {tab === 'loc-serviceability' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-3">
              <h3 className="font-extrabold text-sm flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-blue-600" />
                {isHindi ? '10-चरणीय सेवा योग्यता इंजन जांच' : 'Central 10-Step Serviceability Checker'}
              </h3>
              <div className="flex flex-wrap gap-2">
                <input value={checkPin} onChange={(e) => setCheckPin(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="6-digit PIN" className="px-3 py-2 text-xs rounded-xl border font-mono w-32" />
                <select value={checkPortal} onChange={(e) => setCheckPortal(e.target.value as 'all' | 'b2c' | 'b2b')} className="px-3 py-2 text-xs rounded-xl border bg-white">
                  <option value="all">All Portals</option>
                  <option value="b2c">B2C Retail</option>
                  <option value="b2b">B2B Wholesale</option>
                </select>
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      const res = await api.get('/admin/locations/serviceability/check', {
                        params: { pincode: checkPin, portal: checkPortal },
                      });
                      setCheckResult(res.data.data);
                    } catch (e) {
                      onNotify(getApiError(e));
                    }
                  }}
                >
                  Run Check
                </Button>
              </div>
              {checkResult && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs grid grid-cols-2 gap-2">
                  <div><strong>Serviceable:</strong> <Badge tone={checkResult.isServiceable ? 'green' : 'red'}>{checkResult.isServiceable ? 'Yes' : 'No'}</Badge></div>
                  <div><strong>B2C / B2B:</strong> {checkResult.b2cEnabled ? 'B2C ✓' : '✗'} / {checkResult.b2bEnabled ? 'B2B ✓' : '✗'}</div>
                  <div><strong>Zone:</strong> {(checkResult.zone as { name?: string })?.name || 'None'}</div>
                  <div><strong>ETA / Fee:</strong> {String(checkResult.estimatedDeliveryMins)}m / {formatINR(Number(checkResult.deliveryChargePaise || 0))}</div>
                  <div><strong>Retailers / Wholesalers:</strong> {String(checkResult.retailersCount)} / {String(checkResult.wholesalersCount)}</div>
                  <div><strong>Warehouses / Riders:</strong> {String(checkResult.warehousesCount)} / {String(checkResult.deliveryPartnersCount)}</div>
                </div>
              )}
            </Card>

            {/* Seller & Multiple Warehouse Mapping */}
            <Card className="p-4 space-y-3">
              <h3 className="font-extrabold text-sm flex items-center gap-2">
                <Store className="w-4 h-4 text-blue-600" />
                {isHindi ? 'रिटेलर व थोक विक्रेता गोदाम स्थान मैपिंग' : 'Retailer & Wholesaler Multi-Warehouse Mapping'}
              </h3>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <select value={sellerTypeMap} onChange={(e) => { setSellerTypeMap(e.target.value as 'shop' | 'wholesaler'); setSelectedSellerId(''); }} className="px-2.5 py-2 rounded-xl border bg-white font-semibold">
                  <option value="shop">Retail Shop (Kirana)</option>
                  <option value="wholesaler">Wholesaler &amp; Warehouses</option>
                </select>
                <select value={selectedSellerId} onChange={(e) => setSelectedSellerId(e.target.value)} className="px-2.5 py-2 rounded-xl border bg-white font-semibold">
                  <option value="">Select Seller...</option>
                  {(sellersListQ.data?.items || []).map((s: { _id: string; name?: string; companyName?: string; pincode?: string }) => (
                    <option key={s._id} value={s._id}>{s.name || s.companyName} ({s.pincode})</option>
                  ))}
                </select>
              </div>
              {sellerTypeMap === 'shop' && selectedSellerId && (
                <div className="space-y-2 text-xs">
                  <div className="grid grid-cols-3 gap-2">
                    <input value={sellerMapForm.city} onChange={(e) => setSellerMapForm({ ...sellerMapForm, city: e.target.value })} placeholder="City" className="px-2.5 py-1.5 rounded-lg border" />
                    <input value={sellerMapForm.pincode} onChange={(e) => setSellerMapForm({ ...sellerMapForm, pincode: e.target.value })} placeholder="Primary PIN" className="px-2.5 py-1.5 rounded-lg border" />
                    <select value={sellerMapForm.primaryZoneCode} onChange={(e) => setSellerMapForm({ ...sellerMapForm, primaryZoneCode: e.target.value })} className="px-2.5 py-1.5 rounded-lg border bg-white">
                      <option value="">Zone...</option>
                      {(cascade.zones || []).map((z: { _id: string; code: string; name: string }) => <option key={z._id} value={z.code}>{z.name}</option>)}
                    </select>
                  </div>
                  <input value={sellerMapForm.serviceablePincodesCsv} onChange={(e) => setSellerMapForm({ ...sellerMapForm, serviceablePincodesCsv: e.target.value })} placeholder="Serviceable PINs (comma separated)" className="w-full px-2.5 py-1.5 rounded-lg border" />
                  <Button
                    size="sm"
                    onClick={async () => {
                      const pins = sellerMapForm.serviceablePincodesCsv.split(',').map((s) => s.trim()).filter((s) => /^\d{6}$/.test(s));
                      await api.patch(`/admin/locations/retailers/${selectedSellerId}/mapping`, { ...sellerMapForm, serviceablePincodes: pins });
                      onNotify('Retailer location history & mapping updated');
                    }}
                  >
                    Save Retailer Mapping
                  </Button>
                </div>
              )}

              {sellerTypeMap === 'wholesaler' && selectedSellerId && (
                <div className="space-y-2 text-xs">
                  <div className="flex flex-wrap gap-1.5">
                    {(warehousesQ.data?.warehouses || []).map((w: { _id: string; name: string; pincode: string; assignedZoneCode?: string }) => (
                      <Badge key={w._id} tone="blue"><Warehouse className="w-3 h-3 mr-1" /> {w.name} ({w.pincode})</Badge>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} placeholder="Warehouse Name" className="px-2 py-1.5 rounded-lg border" />
                    <input value={whForm.pincode} onChange={(e) => setWhForm({ ...whForm, pincode: e.target.value })} placeholder="PIN Code" className="px-2 py-1.5 rounded-lg border" />
                    <input value={whForm.serviceablePincodesCsv} onChange={(e) => setWhForm({ ...whForm, serviceablePincodesCsv: e.target.value })} placeholder="Served PINs" className="px-2 py-1.5 rounded-lg border" />
                  </div>
                  <input value={whForm.address} onChange={(e) => setWhForm({ ...whForm, address: e.target.value })} placeholder="Warehouse Address" className="w-full px-2 py-1.5 rounded-lg border" />
                  <Button
                    size="sm"
                    onClick={async () => {
                      const pins = whForm.serviceablePincodesCsv.split(',').map((s) => s.trim()).filter((s) => /^\d{6}$/.test(s));
                      await api.post(`/admin/locations/wholesalers/${selectedSellerId}/warehouses`, {
                        ...whForm,
                        serviceablePincodes: pins,
                      });
                      qc.invalidateQueries({ queryKey: ['admin-loc-ws-warehouses', selectedSellerId] });
                      onNotify('Warehouse added & coverage synced');
                    }}
                  >
                    Add Warehouse Location
                  </Button>
                </div>
              )}
            </Card>
          </div>

          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">PIN &amp; Area</th>
                  <th>Zone</th>
                  <th>B2C / B2B</th>
                  <th>Delivery / Pickup</th>
                  <th>Retailers / Wholesalers / Riders</th>
                  <th>ETA &amp; Min Order / Fee</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(serviceabilityQ.data || []).map((s: Record<string, unknown>) => (
                  <tr key={String(s._id)}>
                    <td className="py-2 font-bold">{String(s.pincode)} — {String(s.areaName)}</td>
                    <td>{String(s.zoneName || 'Unassigned')}</td>
                    <td>{s.b2cServiceable !== false ? 'B2C ✓' : '✗'} • {s.b2bServiceable !== false ? 'B2B ✓' : '✗'}</td>
                    <td>{s.homeDeliveryAvailable !== false ? 'Home ✓' : '✗'} • {s.pickupAvailable !== false ? 'Pickup ✓' : '✗'}</td>
                    <td>{String(s.retailersAvailableCount || 0)}R • {String(s.wholesalersAvailableCount || 0)}W • {String(s.deliveryPartnersAvailableCount || 0)}D</td>
                    <td>{String(s.estimatedDeliveryMins || 20)}m • Min {formatINR(Number(s.minOrderPaise || 0))} / Fee {formatINR(Number(s.deliveryChargePaise || 0))}</td>
                    <td><Badge tone={s.isServiceable ? 'green' : 'red'}>{s.isServiceable ? 'Active' : 'Inactive'}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* SUBMODULE 8: LOCATION PERFORMANCE ANALYTICS (GEO, MARKETPLACE, FINANCE, DELIVERY + 3D/2D CHARTS) */}
      {tab === 'loc-analytics' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-extrabold text-sm text-slate-900">
              {isHindi ? 'स्थान-वार प्रदर्शन और वितरण विश्लेषण' : 'Location Performance & Coverage Analytics'}
            </h3>
            <div className="flex items-center gap-1 bg-blue-50 p-1 rounded-xl text-xs border border-blue-200/80">
              <button onClick={() => setChartDim('3d')} className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1 ${chartDim === '3d' ? 'bg-blue-600 text-white' : 'text-blue-700'}`}>
                <Box className="w-3.5 h-3.5" /> 3D View
              </button>
              <button onClick={() => setChartDim('2d')} className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1 ${chartDim === '2d' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}>
                <Layers className="w-3.5 h-3.5" /> 2D View
              </button>
            </div>
          </div>

          {perfQ.data && (
            <>
              {/* Geographical + Marketplace + Financial + Delivery KPI Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
                <Card className="p-3"><div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'देश (सक्रिय)' : 'Countries (Active)'}</div><div className="text-lg font-black">{perfQ.data.geographicalKpis.totalCountries} ({perfQ.data.geographicalKpis.activeCountries})</div></Card>
                <Card className="p-3"><div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'राज्य / शहर / क्षेत्र' : 'States / Cities / Areas'}</div><div className="text-lg font-black">{perfQ.data.geographicalKpis.totalStates} / {perfQ.data.geographicalKpis.totalCities} / {perfQ.data.geographicalKpis.totalAreas}</div></Card>
                <Card className="p-3"><div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'पिन (सेवा योग्य / बिना ज़ोन)' : 'PINs (Serviceable / Unassigned)'}</div><div className="text-lg font-black">{perfQ.data.geographicalKpis.serviceablePincodes} / {perfQ.data.geographicalKpis.unassignedPincodes}</div></Card>
                <Card className="p-3"><div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'डिलीवरी ज़ोन (सक्रिय)' : 'Delivery Zones (Active)'}</div><div className="text-lg font-black">{perfQ.data.geographicalKpis.totalDeliveryZones} ({perfQ.data.geographicalKpis.activeDeliveryZones})</div></Card>
                <Card className="p-3"><div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'ग्राहक / रिटेलर / थोक' : 'Cust / Retail / Wholesalers'}</div><div className="text-lg font-black">{perfQ.data.marketplaceKpis.totalCustomers} / {perfQ.data.marketplaceKpis.totalRetailers} / {perfQ.data.marketplaceKpis.totalWholesalers}</div></Card>
                <Card className="p-3"><div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'B2C / B2B ऑर्डर' : 'B2C / B2B Orders'}</div><div className="text-lg font-black">{perfQ.data.marketplaceKpis.totalB2cOrders} / {perfQ.data.marketplaceKpis.totalB2bOrders}</div></Card>
                <Card className="p-3"><div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'स्थान GMV' : 'Location GMV'}</div><div className="text-lg font-black text-blue-700">{formatINR(perfQ.data.financialKpis.gmvPaise)}</div></Card>
                <Card className="p-3"><div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'कमीशन व राजस्व' : 'Revenue & Commission'}</div><div className="text-lg font-black text-emerald-700">{formatINR(perfQ.data.financialKpis.revenuePaise)}</div></Card>
                <Card className="p-3"><div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'डिलीवरी राजस्व' : 'Delivery Revenue'}</div><div className="text-lg font-black">{formatINR(perfQ.data.financialKpis.deliveryRevenuePaise)}</div></Card>
                <Card className="p-3"><div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'रिफंड / सेटलमेंट' : 'Refunds / Settlements'}</div><div className="text-lg font-black">{formatINR(perfQ.data.financialKpis.refundsPaise)} / {formatINR(perfQ.data.financialKpis.settlementsPaise)}</div></Card>
                <Card className="p-3"><div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'औसत समय / सफलता' : 'Avg ETA / Success'}</div><div className="text-lg font-black text-emerald-700">{perfQ.data.deliveryKpis.avgDeliveryTimeMins}m • {perfQ.data.deliveryKpis.successfulDeliveries}/{perfQ.data.deliveryKpis.totalDeliveries}</div></Card>
                <Card className="p-3"><div className="text-[10px] font-bold uppercase text-slate-500">{isHindi ? 'डिस्पैच / डिलीवरी प्रतीक्षारत' : 'Dispatch / Delivery Queue'}</div><div className="text-lg font-black text-amber-700">{perfQ.data.deliveryKpis.awaitingDispatch} / {perfQ.data.deliveryKpis.awaitingDelivery}</div></Card>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card className="p-4 space-y-2">
                  <h4 className="font-bold text-xs uppercase text-slate-700 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-blue-600" /> {isHindi ? 'शहर-वार B2C बनाम B2B बिक्री' : 'City-wise B2C vs B2B Sales'}
                  </h4>
                  {chartDim === '3d' ? (
                    <Bar3DChart
                      data={perfQ.data.charts.citySales}
                      xKey="city"
                      series={[
                        { key: 'b2cGmvRupees', label: 'B2C GMV (₹)', color: '#16a34a' },
                        { key: 'b2bGmvRupees', label: 'B2B GMV (₹)', color: '#2563eb' },
                      ]}
                      valueFormatter={(v) => `₹${v.toLocaleString('en-IN')}`}
                    />
                  ) : (
                    <div className="h-[270px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={perfQ.data.charts.citySales}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="city" tick={{ fontSize: 10 }} />
                          <YAxis tick={{ fontSize: 10 }} />
                          <Tooltip />
                          <Bar dataKey="b2cGmvRupees" name="B2C GMV (₹)" fill="#16a34a" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="b2bGmvRupees" name="B2B GMV (₹)" fill="#2563eb" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </Card>

                <Card className="p-4 space-y-2">
                  <h4 className="font-bold text-xs uppercase text-slate-700 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-blue-600" /> {isHindi ? 'पिनकोड-वार ऑर्डर वितरण' : 'PIN Code Order Distribution'}
                  </h4>
                  {chartDim === '3d' ? (
                    <Bar3DChart
                      data={perfQ.data.charts.pincodeOrders}
                      xKey="pincode"
                      series={[{ key: 'orders', label: 'Orders', color: '#7c3aed' }]}
                    />
                  ) : (
                    <div className="h-[270px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={perfQ.data.charts.pincodeOrders}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="pincode" tick={{ fontSize: 10 }} />
                          <YAxis tick={{ fontSize: 10 }} />
                          <Tooltip />
                          <Bar dataKey="orders" name="Orders" fill="#7c3aed" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </Card>

                <Card className="p-4 space-y-2">
                  <h4 className="font-bold text-xs uppercase text-slate-700 flex items-center gap-1.5">
                    <Radar className="w-3.5 h-3.5 text-blue-600" /> {isHindi ? 'डिलीवरी ज़ोन और राज्य प्रदर्शन' : 'Delivery Zone Performance & State GMV'}
                  </h4>
                  {chartDim === '3d' ? (
                    <Bar3DChart
                      data={perfQ.data.charts.zonePerformance}
                      xKey="zone"
                      series={[{ key: 'gmvRupees', label: 'Zone GMV (₹)', color: '#0891b2' }]}
                      valueFormatter={(v) => `₹${v.toLocaleString('en-IN')}`}
                    />
                  ) : (
                    <div className="h-[270px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={perfQ.data.charts.zonePerformance}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="zone" tick={{ fontSize: 10 }} />
                          <YAxis tick={{ fontSize: 10 }} />
                          <Tooltip />
                          <Bar dataKey="gmvRupees" name="Zone GMV (₹)" fill="#0891b2" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </Card>

                <Card className="p-4 space-y-2">
                  <h4 className="font-bold text-xs uppercase text-slate-700 flex items-center gap-1.5">
                    <Store className="w-3.5 h-3.5 text-blue-600" /> {isHindi ? 'रिटेलर व थोक विक्रेता वितरण' : 'Retailer & Wholesaler City Distribution'}
                  </h4>
                  {chartDim === '3d' ? (
                    <Bar3DChart
                      data={perfQ.data.charts.sellerDistribution}
                      xKey="city"
                      series={[
                        { key: 'retailers', label: 'Retailers', color: '#2563eb' },
                        { key: 'wholesalers', label: 'Wholesalers', color: '#f59e0b' },
                      ]}
                    />
                  ) : (
                    <div className="h-[270px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={perfQ.data.charts.sellerDistribution}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="city" tick={{ fontSize: 10 }} />
                          <YAxis tick={{ fontSize: 10 }} />
                          <Tooltip />
                          <Bar dataKey="retailers" name="Retailers" fill="#2563eb" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="wholesalers" name="Wholesalers" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </Card>

                <Card className="p-4 space-y-2">
                  <h4 className="font-bold text-xs uppercase text-slate-700 flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-blue-600" /> {isHindi ? 'डिलीवरी सफलता अनुपात' : 'Delivery Success Mix'}
                  </h4>
                  {chartDim === '3d' ? (
                    <DonutPie3DChart
                      data={perfQ.data.charts.deliveryStatusMix}
                      nameKey="status"
                      valueKey="count"
                    />
                  ) : (
                    <div className="h-[270px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Tooltip />
                          <Pie data={perfQ.data.charts.deliveryStatusMix} dataKey="count" nameKey="status" outerRadius={88}>
                            {(perfQ.data.charts.deliveryStatusMix || []).map((_: unknown, idx: number) => (
                              <Cell key={idx} fill={['#16a34a', '#2563eb', '#f59e0b', '#dc2626', '#7c3aed'][idx % 5]} />
                            ))}
                          </Pie>
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </Card>

                <Card className="p-4 space-y-2">
                  <h4 className="font-bold text-xs uppercase text-slate-700 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" /> {isHindi ? 'सेवा योग्यता कवरेज' : 'Serviceability Coverage'}
                  </h4>
                  {chartDim === '3d' ? (
                    <DonutPie3DChart
                      data={perfQ.data.charts.serviceabilityCoverage}
                      nameKey="category"
                      valueKey="count"
                      colors={['#16a34a', '#dc2626', '#f59e0b']}
                    />
                  ) : (
                    <div className="h-[270px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Tooltip />
                          <Pie data={perfQ.data.charts.serviceabilityCoverage} dataKey="count" nameKey="category" outerRadius={88}>
                            {(perfQ.data.charts.serviceabilityCoverage || []).map((_: unknown, idx: number) => (
                              <Cell key={idx} fill={['#16a34a', '#dc2626', '#f59e0b'][idx % 3]} />
                            ))}
                          </Pie>
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </Card>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
