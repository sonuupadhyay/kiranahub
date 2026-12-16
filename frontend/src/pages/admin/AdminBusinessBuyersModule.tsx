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

const DOC_LABELS: { key: keyof NonNullable<BusinessBuyerRecord['documents']>; label: string; required: boolean }[] = [
  { key: 'panCard', label: 'PAN Card', required: true },
  { key: 'shopPhoto', label: 'Shop / Store Photograph', required: true },
  { key: 'ownerPhoto', label: 'Owner Photograph', required: true },
  { key: 'businessCertificate', label: 'Business Certificate', required: false },
  { key: 'gstCertificate', label: 'GST Certificate', required: false },
];

export function AdminBusinessBuyersModule({ onNotify }: { onNotify: (msg: string) => void }) {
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
      onNotify(`${b.businessName} moved to Under Review`);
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
        onNotify(`${buyer.businessName} approved! Notification sent & dashboard activated.`);
      } else if (mode === 'reject') {
        if (actionNote.trim().length < 5) {
          onNotify('Please enter a mandatory rejection reason (min 5 characters)');
          return;
        }
        await api.patch(`/admin/business-buyers/${buyer._id}/reject`, { reason: actionNote.trim() });
        onNotify(`${buyer.businessName} application rejected.`);
      } else if (mode === 'request_docs') {
        if (selectedDocs.length === 0 || actionNote.trim().length < 3) {
          onNotify('Select at least one document and enter instructions for the buyer');
          return;
        }
        await api.patch(`/admin/business-buyers/${buyer._id}/request-documents`, {
          requestedDocuments: selectedDocs,
          notes: actionNote.trim(),
        });
        onNotify(`Requested additional documents from ${buyer.businessName}`);
      } else if (mode === 'suspend') {
        if (actionNote.trim().length < 5) {
          onNotify('Enter an auditable suspension reason (min 5 characters)');
          return;
        }
        await api.patch(`/admin/business-buyers/${buyer._id}/suspend`, { reason: actionNote.trim() });
        onNotify(`${buyer.businessName} account suspended.`);
      } else if (mode === 'reactivate') {
        await api.patch(`/admin/business-buyers/${buyer._id}/reactivate`, {
          notes: actionNote.trim() || 'Account reactivated after compliance review',
        });
        onNotify(`${buyer.businessName} reactivated!`);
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
          { key: '', label: 'All Applications', count: Object.values(statusCounts).reduce((a, b) => a + b, 0) },
          { key: 'pending', label: 'Pending', count: statusCounts.pending || 0 },
          { key: 'under_review', label: 'Under Review', count: statusCounts.under_review || 0 },
          { key: 'additional_docs_required', label: 'Docs Needed', count: statusCounts.additional_docs_required || 0 },
          { key: 'approved', label: 'Approved', count: statusCounts.approved || 0 },
          { key: 'rejected', label: 'Rejected / Susp.', count: (statusCounts.rejected || 0) + (statusCounts.suspended || 0) },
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
            placeholder="Search BB ID, business name, owner, mobile, GSTIN or pincode..."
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
          <option value="">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="under_review">Under Review</option>
          <option value="additional_docs_required">Additional Documents Required</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="suspended">Suspended</option>
        </select>
        <select
          value={typeFilter}
          onChange={(e) => {
            setTypeFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-semibold"
        >
          <option value="">All Business Types</option>
          {(categoriesQ.data || []).map((c: { _id: string; name: string }) => (
            <option key={c._id} value={c.name}>
              {c.name}
            </option>
          ))}
        </select>
      </Card>

      {/* Applications Table */}
      <Card className="p-4 overflow-x-auto">
        {listQ.isLoading ? (
          <div className="py-12 text-center text-xs text-slate-500 font-semibold">Loading business buyer applications...</div>
        ) : items.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <Building2 className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">No business buyer applications match the selected filters</p>
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2.5 pr-3">Buyer ID</th>
                <th className="pr-3">Business & Type</th>
                <th className="pr-3">Owner & Contact</th>
                <th className="pr-3">Location</th>
                <th className="pr-3">PAN / GSTIN</th>
                <th className="pr-3">KYC Docs</th>
                <th className="pr-3">Registered</th>
                <th className="pr-3">Status</th>
                <th>Actions</th>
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
                        {b.businessType}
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
                          {b.panStatus === 'verified' ? 'Verified' : 'Pending'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                        {b.gstin ? `GSTIN: ${b.gstin}` : 'GSTIN: Exempt / Not supplied'}
                      </div>
                    </td>
                    <td className="pr-3">
                      <button
                        type="button"
                        onClick={() => navigate(`/admin/records/business_buyer/${b._id}?from=business-buyers`)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 font-bold hover:bg-blue-100"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" /> {docCount}/5 Docs
                      </button>
                    </td>
                    <td className="pr-3 text-slate-500 whitespace-nowrap">
                      {formatDateIST(b.submittedAt || b.createdAt)}
                    </td>
                    <td className="pr-3">
                      <span className={`inline-block px-2.5 py-1 rounded-full border text-[10px] font-extrabold whitespace-nowrap ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </td>
                    <td className="py-2">
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigate(`/admin/records/business_buyer/${b._id}?from=business-buyers`)}
                        >
                          <Eye className="w-3.5 h-3.5 mr-1" /> View Details
                        </Button>
                        {b.verificationStatus !== 'approved' && b.verificationStatus !== 'suspended' && (
                          <Button
                            size="sm"
                            onClick={() => {
                              setActionNote('');
                              setActionModal({ mode: 'approve', buyer: b });
                            }}
                          >
                            Approve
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
              Page {pagination.page} of {pagination.pages} ({pagination.total} applications)
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= pagination.pages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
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
                    {detail?.businessBuyerCode || 'Loading...'}
                  </span>
                  {detail && (
                    <span
                      className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-full border ${
                        (STATUS_BADGES[detail.verificationStatus] || STATUS_BADGES.pending).cls
                      }`}
                    >
                      {(STATUS_BADGES[detail.verificationStatus] || STATUS_BADGES.pending).label}
                    </span>
                  )}
                </div>
                <h2 className="text-xl font-black text-slate-900 mt-1.5">
                  {detail?.businessName || 'Business Buyer Application'}
                </h2>
                <p className="text-xs text-slate-500">
                  {detail?.businessType} • Submitted {formatDateIST(detail?.submittedAt || detail?.createdAt)}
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
              <div className="py-12 text-center text-sm text-slate-500">Loading complete KYC file & stats...</div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                    <h4 className="font-black text-slate-900 uppercase text-[11px] tracking-wide mb-2">
                      Business Details
                    </h4>
                    <p><strong>Name:</strong> {detail.businessName}</p>
                    <p><strong>Category:</strong> {detail.businessType}</p>
                    <p><strong>Business Mobile:</strong> +91 {detail.mobile}</p>
                    <p><strong>Business Email:</strong> {detail.businessEmail || '—'}</p>
                    <p><strong>Address:</strong> {detail.businessAddress}</p>
                    <p>
                      <strong>City / District / State:</strong> {detail.city || '—'}, {detail.district || '—'},{' '}
                      {detail.state || '—'} ({detail.pincode})
                    </p>
                    <p><strong>GSTIN:</strong> {detail.gstin || 'Not supplied (Optional/Exempt)'}</p>
                    <p><strong>Reg Number:</strong> {detail.registrationNumber || '—'}</p>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                    <h4 className="font-black text-slate-900 uppercase text-[11px] tracking-wide mb-2">
                      Owner Details & Activity
                    </h4>
                    <p><strong>Owner Full Name:</strong> {detail.ownerName}</p>
                    <p><strong>Owner Mobile:</strong> +91 {detail.ownerMobile || detail.mobile}</p>
                    <p><strong>Owner Email:</strong> {detail.ownerEmail || detail.businessEmail || '—'}</p>
                    <p><strong>Owner Address:</strong> {detail.ownerAddress || detail.businessAddress}</p>
                    <p>
                      <strong>Owner District / State:</strong> {detail.ownerDistrict || detail.district || '—'},{' '}
                      {detail.ownerState || detail.state || '—'} ({detail.ownerPincode || detail.pincode})
                    </p>
                    <p>
                      <strong>PAN Status:</strong> {detail.panNumber || 'Document Attached'} ({detail.panStatus || 'pending'})
                    </p>
                    <div className="pt-2 border-t border-slate-200 grid grid-cols-3 gap-2 text-center mt-2">
                      <div className="bg-white p-2 rounded-xl border">
                        <div className="text-[10px] text-slate-500">B2B Orders</div>
                        <div className="font-black text-sm">{detail.stats?.ordersCount || 0}</div>
                      </div>
                      <div className="bg-white p-2 rounded-xl border">
                        <div className="text-[10px] text-slate-500">Total Spend</div>
                        <div className="font-black text-sm">{formatINR(detail.stats?.totalSpendPaise || 0)}</div>
                      </div>
                      <div className="bg-white p-2 rounded-xl border">
                        <div className="text-[10px] text-slate-500">RFQs</div>
                        <div className="font-black text-sm">{detail.stats?.rfqCount || 0}</div>
                      </div>
                    </div>
                  </div>
                </div>

                {(detail.rejectionReason || detail.suspensionReason || detail.verificationNotes) && (
                  <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs space-y-1">
                    {detail.rejectionReason && (
                      <p className="text-rose-700"><strong>Rejection Reason:</strong> {detail.rejectionReason}</p>
                    )}
                    {detail.suspensionReason && (
                      <p className="text-slate-900"><strong>Suspension Reason:</strong> {detail.suspensionReason}</p>
                    )}
                    {detail.verificationNotes && (
                      <p className="text-slate-700"><strong>Verification Notes:</strong> {detail.verificationNotes}</p>
                    )}
                    {detail.requestedDocuments && detail.requestedDocuments.length > 0 && (
                      <p className="text-orange-800">
                        <strong>Requested Docs:</strong> {detail.requestedDocuments.join(', ')}
                      </p>
                    )}
                  </div>
                )}

                {/* Secure KYC Document Previews */}
                <div>
                  <h4 className="font-black text-sm text-slate-900 mb-3">
                    Uploaded KYC & Business Documents (Private Server-Signed Access)
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {DOC_LABELS.map((spec) => {
                      const doc = detail.documents?.[spec.key];
                      const previewUrl = doc?.previewUrl || doc?.url || '';
                      const isPdf = Boolean(
                        doc?.mimeType?.includes('pdf') || previewUrl.toLowerCase().includes('.pdf')
                      );
                      return (
                        <div
                          key={spec.key}
                          className="p-3 rounded-2xl border border-slate-200 bg-white flex flex-col justify-between gap-2"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900">{spec.label}</span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                doc?.url
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : spec.required
                                    ? 'bg-rose-50 text-rose-700'
                                    : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {doc?.url ? 'Uploaded' : spec.required ? 'Missing' : 'Optional'}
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
                                  alt={spec.label}
                                  className="h-28 w-full object-cover rounded-xl border border-slate-200 cursor-pointer hover:opacity-90"
                                  onClick={() => setPreviewDoc({ label: spec.label, url: previewUrl, isPdf })}
                                />
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setPreviewDoc({ label: spec.label, url: previewUrl, isPdf })}
                              >
                                <Eye className="w-3.5 h-3.5 mr-1" /> Full Preview
                              </Button>
                            </>
                          ) : (
                            <div className="h-28 rounded-xl border border-dashed border-slate-200 flex items-center justify-center text-[11px] text-slate-400">
                              Not uploaded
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
                      <Clock className="w-3.5 h-3.5 mr-1" /> Mark Under Review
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
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Approve Business Buyer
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
                      <ShieldAlert className="w-3.5 h-3.5 mr-1" /> Request Additional Docs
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
                      <XCircle className="w-3.5 h-3.5 mr-1" /> Reject Application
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
                      <PauseCircle className="w-3.5 h-3.5 mr-1" /> Suspend Account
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
                      <PlayCircle className="w-3.5 h-3.5 mr-1" /> Reactivate Buyer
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
              {actionModal.mode === 'approve' && `Approve ${actionModal.buyer.businessName}?`}
              {actionModal.mode === 'reject' && `Reject ${actionModal.buyer.businessName}?`}
              {actionModal.mode === 'request_docs' && `Request Documents from ${actionModal.buyer.businessName}`}
              {actionModal.mode === 'suspend' && `Suspend ${actionModal.buyer.businessName}?`}
              {actionModal.mode === 'reactivate' && `Reactivate ${actionModal.buyer.businessName}?`}
            </h3>

            {actionModal.mode === 'request_docs' && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-600">Select Documents to Request:</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {['PAN Card', 'Shop Photograph', 'Owner Photograph', 'Business Certificate', 'GST Certificate'].map((d) => (
                    <label key={d} className="flex items-center gap-1.5 text-xs bg-slate-50 p-2 rounded-xl border cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedDocs.includes(d)}
                        onChange={(e) =>
                          setSelectedDocs((prev) =>
                            e.target.checked ? [...prev, d] : prev.filter((x) => x !== d)
                          )
                        }
                      />
                      <span>{d}</span>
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
                  ? 'Optional verification note (e.g. PAN & Shop photo verified)...'
                  : 'Enter mandatory reason / instructions for audit trail & buyer notification...'
              }
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />

            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setActionModal(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant={['reject', 'suspend'].includes(actionModal.mode) ? 'danger' : 'primary'}
                disabled={busy}
                onClick={handleSubmitAction}
              >
                {busy ? 'Processing...' : 'Confirm Action'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminB2BCategoriesPanel({ onNotify }: { onNotify: (msg: string) => void }) {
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
          <h3 className="text-base font-black text-slate-900">B2B Business & Wholesaler Categories</h3>
          <p className="text-xs text-slate-500">
            Dynamically control registration business types, conditional GSTIN requirements, and wholesaler specializations.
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
            Business Buyer Types
          </button>
          <button
            type="button"
            onClick={() => setKind('wholesaler')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
              kind === 'wholesaler' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600'
            }`}
          >
            Wholesaler Categories
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
          <h4 className="font-extrabold text-xs text-slate-900 uppercase">
            Add {kind === 'business_buyer' ? 'Business Buyer Category' : 'Wholesaler Category'}
          </h4>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={kind === 'business_buyer' ? 'e.g. Cloud Kitchens / Sweet Shops' : 'e.g. Tea & Coffee Distributors'}
            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
          />
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={requiresGstin}
              onChange={(e) => setRequiresGstin(e.target.checked)}
            />
            Require GSTIN on registration
          </label>
          <Button
            size="sm"
            className="w-full"
            onClick={async () => {
              if (name.trim().length < 2) return onNotify('Enter category name (min 2 chars)');
              try {
                await api.post('/admin/b2b-categories', { kind, name: name.trim(), requiresGstin });
                setName('');
                setRequiresGstin(false);
                await qc.invalidateQueries({ queryKey: ['admin-b2b-categories'] });
                onNotify('B2B category added');
              } catch (e) {
                onNotify(getApiError(e));
              }
            }}
          >
            Create Category
          </Button>
        </div>

        <div className="lg:col-span-2 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">Category Name</th>
                <th>GSTIN Policy</th>
                <th>Status</th>
                <th>Actions</th>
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
                        onNotify(`${r.name}: GSTIN ${!r.requiresGstin ? 'required' : 'optional'}`);
                      }}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        r.requiresGstin
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : 'bg-slate-50 text-slate-600 border-slate-200'
                      }`}
                    >
                      {r.requiresGstin ? 'GSTIN Mandatory' : 'GSTIN Optional'}
                    </button>
                  </td>
                  <td>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {r.isActive ? 'Active' : 'Inactive'}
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
                      {r.isActive ? 'Deactivate' : 'Activate'}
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
