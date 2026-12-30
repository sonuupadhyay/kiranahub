import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Clock, FileWarning, Lock, RefreshCw, ShieldAlert, Store } from 'lucide-react';
import { api } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card } from '../../components/ui/Primitives';

interface ShopStatusPayload {
  registered?: boolean;
  name?: string;
  retailerCode?: string;
  approvalStatus?: string;
  accountStatus?: string;
  verificationStatus?: string;
  rejectionReason?: string;
  blockedReason?: string;
  suspendedUntil?: string;
  requestedDocuments?: string[];
}

export function RetailerStatusPage() {
  const { user, accessToken: token, logout } = useAppStore();
  const { isHindi } = useLanguage();
  const navigate = useNavigate();

  const [statusData, setStatusData] = useState<ShopStatusPayload | null>(() => {
    try {
      const raw = sessionStorage.getItem('rashanhub_shop_pending');
      return raw ? (JSON.parse(raw) as ShopStatusPayload) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(false);

  const refreshLiveStatus = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await api.get('/shopkeeper/status');
      const d = res.data?.data as ShopStatusPayload;
      setStatusData(d);
      if (d.approvalStatus === 'approved' && (!d.accountStatus || d.accountStatus === 'active')) {
        sessionStorage.removeItem('rashanhub_shop_pending');
        navigate('/dashboard/shopkeeper', { replace: true });
      }
    } catch {
      // Keep snapshot if not logged in
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token) {
      void refreshLiveStatus();
    }
  }, [token]);

  const approvalStatus = statusData?.approvalStatus || 'pending';
  const accountStatus = statusData?.accountStatus || 'inactive';

  const statusMeta = (() => {
    if (accountStatus === 'suspended' || approvalStatus === 'suspended') {
      return {
        tone: 'red' as const,
        icon: <Lock className="w-7 h-7 text-rose-600" />,
        title: isHindi ? 'रिटेलर खाता निलंबित है' : 'Retailer Account Suspended',
        desc:
          statusData?.blockedReason ||
          (isHindi
            ? 'आपके स्टोर खाते को प्रशासन द्वारा अस्थायी रूप से निलंबित किया गया है।'
            : 'Your store operations have been temporarily suspended by Admin compliance.'),
      };
    }
    if (approvalStatus === 'rejected') {
      return {
        tone: 'red' as const,
        icon: <ShieldAlert className="w-7 h-7 text-rose-600" />,
        title: isHindi ? 'आवेदन अस्वीकृत किया गया' : 'Retailer Application Rejected',
        desc:
          statusData?.rejectionReason ||
          (isHindi
            ? 'आपका आवेदन वर्तमान में अस्वीकृत है। सुधार करके पुनः सबमिट करें।'
            : 'Your store application was rejected. Review the feedback below and update your submission.'),
      };
    }
    if (approvalStatus === 'additional_docs_required') {
      return {
        tone: 'amber' as const,
        icon: <FileWarning className="w-7 h-7 text-amber-600" />,
        title: isHindi ? 'अतिरिक्त दस्तावेज़ आवश्यक हैं' : 'Additional KYC Documents Required',
        desc: isHindi
          ? 'एडमिन समीक्षा के लिए नीचे दिए गए दस्तावेज़ अपलोड करके आवेदन पुनः सबमिट करें।'
          : 'Please upload the requested verification documents to proceed with Admin approval.',
      };
    }
    if (approvalStatus === 'approved' && accountStatus === 'inactive') {
      return {
        tone: 'amber' as const,
        icon: <AlertTriangle className="w-7 h-7 text-amber-600" />,
        title: isHindi ? 'स्टोर खाता निष्क्रिय (Deactivated)' : 'Store Account Deactivated',
        desc: isHindi
          ? 'आपका खाता स्वीकृत है लेकिन वर्तमान में निष्क्रिय किया गया है। सहायता के लिए एडमिन से संपर्क करें।'
          : 'Your store is approved but currently deactivated. Contact RasahanHub Admin support to re-enable operations.',
      };
    }
    if (approvalStatus === 'under_review') {
      return {
        tone: 'blue' as const,
        icon: <Clock className="w-7 h-7 text-blue-600" />,
        title: isHindi ? 'आवेदन एडमिन समीक्षाधीन है' : 'Application Under Review',
        desc: isHindi
          ? 'आपकी KYC और पिनकोड सेवाक्षमता की जांच एडमिन टीम द्वारा की जा रही है।'
          : 'Our compliance team is reviewing your shop registration, GST/PAN, and service area.',
      };
    }
    return {
      tone: 'amber' as const,
      icon: <Clock className="w-7 h-7 text-amber-600" />,
      title: isHindi ? 'स्वीकृति लंबित है (Pending Approval)' : 'Approval Pending',
      desc: isHindi
        ? 'सुपर एडमिन द्वारा स्वीकृत होने के बाद ही पूरा रिटेलर ERP डैशबोर्ड खुलेगा।'
        : 'Your store onboarding has been received. Full Retailer ERP access unlocks automatically once approved by Super Admin.',
    };
  })();

  return (
    <div className="min-h-[75vh] flex items-center justify-center px-4 py-10">
      <Card className="max-w-2xl w-full p-6 sm:p-8 space-y-6 rounded-3xl border border-sky-100 shadow-xl bg-white">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-14 h-14 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center shrink-0">
              {statusMeta.icon}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={statusMeta.tone}>{approvalStatus.replace(/_/g, ' ').toUpperCase()}</Badge>
                {statusData?.retailerCode && <Badge tone="slate">{statusData.retailerCode}</Badge>}
              </div>
              <h1 className="text-xl sm:text-2xl font-black text-slate-900 mt-1">{statusMeta.title}</h1>
            </div>
          </div>
          <Store className="w-6 h-6 text-slate-300 shrink-0" />
        </div>

        {statusData?.name && (
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-1">
            <div className="font-bold text-slate-900">
              {isHindi ? 'दुकान:' : 'Store:'} {statusData.name}
            </div>
            {user?.mobile && (
              <div className="text-slate-600">
                {isHindi ? 'पंजीकृत मोबाइल:' : 'Registered Mobile:'} +91 {user.mobile}
              </div>
            )}
            {statusData.suspendedUntil && (
              <div className="text-rose-700 font-semibold">
                {isHindi ? 'निलंबन समाप्ति:' : 'Suspended Until:'} {new Date(statusData.suspendedUntil).toLocaleString()}
              </div>
            )}
          </div>
        )}

        <p className="text-sm text-slate-700 leading-relaxed">{statusMeta.desc}</p>

        {Array.isArray(statusData?.requestedDocuments) && statusData!.requestedDocuments!.length > 0 && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
            <div className="text-xs font-extrabold text-amber-900">
              {isHindi ? 'मांगे गए दस्तावेज़:' : 'Requested Documents:'}
            </div>
            <ul className="list-disc pl-5 text-xs text-amber-800 space-y-1">
              {statusData!.requestedDocuments!.map((doc) => (
                <li key={doc}>{doc}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex items-start gap-2.5 text-xs text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <span>
            {isHindi
              ? 'स्वीकृत होने के तुरंत बाद आप ग्राहक ऑर्डर, POS बिलिंग, B2B थोक खरीद और डिजिटल खाता चला सकेंगे।'
              : 'Once approved and activated by Super Admin, your unified B2C + B2B Retailer ERP and customer storefront go live automatically.'}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            {token && (
              <Button variant="outline" size="sm" loading={loading} onClick={() => void refreshLiveStatus()}>
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                {isHindi ? 'स्थिति जांचें' : 'Refresh Live Status'}
              </Button>
            )}
            {['additional_docs_required', 'rejected', 'draft'].includes(approvalStatus) && (
              <Link to="/register">
                <Button size="sm">
                  {isHindi ? 'आवेदन संपादित / पुनः सबमिट करें' : 'Edit & Resubmit Onboarding'}
                </Button>
              </Link>
            )}
          </div>

          <div className="flex items-center gap-2">
            {token ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  sessionStorage.removeItem('rashanhub_shop_pending');
                  logout();
                  navigate('/login');
                }}
              >
                {isHindi ? 'लॉगआउट' : 'Logout'}
              </Button>
            ) : (
              <Link to="/login">
                <Button variant="outline" size="sm">
                  {isHindi ? 'लॉगिन पर वापस जाएँ' : 'Back to Login'}
                </Button>
              </Link>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
