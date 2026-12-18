import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  FileText,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Button, Card } from '../../components/ui/Primitives';
import { formatDateIST } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { translateStatus } from '../../i18n/helpers';

interface WholesalerStatusRecord {
  wholesalerId: string;
  wholesalerCode?: string;
  companyName: string;
  businessType: string;
  registrationType?: string;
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
  panNumber?: string;
  panStatus?: string;
  gstin?: string;
  fssaiNumber?: string;
  submittedAt?: string;
  verifiedAt?: string;
  resubmissionToken?: string;
  documents?: { docType: string; name: string; previewUrl?: string; url: string; mimeType?: string }[];
}

const STATUS_META: Record<string, { title: string; color: string; description: string }> = {
  pending: {
    title: 'Registration Pending Admin Verification',
    color: 'bg-amber-50 border-amber-200 text-amber-900',
    description:
      'Your wholesale supplier application and KYC documents are queued for verification by the RasahanHub Admin team.',
  },
  under_review: {
    title: 'KYC & FSSAI Verification In Progress',
    color: 'bg-blue-50 border-blue-200 text-blue-900',
    description: 'An Admin Verification Officer is reviewing your company, PAN, GSTIN, and FSSAI documents.',
  },
  additional_docs_required: {
    title: 'Additional KYC Documents Requested',
    color: 'bg-orange-50 border-orange-200 text-orange-900',
    description: 'Please upload the requested KYC or food certification documents below so verification can proceed.',
  },
  rejected: {
    title: 'Application Rejected — Resubmission Open',
    color: 'bg-rose-50 border-rose-200 text-rose-900',
    description: 'Review the rejection reason below, update your KYC documents, and resubmit for Admin approval.',
  },
  suspended: {
    title: 'Wholesaler Account Suspended',
    color: 'bg-slate-100 border-slate-300 text-slate-900',
    description: 'Wholesale supplier access is currently suspended. Contact RasahanHub Governance Support.',
  },
  approved: {
    title: 'Wholesaler Account Approved & Active',
    color: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    description: 'Your supplier account is verified! Sign in to launch your Wholesaler Dashboard.',
  },
};

