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
  Landmark,
  MapPin,
  Package,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Store,
  Truck,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';

export const ENTITY_BACK_TAB: Record<string, { tab: string; label: string }> = {
  customer: { tab: 'customers', label: 'Customer Management' },
  business_buyer: { tab: 'business-buyers', label: 'Business Buyer Management' },
  shop: { tab: 'shops', label: 'Retail Shopkeeper Management' },
  wholesaler: { tab: 'wholesalers', label: 'Wholesaler Management' },
  delivery: { tab: 'delivery-partners', label: 'Delivery Partner Management' },
  product: { tab: 'product-moderation', label: 'Product Moderation' },
  order: { tab: 'b2b-orders', label: 'Order Management' },
  purchase_order: { tab: 'purchase-orders', label: 'Purchase Orders' },
  rfq: { tab: 'rfqs', label: 'RFQ Management' },
  payment: { tab: 'payments', label: 'Payment Management' },
  refund: { tab: 'refunds', label: 'Refund Management' },
  settlement: { tab: 'settlements', label: 'Settlement Management' },
  shopkeeper_credit: { tab: 'shopkeeper-credit', label: 'Shopkeeper Credit Monitoring' },
  supplier_credit: { tab: 'supplier-credit', label: 'Supplier Credit Monitoring' },
  lender_app: { tab: 'lender-transactions', label: 'Lender Transactions' },
};

const DOC_LABEL_MAP: Record<string, string> = {
  panProof: 'Business PAN Card / Proof',
  panCard: 'PAN Card',
  businessCertificate: 'Business Registration Certificate',
  gstCertificate: 'GST Registration Certificate',
  companyPhoto: 'Company / Warehouse Photo',
  shopPhoto: 'Shop / Store Photograph',
  fssaiCertificate: 'FSSAI Food License Certificate',
  ownerPhoto: 'Owner / Representative Photo',
};

