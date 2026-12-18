import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
  X,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeCatalogText, translateStatus } from '../../i18n/helpers';

interface KycDocItem {
  url: string;
  previewUrl?: string;
  fileKey?: string;
  mimeType?: string;
  sizeBytes?: number;
  name?: string;
}

interface BusinessBuyerRecord {
  _id: string;
  businessBuyerCode?: string;
  businessName: string;
  businessType: string;
  mobile: string;
  businessEmail?: string;
  businessAddress: string;
  pincode: string;
  city?: string;
  district?: string;
  state?: string;
  gstin?: string;
  registrationNumber?: string;
  ownerName: string;
  ownerMobile?: string;
  ownerEmail?: string;
  ownerAddress?: string;
  ownerPincode?: string;
  ownerDistrict?: string;
  ownerState?: string;
  panNumber?: string;
  panStatus?: 'pending' | 'verified' | 'rejected';
  verificationStatus:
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
  documents?: {
    panCard?: KycDocItem;
    businessCertificate?: KycDocItem;
    gstCertificate?: KycDocItem;
    shopPhoto?: KycDocItem;
    ownerPhoto?: KycDocItem;
  };
  stats?: {
    ordersCount: number;
    totalSpendPaise: number;
    rfqCount: number;
  };
}

const STATUS_BADGES: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Pending Review', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  under_review: { label: 'Under Review', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  additional_docs_required: { label: 'Docs Requested', cls: 'bg-orange-50 text-orange-800 border-orange-200' },
  approved: { label: 'Approved', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  rejected: { label: 'Rejected', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  suspended: { label: 'Suspended', cls: 'bg-slate-200 text-slate-800 border-slate-300' },
};

const DOC_LABELS: { key: keyof NonNullable<BusinessBuyerRecord['documents']>; label: string; labelHi: string; required: boolean }[] = [
  { key: 'panCard', label: 'PAN Card', labelHi: 'पैन कार्ड', required: true },
  { key: 'shopPhoto', label: 'Shop / Store Photograph', labelHi: 'दुकान / स्टोर फोटो', required: true },
  { key: 'ownerPhoto', label: 'Owner Photograph', labelHi: 'मालिक का फोटो', required: true },
  { key: 'businessCertificate', label: 'Business Certificate', labelHi: 'व्यापार प्रमाणपत्र', required: false },
  { key: 'gstCertificate', label: 'GST Certificate', labelHi: 'GST प्रमाणपत्र', required: false },
];

export function AdminBusinessBuyersModule({ onNotify }: { onNotify: (msg: string) => void }) {
  const { t, isHindi, language } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ label: string; url: string; isPdf: boolean } | null>(null);

  const [actionModal, setActionModal] = useState<{
    mode: 'approve' | 'reject' | 'request_docs' | 'suspend' | 'reactivate';
    buyer: BusinessBuyerRecord;
  } | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [selectedDocs, setSelectedDocs] = useState<string[]>(['PAN Card', 'Shop Photograph']);
  const [busy, setBusy] = useState(false);

  const listQ = useQuery({
    queryKey: ['admin-business-buyers', search, statusFilter, typeFilter, page],
    queryFn: async () =>
      (
        await api.get('/admin/business-buyers', {
          params: {
            search: search || undefined,
            status: statusFilter || undefined,
            businessType: typeFilter || undefined,
            page,
            limit: 15,
          },
        })
      ).data.data,
  });

  const detailQ = useQuery({
    queryKey: ['admin-business-buyer-detail', selectedId],
    enabled: Boolean(selectedId),
    queryFn: async () => (await api.get(`/admin/business-buyers/${selectedId}`)).data.data as BusinessBuyerRecord,
  });

  const categoriesQ = useQuery({
    queryKey: ['admin-b2b-categories', 'business_buyer'],
    queryFn: async () =>
      (await api.get('/admin/b2b-categories', { params: { kind: 'business_buyer' } })).data.data,
  });

  const items: BusinessBuyerRecord[] = listQ.data?.items || [];
  const statusCounts: Record<string, number> = listQ.data?.statusCounts || {};
  const pagination = listQ.data?.pagination || { page: 1, pages: 1, total: 0 };

  const refreshAll = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-business-buyers'] }),
      qc.invalidateQueries({ queryKey: ['admin-business-buyer-detail'] }),
      qc.invalidateQueries({ queryKey: ['admin-verifications'] }),
      qc.invalidateQueries({ queryKey: ['admin-dashboard'] }),
    ]);
  };

  const handleMarkUnderReview = async (b: BusinessBuyerRecord) => {
    try {
      setBusy(true);
      await api.patch(`/admin/business-buyers/${b._id}/review`, { notes: 'Verification inspection started' });
      await refreshAll();
      onNotify(isHindi ? `${b.businessName} को समीक्षाधीन चिह्नित किया गया` : `${b.businessName} moved to Under Review`);
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitAction = async () => {
    if (!actionModal) return;
    try {
      setBusy(true);
      const { mode, buyer } = actionModal;
      if (mode === 'approve') {
        await api.patch(`/admin/business-buyers/${buyer._id}/approve`, {
          notes: actionNote || 'KYC & documents verified by Admin',
          panVerified: true,
        });
        onNotify(isHindi ? `${buyer.businessName} स्वीकृत! सूचना भेजी गई और डैशबोर्ड सक्रिय हुआ।` : `${buyer.businessName} approved! Notification sent & dashboard activated.`);
      } else if (mode === 'reject') {
        if (actionNote.trim().length < 5) {
          onNotify(isHindi ? 'कृपया अनिवार्य अस्वीकृति कारण दर्ज करें (न्यूनतम 5 अक्षर)' : 'Please enter a mandatory rejection reason (min 5 characters)');
          return;
        }
        await api.patch(`/admin/business-buyers/${buyer._id}/reject`, { reason: actionNote.trim() });
        onNotify(isHindi ? `${buyer.businessName} आवेदन अस्वीकृत किया गया।` : `${buyer.businessName} application rejected.`);
      } else if (mode === 'request_docs') {
        if (selectedDocs.length === 0 || actionNote.trim().length < 3) {
          onNotify(isHindi ? 'कम से कम एक दस्तावेज़ चुनें और खरीदार के लिए निर्देश दर्ज करें' : 'Select at least one document and enter instructions for the buyer');
          return;
        }
        await api.patch(`/admin/business-buyers/${buyer._id}/request-documents`, {
          requestedDocuments: selectedDocs,
          notes: actionNote.trim(),
        });
        onNotify(isHindi ? `${buyer.businessName} से अतिरिक्त दस्तावेज़ माँगे गए` : `Requested additional documents from ${buyer.businessName}`);
      } else if (mode === 'suspend') {
        if (actionNote.trim().length < 5) {
          onNotify(isHindi ? 'निलंबन का ऑडिट कारण दर्ज करें (न्यूनतम 5 अक्षर)' : 'Enter an auditable suspension reason (min 5 characters)');
          return;
        }
        await api.patch(`/admin/business-buyers/${buyer._id}/suspend`, { reason: actionNote.trim() });
        onNotify(isHindi ? `${buyer.businessName} खाता निलंबित किया गया।` : `${buyer.businessName} account suspended.`);
      } else if (mode === 'reactivate') {
        await api.patch(`/admin/business-buyers/${buyer._id}/reactivate`, {
          notes: actionNote.trim() || 'Account reactivated after compliance review',
        });
        onNotify(isHindi ? `${buyer.businessName} पुनः सक्रिय किया गया!` : `${buyer.businessName} reactivated!`);
      }
      setActionModal(null);
      setActionNote('');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const detail = detailQ.data;

  return (
    <div className="space-y-4">
      {/* Status KPI Filter Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          { key: '', label: isHindi ? 'सभी आवेदन' : 'All Applications', count: Object.values(statusCounts).reduce((a, b) => a + b, 0) },
          { key: 'pending', label: translateStatus('pending', t), count: statusCounts.pending || 0 },
          { key: 'under_review', label: translateStatus('under_review', t), count: statusCounts.under_review || 0 },
          { key: 'additional_docs_required', label: isHindi ? 'दस्तावेज़ आवश्यक' : 'Docs Needed', count: statusCounts.additional_docs_required || 0 },
          { key: 'approved', label: translateStatus('approved', t), count: statusCounts.approved || 0 },
          { key: 'rejected', label: isHindi ? 'अस्वीकृत / निलंबित' : 'Rejected / Susp.', count: (statusCounts.rejected || 0) + (statusCounts.suspended || 0) },
        ].map((kpi) => (
          <button
            key={kpi.key || 'all'}
            type="button"
            onClick={() => {
              setStatusFilter(kpi.key);
              setPage(1);
            }}
            className={`text-left p-3 rounded-2xl border transition-all ${
              statusFilter === kpi.key
                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                : 'bg-white border-slate-200 hover:border-blue-300'
            }`}
          >
            <div className={`text-[11px] font-bold uppercase ${statusFilter === kpi.key ? 'text-blue-100' : 'text-slate-500'}`}>
              {kpi.label}
            </div>
            <div className="text-xl font-black mt-0.5">{kpi.count}</div>
          </button>
        ))}
      </div>

      {/* Filters Toolbar */}
      <Card className="p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={isHindi ? 'BB ID, व्यापार नाम, मालिक, मोबाइल, GSTIN या पिनकोड खोजें...' : 'Search BB ID, business name, owner, mobile, GSTIN or pincode...'}
            className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-semibold"
        >
          <option value="">{isHindi ? 'सभी स्थितियाँ' : 'All Statuses'}</option>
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
          className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-semibold"
        >
          <option value="">{isHindi ? 'सभी व्यापार प्रकार' : 'All Business Types'}</option>
          {(categoriesQ.data || []).map((c: { _id: string; name: string }) => (
            <option key={c._id} value={c.name}>
              {localizeCatalogText(c.name, language)}
            </option>
          ))}
        </select>
      </Card>

      {/* Applications Table */}
      <Card className="p-4 overflow-x-auto">
        {listQ.isLoading ? (
          <div className="py-12 text-center text-xs text-slate-500 font-semibold">
            {isHindi ? 'बिज़नेस खरीदार आवेदन लोड हो रहे हैं...' : 'Loading business buyer applications...'}
          </div>
        ) : items.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <Building2 className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">
              {isHindi ? 'चयनित फ़िल्टर से कोई बिज़नेस खरीदार आवेदन मेल नहीं खाता' : 'No business buyer applications match the selected filters'}
            </p>
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2.5 pr-3">{isHindi ? 'खरीदार ID' : 'Buyer ID'}</th>
                <th className="pr-3">{isHindi ? 'व्यापार व प्रकार' : 'Business & Type'}</th>
                <th className="pr-3">{isHindi ? 'मालिक व संपर्क' : 'Owner & Contact'}</th>
                <th className="pr-3">{isHindi ? 'स्थान' : 'Location'}</th>
                <th className="pr-3">{isHindi ? 'पैन / GSTIN' : 'PAN / GSTIN'}</th>
                <th className="pr-3">{isHindi ? 'KYC दस्तावेज़' : 'KYC Docs'}</th>
                <th className="pr-3">{isHindi ? 'पंजीकृत' : 'Registered'}</th>
                <th className="pr-3">{t('common:labels.status')}</th>
                <th>{t('common:labels.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((b) => {
                const badge = STATUS_BADGES[b.verificationStatus] || STATUS_BADGES.pending;
                const docCount = DOC_LABELS.filter((d) => Boolean(b.documents?.[d.key]?.url)).length;
                return (
                  <tr key={b._id} className="hover:bg-slate-50/80">
                    <td className="py-3 pr-3 font-mono font-bold text-blue-700 whitespace-nowrap">
                      {b.businessBuyerCode || `BB-${b._id.slice(-6).toUpperCase()}`}
                    </td>
                    <td className="pr-3">
                      <div className="font-bold text-slate-900">{b.businessName}</div>
                      <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-semibold">
                        {localizeCatalogText(b.businessType, language)}
                      </span>
                    </td>
                    <td className="pr-3">
                      <div className="font-semibold text-slate-800">{b.ownerName}</div>
                      <div className="text-slate-500">+91 {b.mobile}</div>
                      {b.businessEmail && <div className="text-[11px] text-slate-400">{b.businessEmail}</div>}
                    </td>
                    <td className="pr-3">
                      <div className="font-medium text-slate-800">
                        {b.district || b.city || 'Bhopal'}, {b.state || 'MP'}
                      </div>
                      <div className="text-slate-500 font-mono">{b.pincode}</div>
                    </td>
                    <td className="pr-3">
                      <div className="flex items-center gap-1">
                        <span className="font-mono font-semibold">{b.panNumber || 'PAN Doc'}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                            b.panStatus === 'verified'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {b.panStatus === 'verified' ? translateStatus('verified', t) : translateStatus('pending', t)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                        {b.gstin ? `GSTIN: ${b.gstin}` : (isHindi ? 'GSTIN: छूट / उपलब्ध नहीं' : 'GSTIN: Exempt / Not supplied')}
                      </div>
                    </td>
                    <td className="pr-3">
                      <button
                        type="button"
                        onClick={() => navigate(`/admin/records/business_buyer/${b._id}?from=business-buyers`)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 font-bold hover:bg-blue-100"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" /> {docCount}/5 {isHindi ? 'दस्तावेज़' : 'Docs'}
                      </button>
                    </td>
                    <td className="pr-3 text-slate-500 whitespace-nowrap">
                      {formatDateIST(b.submittedAt || b.createdAt)}
                    </td>
                    <td className="pr-3">
                      <span className={`inline-block px-2.5 py-1 rounded-full border text-[10px] font-extrabold whitespace-nowrap ${badge.cls}`}>
                        {translateStatus(b.verificationStatus, t)}
                      </span>
                    </td>
                    <td className="py-2">
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigate(`/admin/records/business_buyer/${b._id}?from=business-buyers`)}
                        >
                          <Eye className="w-3.5 h-3.5 mr-1" /> {t('common:actions.viewDetails')}
                        </Button>
                        {b.verificationStatus !== 'approved' && b.verificationStatus !== 'suspended' && (
                          <Button
                            size="sm"
                            onClick={() => {
                              setActionNote('');
                              setActionModal({ mode: 'approve', buyer: b });
                            }}
                          >
                            {t('admin:records.approveBtn')}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {/* Pagination */}
        {pagination.pages > 1 && (
          <div className="flex items-center justify-between pt-3 mt-3 border-t text-xs text-slate-600">
            <span>
              {t('common:states.pageOf', { page: pagination.page, total: pagination.pages })} ({pagination.total} {isHindi ? 'आवेदन' : 'applications'})
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                {t('common:actions.previous')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= pagination.pages}
                onClick={() => setPage((p) => p + 1)}
              >
                {t('common:actions.next')}
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Complete Application & Secure KYC Preview Drawer */}
      {selectedId && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200 p-6 space-y-5">
            <div className="flex items-start justify-between border-b pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-extrabold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                    {detail?.businessBuyerCode || t('common:states.loading')}
                  </span>
                  {detail && (
                    <span
                      className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-full border ${
                        (STATUS_BADGES[detail.verificationStatus] || STATUS_BADGES.pending).cls
                      }`}
                    >
                      {translateStatus(detail.verificationStatus, t)}
                    </span>
                  )}
                </div>
                <h2 className="text-xl font-black text-slate-900 mt-1.5">
                  {detail?.businessName || (isHindi ? 'बिज़नेस खरीदार आवेदन' : 'Business Buyer Application')}
                </h2>
                <p className="text-xs text-slate-500">
                  {localizeCatalogText(detail?.businessType, language)} • {isHindi ? 'जमा तिथि' : 'Submitted'}{' '}
                  {formatDateIST(detail?.submittedAt || detail?.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="p-2 rounded-xl hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {detailQ.isLoading || !detail ? (
              <div className="py-12 text-center text-sm text-slate-500">
                {isHindi ? 'पूर्ण KYC फ़ाइल और आँकड़े लोड हो रहे हैं...' : 'Loading complete KYC file & stats...'}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                    <h4 className="font-black text-slate-900 uppercase text-[11px] tracking-wide mb-2">
                      {t('admin:records.sections.business')}
                    </h4>
                    <p><strong>{isHindi ? 'नाम:' : 'Name:'}</strong> {detail.businessName}</p>
                    <p><strong>{isHindi ? 'श्रेणी:' : 'Category:'}</strong> {localizeCatalogText(detail.businessType, language)}</p>
                    <p><strong>{isHindi ? 'व्यापार मोबाइल:' : 'Business Mobile:'}</strong> +91 {detail.mobile}</p>
                    <p><strong>{isHindi ? 'व्यापार ईमेल:' : 'Business Email:'}</strong> {detail.businessEmail || '—'}</p>
                    <p><strong>{isHindi ? 'पता:' : 'Address:'}</strong> {detail.businessAddress}</p>
                    <p>
                      <strong>{isHindi ? 'शहर / जिला / राज्य:' : 'City / District / State:'}</strong> {detail.city || '—'}, {detail.district || '—'},{' '}
                      {detail.state || '—'} ({detail.pincode})
                    </p>
                    <p><strong>GSTIN:</strong> {detail.gstin || (isHindi ? 'उपलब्ध नहीं (वैकल्पिक/छूट)' : 'Not supplied (Optional/Exempt)')}</p>
                    <p><strong>{isHindi ? 'पंजीकरण संख्या:' : 'Reg Number:'}</strong> {detail.registrationNumber || '—'}</p>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                    <h4 className="font-black text-slate-900 uppercase text-[11px] tracking-wide mb-2">
                      {isHindi ? 'मालिक विवरण व गतिविधि' : 'Owner Details & Activity'}
                    </h4>
                    <p><strong>{isHindi ? 'मालिक का पूरा नाम:' : 'Owner Full Name:'}</strong> {detail.ownerName}</p>
                    <p><strong>{isHindi ? 'मालिक मोबाइल:' : 'Owner Mobile:'}</strong> +91 {detail.ownerMobile || detail.mobile}</p>
                    <p><strong>{isHindi ? 'मालिक ईमेल:' : 'Owner Email:'}</strong> {detail.ownerEmail || detail.businessEmail || '—'}</p>
                    <p><strong>{isHindi ? 'मालिक पता:' : 'Owner Address:'}</strong> {detail.ownerAddress || detail.businessAddress}</p>
                    <p>
                      <strong>{isHindi ? 'मालिक जिला / राज्य:' : 'Owner District / State:'}</strong> {detail.ownerDistrict || detail.district || '—'},{' '}
                      {detail.ownerState || detail.state || '—'} ({detail.ownerPincode || detail.pincode})
                    </p>
                    <p>
                      <strong>{isHindi ? 'पैन स्थिति:' : 'PAN Status:'}</strong> {detail.panNumber || (isHindi ? 'दस्तावेज़ संलग्न' : 'Document Attached')} ({translateStatus(detail.panStatus || 'pending', t)})
                    </p>
                    <div className="pt-2 border-t border-slate-200 grid grid-cols-3 gap-2 text-center mt-2">
                      <div className="bg-white p-2 rounded-xl border">
                        <div className="text-[10px] text-slate-500">{t('admin:modules.b2b-orders')}</div>
                        <div className="font-black text-sm">{detail.stats?.ordersCount || 0}</div>
                      </div>
                      <div className="bg-white p-2 rounded-xl border">
                        <div className="text-[10px] text-slate-500">{isHindi ? 'कुल खर्च' : 'Total Spend'}</div>
                        <div className="font-black text-sm">{formatINR(detail.stats?.totalSpendPaise || 0)}</div>
                      </div>
                      <div className="bg-white p-2 rounded-xl border">
                        <div className="text-[10px] text-slate-500">{isHindi ? 'RFQs' : 'RFQs'}</div>
                        <div className="font-black text-sm">{detail.stats?.rfqCount || 0}</div>
                      </div>
                    </div>
                  </div>
                </div>

                {(detail.rejectionReason || detail.suspensionReason || detail.verificationNotes) && (
                  <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs space-y-1">
                    {detail.rejectionReason && (
                      <p className="text-rose-700"><strong>{isHindi ? 'अस्वीकृति कारण:' : 'Rejection Reason:'}</strong> {detail.rejectionReason}</p>
                    )}
                    {detail.suspensionReason && (
                      <p className="text-slate-900"><strong>{isHindi ? 'निलंबन कारण:' : 'Suspension Reason:'}</strong> {detail.suspensionReason}</p>
                    )}
                    {detail.verificationNotes && (
                      <p className="text-slate-700"><strong>{isHindi ? 'सत्यापन टिप्पणियाँ:' : 'Verification Notes:'}</strong> {detail.verificationNotes}</p>
                    )}
                    {detail.requestedDocuments && detail.requestedDocuments.length > 0 && (
                      <p className="text-orange-800">
                        <strong>{isHindi ? 'माँगे गए दस्तावेज़:' : 'Requested Docs:'}</strong> {detail.requestedDocuments.join(', ')}
                      </p>
                    )}
                  </div>
                )}

                {/* Secure KYC Document Previews */}
                <div>
                  <h4 className="font-black text-sm text-slate-900 mb-3">
                    {t('admin:records.sections.kyc')}
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {DOC_LABELS.map((spec) => {
                      const doc = detail.documents?.[spec.key];
                      const previewUrl = doc?.previewUrl || doc?.url || '';
                      const isPdf = Boolean(
                        doc?.mimeType?.includes('pdf') || previewUrl.toLowerCase().includes('.pdf')
                      );
                      const docTitle = isHindi ? spec.labelHi : spec.label;
                      return (
                        <div
                          key={spec.key}
                          className="p-3 rounded-2xl border border-slate-200 bg-white flex flex-col justify-between gap-2"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900">{docTitle}</span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                doc?.url
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : spec.required
                                    ? 'bg-rose-50 text-rose-700'
                                    : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {doc?.url
                                ? (isHindi ? 'अपलोड किया गया' : 'Uploaded')
                                : spec.required
                                  ? (isHindi ? 'अनुपलब्ध' : 'Missing')
                                  : (isHindi ? 'वैकल्पिक' : 'Optional')}
                            </span>
                          </div>

                          {doc?.url ? (
                            <>
                              {isPdf ? (
                                <div className="h-28 rounded-xl bg-blue-50 border border-blue-100 flex flex-col items-center justify-center text-blue-700 gap-1">
                                  <FileText className="w-7 h-7" />
                                  <span className="text-[11px] font-bold truncate max-w-[90%]">
                                    {doc.name || 'Document.pdf'}
                                  </span>
                                </div>
                              ) : (
                                <img
                                  src={previewUrl}
                                  alt={docTitle}
                                  className="h-28 w-full object-cover rounded-xl border border-slate-200 cursor-pointer hover:opacity-90"
                                  onClick={() => setPreviewDoc({ label: docTitle, url: previewUrl, isPdf })}
                                />
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setPreviewDoc({ label: docTitle, url: previewUrl, isPdf })}
                              >
                                <Eye className="w-3.5 h-3.5 mr-1" /> {t('common:actions.viewDocument')}
                              </Button>
                            </>
                          ) : (
                            <div className="h-28 rounded-xl border border-dashed border-slate-200 flex items-center justify-center text-[11px] text-slate-400">
                              {isHindi ? 'अपलोड नहीं किया गया' : 'Not uploaded'}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* All 6 Admin Action Controls */}
                <div className="pt-4 border-t flex flex-wrap items-center gap-2.5 justify-end">
                  {detail.verificationStatus === 'pending' && (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => handleMarkUnderReview(detail)}>
                      <Clock className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'समीक्षाधीन चिह्नित करें' : 'Mark Under Review'}
                    </Button>
                  )}
                  {detail.verificationStatus !== 'approved' && detail.verificationStatus !== 'suspended' && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setActionNote('');
                        setActionModal({ mode: 'approve', buyer: detail });
                      }}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> {t('admin:records.approveBtn')}
                    </Button>
                  )}
                  {detail.verificationStatus !== 'suspended' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setActionNote('');
                        setActionModal({ mode: 'request_docs', buyer: detail });
                      }}
                    >
                      <ShieldAlert className="w-3.5 h-3.5 mr-1" /> {t('admin:records.requestDocsBtn')}
                    </Button>
                  )}
                  {detail.verificationStatus !== 'rejected' && detail.verificationStatus !== 'suspended' && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setActionNote('');
                        setActionModal({ mode: 'reject', buyer: detail });
                      }}
                    >
                      <XCircle className="w-3.5 h-3.5 mr-1" /> {t('admin:records.rejectBtn')}
                    </Button>
                  )}
                  {detail.verificationStatus === 'approved' && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setActionNote('');
                        setActionModal({ mode: 'suspend', buyer: detail });
                      }}
                    >
                      <PauseCircle className="w-3.5 h-3.5 mr-1" /> {t('admin:records.suspendBtn')}
                    </Button>
                  )}
                  {detail.verificationStatus === 'suspended' && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setActionNote('');
                        setActionModal({ mode: 'reactivate', buyer: detail });
                      }}
                    >
                      <PlayCircle className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'पुनः सक्रिय करें' : 'Reactivate Buyer'}
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Document Full Preview Lightbox */}
      {previewDoc && (
        <div className="fixed inset-0 z-[60] bg-slate-950/80 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-5 space-y-3">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-black text-slate-900">{previewDoc.label}</h3>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="p-1.5 rounded-xl hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {previewDoc.isPdf ? (
              <iframe title={previewDoc.label} src={previewDoc.url} className="w-full h-[70vh] rounded-xl border" />
            ) : (
              <img
                src={previewDoc.url}
                alt={previewDoc.label}
                className="max-h-[72vh] w-full object-contain rounded-xl bg-slate-50"
              />
            )}
          </div>
        </div>
      )}

      {/* Confirmation & Reason Action Dialog */}
      {actionModal && (
        <div className="fixed inset-0 z-[60] bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200">
            <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-blue-600" />
              {actionModal.mode === 'approve' && (isHindi ? `${actionModal.buyer.businessName} को स्वीकृत करें?` : `Approve ${actionModal.buyer.businessName}?`)}
              {actionModal.mode === 'reject' && (isHindi ? `${actionModal.buyer.businessName} को अस्वीकृत करें?` : `Reject ${actionModal.buyer.businessName}?`)}
              {actionModal.mode === 'request_docs' && (isHindi ? `${actionModal.buyer.businessName} से दस्तावेज़ माँगें` : `Request Documents from ${actionModal.buyer.businessName}`)}
              {actionModal.mode === 'suspend' && (isHindi ? `${actionModal.buyer.businessName} को निलंबित करें?` : `Suspend ${actionModal.buyer.businessName}?`)}
              {actionModal.mode === 'reactivate' && (isHindi ? `${actionModal.buyer.businessName} को पुनः सक्रिय करें?` : `Reactivate ${actionModal.buyer.businessName}?`)}
            </h3>

            {actionModal.mode === 'request_docs' && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-600">
                  {isHindi ? 'माँगने के लिए दस्तावेज़ चुनें:' : 'Select Documents to Request:'}
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { en: 'PAN Card', hi: 'पैन कार्ड' },
                    { en: 'Shop Photograph', hi: 'दुकान फोटो' },
                    { en: 'Owner Photograph', hi: 'मालिक फोटो' },
                    { en: 'Business Certificate', hi: 'व्यापार प्रमाणपत्र' },
                    { en: 'GST Certificate', hi: 'GST प्रमाणपत्र' },
                  ].map((d) => (
                    <label key={d.en} className="flex items-center gap-1.5 text-xs bg-slate-50 p-2 rounded-xl border cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedDocs.includes(d.en)}
                        onChange={(e) =>
                          setSelectedDocs((prev) =>
                            e.target.checked ? [...prev, d.en] : prev.filter((x) => x !== d.en)
                          )
                        }
                      />
                      <span>{isHindi ? d.hi : d.en}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <textarea
              rows={3}
              value={actionNote}
              onChange={(e) => setActionNote(e.target.value)}
              placeholder={
                actionModal.mode === 'approve'
                  ? (isHindi ? 'वैकल्पिक सत्यापन टिप्पणी (जैसे पैन व दुकान फोटो सत्यापित)...' : 'Optional verification note (e.g. PAN & Shop photo verified)...')
                  : (isHindi ? 'ऑडिट ट्रेल और खरीदार सूचना के लिए अनिवार्य कारण / निर्देश दर्ज करें...' : 'Enter mandatory reason / instructions for audit trail & buyer notification...')
              }
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />

            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setActionModal(null)}>
                {t('common:actions.cancel')}
              </Button>
              <Button
                size="sm"
                variant={['reject', 'suspend'].includes(actionModal.mode) ? 'danger' : 'primary'}
                disabled={busy}
                onClick={handleSubmitAction}
              >
                {busy ? (isHindi ? 'प्रोसेसिंग...' : 'Processing...') : t('common:actions.confirm')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminB2BCategoriesPanel({ onNotify }: { onNotify: (msg: string) => void }) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const [kind, setKind] = useState<'business_buyer' | 'wholesaler'>('business_buyer');
  const [name, setName] = useState('');
  const [requiresGstin, setRequiresGstin] = useState(false);

  const catsQ = useQuery({
    queryKey: ['admin-b2b-categories', kind],
    queryFn: async () => (await api.get('/admin/b2b-categories', { params: { kind } })).data.data,
  });

  const rows: {
    _id: string;
    name: string;
    slug: string;
    requiresGstin: boolean;
    isActive: boolean;
    kind: string;
  }[] = catsQ.data || [];

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-black text-slate-900">
            {isHindi ? 'B2B व्यापार व थोक विक्रेता श्रेणियाँ' : 'B2B Business & Wholesaler Categories'}
          </h3>
          <p className="text-xs text-slate-500">
            {isHindi
              ? 'पंजीकरण व्यापार प्रकार, वैकल्पिक/अनिवार्य GSTIN नीति और थोक विक्रेता श्रेणियों को प्रबंधित करें।'
              : 'Dynamically control registration business types, conditional GSTIN requirements, and wholesaler specializations.'}
          </p>
        </div>
        <div className="flex gap-1.5 bg-slate-100 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setKind('business_buyer')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
              kind === 'business_buyer' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600'
            }`}
          >
            {isHindi ? 'बिज़नेस खरीदार प्रकार' : 'Business Buyer Types'}
          </button>
          <button
            type="button"
            onClick={() => setKind('wholesaler')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
              kind === 'wholesaler' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600'
            }`}
          >
            {isHindi ? 'थोक विक्रेता श्रेणियाँ' : 'Wholesaler Categories'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
          <h4 className="font-extrabold text-xs text-slate-900 uppercase">
            {isHindi
              ? kind === 'business_buyer'
                ? 'बिज़नेस खरीदार श्रेणी जोड़ें'
                : 'थोक विक्रेता श्रेणी जोड़ें'
              : `Add ${kind === 'business_buyer' ? 'Business Buyer Category' : 'Wholesaler Category'}`}
          </h4>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={
              kind === 'business_buyer'
                ? (isHindi ? 'जैसे क्लाउड किचन / मिठाई दुकान' : 'e.g. Cloud Kitchens / Sweet Shops')
                : (isHindi ? 'जैसे चाय व कॉफी वितरक' : 'e.g. Tea & Coffee Distributors')
            }
            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
          />
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={requiresGstin}
              onChange={(e) => setRequiresGstin(e.target.checked)}
            />
            {isHindi ? 'पंजीकरण पर GSTIN अनिवार्य करें' : 'Require GSTIN on registration'}
          </label>
          <Button
            size="sm"
            className="w-full"
            onClick={async () => {
              if (name.trim().length < 2) return onNotify(isHindi ? 'श्रेणी नाम दर्ज करें (न्यूनतम 2 अक्षर)' : 'Enter category name (min 2 chars)');
              try {
                await api.post('/admin/b2b-categories', { kind, name: name.trim(), requiresGstin });
                setName('');
                setRequiresGstin(false);
                await qc.invalidateQueries({ queryKey: ['admin-b2b-categories'] });
                onNotify(isHindi ? 'B2B श्रेणी जोड़ी गई' : 'B2B category added');
              } catch (e) {
                onNotify(getApiError(e));
              }
            }}
          >
            {isHindi ? 'श्रेणी बनाएं' : 'Create Category'}
          </Button>
        </div>

        <div className="lg:col-span-2 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">{isHindi ? 'श्रेणी नाम' : 'Category Name'}</th>
                <th>{isHindi ? 'GSTIN नीति' : 'GSTIN Policy'}</th>
                <th>{isHindi ? 'स्थिति' : 'Status'}</th>
                <th>{isHindi ? 'कार्रवाई' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r._id}>
                  <td className="py-2.5 font-bold text-slate-900">{r.name}</td>
                  <td>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.patch(`/admin/b2b-categories/${r._id}`, { requiresGstin: !r.requiresGstin });
                        await qc.invalidateQueries({ queryKey: ['admin-b2b-categories'] });
                        onNotify(`${r.name}: GSTIN ${!r.requiresGstin ? (isHindi ? 'अनिवार्य' : 'required') : (isHindi ? 'वैकल्पिक' : 'optional')}`);
                      }}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        r.requiresGstin
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : 'bg-slate-50 text-slate-600 border-slate-200'
                      }`}
                    >
                      {r.requiresGstin ? (isHindi ? 'GSTIN अनिवार्य' : 'GSTIN Mandatory') : (isHindi ? 'GSTIN वैकल्पिक' : 'GSTIN Optional')}
                    </button>
                  </td>
                  <td>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {r.isActive ? (isHindi ? 'सक्रिय' : 'Active') : (isHindi ? 'निष्क्रिय' : 'Inactive')}
                    </span>
                  </td>
                  <td>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await api.patch(`/admin/b2b-categories/${r._id}`, { isActive: !r.isActive });
                        await qc.invalidateQueries({ queryKey: ['admin-b2b-categories'] });
                      }}
                    >
                      {r.isActive ? (isHindi ? 'निष्क्रिय करें' : 'Deactivate') : (isHindi ? 'सक्रिय करें' : 'Activate')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}