export function WholesalerStatusPage() {
  const { t, isHindi } = useLanguage();
  const [record, setRecord] = useState<WholesalerStatusRecord | null>(() => {
    try {
      const raw = sessionStorage.getItem('rashanhub_ws_pending');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [token] = useState<string>(() => {
    try {
      const raw = sessionStorage.getItem('rashanhub_ws_pending');
      return raw ? JSON.parse(raw)?.resubmissionToken || '' : '';
    } catch {
      return '';
    }
  });
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);
  const [pendingDocs, setPendingDocs] = useState<
    { docType: string; name: string; url: string; fileKey: string; mimeType: string; sizeBytes: number }[]
  >([]);

  const fetchLatestStatus = async () => {
    setLoading(true);
    setErr('');
    try {
      const headers = token ? { 'x-kyc-token': token } : undefined;
      const res = await api.get('/wholesalers/status', { headers });
      const next = { ...res.data.data, resubmissionToken: token || res.data.data.resubmissionToken };
      setRecord(next);
      sessionStorage.setItem('rashanhub_ws_pending', JSON.stringify(next));
    } catch (e) {
      setErr(getApiError(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token) {
      fetchLatestStatus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUploadReplacement = async (docType: string, file?: File | null) => {
    if (!file) return;
    setUploadingSlot(docType);
    setErr('');
    try {
      const fd = new FormData();
      fd.append('docType', docType);
      fd.append('file', file);
      const res = await api.post('/wholesalers/upload-kyc', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const d = res.data.data;
      setPendingDocs((prev) => [
        ...prev.filter((x) => x.docType !== docType),
        {
          docType,
          name: d.name,
          url: d.url,
          fileKey: d.fileKey,
          mimeType: d.mimeType,
          sizeBytes: d.sizeBytes,
        },
      ]);
      setOkMsg(`${docType} uploaded and staged for resubmission`);
    } catch (e) {
      setErr(getApiError(e));
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleResubmitDocs = async () => {
    if (!pendingDocs.length) return;
    setLoading(true);
    setErr('');
    setOkMsg('');
    try {
      const res = await api.put(
        '/wholesalers/documents',
        { documents: pendingDocs, notes: 'Updated KYC / Certification documents uploaded by supplier' },
        { headers: token ? { 'x-kyc-token': token } : undefined }
      );
      setRecord(res.data.data);
      sessionStorage.setItem('rashanhub_ws_pending', JSON.stringify(res.data.data));
      setPendingDocs([]);
      setOkMsg('Documents resubmitted successfully! Admin Verification Team has been notified.');
    } catch (e) {
      setErr(getApiError(e));
    } finally {
      setLoading(false);
    }
  };

  if (!record) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center p-6 bg-slate-50">
        <Card className="max-w-lg w-full p-8 text-center space-y-4">
          <ShieldCheck className="w-12 h-12 text-blue-600 mx-auto" />
          <h1 className="text-xl font-extrabold text-slate-900">{t('wholesaler:statusPage.title')}</h1>
          <p className="text-xs text-slate-600">
            {isHindi
              ? 'अपने पंजीकृत थोक विक्रेता मोबाइल नंबर व पासवर्ड (या OTP) से लॉगिन करके सत्यापन स्थिति देखें या KYC दस्तावेज़ अपडेट करें।'
              : 'Sign in with your registered Wholesale Supplier mobile number and password (or OTP) to check your live verification status or resubmit requested KYC documents.'}
          </p>
          <div className="flex justify-center gap-3">
            <Link to="/login">
              <Button>{t('common:nav.login')}</Button>
            </Link>
            <Link to="/register">
              <Button variant="secondary">{t('common:nav.registerSupplier')}</Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  const STATUS_META_HI: Record<string, { title: string; description: string }> = {
    pending: {
      title: 'पंजीकरण एडमिन सत्यापन के लिए लंबित है',
      description: 'आपका थोक विक्रेता आवेदन और KYC दस्तावेज़ रशनहब एडमिन टीम के पास सत्यापन हेतु कतार में हैं।',
    },
    under_review: {
      title: 'KYC एवं FSSAI सत्यापन प्रक्रिया जारी है',
      description: 'सत्यापन अधिकारी आपकी कंपनी, PAN, GSTIN और FSSAI दस्तावेज़ों की जाँच कर रहे हैं।',
    },
    additional_docs_required: {
      title: 'अतिरिक्त KYC दस्तावेज़ मांगे गए हैं',
      description: 'कृपया सत्यापन पूरा करने के लिए नीचे मांगे गए KYC या खाद्य लाइसेंस दस्तावेज़ अपलोड करें।',
    },
    rejected: {
      title: 'आवेदन अस्वीकृत — पुनः सबमिशन खुला है',
      description: 'नीचे अस्वीकृति का कारण देखें, दस्तावेज़ अपडेट करें और पुनः अनुमोदन के लिए भेजें।',
    },
    suspended: {
      title: 'थोक विक्रेता खाता निलंबित',
      description: 'थोक सप्लायर पहुंच वर्तमान में निलंबित है। कृपया रशनहब सहायता टीम से संपर्क करें।',
    },
    approved: {
      title: 'थोक विक्रेता खाता स्वीकृत और सक्रिय है',
      description: 'आपका सप्लायर खाता सत्यापित हो गया है! डैशबोर्ड खोलने के लिए साइन इन करें।',
    },
  };

  const meta = STATUS_META[record.approvalStatus] || STATUS_META.pending;
  const localizedMeta = isHindi
    ? { ...meta, ...(STATUS_META_HI[record.approvalStatus] || STATUS_META_HI.pending) }
    : meta;
  const canResubmit = ['additional_docs_required', 'rejected'].includes(record.approvalStatus);

  return (
    <div className="min-h-[80vh] bg-gradient-to-b from-sky-50/70 to-white py-10 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-5">
        <Card className={`p-6 border rounded-3xl ${meta.color}`}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-mono font-bold uppercase tracking-wider">
                {t('wholesaler:statusPage.code')}: {record.wholesalerCode || record.wholesalerId}
              </div>
              <h1 className="text-xl font-black">{localizedMeta.title}</h1>
              <p className="text-xs opacity-90">{localizedMeta.description}</p>
            </div>
            <Button variant="secondary" size="sm" onClick={fetchLatestStatus} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 mr-1 ${loading ? 'animate-spin' : ''}`} /> {t('common:actions.refresh')}
            </Button>
          </div>
        </Card>

        {err && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">{err}</div>}
        {okMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-700">
            {okMsg}
          </div>
        )}

        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">{record.companyName}</h2>
              <p className="text-xs text-slate-500">
                {record.businessType} {record.registrationType ? `· ${record.registrationType}` : ''} · Submitted{' '}
                {formatDateIST(record.submittedAt || new Date())}
              </p>
            </div>
            {record.approvalStatus === 'approved' ? (
              <Link to="/login">
                <Button>{t('common:nav.login')}</Button>
              </Link>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700">
                <Clock className="w-4 h-4" /> {translateStatus(record.approvalStatus, t)}
              </span>
            )}
          </div>

          <div className="grid sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50">
              <div className="text-slate-500">PAN Status</div>
              <div className="font-mono font-bold mt-0.5">{record.panNumber || '—'} ({record.panStatus || 'pending'})</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50">
              <div className="text-slate-500">GSTIN</div>
              <div className="font-mono font-bold mt-0.5">{record.gstin || 'Optional / N/A'}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50">
              <div className="text-slate-500">FSSAI License</div>
              <div className="font-mono font-bold mt-0.5">{record.fssaiNumber || 'N/A'}</div>
            </div>
          </div>

          {(record.rejectionReason || record.verificationNotes || (record.requestedDocuments || []).length > 0) && (
            <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs space-y-1">
              {record.rejectionReason && (
                <div className="text-rose-800">
                  <strong>Rejection Reason:</strong> {record.rejectionReason}
                </div>
              )}
              {record.verificationNotes && (
                <div>
                  <strong>Admin Instructions:</strong> {record.verificationNotes}
                </div>
              )}
              {(record.requestedDocuments || []).length > 0 && (
                <div>
                  <strong>Documents Requested:</strong> {record.requestedDocuments?.join(', ')}
                </div>
              )}
            </div>
          )}

          {/* Submitted Docs */}
          <div>
            <h3 className="text-xs font-extrabold uppercase text-slate-500 mb-2">Uploaded KYC &amp; Certifications</h3>
            <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
              {(record.documents || []).map((doc) => (
                <div key={doc.docType} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-bold text-slate-800">{doc.docType}</div>
                      <div className="text-[11px] text-slate-500 truncate">{doc.name}</div>
                    </div>
                  </div>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                </div>
              ))}
            </div>
          </div>

          {canResubmit && (
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900">Upload Updated KYC / Food License Documents</h3>
              <div className="grid sm:grid-cols-3 gap-3">
                {[
                  ['panProof', 'PAN Proof'],
                  ['businessCertificate', 'Business Cert'],
                  ['gstCertificate', 'GST Certificate'],
                  ['companyPhoto', 'Company Photo'],
                  ['fssaiCertificate', 'FSSAI Certificate'],
                  ['ownerPhoto', 'Owner Photo'],
                ].map(([slot, label]) => (
                  <label
                    key={slot}
                    className="flex flex-col items-center justify-center p-3 rounded-xl border border-dashed border-blue-300 bg-blue-50/40 hover:bg-blue-50 cursor-pointer text-xs text-center"
                  >
                    <UploadCloud className="w-5 h-5 text-blue-600 mb-1" />
                    <span className="font-bold text-blue-800">{label}</span>
                    <span className="text-[10px] text-slate-500 mt-0.5">
                      {uploadingSlot === slot
                        ? 'Uploading...'
                        : pendingDocs.some((d) => d.docType === slot)
                        ? 'Staged ✓'
                        : 'Select file'}
                    </span>
                    <input
                      type="file"
                      className="hidden"
                      accept=".jpg,.jpeg,.png,.webp,.pdf"
                      onChange={(e) => handleUploadReplacement(slot, e.target.files?.[0])}
                    />
                  </label>
                ))}
              </div>
              <Button disabled={!pendingDocs.length || loading} onClick={handleResubmitDocs}>
                {t('wholesaler:statusPage.updateResubmit')}
              </Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
