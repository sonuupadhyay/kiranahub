import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowLeft,
  Award,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  MapPin,
  Package,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Truck,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { translatePaymentMode, translateStatKey, translateStatus } from '../../i18n/helpers';

export const ENTITY_BACK_TAB: Record<string, { tab: string; label: string; labelHi: string }> = {
  customer: { tab: 'customers', label: 'Customer Management', labelHi: 'ग्राहक प्रबंधन' },
  business_buyer: { tab: 'business-buyers', label: 'Business Buyer Management', labelHi: 'बिज़नेस खरीदार प्रबंधन' },
  shop: { tab: 'shops', label: 'Retail Shopkeeper Management', labelHi: 'खुदरा दुकानदार प्रबंधन' },
  wholesaler: { tab: 'wholesalers', label: 'Wholesaler Management', labelHi: 'थोक विक्रेता प्रबंधन' },
  delivery: { tab: 'delivery-partners', label: 'Delivery Partner Management', labelHi: 'डिलीवरी पार्टनर प्रबंधन' },
  product: { tab: 'product-moderation', label: 'Product Moderation', labelHi: 'उत्पाद मॉडरेशन' },
  order: { tab: 'b2b-orders', label: 'Order Management', labelHi: 'ऑर्डर प्रबंधन' },
  purchase_order: { tab: 'purchase-orders', label: 'Purchase Orders', labelHi: 'क्रय आदेश' },
  rfq: { tab: 'rfqs', label: 'RFQ Management', labelHi: 'RFQ प्रबंधन' },
  payment: { tab: 'payments', label: 'Payment Management', labelHi: 'भुगतान प्रबंधन' },
  refund: { tab: 'refunds', label: 'Refund Management', labelHi: 'रिफंड प्रबंधन' },
  settlement: { tab: 'settlements', label: 'Settlement Management', labelHi: 'निपटान प्रबंधन' },
  shopkeeper_credit: { tab: 'shopkeeper-credit', label: 'Shopkeeper Credit Monitoring', labelHi: 'दुकानदार क्रेडिट निगरानी' },
  supplier_credit: { tab: 'supplier-credit', label: 'Supplier Credit Monitoring', labelHi: 'आपूर्तिकर्ता क्रेडिट निगरानी' },
  lender_app: { tab: 'lender-transactions', label: 'Lender Transactions', labelHi: 'ऋणदाता लेनदेन' },
  commission_log: { tab: 'commissions', label: 'Commission Management', labelHi: 'कमीशन प्रबंधन' },
};

const DOC_LABEL_MAP: Record<string, { en: string; hi: string }> = {
  panProof: { en: 'Business PAN Card / Proof', hi: 'व्यावसायिक पैन कार्ड / प्रमाण' },
  panCard: { en: 'PAN Card', hi: 'पैन कार्ड' },
  businessCertificate: { en: 'Business Registration Certificate', hi: 'व्यापार पंजीकरण प्रमाणपत्र' },
  gstCertificate: { en: 'GST Registration Certificate', hi: 'GST पंजीकरण प्रमाणपत्र' },
  companyPhoto: { en: 'Company / Warehouse Photo', hi: 'कंपनी / गोदाम फोटो' },
  shopPhoto: { en: 'Shop / Store Photograph', hi: 'दुकान / स्टोर फोटो' },
  fssaiCertificate: { en: 'FSSAI Food License Certificate', hi: 'FSSAI खाद्य लाइसेंस प्रमाणपत्र' },
  ownerPhoto: { en: 'Owner / Representative Photo', hi: 'मालिक / प्रतिनिधि फोटो' },
};

function valOrNA(v: unknown, isHindi = false): string {
  if (v === null || v === undefined || v === '') return isHindi ? 'लागू नहीं' : 'N/A';
  if (typeof v === 'boolean') return v ? (isHindi ? 'हाँ' : 'Yes') : (isHindi ? 'नहीं' : 'No');
  return String(v);
}

