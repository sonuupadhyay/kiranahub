import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  FileCheck2,
  FileText,
  PauseCircle,
  PlayCircle,
  Search,
  ShieldAlert,
  ShieldCheck,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeCatalogText, translateStatus } from '../../i18n/helpers';

interface WholesalerDocItem {
  docType: 'panProof' | 'businessCertificate' | 'gstCertificate' | 'companyPhoto' | 'fssaiCertificate' | 'ownerPhoto';
  name?: string;
  url: string;
  previewUrl?: string;
  fileKey?: string;
  mimeType?: string;
  sizeBytes?: number;
  uploadedAt?: string;
}

interface WholesalerRecord {
  _id: string;
  wholesalerCode?: string;
  companyName: string;
  category: string;
  businessType?: string;
  registrationType?: string;
  wholesaleCategories?: string[];
  productsSupplied?: string[];
  brandsDistributed?: string[];
  description?: string;
  mobile: string;
  email?: string;
  panNumber?: string;
  panStatus?: 'pending' | 'verified' | 'rejected';
  gstin?: string;
  fssaiNumber?: string;
  fssaiExpiryDate?: string;
  operatingSince?: number;
  address: string;
  warehouseAddress?: string;
  pincode: string;
  district?: string;
  city?: string;
  state?: string;
  country?: string;
  serviceablePincodes?: string[];
  deliveryAvailable?: boolean;
  dispatchTimeHours?: number;
  minOrderPaise?: number;
  approvalStatus:
    | 'pending'
    | 'under_review'
    | 'approved'
    | 'rejected'
    | 'additional_docs_required'
    | 'suspended';
  verificationNotes?: string;
  rejectionReason?: string;
  suspensionReason?: string;
  requestedDocuments?: string[];
  submittedAt?: string;
  createdAt?: string;
  verifiedAt?: string;
  ownerDetails?: {
    fullName?: string;
    mobile?: string;
    email?: string;
    panNumber?: string;
    designation?: string;
    address?: string;
    pincode?: string;
    district?: string;
    city?: string;
    state?: string;
  };
  documents?: WholesalerDocItem[];
  stats?: {
    productsCount: number;
    ordersCount: number;
    totalSalesPaise: number;
    creditAccountsCount: number;
  };
}

const WHOLESALER_BUSINESS_TYPES = [
  'Grocery Wholesaler',
  'FMCG Distributor',
  'Rice Mill',
  'Flour Mill',
  'Oil Distributor',
  'Pulses Wholesaler',
  'Dry Fruits Wholesaler',
  'Packaged Food Distributor',
  'Beverage Distributor',
  'Dairy Supplier',
  'Restaurant Supply Vendor',
  'Other Wholesale Business',
];

const WHOLESALE_CATEGORIES = [
  'Grocery',
  'Atta & Flour',
  'Rice',
  'Pulses',
  'Edible Oil',
  'FMCG',
  'Dairy',
  'Beverages',
  'Packaged Foods',
  'Dry Fruits',
  'Restaurant Supplies',
];