function valOrNA(v: unknown): string {
  if (v === null || v === undefined || v === '') return 'N/A';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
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

function InfoRow({ label, value, mono = false }: { label: string; value: unknown; mono?: boolean }) {
  return (
    <div className="py-1.5 border-b border-slate-100 last:border-0 flex items-start justify-between gap-4 text-xs">
      <span className="text-slate-500 font-medium shrink-0">{label}</span>
      <span className={`text-slate-900 font-semibold text-right break-words ${mono ? 'font-mono' : ''}`}>
        {valOrNA(value)}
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
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const fromTab = searchParams.get('from');

  const backMeta = ENTITY_BACK_TAB[entityType] || { tab: 'overview', label: 'Admin Dashboard' };
  const backPath = `/admin?tab=${encodeURIComponent(fromTab || backMeta.tab)}`;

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
    queryKey: ['admin-record-detail', entityType, recordId],
    queryFn: async () => (await api.get(`/admin/records/${entityType}/${recordId}`)).data.data,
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
          out.push({
            label: DOC_LABEL_MAP[entry.docType || ''] || entry.docType || entry.name || 'Document',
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
          out.push({
            label: DOC_LABEL_MAP[key] || key,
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
          out.push({ label: `Product Image ${idx + 1}`, url: imgUrl, isPdf: false });
        }
      });
    }
    if (typeof rec.bannerImage === 'string' && rec.bannerImage) {
      out.push({ label: 'Storefront Banner', url: rec.bannerImage, isPdf: false });
    }
    if (typeof rec.proofUrl === 'string' && rec.proofUrl) {
      out.push({ label: 'Delivery Proof', url: rec.proofUrl, isPdf: false });
    }
    return out;
  }, [rec]);

  // Resolve available Activity tabs dynamically
  const activityTabs = useMemo(() => {
    const list: { id: string; label: string; count: number }[] = [];
    if (Array.isArray(rel.orders)) list.push({ id: 'orders', label: 'Orders', count: rel.orders.length });
    if (Array.isArray(rel.products)) list.push({ id: 'products', label: 'Products & Inventory', count: rel.products.length });
    if (Array.isArray(rel.purchaseOrders)) list.push({ id: 'purchaseOrders', label: 'Purchase Orders', count: rel.purchaseOrders.length });
    if (Array.isArray(rel.quotations)) list.push({ id: 'quotations', label: 'Supplier Quotations', count: rel.quotations.length });
    if (Array.isArray(rel.deliveries)) list.push({ id: 'deliveries', label: 'Deliveries', count: rel.deliveries.length });
    if (Array.isArray(rel.transactions)) list.push({ id: 'transactions', label: 'Transactions Ledger', count: rel.transactions.length });
    if (Array.isArray(rel.ledgerEntries)) list.push({ id: 'ledgerEntries', label: 'Financial Ledger', count: rel.ledgerEntries.length });
    if (Array.isArray(rel.settlements)) list.push({ id: 'settlements', label: 'Settlements', count: rel.settlements.length });
    if (Array.isArray(rel.shopCredit)) list.push({ id: 'shopCredit', label: 'Khata Credit', count: rel.shopCredit.length });
    if (Array.isArray(rel.supplierCredit)) list.push({ id: 'supplierCredit', label: 'Supplier Credit', count: rel.supplierCredit.length });
    if (Array.isArray(rel.addresses)) list.push({ id: 'addresses', label: 'Saved Addresses', count: rel.addresses.length });
    if (Array.isArray(rel.refunds)) list.push({ id: 'refunds', label: 'Refunds', count: rel.refunds.length });
    if (Array.isArray(rel.reviews)) list.push({ id: 'reviews', label: 'Reviews', count: rel.reviews.length });
    if (Array.isArray(rel.auditLogs)) list.push({ id: 'auditLogs', label: 'Audit Trail', count: rel.auditLogs.length });
    return list;
  }, [rel]);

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
      onNotify(`Action "${mode}" applied successfully`);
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
          <ArrowLeft className="w-4 h-4" /> Back to {backMeta.label}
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
          <h2 className="text-lg font-extrabold text-slate-900">Unable to Load Record Details</h2>
          <p className="text-xs text-slate-600">{detailQ.error ? getApiError(detailQ.error) : 'Record not found.'}</p>
          <div className="flex justify-center gap-2">
            <Button variant="secondary" onClick={() => navigate(backPath)}>
              <ArrowLeft className="w-4 h-4 mr-1" /> Back to {backMeta.label}
            </Button>
            <Button onClick={() => detailQ.refetch()}>
              <RefreshCw className="w-4 h-4 mr-1" /> Retry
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
          <ArrowLeft className="w-4 h-4" /> Back to {backMeta.label}
        </button>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-slate-400">DB ID: {String(rec._id)}</span>
          <Button size="sm" variant="secondary" onClick={refreshDetail}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> Refresh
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
                Status: {primaryStatus.replace(/_/g, ' ')}
              </span>
              {Boolean(rec.panStatus) && (
                <span className={`px-3 py-1 rounded-full text-xs font-bold border uppercase ${getStatusBadgeClass(String(rec.panStatus))}`}>
                  PAN KYC: {String(rec.panStatus)}
                </span>
              )}
              {Boolean(rec.paymentStatus) && (
                <span className={`px-3 py-1 rounded-full text-xs font-bold border uppercase ${getStatusBadgeClass(String(rec.paymentStatus))}`}>
                  Payment: {String(rec.paymentStatus)}
                </span>
              )}
              {Boolean(rec.createdAt) && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200">
                  <Calendar className="w-3 h-3" /> Created {formatDateIST(String(rec.createdAt))}
                </span>
              )}
              {Boolean(rec.updatedAt) && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200">
                  <Clock className="w-3 h-3" /> Updated {formatDateIST(String(rec.updatedAt))}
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
                        onNotify('Marked Under Review');
                        refreshDetail();
                      } catch (err) {
                        onNotify(getApiError(err));
                      }
                    }}
                  >
                    <Clock className="w-4 h-4 mr-1" /> Mark Review
                  </Button>
                )}
                {primaryStatus !== 'approved' && primaryStatus !== 'suspended' && (
                  <>
                    <Button size="sm" onClick={() => setActionModal({ mode: 'approve' })}>
                      <CheckCircle2 className="w-4 h-4 mr-1" /> Approve
                    </Button>
                    {(entityType === 'wholesaler' || entityType === 'business_buyer') && (
                      <Button size="sm" variant="secondary" onClick={() => setActionModal({ mode: 'request_docs' })}>
                        <FileCheck2 className="w-4 h-4 mr-1" /> Request Docs
                      </Button>
                    )}
                    <Button size="sm" variant="danger" onClick={() => setActionModal({ mode: 'reject' })}>
                      <XCircle className="w-4 h-4 mr-1" /> Reject
                    </Button>
                  </>
                )}
                {primaryStatus === 'approved' && (
                  <Button size="sm" variant="danger" onClick={() => setActionModal({ mode: 'suspend' })}>
                    <PauseCircle className="w-4 h-4 mr-1" /> Suspend
                  </Button>
                )}
                {primaryStatus === 'suspended' && (entityType === 'wholesaler' || entityType === 'business_buyer') && (
                  <Button size="sm" onClick={() => setActionModal({ mode: 'reactivate' })}>
                    <PlayCircle className="w-4 h-4 mr-1" /> Reactivate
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
                    onNotify('Account status updated');
                    refreshDetail();
                  } catch (err) {
                    onNotify(getApiError(err));
                  }
                }}
              >
                {primaryStatus === 'active' ? 'Suspend User' : 'Activate User'}
              </Button>
            )}

            {entityType === 'product' && (
              <>
                <Button
                  size="sm"
                  onClick={async () => {
                    await api.patch(`/admin/products/${recordId}/moderate`, { moderationStatus: 'approved', isActive: true });
                    onNotify('Product approved');
                    refreshDetail();
                  }}
                >
                  Approve Product
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    await api.patch(`/admin/products/${recordId}/moderate`, { moderationStatus: 'flagged', isActive: false });
                    onNotify('Product flagged & hidden');
                    refreshDetail();
                  }}
                >
                  Flag Product
                </Button>
              </>
            )}

            {entityType === 'settlement' && primaryStatus === 'pending' && (
              <Button
                size="sm"
                onClick={async () => {
                  await api.patch(`/admin/settlements/${recordId}/settle`, { utrNumber: `UTR${Date.now().toString().slice(-8)}` });
                  onNotify('Settlement marked paid');
                  refreshDetail();
                }}
              >
                Mark Settled
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Alert Banner for Rejections / Suspensions / Requested Docs */}
      {(Boolean(rec.rejectionReason) || Boolean(rec.suspensionReason) || Boolean(rec.verificationNotes) || (Array.isArray(rec.requestedDocuments) && rec.requestedDocuments.length > 0)) && (
        <Card className="p-4 bg-amber-50/90 border border-amber-200 text-xs space-y-1">
          {Boolean(rec.verificationNotes) && <div><strong>Admin Verification Notes:</strong> {String(rec.verificationNotes)}</div>}
          {Boolean(rec.rejectionReason) && <div className="text-rose-700"><strong>Rejection Reason:</strong> {String(rec.rejectionReason)}</div>}
          {Boolean(rec.suspensionReason) && <div className="text-slate-900"><strong>Suspension Reason:</strong> {String(rec.suspensionReason)}</div>}
          {Array.isArray(rec.requestedDocuments) && rec.requestedDocuments.length > 0 && (
            <div><strong>Requested Documents:</strong> {(rec.requestedDocuments as string[]).join(', ')}</div>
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
              <User className="w-4 h-4 text-blue-600" /> Contact, Personal &amp; Address Details
            </h3>
            <div>
              <InfoRow label="Owner / Contact Name" value={ownerDetails.fullName || rec.ownerName || ownerPopulated?.fullName || rec.fullName || deliveryAddress.recipientName} />
              <InfoRow label="Designation / Relationship" value={ownerDetails.designation} />
              <InfoRow label="Primary Mobile" value={rec.mobile || ownerDetails.mobile || ownerPopulated?.mobile || deliveryAddress.mobile} mono />
              <InfoRow label="Owner Mobile" value={rec.ownerMobile || ownerDetails.mobile} mono />
              <InfoRow label="Email Address" value={rec.email || rec.businessEmail || ownerDetails.email || ownerPopulated?.email} />
              <InfoRow
                label="Registered / Delivery Address"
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
                    : 'N/A'
                }
              />
              {Boolean(rec.warehouseAddress) && <InfoRow label="Dispatch Warehouse" value={rec.warehouseAddress} />}
              {Boolean(rec.country) && <InfoRow label="Country" value={rec.country} />}
              {ownerPopulated?.lastLoginAt && (
                <InfoRow label="Last Login" value={formatDateIST(ownerPopulated.lastLoginAt)} />
              )}
            </div>
          </Card>

          {/* Card 2: Business, Regulatory & Service Areas */}
          <Card className="p-5 space-y-4">
            <h3 className="font-extrabold text-xs uppercase tracking-wider text-slate-700 border-b border-slate-100 pb-2 flex items-center gap-1.5">
              <Award className="w-4 h-4 text-blue-600" /> Business, Regulatory &amp; Service Areas
            </h3>
            <div>
              {entityType === 'product' ? (
                <>
                  <InfoRow label="SKU Code" value={rec.sku} mono />
                  <InfoRow label="Brand" value={rec.brand} />
                  <InfoRow label="Pack Size / Unit" value={`${valOrNA(rec.packSize)} (${valOrNA(rec.unit)})`} />
                  <InfoRow label="MOQ / Max Qty" value={`${valOrNA(rec.moq)} / ${valOrNA(rec.maxOrderQty)}`} />
                  <InfoRow label="Seller" value={(rel.seller as { companyName?: string; name?: string })?.companyName || (rel.seller as { name?: string })?.name} />
                </>
              ) : entityType === 'delivery' ? (
                <>
                  <InfoRow label="Vehicle Type" value={rec.vehicleType} />
                  <InfoRow label="Vehicle Number" value={rec.vehicleNumber} mono />
                  <InfoRow label="Driving License #" value={rec.licenseNumber} mono />
                  <InfoRow label="Availability" value={rec.isAvailable ? 'Online & Available' : 'Offline'} />
                </>
              ) : (
                <>
                  <InfoRow label="Business Type" value={rec.businessType || rec.category} />
                  <InfoRow label="Registration Entity Type" value={rec.registrationType} />
                  <InfoRow label="PAN Number" value={rec.panNumber || ownerDetails.panNumber} mono />
                  <InfoRow label="GSTIN" value={rec.gstin} mono />
                  <InfoRow label="FSSAI License #" value={rec.fssaiNumber} mono />
                  <InfoRow
                    label="FSSAI Expiry Date"
                    value={rec.fssaiExpiryDate ? formatDateIST(String(rec.fssaiExpiryDate)) : 'N/A'}
                  />
                  <InfoRow label="Operating Since" value={rec.operatingSince} />
                  <InfoRow label="Dispatch SLA" value={rec.dispatchTimeHours ? `${rec.dispatchTimeHours} hours` : 'N/A'} />
                </>
              )}
              {Boolean(rec.description) && (
                <div className="pt-2 text-xs text-slate-600">
                  <span className="font-bold text-slate-700 block mb-0.5">Notes / Description:</span>
                  {String(rec.description)}
                </div>
              )}
            </div>

            {serviceablePincodes.length > 0 && (
              <div className="pt-2 border-t border-slate-100">
                <div className="text-xs font-bold text-slate-700 mb-2 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-blue-600" /> Serviceable Pincodes ({serviceablePincodes.length})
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
                <div className="text-xs font-bold text-slate-700 mb-2">Supplied Categories</div>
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
                <CreditCard className="w-4 h-4 text-blue-600" /> Financial, Payment &amp; KPI Summary
              </h3>
              {(Boolean(rec.utrNumber) || Boolean(rec.gatewayPaymentId)) && (
                <button
                  type="button"
                  onClick={() => setRevealSensitive((v) => !v)}
                  className="text-[11px] font-bold text-blue-600 inline-flex items-center gap-1"
                >
                  {revealSensitive ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {revealSensitive ? 'Mask IDs' : 'Reveal IDs'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              {Object.entries(stats).map(([key, value]) => {
                const isMoney = key.toLowerCase().includes('paise');
                const label = key
                  .replace(/Paise$/, '')
                  .replace(/([A-Z])/g, ' $1')
                  .replace(/^./, (s) => s.toUpperCase());
                return (
                  <div key={key} className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                    <div className="text-[10px] font-bold uppercase text-slate-500">{label}</div>
                    <div className="text-base font-black text-slate-900 mt-0.5">
                      {isMoney ? formatINR(Number(value || 0)) : valOrNA(value)}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-1">
              {rec.subtotalPaise !== undefined && <InfoRow label="Subtotal" value={formatINR(Number(rec.subtotalPaise))} />}
              {rec.discountPaise !== undefined && <InfoRow label="Discount" value={formatINR(Number(rec.discountPaise))} />}
              {rec.taxPaise !== undefined && <InfoRow label="Tax / GST" value={formatINR(Number(rec.taxPaise))} />}
              {rec.deliveryFeePaise !== undefined && <InfoRow label="Delivery Charge" value={formatINR(Number(rec.deliveryFeePaise))} />}
              {rec.platformFeePaise !== undefined && <InfoRow label="Platform Commission / Fee" value={formatINR(Number(rec.platformFeePaise))} />}
              {rec.sellerPayablePaise !== undefined && <InfoRow label="Net Seller Payable" value={formatINR(Number(rec.sellerPayablePaise))} />}
              {rec.mrpPaise !== undefined && <InfoRow label="MRP" value={formatINR(Number(rec.mrpPaise))} />}
              {rec.sellingPricePaise !== undefined && <InfoRow label="Selling / Wholesale Rate" value={formatINR(Number(rec.wholesalePricePaise ?? rec.sellingPricePaise))} />}
              {rec.minOrderPaise !== undefined && <InfoRow label="Minimum Order Value" value={formatINR(Number(rec.minOrderPaise))} />}
              {Boolean(rec.paymentMode) && <InfoRow label="Payment Method" value={String(rec.paymentMode).toUpperCase()} />}
              {Boolean(rec.utrNumber) && (
                <InfoRow
                  label="UTR / Settlement Ref"
                  value={revealSensitive ? rec.utrNumber : `••••${String(rec.utrNumber).slice(-4)}`}
                  mono
                />
              )}
              {Boolean(rec.gatewayPaymentId) && (
                <InfoRow
                  label="Gateway Reference"
                  value={revealSensitive ? rec.gatewayPaymentId : `••••${String(rec.gatewayPaymentId).slice(-4)}`}
                  mono
                />
              )}
              {Boolean(rec.kfsDocument && typeof rec.kfsDocument === 'object') && (
                <>
                  <InfoRow
                    label="KFS Principal / Total Repayable"
                    value={`${formatINR(Number((rec.kfsDocument as { principalPaise?: number }).principalPaise || 0))} → ${formatINR(Number((rec.kfsDocument as { totalRepayablePaise?: number }).totalRepayablePaise || 0))}`}
                  />
                  <InfoRow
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
              <FileText className="w-4 h-4 text-blue-600" /> KYC Documents &amp; Media Gallery ({normalizedDocs.length})
            </h3>
            {normalizedDocs.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-400">
                No uploaded KYC documents or photos attached to this record.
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
                      <Badge tone="blue">View</Badge>
                    </div>
                    {doc.isPdf ? (
                      <div className="h-24 rounded-lg bg-white border border-slate-200 flex flex-col items-center justify-center text-blue-700 text-xs font-bold">
                        <FileText className="w-6 h-6 mb-1" />
                        <span>PDF Document</span>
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
            <Activity className="w-4 h-4 text-blue-600" /> Related Records, Transactions &amp; Activity History
          </h3>
        </div>

        {/* Order Line Items Table (when inspecting an Order or Purchase Order) */}
        {Array.isArray(rec.items) && rec.items.length > 0 && (
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase text-slate-500">Order Line Items ({rec.items.length})</h4>
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="p-2.5 text-left">Item</th>
                    <th className="p-2.5 text-left">Qty</th>
                    <th className="p-2.5 text-left">Unit Rate</th>
                    <th className="p-2.5 text-right">Line Total</th>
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
                const list = (rel[currentActivityTab] || []) as Record<string, unknown>[];
                if (!list.length) {
                  return (
                    <div className="p-8 text-center text-slate-400 border-2 border-dashed border-slate-100 rounded-xl">
                      No {currentActivityTab} records found for this entity yet.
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
                      : currentActivityTab === 'settlements'
                      ? `/admin/records/settlement/${row._id}`
                      : currentActivityTab === 'shopCredit'
                      ? `/admin/records/shopkeeper_credit/${row._id}`
                      : currentActivityTab === 'supplierCredit'
                      ? `/admin/records/supplier_credit/${row._id}`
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
                              row.settlementRef ||
                              row.transactionRef ||
                              row.action ||
                              row.label ||
                              row.refundRef ||
                              row.entryRef ||
                              row.comment ||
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
                        {Boolean(row.status) && <Badge tone="blue">{String(row.status)}</Badge>}
                        {navTarget && <span className="text-blue-600 font-bold text-[11px]">Open →</span>}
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
                <ShieldCheck className="w-5 h-5 text-blue-600" /> Confirm {actionModal.mode.replace('_', ' ')}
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
              placeholder="Enter verification notes or reason..."
              className="w-full p-3 rounded-xl border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setActionModal(null)} disabled={busy}>Cancel</Button>
              <Button
                variant={actionModal.mode === 'reject' || actionModal.mode === 'suspend' ? 'danger' : 'primary'}
                onClick={handleActionConfirm}
                disabled={busy}
              >
                {busy ? 'Processing...' : 'Confirm'}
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