function getStatusBadgeClass(status?: string): string {
  const st = String(status || '').toLowerCase();
  if (['approved', 'active', 'delivered', 'verified', 'settled', 'processed', 'paid', 'disbursed', 'resolved'].includes(st)) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (['rejected', 'suspended', 'failed', 'cancelled', 'blocked', 'flagged'].includes(st)) {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  if (['additional_docs_required', 'dispatched', 'under_review', 'processing'].includes(st)) {
    return 'bg-blue-50 text-blue-700 border-blue-200';
  }
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

function InfoRow({ label, value, mono = false, isHindi = false }: { label: string; value: unknown; mono?: boolean; isHindi?: boolean }) {
  return (
    <div className="py-1.5 border-b border-slate-100 last:border-0 flex items-start justify-between gap-4 text-xs">
      <span className="text-slate-500 font-medium shrink-0">{label}</span>
      <span className={`text-slate-900 font-semibold text-right break-words ${mono ? 'font-mono' : ''}`}>
        {valOrNA(value, isHindi)}
      </span>
    </div>
  );
}

export function AdminRecordDetailPage({
  entityType,
  recordId,
  onNotify,
}: {
  entityType: string;
  recordId: string;
  onNotify: (msg: string) => void;
}) {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const fromTab = searchParams.get('from');
  const fromKpi = searchParams.get('fromKpi');

  const backMeta = ENTITY_BACK_TAB[entityType] || { tab: 'overview', label: 'Admin Dashboard', labelHi: 'एडमिन डैशबोर्ड' };
  const backLabel = fromKpi
    ? t(`admin:drilldown.titles.${fromKpi}`)
    : isHindi
    ? backMeta.labelHi
    : backMeta.label;
  const backPath = fromKpi
    ? `/admin/kpi/${encodeURIComponent(fromKpi)}`
    : `/admin?tab=${encodeURIComponent(fromTab || backMeta.tab)}`;

  const [activityTab, setActivityTab] = useState<string>('');
  const [revealSensitive, setRevealSensitive] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{ label: string; url: string; isPdf: boolean } | null>(null);
  const [actionModal, setActionModal] = useState<{
    mode: 'approve' | 'reject' | 'request_docs' | 'suspend' | 'reactivate';
  } | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [selectedDocs, setSelectedDocs] = useState<string[]>(['Business PAN Card / PAN Proof', 'FSSAI Certificate']);
  const [busy, setBusy] = useState(false);

  const detailQ = useQuery({
    queryKey: ['admin-record-detail', entityType, recordId, revealSensitive],
    queryFn: async () =>
      (await api.get(`/admin/records/${entityType}/${recordId}`, { params: { revealSensitive: revealSensitive ? 'true' : 'false' } })).data.data,
  });

  const payload = detailQ.data;
  const rec = (payload?.record || {}) as Record<string, unknown>;
  const rel = (payload?.related || {}) as Record<string, unknown>;
  const stats = (payload?.stats || {}) as Record<string, unknown>;

  // Normalize KYC / Media list safely for preview cards
  const normalizedDocs = useMemo(() => {
    const out: { label: string; url: string; isPdf: boolean; uploadedAt?: string }[] = [];
    const rawDocs = rec.documents;
    if (Array.isArray(rawDocs)) {
      for (const d of rawDocs) {
        const entry = d as { docType?: string; name?: string; previewUrl?: string; url?: string; mimeType?: string; uploadedAt?: string };
        const fileUrl = entry.previewUrl || entry.url;
        if (fileUrl) {
          const mappedDoc = DOC_LABEL_MAP[entry.docType || ''];
          out.push({
            label: mappedDoc ? (isHindi ? mappedDoc.hi : mappedDoc.en) : entry.docType || entry.name || (isHindi ? 'दस्तावेज़' : 'Document'),
            url: fileUrl,
            isPdf: entry.mimeType === 'application/pdf' || fileUrl.toLowerCase().includes('.pdf'),
            uploadedAt: entry.uploadedAt,
          });
        }
      }
    } else if (rawDocs && typeof rawDocs === 'object') {
      for (const [key, val] of Object.entries(rawDocs as Record<string, unknown>)) {
        const entry = val as { previewUrl?: string; url?: string; mimeType?: string; uploadedAt?: string } | null;
        const fileUrl = entry?.previewUrl || entry?.url;
        if (fileUrl) {
          const mappedDoc = DOC_LABEL_MAP[key];
          out.push({
            label: mappedDoc ? (isHindi ? mappedDoc.hi : mappedDoc.en) : key,
            url: fileUrl,
            isPdf: entry?.mimeType === 'application/pdf' || fileUrl.toLowerCase().includes('.pdf'),
            uploadedAt: entry?.uploadedAt,
          });
        }
      }
    }
    if (Array.isArray(rec.images)) {
      rec.images.forEach((imgUrl, idx) => {
        if (typeof imgUrl === 'string' && imgUrl) {
          out.push({ label: isHindi ? `उत्पाद चित्र ${idx + 1}` : `Product Image ${idx + 1}`, url: imgUrl, isPdf: false });
        }
      });
    }
    if (typeof rec.bannerImage === 'string' && rec.bannerImage) {
      out.push({ label: isHindi ? 'स्टोरफ्रंट बैनर' : 'Storefront Banner', url: rec.bannerImage, isPdf: false });
    }
    if (typeof rec.proofUrl === 'string' && rec.proofUrl) {
      out.push({ label: isHindi ? 'डिलीवरी प्रमाण' : 'Delivery Proof', url: rec.proofUrl, isPdf: false });
    }
    return out;
  }, [rec, isHindi]);

  // Resolve available Activity tabs dynamically
  const activityTabs = useMemo(() => {
    const list: { id: string; label: string; count: number }[] = [];
    if (Array.isArray(rel.orders)) list.push({ id: 'orders', label: t('admin:records.tabs.orders'), count: rel.orders.length });
    if (Array.isArray(rel.products)) list.push({ id: 'products', label: t('admin:records.tabs.products'), count: rel.products.length });
    if (Array.isArray(rel.warehouses)) list.push({ id: 'warehouses', label: t('admin:records.tabs.warehouses'), count: rel.warehouses.length });
    if (Array.isArray(rel.slabs)) list.push({ id: 'slabs', label: t('admin:records.tabs.slabs'), count: rel.slabs.length });
    if (Array.isArray(rel.purchaseOrders)) list.push({ id: 'purchaseOrders', label: t('admin:records.tabs.purchaseOrders'), count: rel.purchaseOrders.length });
    if (Array.isArray(rel.quotations)) list.push({ id: 'quotations', label: t('admin:records.tabs.quotations'), count: rel.quotations.length });
    if (Array.isArray(rel.payments)) list.push({ id: 'payments', label: t('admin:records.tabs.payments'), count: rel.payments.length });
    if (Array.isArray(rel.commissionLogs)) list.push({ id: 'commissionLogs', label: t('admin:records.tabs.commissionLogs'), count: rel.commissionLogs.length });
    if (Array.isArray(rel.deliveries)) list.push({ id: 'deliveries', label: t('admin:records.tabs.deliveries'), count: rel.deliveries.length });
    if (Array.isArray(rel.transactions)) list.push({ id: 'transactions', label: t('admin:records.tabs.transactions'), count: rel.transactions.length });
    if (Array.isArray(rel.ledgerEntries)) list.push({ id: 'ledgerEntries', label: t('admin:records.tabs.ledgerEntries'), count: rel.ledgerEntries.length });
    if (Array.isArray(rel.settlements)) list.push({ id: 'settlements', label: t('admin:records.tabs.settlements'), count: rel.settlements.length });
    if (Array.isArray(rel.shopCredit)) list.push({ id: 'shopCredit', label: t('admin:records.tabs.shopCredit'), count: rel.shopCredit.length });
    if (Array.isArray(rel.supplierCredit)) list.push({ id: 'supplierCredit', label: t('admin:records.tabs.supplierCredit'), count: rel.supplierCredit.length });
    if (Array.isArray(rel.lenderApps)) list.push({ id: 'lenderApps', label: t('admin:records.tabs.lenderApps'), count: rel.lenderApps.length });
    if (Array.isArray(rel.addresses)) list.push({ id: 'addresses', label: t('admin:records.tabs.addresses'), count: rel.addresses.length });
    if (Array.isArray(rel.refunds)) list.push({ id: 'refunds', label: t('admin:records.tabs.refunds'), count: rel.refunds.length });
    if (Array.isArray(rel.returns)) list.push({ id: 'returns', label: isHindi ? 'रिटर्न व दावे' : 'Returns & Claims', count: rel.returns.length });
    if (Array.isArray(rel.complaints)) list.push({ id: 'complaints', label: t('admin:records.tabs.complaints'), count: rel.complaints.length });
    if (Array.isArray(rel.reviews)) list.push({ id: 'reviews', label: t('admin:records.tabs.reviews'), count: rel.reviews.length });
    if (Array.isArray(rec.repaymentSchedule)) list.push({ id: 'repaymentSchedule', label: t('admin:records.tabs.repaymentSchedule'), count: rec.repaymentSchedule.length });
    if (Array.isArray(rel.auditLogs)) list.push({ id: 'auditLogs', label: t('admin:records.tabs.auditLogs'), count: rel.auditLogs.length });
    return list;
  }, [rel, rec.repaymentSchedule, t, isHindi]);

  const currentActivityTab = activityTab || activityTabs[0]?.id || 'auditLogs';

  const refreshDetail = () => {
    qc.invalidateQueries({ queryKey: ['admin-record-detail', entityType, recordId] });
    qc.invalidateQueries({ queryKey: ['admin-wholesalers-list'] });
    qc.invalidateQueries({ queryKey: ['admin-business-buyers'] });
    qc.invalidateQueries({ queryKey: ['admin-entity'] });
    qc.invalidateQueries({ queryKey: ['admin-users'] });
    qc.invalidateQueries({ queryKey: ['admin-orders'] });
  };

  const handleActionConfirm = async () => {
    if (!actionModal) return;
    setBusy(true);
    try {
      const { mode } = actionModal;
      if (entityType === 'wholesaler') {
        if (mode === 'approve') {
          await api.patch(`/admin/wholesalers/${recordId}/approve`, { notes: actionNote || 'Approved by Admin', panVerified: true });
        } else if (mode === 'reject') {
          await api.patch(`/admin/wholesalers/${recordId}/reject`, { reason: actionNote });
        } else if (mode === 'request_docs') {
          await api.patch(`/admin/wholesalers/${recordId}/request-documents`, {
            requestedDocuments: selectedDocs,
            notes: actionNote,
          });
        } else if (mode === 'suspend') {
          await api.patch(`/admin/wholesalers/${recordId}/suspend`, { reason: actionNote });
        } else if (mode === 'reactivate') {
          await api.patch(`/admin/wholesalers/${recordId}/reactivate`, { notes: actionNote || 'Reactivated' });
        }
      } else if (entityType === 'business_buyer') {
        if (mode === 'approve') {
          await api.patch(`/admin/business-buyers/${recordId}/approve`, { notes: actionNote || 'Approved by Admin', panVerified: true });
        } else if (mode === 'reject') {
          await api.patch(`/admin/business-buyers/${recordId}/reject`, { reason: actionNote });
        } else if (mode === 'request_docs') {
          await api.patch(`/admin/business-buyers/${recordId}/request-documents`, {
            requestedDocuments: selectedDocs,
            notes: actionNote,
          });
        } else if (mode === 'suspend') {
          await api.patch(`/admin/business-buyers/${recordId}/suspend`, { reason: actionNote });
        } else if (mode === 'reactivate') {
          await api.patch(`/admin/business-buyers/${recordId}/reactivate`, { notes: actionNote || 'Reactivated' });
        }
      } else if (entityType === 'shop' || entityType === 'delivery') {
        const mappedStatus =
          mode === 'approve' || mode === 'reactivate'
            ? 'approved'
            : mode === 'request_docs'
            ? 'additional_docs_required'
            : mode;
        await api.patch(`/admin/verifications/${entityType}/${recordId}`, {
          status: mappedStatus,
          notes: actionNote,
        });
      }
      onNotify(isHindi ? `कार्रवाई "${translateStatus(mode, t)}" सफलतापूर्वक लागू की गई` : `Action "${mode}" applied successfully`);
      setActionModal(null);
      setActionNote('');
      refreshDetail();
    } catch (err) {
      onNotify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  if (detailQ.isLoading) {
    return (
      <div className="max-w-6xl mx-auto space-y-5 p-2">
        <button
          type="button"
          onClick={() => navigate(backPath)}
          className="inline-flex items-center gap-2 text-xs font-bold text-slate-500 hover:text-blue-700"
        >
          <ArrowLeft className="w-4 h-4" /> {t('admin:records.backToList', { module: backLabel })}
        </button>
        <Card className="p-8 space-y-4 animate-pulse">
          <div className="h-24 rounded-2xl bg-slate-100" />
          <div className="grid md:grid-cols-2 gap-6">
            <div className="h-48 rounded-2xl bg-slate-100" />
            <div className="h-48 rounded-2xl bg-slate-100" />
          </div>
        </Card>
      </div>
    );
  }

  if (detailQ.isError || !payload?.record) {
    return (
      <div className="max-w-4xl mx-auto p-6">
        <Card className="p-8 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto" />
          <h2 className="text-lg font-extrabold text-slate-900">
            {isHindi ? 'रिकॉर्ड विवरण लोड करने में असमर्थ' : 'Unable to Load Record Details'}
          </h2>
          <p className="text-xs text-slate-600">{detailQ.error ? getApiError(detailQ.error) : (isHindi ? 'रिकॉर्ड नहीं मिला।' : 'Record not found.')}</p>
          <div className="flex justify-center gap-2">
            <Button variant="secondary" onClick={() => navigate(backPath)}>
              <ArrowLeft className="w-4 h-4 mr-1" /> {t('admin:records.backToList', { module: backLabel })}
            </Button>
            <Button onClick={() => detailQ.refetch()}>
              <RefreshCw className="w-4 h-4 mr-1" /> {isHindi ? 'पुनः प्रयास करें' : 'Retry'}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  // Extract normalized display metadata
  const ownerPopulated = (rec.ownerId || rec.userId || rec.buyerId || rec.applicantId || rec.payerId) as
    | { _id?: string; fullName?: string; mobile?: string; email?: string; status?: string; lastLoginAt?: string }
    | undefined;
  const ownerDetails = (rec.ownerDetails || {}) as Record<string, string>;

  const primaryTitle = String(
    rec.companyName ||
      rec.businessName ||
      rec.name ||
      rec.fullName ||
      rec.orderNumber ||
      rec.poNumber ||
      rec.rfqNumber ||
      rec.paymentRef ||
      rec.refundRef ||
      rec.settlementRef ||
      rec.applicationNumber ||
      (ownerPopulated?.fullName ? `${ownerPopulated.fullName}` : '') ||
      recordId
  );

  const uniqueCode = String(
    rec.wholesalerCode ||
      rec.businessBuyerCode ||
      rec.orderNumber ||
      rec.poNumber ||
      rec.rfqNumber ||
      rec.paymentRef ||
      rec.refundRef ||
      rec.settlementRef ||
      rec.applicationNumber ||
      rec.sku ||
      rec._id
  );

  const primaryStatus = String(
    rec.approvalStatus ||
      rec.verificationStatus ||
      rec.moderationStatus ||
      rec.status ||
      'active'
  );

  const secondarySubtitle = String(
    rec.businessType ||
      rec.category ||
      rec.registrationType ||
      (rec.orderType ? `${String(rec.orderType).toUpperCase()} Order` : '') ||
      rec.vehicleType ||
      rec.brand ||
      (Array.isArray(rec.roles) ? rec.roles.join(', ') : '') ||
      entityType.replace('_', ' ').toUpperCase()
  );

  const heroImageUrl = normalizedDocs.find((d) => !d.isPdf)?.url || '';
  const serviceablePincodes = (
    (rec.serviceablePincodes as string[] | undefined) ||
    (rec.servicePincodes as string[] | undefined) ||
    []
  );
  const categoriesList = (rec.wholesaleCategories as string[] | undefined) || [];
  const deliveryAddress = (rec.deliveryAddress || {}) as Record<string, string>;

  const isVerificationEntity = ['wholesaler', 'business_buyer', 'shop', 'delivery'].includes(entityType);

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-10">
      {/* Top Bar: Back + Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate(backPath)}
          className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 hover:text-blue-700 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> {t('admin:records.backToList', { module: backLabel })}
        </button>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-slate-400">{t('admin:records.recordId')}: {String(rec._id)}</span>
          <Button size="sm" variant="secondary" onClick={refreshDetail}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> {t('common:actions.refresh')}
          </Button>
        </div>
      </div>

      {/* Homeservixo-Inspired Identity & Action Header Card */}
      <Card className="p-6 border border-slate-200 shadow-sm">
        <div className="flex flex-wrap md:flex-nowrap items-center gap-6">
          <div className="w-24 h-24 rounded-2xl overflow-hidden border-2 border-blue-200 bg-sky-50 flex items-center justify-center shrink-0 shadow-xs">
            {heroImageUrl ? (
              <img src={heroImageUrl} alt={primaryTitle} className="w-full h-full object-cover" />
            ) : entityType === 'product' ? (
              <Package className="w-10 h-10 text-blue-600" />
            ) : entityType === 'order' || entityType === 'purchase_order' ? (
              <ShoppingBag className="w-10 h-10 text-blue-600" />
            ) : entityType === 'delivery' ? (
              <Truck className="w-10 h-10 text-blue-600" />
            ) : entityType === 'customer' ? (
              <User className="w-10 h-10 text-blue-600" />
            ) : (
              <Building2 className="w-10 h-10 text-blue-600" />
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-black text-slate-900 truncate">{primaryTitle}</h1>
              {primaryStatus === 'approved' && <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />}
              <span className="font-mono text-xs px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-100 font-bold">
                {uniqueCode}
              </span>
            </div>

            <p className="text-sm text-slate-600 mt-1 flex flex-wrap items-center gap-2">
              <Briefcase className="w-4 h-4 text-slate-400" />
              <span className="capitalize">{secondarySubtitle}</span>
              {Boolean(rec.registrationType) && (
                <span className="text-xs text-slate-400">• {String(rec.registrationType)}</span>
              )}
            </p>

            <div className="flex flex-wrap items-center gap-2 mt-3">
              <span className={`px-3 py-1 rounded-full text-xs font-bold border uppercase ${getStatusBadgeClass(primaryStatus)}`}>
                {t('common:labels.status')}: {translateStatus(primaryStatus, t)}
              </span>
              {Boolean(rec.panStatus) && (
                <span className={`px-3 py-1 rounded-full text-xs font-bold border uppercase ${getStatusBadgeClass(String(rec.panStatus))}`}>
                  {isHindi ? 'पैन KYC' : 'PAN KYC'}: {translateStatus(String(rec.panStatus), t)}
                </span>
              )}
              {Boolean(rec.paymentStatus) && (
                <span className={`px-3 py-1 rounded-full text-xs font-bold border uppercase ${getStatusBadgeClass(String(rec.paymentStatus))}`}>
                  {isHindi ? 'भुगतान' : 'Payment'}: {translateStatus(String(rec.paymentStatus), t)}
                </span>
              )}
              {Boolean(rec.createdAt) && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200">
                  <Calendar className="w-3 h-3" /> {t('admin:records.createdAt')} {formatDateIST(String(rec.createdAt))}
                </span>
              )}
              {Boolean(rec.updatedAt) && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200">
                  <Clock className="w-3 h-3" /> {t('admin:records.updatedAt')} {formatDateIST(String(rec.updatedAt))}
                </span>
              )}
            </div>
          </div>

          {/* Contextual Admin Actions Panel */}
          <div className="flex flex-wrap gap-2 shrink-0">
            {isVerificationEntity && (
              <>
                {primaryStatus === 'pending' && (entityType === 'wholesaler' || entityType === 'business_buyer') && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        await api.patch(`/admin/${entityType === 'wholesaler' ? 'wholesalers' : 'business-buyers'}/${recordId}/review`, {
                          notes: 'Inspection opened from Enterprise Detail Page',
                        });
                        onNotify(isHindi ? 'समीक्षाधीन चिह्नित किया गया' : 'Marked Under Review');
                        refreshDetail();
                      } catch (err) {
                        onNotify(getApiError(err));
                      }
                    }}
                  >
                    <Clock className="w-4 h-4 mr-1" /> {isHindi ? 'समीक्षा में चिह्नित करें' : 'Mark Review'}
                  </Button>
                )}
                {primaryStatus !== 'approved' && primaryStatus !== 'suspended' && (
                  <>
                    <Button size="sm" onClick={() => setActionModal({ mode: 'approve' })}>
                      <CheckCircle2 className="w-4 h-4 mr-1" /> {t('admin:records.approveBtn')}
                    </Button>
                    {(entityType === 'wholesaler' || entityType === 'business_buyer') && (
                      <Button size="sm" variant="secondary" onClick={() => setActionModal({ mode: 'request_docs' })}>
                        <FileCheck2 className="w-4 h-4 mr-1" /> {t('admin:records.requestDocsBtn')}
                      </Button>
                    )}
                    <Button size="sm" variant="danger" onClick={() => setActionModal({ mode: 'reject' })}>
                      <XCircle className="w-4 h-4 mr-1" /> {t('admin:records.rejectBtn')}
                    </Button>
                  </>
                )}
                {primaryStatus === 'approved' && (
                  <Button size="sm" variant="danger" onClick={() => setActionModal({ mode: 'suspend' })}>
                    <PauseCircle className="w-4 h-4 mr-1" /> {t('admin:records.suspendBtn')}
                  </Button>
                )}
                {primaryStatus === 'suspended' && (entityType === 'wholesaler' || entityType === 'business_buyer') && (
                  <Button size="sm" onClick={() => setActionModal({ mode: 'reactivate' })}>
                    <PlayCircle className="w-4 h-4 mr-1" /> {isHindi ? 'पुनः सक्रिय करें' : 'Reactivate'}
                  </Button>
                )}
              </>
            )}

            {entityType === 'customer' && (
              <Button
                size="sm"
                variant={primaryStatus === 'active' ? 'danger' : 'primary'}
                onClick={async () => {
                  try {
                    await api.patch(`/admin/users/${recordId}/status`, {
                      status: primaryStatus === 'active' ? 'suspended' : 'active',
                    });
                    onNotify(isHindi ? 'खाता स्थिति अपडेट की गई' : 'Account status updated');
                    refreshDetail();
                  } catch (err) {
                    onNotify(getApiError(err));
                  }
                }}
              >
                {primaryStatus === 'active'
                  ? (isHindi ? 'उपयोगकर्ता निलंबित करें' : 'Suspend User')
                  : (isHindi ? 'उपयोगकर्ता सक्रिय करें' : 'Activate User')}
              </Button>
            )}

            {entityType === 'product' && (
              <>
                <Button
                  size="sm"
                  onClick={async () => {
                    await api.patch(`/admin/products/${recordId}/moderate`, { moderationStatus: 'approved', isActive: true });
                    onNotify(isHindi ? 'उत्पाद स्वीकृत किया गया' : 'Product approved');
                    refreshDetail();
                  }}
                >
                  {isHindi ? 'उत्पाद स्वीकृत करें' : 'Approve Product'}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    await api.patch(`/admin/products/${recordId}/moderate`, { moderationStatus: 'flagged', isActive: false });
                    onNotify(isHindi ? 'उत्पाद फ़्लैग किया गया और छिपाया गया' : 'Product flagged & hidden');
                    refreshDetail();
                  }}
                >
                  {isHindi ? 'उत्पाद फ़्लैग करें' : 'Flag Product'}
                </Button>
              </>
            )}

            {entityType === 'settlement' && primaryStatus === 'pending' && (
              <Button
                size="sm"
                onClick={async () => {
                  await api.patch(`/admin/settlements/${recordId}/settle`, { utrNumber: `UTR${Date.now().toString().slice(-8)}` });
                  onNotify(isHindi ? 'निपटान भुगतान चिह्नित किया गया' : 'Settlement marked paid');
                  refreshDetail();
                }}
              >
                {isHindi ? 'निपटान पूर्ण चिह्नित करें' : 'Mark Settled'}
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Alert Banner for Rejections / Suspensions / Requested Docs */}
      {(Boolean(rec.rejectionReason) || Boolean(rec.suspensionReason) || Boolean(rec.verificationNotes) || (Array.isArray(rec.requestedDocuments) && rec.requestedDocuments.length > 0)) && (
        <Card className="p-4 bg-amber-50/90 border border-amber-200 text-xs space-y-1">
          {Boolean(rec.verificationNotes) && <div><strong>{isHindi ? 'एडमिन सत्यापन टिप्पणियाँ:' : 'Admin Verification Notes:'}</strong> {String(rec.verificationNotes)}</div>}
          {Boolean(rec.rejectionReason) && <div className="text-rose-700"><strong>{isHindi ? 'अस्वीकृति कारण:' : 'Rejection Reason:'}</strong> {String(rec.rejectionReason)}</div>}
          {Boolean(rec.suspensionReason) && <div className="text-slate-900"><strong>{isHindi ? 'निलंबन कारण:' : 'Suspension Reason:'}</strong> {String(rec.suspensionReason)}</div>}
          {Array.isArray(rec.requestedDocuments) && rec.requestedDocuments.length > 0 && (
            <div><strong>{isHindi ? 'माँगे गए दस्तावेज़:' : 'Requested Documents:'}</strong> {(rec.requestedDocuments as string[]).join(', ')}</div>
          )}
        </Card>
      )}

      {/* Main 2-Column Structured Card Grid (Homeservixo Pattern) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* LEFT COLUMN */}
        <div className="space-y-6">
          {/* Card 1: Personal / Contact / Location */}
          <Card className="p-5 space-y-3">
            <h3 className="font-extrabold text-xs uppercase tracking-wider text-slate-700 border-b border-slate-100 pb-2 flex items-center gap-1.5">
              <User className="w-4 h-4 text-blue-600" /> {t('admin:records.sections.personal')} &amp; {t('admin:records.sections.address')}
            </h3>
            <div>
              <InfoRow isHindi={isHindi} label={isHindi ? 'मालिक / संपर्क नाम' : 'Owner / Contact Name'} value={ownerDetails.fullName || rec.ownerName || ownerPopulated?.fullName || rec.fullName || deliveryAddress.recipientName} />
              <InfoRow isHindi={isHindi} label={isHindi ? 'पद / संबंध' : 'Designation / Relationship'} value={ownerDetails.designation} />
              <InfoRow isHindi={isHindi} label={isHindi ? 'प्राथमिक मोबाइल' : 'Primary Mobile'} value={rec.mobile || ownerDetails.mobile || ownerPopulated?.mobile || deliveryAddress.mobile} mono />
              <InfoRow isHindi={isHindi} label={isHindi ? 'मालिक मोबाइल' : 'Owner Mobile'} value={rec.ownerMobile || ownerDetails.mobile} mono />
              <InfoRow isHindi={isHindi} label={isHindi ? 'ईमेल पता' : 'Email Address'} value={rec.email || rec.businessEmail || ownerDetails.email || ownerPopulated?.email} />
              <InfoRow
                isHindi={isHindi}
                label={isHindi ? 'पंजीकृत / डिलीवरी पता' : 'Registered / Delivery Address'}
                value={
                  rec.address || rec.businessAddress || deliveryAddress.line1 || ownerDetails.address
                    ? [
                        rec.address || rec.businessAddress || deliveryAddress.line1 || ownerDetails.address,
                        rec.city || deliveryAddress.city || ownerDetails.city,
                        rec.district || ownerDetails.district,
                        rec.state || deliveryAddress.state || ownerDetails.state,
                        rec.pincode || rec.businessPincode || deliveryAddress.pincode || ownerDetails.pincode,
                      ]
                        .filter(Boolean)
                        .join(', ')
                    : undefined
                }
              />
              {Boolean(rec.warehouseAddress) && <InfoRow isHindi={isHindi} label={isHindi ? 'डिस्पैच गोदाम' : 'Dispatch Warehouse'} value={rec.warehouseAddress} />}
              {Boolean(rec.country) && <InfoRow isHindi={isHindi} label={isHindi ? 'देश' : 'Country'} value={rec.country} />}
              {ownerPopulated?.lastLoginAt && (
                <InfoRow isHindi={isHindi} label={isHindi ? 'अंतिम लॉगिन' : 'Last Login'} value={formatDateIST(ownerPopulated.lastLoginAt)} />
              )}
            </div>
          </Card>

          {/* Card 2: Business, Regulatory & Service Areas */}
          <Card className="p-5 space-y-4">
            <h3 className="font-extrabold text-xs uppercase tracking-wider text-slate-700 border-b border-slate-100 pb-2 flex items-center gap-1.5">
              <Award className="w-4 h-4 text-blue-600" /> {t('admin:records.sections.business')}
            </h3>
            <div>
              {entityType === 'product' ? (
                <>
                  <InfoRow isHindi={isHindi} label={isHindi ? 'SKU कोड' : 'SKU Code'} value={rec.sku} mono />
                  <InfoRow isHindi={isHindi} label={isHindi ? 'ब्रांड' : 'Brand'} value={rec.brand} />
                  <InfoRow isHindi={isHindi} label={isHindi ? 'पैक आकार / इकाई' : 'Pack Size / Unit'} value={`${valOrNA(rec.packSize, isHindi)} (${valOrNA(rec.unit, isHindi)})`} />
                  <InfoRow isHindi={isHindi} label={isHindi ? 'MOQ / अधिकतम मात्रा' : 'MOQ / Max Qty'} value={`${valOrNA(rec.moq, isHindi)} / ${valOrNA(rec.maxOrderQty, isHindi)}`} />
                  <InfoRow isHindi={isHindi} label={isHindi ? 'विक्रेता' : 'Seller'} value={(rel.seller as { companyName?: string; name?: string })?.companyName || (rel.seller as { name?: string })?.name} />
                </>
              ) : entityType === 'delivery' ? (
                <>
                  <InfoRow isHindi={isHindi} label={isHindi ? 'वाहन प्रकार' : 'Vehicle Type'} value={rec.vehicleType} />
                  <InfoRow isHindi={isHindi} label={isHindi ? 'वाहन नंबर' : 'Vehicle Number'} value={rec.vehicleNumber} mono />
                  <InfoRow isHindi={isHindi} label={isHindi ? 'ड्राइविंग लाइसेंस #' : 'Driving License #'} value={rec.licenseNumber} mono />
                  <InfoRow isHindi={isHindi} label={isHindi ? 'उपलब्धता' : 'Availability'} value={rec.isAvailable ? (isHindi ? 'ऑनलाइन व उपलब्ध' : 'Online & Available') : (isHindi ? 'ऑफ़लाइन' : 'Offline')} />
                </>
              ) : (
                <>
                  <InfoRow isHindi={isHindi} label={isHindi ? 'व्यापार प्रकार' : 'Business Type'} value={rec.businessType || rec.category} />
                  <InfoRow isHindi={isHindi} label={isHindi ? 'पंजीकरण इकाई प्रकार' : 'Registration Entity Type'} value={rec.registrationType} />
                  <InfoRow isHindi={isHindi} label={isHindi ? 'पैन नंबर' : 'PAN Number'} value={rec.panNumber || ownerDetails.panNumber} mono />
                  <InfoRow isHindi={isHindi} label="GSTIN" value={rec.gstin} mono />
                  <InfoRow isHindi={isHindi} label={isHindi ? 'FSSAI लाइसेंस #' : 'FSSAI License #'} value={rec.fssaiNumber} mono />
                  <InfoRow
                    isHindi={isHindi}
                    label={isHindi ? 'FSSAI समाप्ति तिथि' : 'FSSAI Expiry Date'}
                    value={rec.fssaiExpiryDate ? formatDateIST(String(rec.fssaiExpiryDate)) : undefined}
                  />
                  <InfoRow isHindi={isHindi} label={isHindi ? 'संचालन वर्ष' : 'Operating Since'} value={rec.operatingSince} />
                  <InfoRow isHindi={isHindi} label={isHindi ? 'डिस्पैच SLA' : 'Dispatch SLA'} value={rec.dispatchTimeHours ? `${rec.dispatchTimeHours} ${isHindi ? 'घंटे' : 'hours'}` : undefined} />
                </>
              )}
              {Boolean(rec.description) && (
                <div className="pt-2 text-xs text-slate-600">
                  <span className="font-bold text-slate-700 block mb-0.5">{isHindi ? 'टिप्पणियाँ / विवरण:' : 'Notes / Description:'}</span>
                  {String(rec.description)}
                </div>
              )}
            </div>

            {serviceablePincodes.length > 0 && (
              <div className="pt-2 border-t border-slate-100">
                <div className="text-xs font-bold text-slate-700 mb-2 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-blue-600" /> {isHindi ? 'सेवा योग्य पिनकोड' : 'Serviceable Pincodes'} ({serviceablePincodes.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {serviceablePincodes.map((pin) => (
                    <span
                      key={pin}
                      className="px-2.5 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-xs font-mono font-bold text-blue-800"
                    >
                      {pin}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {categoriesList.length > 0 && (
              <div className="pt-2 border-t border-slate-100">
                <div className="text-xs font-bold text-slate-700 mb-2">{isHindi ? 'आपूर्ति श्रेणियाँ' : 'Supplied Categories'}</div>
                <div className="flex flex-wrap gap-1.5">
                  {categoriesList.map((c) => (
                    <span key={c} className="px-2.5 py-0.5 rounded-full bg-slate-100 text-[11px] font-semibold text-slate-700">
                      {c}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </div>

        {/* RIGHT COLUMN */}
        <div className="space-y-6">
          {/* Card 3: Financial / Bank / Pricing Breakdown */}
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="font-extrabold text-xs uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <CreditCard className="w-4 h-4 text-blue-600" /> {t('admin:records.sections.financial')}
              </h3>
              {(Boolean(rec.utrNumber) || Boolean(rec.gatewayPaymentId) || Boolean(rec.panNumber) || Boolean(rec.bankDetails)) && (
                <button
                  type="button"
                  onClick={() => setRevealSensitive((v) => !v)}
                  className="text-[11px] font-bold text-blue-600 inline-flex items-center gap-1"
                >
                  {revealSensitive ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {revealSensitive ? t('admin:records.maskSensitive') : t('admin:records.revealSensitive')}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              {Object.entries(stats).map(([key, value]) => {
                const isMoney = key.toLowerCase().includes('paise');
                const label = translateStatKey(key, isHindi);
                return (
                  <div key={key} className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                    <div className="text-[10px] font-bold uppercase text-slate-500">{label}</div>
                    <div className="text-base font-black text-slate-900 mt-0.5">
                      {isMoney ? formatINR(Number(value || 0)) : valOrNA(value, isHindi)}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-1">
              {rec.subtotalPaise !== undefined && <InfoRow isHindi={isHindi} label={isHindi ? 'उपयोग (Subtotal)' : 'Subtotal'} value={formatINR(Number(rec.subtotalPaise))} />}
              {rec.discountPaise !== undefined && <InfoRow isHindi={isHindi} label={isHindi ? 'छूट' : 'Discount'} value={formatINR(Number(rec.discountPaise))} />}
              {rec.taxPaise !== undefined && <InfoRow isHindi={isHindi} label={isHindi ? 'कर / GST' : 'Tax / GST'} value={formatINR(Number(rec.taxPaise))} />}
              {rec.deliveryFeePaise !== undefined && <InfoRow isHindi={isHindi} label={isHindi ? 'डिलीवरी शुल्क' : 'Delivery Charge'} value={formatINR(Number(rec.deliveryFeePaise))} />}
              {rec.platformFeePaise !== undefined && <InfoRow isHindi={isHindi} label={isHindi ? 'प्लेटफ़ॉर्म कमीशन / शुल्क' : 'Platform Commission / Fee'} value={formatINR(Number(rec.platformFeePaise))} />}
              {rec.sellerPayablePaise !== undefined && <InfoRow isHindi={isHindi} label={isHindi ? 'शुद्ध विक्रेता देय' : 'Net Seller Payable'} value={formatINR(Number(rec.sellerPayablePaise))} />}
              {rec.mrpPaise !== undefined && <InfoRow isHindi={isHindi} label={isHindi ? 'अधिकतम खुदरा मूल्य (MRP)' : 'MRP'} value={formatINR(Number(rec.mrpPaise))} />}
              {rec.sellingPricePaise !== undefined && <InfoRow isHindi={isHindi} label={isHindi ? 'बिक्री / थोक दर' : 'Selling / Wholesale Rate'} value={formatINR(Number(rec.wholesalePricePaise ?? rec.sellingPricePaise))} />}
              {rec.minOrderPaise !== undefined && <InfoRow isHindi={isHindi} label={isHindi ? 'न्यूनतम ऑर्डर मूल्य' : 'Minimum Order Value'} value={formatINR(Number(rec.minOrderPaise))} />}
              {Boolean(rec.paymentMode) && <InfoRow isHindi={isHindi} label={isHindi ? 'भुगतान विधि' : 'Payment Method'} value={translatePaymentMode(String(rec.paymentMode), t)} />}
              {Boolean(rec.utrNumber) && (
                <InfoRow
                  isHindi={isHindi}
                  label={isHindi ? 'UTR / निपटान संदर्भ' : 'UTR / Settlement Ref'}
                  value={revealSensitive ? rec.utrNumber : `••••${String(rec.utrNumber).slice(-4)}`}
                  mono
                />
              )}
              {Boolean(rec.gatewayPaymentId) && (
                <InfoRow
                  isHindi={isHindi}
                  label={isHindi ? 'गेटवे संदर्भ' : 'Gateway Reference'}
                  value={revealSensitive ? rec.gatewayPaymentId : `••••${String(rec.gatewayPaymentId).slice(-4)}`}
                  mono
                />
              )}
              {Boolean(rec.kfsDocument && typeof rec.kfsDocument === 'object') && (
                <>
                  <InfoRow
                    isHindi={isHindi}
                    label={isHindi ? 'KFS मूलधन / कुल देय' : 'KFS Principal / Total Repayable'}
                    value={`${formatINR(Number((rec.kfsDocument as { principalPaise?: number }).principalPaise || 0))} → ${formatINR(Number((rec.kfsDocument as { totalRepayablePaise?: number }).totalRepayablePaise || 0))}`}
                  />
                  <InfoRow
                    isHindi={isHindi}
                    label="KFS APR"
                    value={`${(Number((rec.kfsDocument as { aprBps?: number }).aprBps || 0) / 100).toFixed(2)}%`}
                  />
                </>
              )}
            </div>
          </Card>

          {/* Card 4: KYC, Documents & Visual Previews */}
          <Card className="p-5 space-y-4">
            <h3 className="font-extrabold text-xs uppercase tracking-wider text-slate-700 border-b border-slate-100 pb-2 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-blue-600" /> {t('admin:records.sections.kyc')} ({normalizedDocs.length})
            </h3>
            {normalizedDocs.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-400">
                {isHindi ? 'इस रिकॉर्ड से कोई KYC दस्तावेज़ या फ़ोटो संलग्न नहीं है।' : 'No uploaded KYC documents or photos attached to this record.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {normalizedDocs.map((doc, idx) => (
                  <button
                    key={`${doc.label}-${idx}`}
                    type="button"
                    onClick={() => setPreviewDoc(doc)}
                    className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 hover:bg-blue-50/40 hover:border-blue-300 text-left space-y-2 transition"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold text-slate-800 truncate">{doc.label}</span>
                      <Badge tone="blue">{t('common:actions.view')}</Badge>
                    </div>
                    {doc.isPdf ? (
                      <div className="h-24 rounded-lg bg-white border border-slate-200 flex flex-col items-center justify-center text-blue-700 text-xs font-bold">
                        <FileText className="w-6 h-6 mb-1" />
                        <span>{isHindi ? 'PDF दस्तावेज़' : 'PDF Document'}</span>
                      </div>
                    ) : (
                      <img src={doc.url} alt={doc.label} className="w-full h-24 rounded-lg object-cover border border-slate-200 bg-white" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Bottom Full-Width Related Activity & Items Card (Homeservixo Pattern) */}
      <Card className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h3 className="font-extrabold text-sm uppercase tracking-wider text-slate-800 flex items-center gap-2">
            <Activity className="w-4 h-4 text-blue-600" /> {t('admin:records.sections.related')}
          </h3>
        </div>

        {/* Order Line Items Table (when inspecting an Order or Purchase Order) */}
        {Array.isArray(rec.items) && rec.items.length > 0 && (
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase text-slate-500">{t('admin:records.sections.items')} ({rec.items.length})</h4>
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="p-2.5 text-left">{isHindi ? 'वस्तु' : 'Item'}</th>
                    <th className="p-2.5 text-left">{isHindi ? 'मात्रा' : 'Qty'}</th>
                    <th className="p-2.5 text-left">{isHindi ? 'इकाई दर' : 'Unit Rate'}</th>
                    <th className="p-2.5 text-right">{isHindi ? 'पंक्ति कुल' : 'Line Total'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(rec.items as { productId?: string; name?: string; productName?: string; quantity?: number; unit?: string; unitPricePaise?: number; lineTotalPaise?: number }[]).map((it, idx) => (
                    <tr key={idx}>
                      <td className="p-2.5 font-bold text-slate-900">{it.name || it.productName || 'Item'}</td>
                      <td className="p-2.5">{it.quantity} {it.unit || ''}</td>
                      <td className="p-2.5">{formatINR(it.unitPricePaise || 0)}</td>
                      <td className="p-2.5 text-right font-bold">{formatINR(it.lineTotalPaise || 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Interconnected Quick Links Bar */}
        {(Boolean(rel.seller) || Boolean(rel.buyer) || Boolean(rel.payment) || Boolean(rel.purchaseOrder) || Boolean(rec.orderId) || Boolean(rec.buyerId) || Boolean(rec.customerId) || Boolean(rec.wholesalerId) || Boolean(rec.shopId)) && (
          <div className="flex flex-wrap gap-2">
            {Boolean((rec.buyerId as { _id?: string; fullName?: string } | undefined)?._id || (rel.buyer as { _id?: string } | undefined)?._id) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  navigate(
                    `/admin/records/customer/${String((rec.buyerId as { _id?: string })?._id || (rel.buyer as { _id?: string })?._id)}${fromKpi ? `?fromKpi=${encodeURIComponent(fromKpi)}` : ''}`
                  )
                }
              >
                {isHindi ? 'ग्राहक / खरीदार प्रोफ़ाइल →' : 'Buyer Profile →'}
              </Button>
            )}
            {Boolean((rec.customerId as { _id?: string } | undefined)?._id) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate(`/admin/records/customer/${String((rec.customerId as { _id?: string })._id)}`)}
              >
                {isHindi ? 'ग्राहक प्रोफ़ाइल →' : 'Customer Profile →'}
              </Button>
            )}
            {Boolean((rel.seller as { _id?: string } | undefined)?._id) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const s = rel.seller as { _id?: string; companyName?: string };
                  const sType = rec.sellerType === 'wholesaler' || s.companyName ? 'wholesaler' : 'shop';
                  navigate(`/admin/records/${sType}/${String(s._id)}${fromKpi ? `?fromKpi=${encodeURIComponent(fromKpi)}` : ''}`);
                }}
              >
                {isHindi ? 'विक्रेता प्रोफ़ाइल →' : 'Seller Profile →'}
              </Button>
            )}
            {Boolean((rec.shopId as { _id?: string } | undefined)?._id) && (
              <Button size="sm" variant="outline" onClick={() => navigate(`/admin/records/shop/${String((rec.shopId as { _id?: string })._id)}`)}>
                {isHindi ? 'दुकान प्रोफ़ाइल →' : 'Retailer Profile →'}
              </Button>
            )}
            {Boolean((rec.wholesalerId as { _id?: string } | undefined)?._id) && (
              <Button size="sm" variant="outline" onClick={() => navigate(`/admin/records/wholesaler/${String((rec.wholesalerId as { _id?: string })._id)}`)}>
                {isHindi ? 'थोक विक्रेता प्रोफ़ाइल →' : 'Wholesaler Profile →'}
              </Button>
            )}
            {Boolean((rec.orderId as { _id?: string } | undefined)?._id) && (
              <Button size="sm" variant="outline" onClick={() => navigate(`/admin/records/order/${String((rec.orderId as { _id?: string })._id)}`)}>
                {isHindi ? 'संबंधित ऑर्डर →' : 'Related Order →'}
              </Button>
            )}
            {Boolean((rel.payment as { _id?: string } | undefined)?._id) && (
              <Button size="sm" variant="outline" onClick={() => navigate(`/admin/records/payment/${String((rel.payment as { _id?: string })._id)}`)}>
                {isHindi ? 'भुगतान विवरण →' : 'Payment Details →'}
              </Button>
            )}
            {Boolean((rel.purchaseOrder as { _id?: string } | undefined)?._id) && (
              <Button size="sm" variant="outline" onClick={() => navigate(`/admin/records/purchase_order/${String((rel.purchaseOrder as { _id?: string })._id)}`)}>
                {isHindi ? 'परचेज़ ऑर्डर →' : 'Purchase Order →'}
              </Button>
            )}
          </div>
        )}

        {/* Dynamic Activity Tabs */}
        {activityTabs.length > 0 && (
          <>
            <div className="flex flex-wrap gap-2 border-b border-slate-100 pb-3">
              {activityTabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActivityTab(t.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition ${
                    currentActivityTab === t.id
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <span>{t.label}</span>
                  <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                    currentActivityTab === t.id ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                  }`}>
                    {t.count}
                  </span>
                </button>
              ))}
            </div>

            <div className="space-y-2.5 text-xs">
              {(() => {
                const list = (
                  currentActivityTab === 'repaymentSchedule'
                    ? (rec.repaymentSchedule as Record<string, unknown>[]) || []
                    : (rel[currentActivityTab] || [])
                ) as Record<string, unknown>[];
                if (!list.length) {
                  return (
                    <div className="p-8 text-center text-slate-400 border-2 border-dashed border-slate-100 rounded-xl">
                      {isHindi
                        ? `इस इकाई के लिए अभी कोई ${activityTabs.find((x) => x.id === currentActivityTab)?.label || currentActivityTab} रिकॉर्ड नहीं मिला।`
                        : `No ${currentActivityTab} records found for this entity yet.`}
                    </div>
                  );
                }

                return list.map((row, idx) => {
                  const rowId = String(row._id || idx);
                  const navTarget =
                    currentActivityTab === 'orders'
                      ? `/admin/records/order/${row._id}`
                      : currentActivityTab === 'products'
                      ? `/admin/records/product/${row._id}`
                      : currentActivityTab === 'purchaseOrders'
                      ? `/admin/records/purchase_order/${row._id}`
                      : currentActivityTab === 'payments'
                      ? `/admin/records/payment/${row._id}`
                      : currentActivityTab === 'refunds'
                      ? `/admin/records/refund/${row._id}`
                      : currentActivityTab === 'commissionLogs'
                      ? `/admin/records/commission_log/${row._id}`
                      : currentActivityTab === 'settlements'
                      ? `/admin/records/settlement/${row._id}`
                      : currentActivityTab === 'shopCredit'
                      ? `/admin/records/shopkeeper_credit/${row._id}`
                      : currentActivityTab === 'supplierCredit'
                      ? `/admin/records/supplier_credit/${row._id}`
                      : currentActivityTab === 'lenderApps'
                      ? `/admin/records/lender_app/${row._id}`
                      : null;

                  return (
                    <div
                      key={rowId}
                      onClick={() => navTarget && navigate(navTarget)}
                      className={`p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3 ${
                        navTarget ? 'cursor-pointer hover:bg-blue-50/30 hover:border-blue-300 transition' : ''
                      }`}
                    >
                      <div className="space-y-0.5">
                        <div className="font-bold text-slate-900">
                          {String(
                            row.orderNumber ||
                              row.name ||
                              row.poNumber ||
                              row.quotationNumber ||
                              row.paymentRef ||
                              row.settlementRef ||
                              row.transactionRef ||
                              row.subject ||
                              row.ruleCode ||
                              row.action ||
                              row.label ||
                              row.refundRef ||
                              row.entryRef ||
                              row.comment ||
                              (row.installmentNo ? `Installment #${row.installmentNo}` : '') ||
                              (row.minQty ? `MOQ ${row.minQty}+` : '') ||
                              'Activity Record'
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {row.createdAt ? formatDateIST(String(row.createdAt)) : ''}{' '}
                          {row.sku ? `• SKU ${row.sku}` : ''}{' '}
                          {row.pincode ? `• Pincode ${row.pincode}` : ''}{' '}
                          {row.line1 ? `• ${row.line1}, ${row.city}` : ''}{' '}
                          {row.resourceType ? `• ${row.resourceType}` : ''}{' '}
                          {row.notes ? `• ${row.notes}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {row.totalPaise !== undefined && <strong>{formatINR(Number(row.totalPaise))}</strong>}
                        {row.amountPaise !== undefined && <strong>{formatINR(Number(row.amountPaise))}</strong>}
                        {row.netPayablePaise !== undefined && <strong className="text-emerald-700">{formatINR(Number(row.netPayablePaise))}</strong>}
                        {row.wholesalePricePaise !== undefined && <strong>{formatINR(Number(row.wholesalePricePaise))}</strong>}
                        {Boolean(row.status) && <Badge tone="blue">{translateStatus(String(row.status), t)}</Badge>}
                        {navTarget && <span className="text-blue-600 font-bold text-[11px]">{isHindi ? 'खोलें →' : 'Open →'}</span>}
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </>
        )}
      </Card>

      {/* Action Confirmation Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4">
          <Card className="max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-blue-600" /> {isHindi ? `${t('common:actions.confirm')} — ${actionModal.mode.replace('_', ' ')}` : `Confirm ${actionModal.mode.replace('_', ' ')}`}
              </h3>
              <button onClick={() => setActionModal(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            {actionModal.mode === 'request_docs' && (
              <div className="space-y-1.5 text-xs">
                {['Business PAN Card / PAN Proof', 'Business Registration Certificate', 'FSSAI Certificate', 'Company Photo', 'Owner Photo'].map((d) => (
                  <label key={d} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedDocs.includes(d)}
                      onChange={(e) =>
                        setSelectedDocs((prev) => (e.target.checked ? [...prev, d] : prev.filter((x) => x !== d)))
                      }
                    />
                    {d}
                  </label>
                ))}
              </div>
            )}
            <textarea
              rows={3}
              value={actionNote}
              onChange={(e) => setActionNote(e.target.value)}
              placeholder={isHindi ? 'सत्यापन टिप्पणी या कारण दर्ज करें...' : 'Enter verification notes or reason...'}
              className="w-full p-3 rounded-xl border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setActionModal(null)} disabled={busy}>{t('common:actions.cancel')}</Button>
              <Button
                variant={actionModal.mode === 'reject' || actionModal.mode === 'suspend' ? 'danger' : 'primary'}
                onClick={handleActionConfirm}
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
          <div className="bg-white rounded-2xl max-w-4xl w-full p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <div className="font-bold text-sm text-slate-900">{previewDoc.label}</div>
              <button onClick={() => setPreviewDoc(null)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            {previewDoc.isPdf ? (
              <iframe src={previewDoc.url} title={previewDoc.label} className="w-full h-[75vh] rounded-xl border" />
            ) : (
              <img src={previewDoc.url} alt={previewDoc.label} className="max-h-[75vh] mx-auto rounded-xl object-contain" />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