const STATUS_BADGES: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Pending Review', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  under_review: { label: 'Under Review', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  additional_docs_required: { label: 'Docs Requested', cls: 'bg-orange-50 text-orange-800 border-orange-200' },
  approved: { label: 'Approved', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  rejected: { label: 'Rejected', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  suspended: { label: 'Suspended', cls: 'bg-slate-200 text-slate-800 border-slate-300' },
};

const DOC_LABELS: { key: WholesalerDocItem['docType']; label: string; labelHi: string }[] = [
  { key: 'panProof', label: 'Business PAN Card / PAN Proof', labelHi: 'व्यापार पैन कार्ड / प्रमाण' },
  { key: 'businessCertificate', label: 'Business Registration Certificate', labelHi: 'व्यापार पंजीकरण प्रमाणपत्र' },
  { key: 'gstCertificate', label: 'GST Registration Certificate', labelHi: 'GST पंजीकरण प्रमाणपत्र' },
  { key: 'companyPhoto', label: 'Company / Premise Photograph', labelHi: 'कंपनी / परिसर फोटो' },
  { key: 'fssaiCertificate', label: 'FSSAI Food License Certificate', labelHi: 'FSSAI खाद्य लाइसेंस प्रमाणपत्र' },
  { key: 'ownerPhoto', label: 'Owner / Representative Photo', labelHi: 'मालिक / प्रतिनिधि फोटो' },
];

export function AdminWholesalersModule({ onNotify }: { onNotify: (msg: string) => void }) {
  const { t, isHindi, language } = useLanguage();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState(() => searchParams.get('status') || '');

  useEffect(() => {
    const st = searchParams.get('status') || '';
    setStatusFilter(st);
    setPage(1);
  }, [searchParams]);
  const [typeFilter, setTypeFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [viewMode, setViewMode] = useState<'directory' | 'pincodes'>('directory');
  const [pincodeSearch, setPincodeSearch] = useState('');
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ label: string; url: string; isPdf: boolean } | null>(null);

  const [actionModal, setActionModal] = useState<{
    mode: 'approve' | 'reject' | 'request_docs' | 'suspend' | 'reactivate';
    wholesaler: WholesalerRecord;
  } | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [selectedDocs, setSelectedDocs] = useState<string[]>([
    'Business PAN Card / PAN Proof',
    'FSSAI Food License Certificate',
  ]);
  const [busy, setBusy] = useState(false);

  const listQ = useQuery({
    queryKey: ['admin-wholesalers-list', search, statusFilter, typeFilter, categoryFilter, page],
    queryFn: async () =>
      (
        await api.get('/admin/wholesalers', {
          params: {
            search: search || undefined,
            status: statusFilter || undefined,
            businessType: typeFilter || undefined,
            category: categoryFilter || undefined,
            page,
            limit: 15,
          },
        })
      ).data.data,
  });

  const detailQ = useQuery({
    queryKey: ['admin-wholesaler-detail', selectedId],
    enabled: Boolean(selectedId),
    queryFn: async () => (await api.get(`/admin/wholesalers/${selectedId}`)).data.data as WholesalerRecord,
  });

  const pincodesOverviewQ = useQuery({
    queryKey: ['admin-wholesaler-service-pincodes', pincodeSearch],
    enabled: viewMode === 'pincodes',
    queryFn: async () =>
      (
        await api.get('/admin/wholesalers/service-pincodes', {
          params: { pincode: /^\d{6}$/.test(pincodeSearch) ? pincodeSearch : undefined, search: pincodeSearch || undefined },
        })
      ).data.data,
  });

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ['admin-wholesalers-list'] });
    qc.invalidateQueries({ queryKey: ['admin-wholesaler-detail'] });
    qc.invalidateQueries({ queryKey: ['admin-overview'] });
  };

  const handleMarkUnderReview = async (wholesaler: WholesalerRecord) => {
    setBusy(true);
    try {
      await api.patch(`/admin/wholesalers/${wholesaler._id}/review`, {
        notes: 'Verification officer started inspecting supplier KYC and FSSAI credentials.',
      });
      onNotify(isHindi ? `${wholesaler.companyName} को समीक्षाधीन चिह्नित किया गया` : `${wholesaler.companyName} marked Under Review`);
      refreshAll();
    } catch (err) {
      onNotify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitActionModal = async () => {
    if (!actionModal) return;
    setBusy(true);
    try {
      const { mode, wholesaler } = actionModal;
      if (mode === 'approve') {
        await api.patch(`/admin/wholesalers/${wholesaler._id}/approve`, {
          notes: actionNote || 'Approved by Admin Verification Team',
          panVerified: true,
        });
        onNotify(isHindi ? `${wholesaler.companyName} स्वीकृत और सक्रिय हो गया!` : `${wholesaler.companyName} approved and activated!`);
      } else if (mode === 'reject') {
        if (actionNote.trim().length < 5) {
          onNotify(isHindi ? 'कृपया स्पष्ट अस्वीकृति कारण दर्ज करें (न्यूनतम 5 अक्षर)' : 'Please enter a clear rejection reason (minimum 5 characters)');
          setBusy(false);
          return;
        }
        await api.patch(`/admin/wholesalers/${wholesaler._id}/reject`, {
          reason: actionNote.trim(),
        });
        onNotify(isHindi ? `${wholesaler.companyName} आवेदन अस्वीकृत किया गया` : `${wholesaler.companyName} application rejected`);
      } else if (mode === 'request_docs') {
        if (!selectedDocs.length || actionNote.trim().length < 3) {
          onNotify(isHindi ? 'कम से कम एक दस्तावेज़ चुनें और स्पष्ट निर्देश दर्ज करें' : 'Select at least one document and enter clear instructions');
          setBusy(false);
          return;
        }
        await api.patch(`/admin/wholesalers/${wholesaler._id}/request-documents`, {
          requestedDocuments: selectedDocs,
          notes: actionNote.trim(),
        });
        onNotify(isHindi ? `${wholesaler.companyName} से अतिरिक्त दस्तावेज़ माँगे गए` : `Requested additional documents from ${wholesaler.companyName}`);
      } else if (mode === 'suspend') {
        if (actionNote.trim().length < 5) {
          onNotify(isHindi ? 'कृपया निलंबन का ऑडिट कारण दर्ज करें' : 'Please enter an audit reason for suspension');
          setBusy(false);
          return;
        }
        await api.patch(`/admin/wholesalers/${wholesaler._id}/suspend`, {
          reason: actionNote.trim(),
        });
        onNotify(isHindi ? `${wholesaler.companyName} निलंबित किया गया` : `${wholesaler.companyName} suspended`);
      } else if (mode === 'reactivate') {
        await api.patch(`/admin/wholesalers/${wholesaler._id}/reactivate`, {
          notes: actionNote || 'Reactivated by Admin',
        });
        onNotify(isHindi ? `${wholesaler.companyName} पुनः सक्रिय किया गया` : `${wholesaler.companyName} reactivated`);
      }

      setActionModal(null);
      setActionNote('');
      refreshAll();
    } catch (err) {
      onNotify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const statusCounts: Record<string, number> = listQ.data?.statusCounts || {};
  const items: WholesalerRecord[] = listQ.data?.items || [];
  const pagination = listQ.data?.pagination || { page: 1, pages: 1, total: 0 };

  const totalApps = Object.values(statusCounts).reduce((a, b) => a + b, 0);
  const pendingCount = (statusCounts.pending || 0) + (statusCounts.under_review || 0);
  const approvedCount = statusCounts.approved || 0;
  const docsReqCount = statusCounts.additional_docs_required || 0;
  const suspendedCount = statusCounts.suspended || 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900">
            {isHindi ? 'थोक विक्रेता और आपूर्तिकर्ता प्रबंधन' : 'Wholesaler & Supplier Management'}
          </h2>
          <p className="text-xs text-slate-500">
            {isHindi
              ? 'थोक आपूर्तिकर्ताओं का सत्यापन करें, पैन/GST/FSSAI प्रमाणपत्र जांचें और सेवा योग्य डिलीवरी पिनकोड की निगरानी करें'
              : 'Verify Wholesale Suppliers, inspect private PAN/GST/FSSAI certificates, and monitor serviceable delivery pincodes'}
          </p>
        </div>
        <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
          <button
            type="button"
            onClick={() => setViewMode('directory')}
            className={`px-3 py-1.5 rounded-lg transition ${
              viewMode === 'directory' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {isHindi ? 'आपूर्तिकर्ता KYC निर्देशिका' : 'Supplier KYC Directory'}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('pincodes')}
            className={`px-3 py-1.5 rounded-lg transition ${
              viewMode === 'pincodes' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {isHindi ? 'सेवा पिनकोड मॉनिटर' : 'Service Pincode Monitor'}
          </button>
        </div>
      </div>

      {/* Status KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <Card className="p-4 border-l-4 border-l-blue-600">
          <div className="text-[11px] font-bold uppercase text-slate-500">{isHindi ? 'कुल थोक विक्रेता' : 'Total Wholesalers'}</div>
          <div className="text-2xl font-black text-slate-900 mt-1">{totalApps}</div>
        </Card>
        <Card
          className="p-4 border-l-4 border-l-amber-500 cursor-pointer hover:bg-amber-50/40"
          onClick={() => setStatusFilter(statusFilter === 'pending' ? '' : 'pending')}
        >
          <div className="text-[11px] font-bold uppercase text-amber-700">{isHindi ? 'लंबित / समीक्षा' : 'Pending / Review'}</div>
          <div className="text-2xl font-black text-amber-800 mt-1">{pendingCount}</div>
        </Card>
        <Card
          className="p-4 border-l-4 border-l-orange-500 cursor-pointer hover:bg-orange-50/40"
          onClick={() => setStatusFilter(statusFilter === 'additional_docs_required' ? '' : 'additional_docs_required')}
        >
          <div className="text-[11px] font-bold uppercase text-orange-700">{isHindi ? 'दस्तावेज़ माँगे गए' : 'Docs Requested'}</div>
          <div className="text-2xl font-black text-orange-800 mt-1">{docsReqCount}</div>
        </Card>
        <Card
          className="p-4 border-l-4 border-l-emerald-600 cursor-pointer hover:bg-emerald-50/40"
          onClick={() => setStatusFilter(statusFilter === 'approved' ? '' : 'approved')}
        >
          <div className="text-[11px] font-bold uppercase text-emerald-700">{isHindi ? 'स्वीकृत आपूर्तिकर्ता' : 'Approved Suppliers'}</div>
          <div className="text-2xl font-black text-emerald-800 mt-1">{approvedCount}</div>
        </Card>
        <Card
          className="p-4 border-l-4 border-l-slate-500 cursor-pointer hover:bg-slate-50"
          onClick={() => setStatusFilter(statusFilter === 'suspended' ? '' : 'suspended')}
        >
          <div className="text-[11px] font-bold uppercase text-slate-600">{translateStatus('suspended', t)}</div>
          <div className="text-2xl font-black text-slate-800 mt-1">{suspendedCount}</div>
        </Card>
      </div>

      {viewMode === 'pincodes' ? (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={pincodeSearch}
                onChange={(e) => setPincodeSearch(e.target.value)}
                placeholder={isHindi ? '6-अंकीय पिनकोड (जैसे 462001) या थोक विक्रेता नाम से फ़िल्टर करें...' : 'Filter by 6-digit pincode (e.g. 462001) or wholesaler name...'}
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 text-xs"
              />
            </div>
            <div className="flex gap-2 text-xs font-bold">
              <span className="px-3 py-1.5 rounded-xl bg-blue-50 text-blue-800">
                {pincodesOverviewQ.data?.totalWholesalers || 0} {isHindi ? 'थोक विक्रेता' : 'Wholesalers'}
              </span>
              <span className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-800">
                {pincodesOverviewQ.data?.totalUniquePincodes || 0} {isHindi ? 'अद्वितीय पिनकोड' : 'Unique Pincodes'}
              </span>
            </div>
          </Card>

          <div className="grid lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900">
                {isHindi ? 'ओवरलैपिंग और पिनकोड कवरेज मानचित्र' : 'Overlapping & Pincode Coverage Map'}
              </h3>
              <div className="space-y-2 max-h-[420px] overflow-y-auto text-xs">
                {(pincodesOverviewQ.data?.pincodeCoverage || []).map(
                  (cov: {
                    pincode: string;
                    wholesalerCount: number;
                    overlapping: boolean;
                    wholesalers: { _id: string; companyName: string; wholesalerCode?: string }[];
                  }) => (
                    <div key={cov.pincode} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-extrabold text-blue-700 text-sm">{cov.pincode}</span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-slate-700">
                            {cov.wholesalerCount} {isHindi ? 'आपूर्तिकर्ता' : 'Supplier(s)'}
                          </span>
                          {cov.overlapping && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">
                              {isHindi ? 'ओवरलैपिंग क्षेत्र' : 'Overlapping Zone'}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {cov.wholesalers.map((w) => (
                          <span key={w._id} className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[11px]">
                            {w.companyName}
                          </span>
                        ))}
                      </div>
                    </div>
                  )
                )}
              </div>
            </Card>

            <Card className="p-4 space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900">
                {isHindi ? 'थोक विक्रेता सेवा योग्य पिनकोड ऑडिट' : 'Wholesaler Serviceable Pincodes Audit'}
              </h3>
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto text-xs">
                {(pincodesOverviewQ.data?.wholesalers || []).map(
                  (w: {
                    _id: string;
                    wholesalerCode?: string;
                    companyName: string;
                    pincode: string;
                    serviceablePincodes: string[];
                    totalServiceablePincodes: number;
                    updatedAt?: string;
                  }) => (
                    <div key={w._id} className="p-3 rounded-xl border border-slate-200 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="font-bold text-slate-900">{w.companyName}</span>{' '}
                          <span className="font-mono text-[11px] text-blue-700">({w.wholesalerCode || w.pincode})</span>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 font-bold text-[11px]">
                          {w.totalServiceablePincodes} {isHindi ? 'पिनकोड' : 'Pincodes'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {isHindi ? 'मुख्यालय पिनकोड:' : 'HQ Pincode:'} <span className="font-mono font-bold">{w.pincode}</span> · {isHindi ? 'अपडेट' : 'Updated'}{' '}
                        {w.updatedAt ? formatDateIST(w.updatedAt) : '—'}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {(w.serviceablePincodes || []).map((pin) => (
                          <span key={pin} className="px-2 py-0.5 rounded bg-slate-100 font-mono text-[11px] text-slate-800">
                            {pin}
                          </span>
                        ))}
                      </div>
                    </div>
                  )
                )}
              </div>
            </Card>
          </div>
        </div>
      ) : (
        <>
      {/* Filters */}
      <Card className="p-4">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={isHindi ? 'WS ID, कंपनी, मोबाइल, GSTIN, FSSAI खोजें...' : 'Search WS ID, company, mobile, GSTIN, FSSAI...'}
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
          >
            <option value="">{isHindi ? 'सभी सत्यापन स्थितियाँ' : 'All Verification Statuses'}</option>
            <option value="pending">{translateStatus('pending', t)}</option>
            <option value="under_review">{translateStatus('under_review', t)}</option>
            <option value="additional_docs_required">{translateStatus('additional_docs_required', t)}</option>
            <option value="approved">{translateStatus('approved', t)}</option>
            <option value="rejected">{translateStatus('rejected', t)}</option>
            <option value="suspended">{translateStatus('suspended', t)}</option>
          </select>
          <select
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setPage(1);
            }}
            className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
          >
            <option value="">{isHindi ? 'सभी व्यापार प्रकार' : 'All Business Types'}</option>
            {WHOLESALER_BUSINESS_TYPES.map((bt) => (
              <option key={bt} value={bt}>
                {localizeCatalogText(bt, language)}
              </option>
            ))}
          </select>
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
          >
            <option value="">{isHindi ? 'सभी थोक श्रेणियाँ' : 'All Wholesale Categories'}</option>
            {WHOLESALE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {localizeCatalogText(c, language)}
              </option>
            ))}
          </select>
        </div>
      </Card>

      {/* Applications Table */}
      <Card className="overflow-hidden">
        {listQ.isLoading ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {isHindi ? 'थोक आपूर्तिकर्ता लोड हो रहे हैं...' : 'Loading wholesale suppliers...'}
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Truck className="w-10 h-10 text-slate-300 mx-auto" />
            <div className="font-bold text-slate-700">
              {isHindi ? 'इन फ़िल्टरों से कोई थोक विक्रेता आवेदन मेल नहीं खाता' : 'No wholesaler applications match these filters'}
            </div>
            <p className="text-xs text-slate-500">
              {isHindi
                ? 'थोक विक्रेता पोर्टल (/register) से नए आपूर्तिकर्ता पंजीकरण यहाँ स्वतः दिखाई देते हैं।'
                : 'New supplier registrations from the Wholesaler Portal (port 5176 /register) appear here automatically.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500 font-bold">
                  <th className="p-3.5">{isHindi ? 'थोक विक्रेता ID व कंपनी' : 'Wholesaler ID & Company'}</th>
                  <th className="p-3.5">{isHindi ? 'मालिक / संपर्क' : 'Owner / Contact'}</th>
                  <th className="p-3.5">{isHindi ? 'पता व क्षेत्र' : 'Address & Territory'}</th>
                  <th className="p-3.5">PAN / GSTIN / FSSAI</th>
                  <th className="p-3.5">{isHindi ? 'जमा तिथि' : 'Submitted'}</th>
                  <th className="p-3.5">{t('common:labels.status')}</th>
                  <th className="p-3.5 text-right">{t('common:labels.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((w) => {
                  const badge = STATUS_BADGES[w.approvalStatus] || STATUS_BADGES.pending;
                  const docsCount = (w.documents || []).length;
                  return (
                    <tr key={w._id} className="hover:bg-blue-50/30 transition-colors">
                      <td className="p-3.5">
                        <div className="font-mono text-[11px] font-bold text-blue-700">
                          {w.wholesalerCode || `WS-${w._id.slice(-6).toUpperCase()}`}
                        </div>
                        <div className="font-bold text-slate-900 mt-0.5">{w.companyName}</div>
                        <div className="text-[11px] text-slate-500">
                          {localizeCatalogText(w.businessType || w.category, language)}
                          {w.registrationType ? ` · ${localizeCatalogText(w.registrationType, language)}` : ''}
                        </div>
                      </td>
                      <td className="p-3.5">
                        <div className="font-semibold text-slate-800">{w.ownerDetails?.fullName || (isHindi ? 'अधिकृत मालिक' : 'Authorized Owner')}</div>
                        <div className="text-slate-600 font-mono">{w.mobile}</div>
                        {w.email && <div className="text-[11px] text-slate-400">{w.email}</div>}
                      </td>
                      <td className="p-3.5 max-w-[210px]">
                        <div className="truncate text-slate-800">{w.address}</div>
                        <div className="text-[11px] text-slate-500">
                          {w.city}, {w.district || w.city} - <span className="font-mono font-semibold">{w.pincode}</span>
                        </div>
                      </td>
                      <td className="p-3.5">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1">
                            <span className="text-slate-500">{isHindi ? 'पैन:' : 'PAN:'}</span>
                            <span className="font-mono font-semibold">{w.panNumber || (isHindi ? 'उपलब्ध नहीं' : 'Not Supplied')}</span>
                            {w.panStatus === 'verified' && <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />}
                          </div>
                          <div className="text-[11px] text-slate-600">
                            GST: <span className="font-mono">{w.gstin || (isHindi ? 'वैकल्पिक / लागू नहीं' : 'Optional / N/A')}</span>
                          </div>
                          <div className="text-[11px] text-slate-600">
                            FSSAI: <span className="font-mono">{w.fssaiNumber || (isHindi ? 'लागू नहीं' : 'N/A')}</span>
                          </div>
                          <div className="text-[11px] font-semibold text-blue-700">{docsCount} {isHindi ? 'KYC दस्तावेज़' : 'KYC Docs'}</div>
                        </div>
                      </td>
                      <td className="p-3.5 text-slate-600 whitespace-nowrap">
                        {formatDateIST(w.submittedAt || w.createdAt || new Date())}
                      </td>
                      <td className="p-3.5">
                        <span className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold border ${badge.cls}`}>
                          {translateStatus(w.approvalStatus, t)}
                        </span>
                      </td>
                      <td className="p-3.5 text-right whitespace-nowrap space-x-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => navigate(`/admin/records/wholesaler/${w._id}?from=wholesalers`)}
                        >
                          <Eye className="w-3.5 h-3.5 mr-1" /> {t('common:actions.viewDetails')}
                        </Button>
                        {['pending', 'under_review', 'additional_docs_required', 'rejected'].includes(w.approvalStatus) && (
                          <Button
                            size="sm"
                            onClick={() => {
                              setActionNote('');
                              setActionModal({ mode: 'approve', wholesaler: w });
                            }}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> {t('admin:records.approveBtn')}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {pagination.pages > 1 && (
          <div className="p-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
            <span>
              {t('common:states.pageOf', { page: pagination.page, total: pagination.pages })} ({pagination.total} {isHindi ? 'थोक विक्रेता' : 'wholesalers'})
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                {t('common:actions.previous')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={page >= pagination.pages}
                onClick={() => setPage((p) => p + 1)}
              >
                {t('common:actions.next')}
              </Button>
            </div>
          </div>
        )}
      </Card>
        </>
      )}

      {/* Detailed Inspection Modal */}
      {selectedId && detailQ.data && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl max-w-5xl w-full max-h-[92vh] overflow-y-auto border border-slate-200">
            <div className="sticky top-0 bg-white z-10 px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-extrabold text-slate-900">{detailQ.data.companyName}</h3>
                    <span className="font-mono text-xs px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-bold">
                      {detailQ.data.wholesalerCode || detailQ.data._id.slice(-8)}
                    </span>
                    <span
                      className={`text-[11px] px-2.5 py-0.5 rounded-full border font-bold ${
                        (STATUS_BADGES[detailQ.data.approvalStatus] || STATUS_BADGES.pending).cls
                      }`}
                    >
                      {translateStatus(detailQ.data.approvalStatus, t)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {localizeCatalogText(detailQ.data.businessType || detailQ.data.category, language)} ·{' '}
                    {localizeCatalogText(detailQ.data.registrationType, language) || (isHindi ? 'पंजीकृत इकाई' : 'Registered Entity')} ·{' '}
                    {isHindi ? 'पंजीकरण' : 'Registered'}{' '}
                    {formatDateIST(detailQ.data.submittedAt || detailQ.data.createdAt || new Date())}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSelectedId(null)}
                className="p-2 rounded-xl hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {/* Metrics Row */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-bold text-slate-500 uppercase">{isHindi ? 'कैटलॉग SKU' : 'Catalog SKUs'}</div>
                  <div className="text-lg font-black text-slate-900">{detailQ.data.stats?.productsCount || 0}</div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-bold text-slate-500 uppercase">{isHindi ? 'पूर्ण B2B ऑर्डर' : 'B2B Orders Fulfilled'}</div>
                  <div className="text-lg font-black text-slate-900">{detailQ.data.stats?.ordersCount || 0}</div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-bold text-slate-500 uppercase">{isHindi ? 'कुल B2B बिक्री' : 'Gross B2B Sales'}</div>
                  <div className="text-lg font-black text-blue-700">
                    {formatINR(detailQ.data.stats?.totalSalesPaise || 0)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-bold text-slate-500 uppercase">{isHindi ? 'क्रेडिट खरीदार' : 'Credit Buyers'}</div>
                  <div className="text-lg font-black text-slate-900">
                    {detailQ.data.stats?.creditAccountsCount || 0}
                  </div>
                </div>
              </div>

              {/* Business, Compliance & Owner Info */}
              <div className="grid md:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-xl border border-slate-200 space-y-2">
                  <h4 className="font-extrabold text-slate-800 uppercase tracking-wide text-[11px]">
                    {t('admin:records.sections.business')}
                  </h4>
                  <div><span className="text-slate-500">{isHindi ? 'व्यापार प्रकार:' : 'Business Type:'}</span> <strong>{localizeCatalogText(detailQ.data.businessType || detailQ.data.category, language)}</strong></div>
                  <div><span className="text-slate-500">{isHindi ? 'पंजीकरण प्रकार:' : 'Registration Type:'}</span> <strong>{localizeCatalogText(detailQ.data.registrationType, language) || '—'}</strong></div>
                  <div><span className="text-slate-500">{isHindi ? 'व्यापार मोबाइल:' : 'Business Mobile:'}</span> <strong className="font-mono">{detailQ.data.mobile}</strong></div>
                  <div><span className="text-slate-500">{isHindi ? 'व्यापार ईमेल:' : 'Business Email:'}</span> <strong>{detailQ.data.email || '—'}</strong></div>
                  <div><span className="text-slate-500">{isHindi ? 'पैन नंबर:' : 'PAN Number:'}</span> <strong className="font-mono">{detailQ.data.panNumber || (isHindi ? 'उपलब्ध नहीं' : 'Not Supplied')}</strong> ({translateStatus(detailQ.data.panStatus || 'pending', t)})</div>
                  <div><span className="text-slate-500">GSTIN:</span> <strong className="font-mono">{detailQ.data.gstin || (isHindi ? 'उपलब्ध नहीं' : 'Not Supplied')}</strong></div>
                  <div>
                    <span className="text-slate-500">{isHindi ? 'FSSAI लाइसेंस:' : 'FSSAI License:'}</span>{' '}
                    <strong className="font-mono">{detailQ.data.fssaiNumber || (isHindi ? 'उपलब्ध नहीं' : 'Not Supplied')}</strong>
                    {detailQ.data.fssaiExpiryDate ? ` (${isHindi ? 'वैध' : 'Valid till'} ${formatDateIST(detailQ.data.fssaiExpiryDate)})` : ''}
                  </div>
                  <div><span className="text-slate-500">{isHindi ? 'व्यापार पता:' : 'Business Address:'}</span> {detailQ.data.address}, {detailQ.data.city}, {detailQ.data.district || detailQ.data.city}, {detailQ.data.state} - {detailQ.data.pincode}</div>
                  {detailQ.data.warehouseAddress && (
                    <div><span className="text-slate-500">{isHindi ? 'गोदाम पता:' : 'Warehouse Address:'}</span> {detailQ.data.warehouseAddress}</div>
                  )}
                </div>

                <div className="p-4 rounded-xl border border-slate-200 space-y-2">
                  <h4 className="font-extrabold text-slate-800 uppercase tracking-wide text-[11px]">
                    {isHindi ? 'मालिक और थोक प्रोफ़ाइल' : 'Owner & Wholesale Profile'}
                  </h4>
                  <div><span className="text-slate-500">{isHindi ? 'मालिक / प्रतिनिधि:' : 'Owner / Rep:'}</span> <strong>{detailQ.data.ownerDetails?.fullName || '—'}</strong> ({detailQ.data.ownerDetails?.designation || (isHindi ? 'मालिक' : 'Owner')})</div>
                  <div><span className="text-slate-500">{isHindi ? 'मालिक मोबाइल:' : 'Owner Mobile:'}</span> <strong className="font-mono">{detailQ.data.ownerDetails?.mobile || detailQ.data.mobile}</strong></div>
                  <div><span className="text-slate-500">{isHindi ? 'मालिक ईमेल:' : 'Owner Email:'}</span> {detailQ.data.ownerDetails?.email || detailQ.data.email || '—'}</div>
                  <div><span className="text-slate-500">{isHindi ? 'मालिक पैन:' : 'Owner PAN:'}</span> <span className="font-mono">{detailQ.data.ownerDetails?.panNumber || '—'}</span></div>
                  <div><span className="text-slate-500">{isHindi ? 'संचालन वर्ष:' : 'Operating Since:'}</span> <strong>{detailQ.data.operatingSince || '—'}</strong></div>
                  <div><span className="text-slate-500">{isHindi ? 'डिस्पैच SLA / न्यूनतम ऑर्डर:' : 'Dispatch SLA / Min Order:'}</span> <strong>{detailQ.data.dispatchTimeHours || 24} {isHindi ? 'घंटे' : 'hrs'}</strong> · {isHindi ? 'न्यूनतम' : 'Min'} {formatINR(detailQ.data.minOrderPaise || 250000)}</div>
                  <div><span className="text-slate-500">{isHindi ? 'सेवा योग्य पिनकोड:' : 'Serviceable Pincodes:'}</span> <span className="font-mono">{(detailQ.data.serviceablePincodes || []).join(', ') || detailQ.data.pincode}</span></div>
                  <div><span className="text-slate-500">{isHindi ? 'श्रेणियाँ:' : 'Categories:'}</span> {(detailQ.data.wholesaleCategories || []).map((c) => localizeCatalogText(c, language)).join(', ') || localizeCatalogText(detailQ.data.category, language)}</div>
                  {(detailQ.data.brandsDistributed || []).length > 0 && (
                    <div><span className="text-slate-500">{isHindi ? 'ब्रांड:' : 'Brands:'}</span> {detailQ.data.brandsDistributed?.join(', ')}</div>
                  )}
                </div>
              </div>

              {/* Alerts */}
              {(detailQ.data.rejectionReason || detailQ.data.suspensionReason || detailQ.data.verificationNotes) && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-1">
                  {detailQ.data.verificationNotes && <div><strong>{isHindi ? 'एडमिन टिप्पणियाँ:' : 'Admin Notes:'}</strong> {detailQ.data.verificationNotes}</div>}
                  {detailQ.data.rejectionReason && <div className="text-rose-700"><strong>{isHindi ? 'अस्वीकृति कारण:' : 'Rejection Reason:'}</strong> {detailQ.data.rejectionReason}</div>}
                  {detailQ.data.suspensionReason && <div className="text-slate-800"><strong>{isHindi ? 'निलंबन कारण:' : 'Suspension Reason:'}</strong> {detailQ.data.suspensionReason}</div>}
                  {(detailQ.data.requestedDocuments || []).length > 0 && (
                    <div><strong>{isHindi ? 'माँगे गए दस्तावेज़:' : 'Requested Docs:'}</strong> {detailQ.data.requestedDocuments?.join(', ')}</div>
                  )}
                </div>
              )}

              {/* KYC & Certification Gallery */}
              <div>
                <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wide mb-3">
                  {t('admin:records.sections.kyc')}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {DOC_LABELS.map(({ key, label, labelHi }) => {
                    const doc = detailQ.data?.documents?.find((d) => d.docType === key);
                    const fileUrl = doc?.previewUrl || doc?.url;
                    const isPdf = doc?.mimeType === 'application/pdf' || fileUrl?.toLowerCase().includes('.pdf');
                    const titleLabel = isHindi ? labelHi : label;
                    return (
                      <div key={key} className="rounded-xl border border-slate-200 p-3 bg-slate-50/60 flex flex-col justify-between gap-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-800">{titleLabel}</span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              doc ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {doc ? (isHindi ? 'अपलोड किया गया' : 'Uploaded') : (isHindi ? 'अपलोड नहीं' : 'Not Uploaded')}
                          </span>
                        </div>
                        {doc && fileUrl ? (
                          <button
                            type="button"
                            onClick={() => setPreviewDoc({ label: titleLabel, url: fileUrl, isPdf: Boolean(isPdf) })}
                            className="w-full h-28 rounded-lg border border-slate-200 bg-white overflow-hidden flex items-center justify-center hover:ring-2 hover:ring-blue-500 transition"
                          >
                            {isPdf ? (
                              <div className="flex flex-col items-center gap-1 text-blue-700 text-xs font-bold">
                                <FileText className="w-7 h-7" />
                                <span>{isHindi ? 'PDF प्रीव्यू' : 'Preview PDF'}</span>
                              </div>
                            ) : (
                              <img src={fileUrl} alt={titleLabel} className="w-full h-full object-cover" />
                            )}
                          </button>
                        ) : (
                          <div className="h-28 rounded-lg border border-dashed border-slate-200 flex items-center justify-center text-[11px] text-slate-400">
                            {isHindi ? 'उपलब्ध नहीं' : 'Not provided'}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Admin Action Bar */}
              <div className="pt-4 border-t border-slate-200 flex flex-wrap gap-2 justify-end">
                {detailQ.data.approvalStatus === 'pending' && (
                  <Button variant="secondary" disabled={busy} onClick={() => handleMarkUnderReview(detailQ.data!)}>
                    <Clock className="w-4 h-4 mr-1.5" /> {isHindi ? 'समीक्षाधीन चिह्नित करें' : 'Mark Under Review'}
                  </Button>
                )}
                {detailQ.data.approvalStatus !== 'suspended' && detailQ.data.approvalStatus !== 'approved' && (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      setActionNote('');
                      setActionModal({ mode: 'request_docs', wholesaler: detailQ.data! });
                    }}
                  >
                    <FileCheck2 className="w-4 h-4 mr-1.5" /> {t('admin:records.requestDocsBtn')}
                  </Button>
                )}
                {detailQ.data.approvalStatus !== 'rejected' && detailQ.data.approvalStatus !== 'approved' && (
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() => {
                      setActionNote('');
                      setActionModal({ mode: 'reject', wholesaler: detailQ.data! });
                    }}
                  >
                    <XCircle className="w-4 h-4 mr-1.5" /> {t('admin:records.rejectBtn')}
                  </Button>
                )}
                {detailQ.data.approvalStatus === 'approved' && (
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() => {
                      setActionNote('');
                      setActionModal({ mode: 'suspend', wholesaler: detailQ.data! });
                    }}
                  >
                    <PauseCircle className="w-4 h-4 mr-1.5" /> {t('admin:records.suspendBtn')}
                  </Button>
                )}
                {detailQ.data.approvalStatus === 'suspended' && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setActionNote('');
                      setActionModal({ mode: 'reactivate', wholesaler: detailQ.data! });
                    }}
                  >
                    <PlayCircle className="w-4 h-4 mr-1.5" /> {isHindi ? 'पुनः सक्रिय करें' : 'Reactivate Wholesaler'}
                  </Button>
                )}
                {detailQ.data.approvalStatus !== 'approved' && detailQ.data.approvalStatus !== 'suspended' && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setActionNote('');
                      setActionModal({ mode: 'approve', wholesaler: detailQ.data! });
                    }}
                  >
                    <CheckCircle2 className="w-4 h-4 mr-1.5" /> {t('admin:records.approveBtn')}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Action Confirmation Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4">
          <Card className="max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-blue-600" />
                {actionModal.mode === 'approve' && (isHindi ? 'थोक आपूर्तिकर्ता स्वीकृत करें' : 'Approve Wholesale Supplier')}
                {actionModal.mode === 'reject' && (isHindi ? 'थोक विक्रेता आवेदन अस्वीकृत करें' : 'Reject Wholesaler Application')}
                {actionModal.mode === 'request_docs' && (isHindi ? 'अतिरिक्त KYC / प्रमाणपत्र माँगें' : 'Request Additional KYC / Certs')}
                {actionModal.mode === 'suspend' && (isHindi ? 'थोक आपूर्तिकर्ता निलंबित करें' : 'Suspend Wholesale Supplier')}
                {actionModal.mode === 'reactivate' && (isHindi ? 'थोक आपूर्तिकर्ता पुनः सक्रिय करें' : 'Reactivate Wholesale Supplier')}
              </h3>
              <button onClick={() => setActionModal(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              {isHindi ? 'आपूर्तिकर्ता:' : 'Supplier:'} <strong>{actionModal.wholesaler.companyName}</strong> ({actionModal.wholesaler.wholesalerCode || actionModal.wholesaler.mobile})
            </p>

            {actionModal.mode === 'request_docs' && (
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-slate-700">
                  {isHindi ? 'आवश्यक दस्तावेज़ चुनें:' : 'Select Required Documents:'}
                </div>
                {DOC_LABELS.map((d) => (
                  <label key={d.key} className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={selectedDocs.includes(d.label)}
                      onChange={(e) =>
                        setSelectedDocs((prev) =>
                          e.target.checked ? [...prev, d.label] : prev.filter((x) => x !== d.label)
                        )
                      }
                    />
                    {isHindi ? d.labelHi : d.label}
                  </label>
                ))}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {actionModal.mode === 'approve' || actionModal.mode === 'reactivate'
                  ? (isHindi ? 'सत्यापन टिप्पणियाँ (वैकल्पिक)' : 'Verification Notes (Optional)')
                  : (isHindi ? 'कारण / निर्देश (अनिवार्य)' : 'Reason / Instructions (Mandatory)')}
              </label>
              <textarea
                rows={3}
                value={actionNote}
                onChange={(e) => setActionNote(e.target.value)}
                placeholder={isHindi ? 'स्पष्ट सत्यापन टिप्पणी दर्ज करें...' : 'Enter clear verification remarks...'}
                className="w-full p-3 rounded-xl border border-slate-200 text-xs outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setActionModal(null)} disabled={busy}>
                {t('common:actions.cancel')}
              </Button>
              <Button
                variant={actionModal.mode === 'reject' || actionModal.mode === 'suspend' ? 'danger' : 'primary'}
                onClick={handleSubmitActionModal}
                disabled={busy}
              >
                {busy ? (isHindi ? 'प्रोसेसिंग...' : 'Processing...') : t('common:actions.confirm')}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Document Lightbox Preview */}
      {previewDoc && (
        <div className="fixed inset-0 z-[70] bg-slate-950/80 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <div className="font-bold text-sm text-slate-900">{previewDoc.label}</div>
              <button onClick={() => setPreviewDoc(null)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            {previewDoc.isPdf ? (
              <iframe src={previewDoc.url} title={previewDoc.label} className="w-full h-[70vh] rounded-xl border" />
            ) : (
              <img src={previewDoc.url} alt={previewDoc.label} className="max-h-[70vh] mx-auto rounded-xl object-contain" />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
