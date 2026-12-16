import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileWarning,
  RefreshCw,
  ShieldAlert,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Button, Card } from '../../components/ui/Primitives';
import { formatDateIST } from '../../utils/format';

interface PendingStatusState {
  _id?: string;
  businessBuyerCode?: string;
  businessName?: string;
  businessType?: string;
  mobile?: string;
  verificationStatus:
    | 'pending'
    | 'under_review'
    | 'additional_docs_required'
    | 'approved'
    | 'rejected'
    | 'suspended';
  submittedAt?: string;
  rejectionReason?: string;
  suspensionReason?: string;
  verificationNotes?: string;
  requestedDocuments?: string[];
  resubmissionToken?: string;
}

export function B2BPendingApprovalPage() {
  const navigate = useNavigate();
  const accessToken = useAppStore((s) => s.accessToken);
  const [state, setState] = useState<PendingStatusState | null>(() => {
    try {
      const raw = sessionStorage.getItem('rashanhub_b2b_pending');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [resubDocs, setResubDocs] = useState<Record<string, unknown>>({});

  const fetchLatestStatus = async () => {
    const token = state?.resubmissionToken;
    if (!token && !accessToken) return;
    try {
      setLoading(true);
      const res = await api.get('/business-buyers/status', {
        headers: token ? { 'x-kyc-token': token } : undefined,
      });
      const updated = { ...res.data.data, resubmissionToken: token };
      setState(updated);
      sessionStorage.setItem('rashanhub_b2b_pending', JSON.stringify(updated));
    } catch {
      // Keep cached session snapshot if unauthenticated
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLatestStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUploadReplacement = async (slot: string, file?: File) => {
    if (!file) return;
    setErr('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post('/business-buyers/upload-kyc', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setResubDocs((prev) => ({ ...prev, [slot]: res.data.data }));
      setMsg(`Uploaded new file for ${slot}. Click "Resubmit KYC Documents" to send for review.`);
    } catch (e) {
      setErr(getApiError(e));
    }
  };

  const handleSubmitResubmission = async () => {
    if (Object.keys(resubDocs).length === 0) {
      setErr('Upload at least one updated document before resubmitting.');
      return;
    }
    try {
      setLoading(true);
      setErr('');
      const res = await api.put(
        '/business-buyers/documents',
        { documents: resubDocs },
        { headers: state?.resubmissionToken ? { 'x-kyc-token': state.resubmissionToken } : undefined }
      );
      const updated = { ...res.data.data, resubmissionToken: state?.resubmissionToken };
      setState(updated);
      sessionStorage.setItem('rashanhub_b2b_pending', JSON.stringify(updated));
      setResubDocs({});
      setMsg('Documents resubmitted successfully! Admin Verification Queue notified.');
    } catch (e) {
      setErr(getApiError(e));
    } finally {
      setLoading(false);
    }
  };

  if (!state) {
    return (
      <div className="min-h-[75vh] bg-slate-50 flex items-center justify-center p-4">
        <Card className="max-w-md w-full p-6 text-center space-y-4">
          <Clock className="w-10 h-10 text-blue-600 mx-auto" />
          <h1 className="text-xl font-black text-slate-900">Check Your Business Approval Status</h1>
          <p className="text-xs text-slate-600">
            Sign in on the B2B Login page with your registered mobile number to inspect your KYC verification status or resubmit requested documents.
          </p>
          <div className="flex flex-col gap-2">
            <Button onClick={() => navigate('/b2b/login')}>Sign In to Check Status</Button>
            <Button variant="outline" onClick={() => navigate('/b2b/register')}>
              Register New Business
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const st = state.verificationStatus;
  const canResubmit = st === 'additional_docs_required' || st === 'rejected';

  return (
    <div className="min-h-[82vh] bg-slate-50 py-10 px-4">
      <div className="max-w-2xl mx-auto space-y-5">
        <Link to="/b2b" className="text-xs font-bold text-blue-700 hover:underline inline-flex items-center gap-1">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to B2B Wholesale Marketplace
        </Link>

        <Card className="p-6 sm:p-8 space-y-5">
          <div className="flex items-start justify-between gap-3 border-b pb-4">
            <div className="flex items-center gap-3">
              {st === 'approved' && <CheckCircle2 className="w-10 h-10 text-emerald-600 shrink-0" />}
              {(st === 'pending' || st === 'under_review') && <Clock className="w-10 h-10 text-amber-500 shrink-0" />}
              {st === 'additional_docs_required' && <FileWarning className="w-10 h-10 text-orange-600 shrink-0" />}
              {st === 'rejected' && <XCircle className="w-10 h-10 text-rose-600 shrink-0" />}
              {st === 'suspended' && <ShieldAlert className="w-10 h-10 text-slate-700 shrink-0" />}
              <div>
                <div className="text-xs font-mono font-bold text-blue-700">
                  {state.businessBuyerCode || 'B2B Application'}
                </div>
                <h1 className="text-xl font-black text-slate-900">{state.businessName || 'Business Account'}</h1>
                <p className="text-xs text-slate-500">
                  {state.businessType} • Submitted {formatDateIST(state.submittedAt)}
                </p>
              </div>
            </div>
            <Button size="sm" variant="outline" disabled={loading} onClick={fetchLatestStatus}>
              <RefreshCw className={`w-3.5 h-3.5 mr-1 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </Button>
          </div>

          {st === 'pending' && (
            <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <p className="font-black text-sm">Verification Pending Admin Review</p>
              <p>
                Your business registration & KYC documents have been forwarded to the RashanHub Admin Verification team.
                Once approved, you can sign in to the B2B Wholesale Dashboard immediately.
              </p>
            </div>
          )}

          {st === 'under_review' && (
            <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 text-xs text-blue-900 space-y-1">
              <p className="font-black text-sm">KYC Under Active Review</p>
              <p>An Admin verification officer is currently inspecting your uploaded business & KYC records.</p>
            </div>
          )}

          {st === 'approved' && (
            <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-3">
              <p className="font-black text-sm">Your Business Account is Approved!</p>
              <p>Sign in with your mobile number & password or OTP to start ordering from verified wholesalers.</p>
              <Button onClick={() => navigate('/b2b/login')}>Proceed to B2B Buyer Login →</Button>
            </div>
          )}

          {st === 'additional_docs_required' && (
            <div className="p-4 rounded-2xl bg-orange-50 border border-orange-200 text-xs text-orange-900 space-y-2">
              <p className="font-black text-sm flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" /> Additional / Clearer Documents Requested
              </p>
              {state.requestedDocuments && state.requestedDocuments.length > 0 && (
                <p><strong>Requested Documents:</strong> {state.requestedDocuments.join(', ')}</p>
              )}
              {state.verificationNotes && <p><strong>Admin Instructions:</strong> {state.verificationNotes}</p>}
            </div>
          )}

          {st === 'rejected' && (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1.5">
              <p className="font-black text-sm">Application Rejected</p>
              <p><strong>Reason:</strong> {state.rejectionReason || state.verificationNotes || 'Please upload clear valid documents.'}</p>
            </div>
          )}

          {st === 'suspended' && (
            <div className="p-4 rounded-2xl bg-slate-100 border border-slate-300 text-xs text-slate-900 space-y-1.5">
              <p className="font-black text-sm">Business Buyer Account Suspended</p>
              <p><strong>Reason:</strong> {state.suspensionReason || 'Compliance hold'}</p>
              <p className="text-slate-600">All past orders, invoices, and credit statements remain safely preserved.</p>
            </div>
          )}

          {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">{msg}</div>}
          {err && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">{err}</div>}

          {canResubmit && (state.resubmissionToken || accessToken) && (
            <div className="pt-3 border-t space-y-3">
              <h3 className="text-sm font-black text-slate-900">Upload Updated KYC Documents</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {[
                  { key: 'panCard', label: 'PAN Card' },
                  { key: 'shopPhoto', label: 'Shop Photograph' },
                  { key: 'ownerPhoto', label: 'Owner Photograph' },
                  { key: 'businessCertificate', label: 'Business Certificate' },
                  { key: 'gstCertificate', label: 'GST Certificate' },
                ].map((slot) => (
                  <label
                    key={slot.key}
                    className="p-3 rounded-xl border border-dashed border-blue-300 bg-blue-50/30 hover:bg-blue-50 cursor-pointer flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-bold text-slate-900">{slot.label}</div>
                      <div className="text-[11px] text-slate-500">
                        {resubDocs[slot.key] ? 'Ready to resubmit' : 'Select JPG, PNG or PDF'}
                      </div>
                    </div>
                    <UploadCloud className="w-4 h-4 text-blue-600 shrink-0" />
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,.pdf"
                      className="hidden"
                      onChange={(e) => handleUploadReplacement(slot.key, e.target.files?.[0])}
                    />
                  </label>
                ))}
              </div>
              <Button disabled={loading} onClick={handleSubmitResubmission}>
                Resubmit KYC Documents for Verification
              </Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
