import crypto from 'crypto';
import { Types } from 'mongoose';
import { Shop, Wholesaler } from '../models/Business.js';
import { CommissionRule } from '../models/Enterprise.js';
import { AgreementTemplate, SignedAgreement } from '../models/EnterpriseGovernance.js';
import {
  ALLOWED_AGREEMENT_PLACEHOLDERS,
  ILegalAgreement,
  LegalAgreement,
  LegalAgreementAcceptance,
  LegalAgreementAuditLog,
  LegalAgreementVersion,
  LegalGlobalSettings,
} from '../models/LegalAgreementManagement.js';
import { LenderAgreement, LenderProfile } from '../models/LenderManagement.js';
import { User } from '../models/User.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { buildPdfBuffer } from '../utils/reportExporters.js';
import { stripHtmlToText } from './cmsService.js';

const ALLOWED_PLACEHOLDER_SET = new Set<string>(ALLOWED_AGREEMENT_PLACEHOLDERS);

export async function getOrCreateLegalSettings() {
  let s = await LegalGlobalSettings.findOne({ key: 'default' });
  if (!s) {
    try {
      s = await LegalGlobalSettings.create({ key: 'default' });
    } catch {
      s = await LegalGlobalSettings.findOne({ key: 'default' });
    }
  }
  return s!;
}

export function computeAgreementHash(params: {
  agreementRef: string;
  version: number;
  resolvedText: string;
  partnerName: string;
  effectiveDate?: Date | string;
  expiryDate?: Date | string;
}): string {
  const payload = JSON.stringify({
    agreementRef: params.agreementRef,
    version: params.version,
    resolvedText: params.resolvedText,
    partnerName: params.partnerName,
    effectiveDate: params.effectiveDate ? new Date(params.effectiveDate).toISOString().slice(0, 10) : '',
    expiryDate: params.expiryDate ? new Date(params.expiryDate).toISOString().slice(0, 10) : '',
  });
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function validateAndResolvePlaceholders(
  rawTemplate: string,
  values: Record<string, string>,
  requireNonEmptyKeys: string[] = []
): string {
  const text = String(rawTemplate || '');
  const foundKeys: string[] = [];
  const tokenRe = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(text)) !== null) {
    const k = m[1];
    if (!ALLOWED_PLACEHOLDER_SET.has(k)) {
      throw new AppError(400, `Unsupported or unsafe agreement placeholder: {{${k}}}`, 'INVALID_PLACEHOLDER');
    }
    foundKeys.push(k);
  }

  for (const reqKey of requireNonEmptyKeys) {
    if (foundKeys.includes(reqKey) && !String(values[reqKey] || '').trim()) {
      throw new AppError(400, `Mandatory placeholder value missing for {{${reqKey}}}`, 'MISSING_PLACEHOLDER_VALUE');
    }
  }

  return text.replace(tokenRe, (_full, k: string) => {
    const v = values[k];
    return v !== undefined && v !== null && String(v).trim() !== '' ? String(v) : '—';
  });
}

export async function resolvePartnerContext(params: {
  partnerType: 'shop' | 'wholesaler' | 'lender' | 'business_buyer' | 'user' | 'platform';
  partnerId?: string;
  lenderCode?: string;
  recipientUserId?: string;
  partnerName?: string;
}) {
  let partnerObjId = params.partnerId && Types.ObjectId.isValid(params.partnerId) ? new Types.ObjectId(params.partnerId) : undefined;
  let partnerName = params.partnerName || '';
  let businessName = partnerName;
  let businessAddress = '';
  let recipientUserId =
    params.recipientUserId && Types.ObjectId.isValid(params.recipientUserId) ? new Types.ObjectId(params.recipientUserId) : undefined;
  let recipientEmail = '';
  let recipientMobile = '';
  let lenderCode = params.lenderCode?.toUpperCase();

  if (params.partnerType === 'shop' && partnerObjId) {
    const shop = await Shop.findById(partnerObjId).populate('ownerId', 'fullName mobile email').lean();
    if (!shop) throw new AppError(404, 'Selected Retailer shop not found', 'PARTNER_NOT_FOUND');
    const owner = shop.ownerId as unknown as { _id: Types.ObjectId; fullName?: string; mobile?: string; email?: string } | null;
    partnerName = partnerName || owner?.fullName || shop.name;
    businessName = shop.businessName || shop.name;
    businessAddress = [shop.address, shop.city, shop.state, shop.pincode].filter(Boolean).join(', ');
    recipientUserId = recipientUserId || owner?._id;
    recipientEmail = owner?.email || '';
    recipientMobile = owner?.mobile || '';
  } else if (params.partnerType === 'wholesaler' && partnerObjId) {
    const ws = await Wholesaler.findById(partnerObjId).populate('ownerId', 'fullName mobile email').lean();
    if (!ws) throw new AppError(404, 'Selected Wholesaler not found', 'PARTNER_NOT_FOUND');
    const owner = ws.ownerId as unknown as { _id: Types.ObjectId; fullName?: string; mobile?: string; email?: string } | null;
    partnerName = partnerName || ws.companyName || ws.businessName || owner?.fullName || 'Wholesaler';
    businessName = ws.companyName || ws.businessName || partnerName;
    businessAddress = [ws.address, ws.city, ws.state, ws.pincode].filter(Boolean).join(', ');
    recipientUserId = recipientUserId || owner?._id;
    recipientEmail = ws.email || owner?.email || '';
    recipientMobile = ws.mobile || owner?.mobile || '';
  } else if (params.partnerType === 'lender' && (lenderCode || partnerObjId)) {
    const lp = lenderCode
      ? await LenderProfile.findOne({ lenderCode }).lean()
      : await LenderProfile.findById(partnerObjId).lean();
    if (!lp) throw new AppError(404, 'Selected Lender profile not found', 'PARTNER_NOT_FOUND');
    partnerObjId = lp._id as Types.ObjectId;
    lenderCode = lp.lenderCode;
    partnerName = partnerName || lp.registeredBusinessName || lp.lenderName;
    businessName = lp.registeredBusinessName || lp.lenderName;
    const addr = lp.address;
    businessAddress = addr ? [addr.line1, addr.city, addr.state, addr.pincode, addr.country].filter(Boolean).join(', ') : '';
    recipientEmail = lp.officialEmail || '';
    recipientMobile = lp.officialPhone || '';
  } else if ((params.partnerType === 'user' || params.partnerType === 'business_buyer') && (partnerObjId || recipientUserId)) {
    const uid = recipientUserId || partnerObjId!;
    const u = await User.findById(uid).select('fullName mobile email').lean();
    if (!u) throw new AppError(404, 'Selected recipient user not found', 'PARTNER_NOT_FOUND');
    partnerObjId = u._id as Types.ObjectId;
    recipientUserId = u._id as Types.ObjectId;
    partnerName = partnerName || u.fullName;
    businessName = businessName || u.fullName;
    recipientEmail = u.email || '';
    recipientMobile = u.mobile || '';
  } else if (params.partnerType === 'platform') {
    partnerName = partnerName || 'RasahanHub Platform Users';
    businessName = 'RasahanHub Marketplace';
  }

  return {
    partnerObjId,
    partnerName: partnerName || 'Authorized Partner',
    businessName: businessName || partnerName || 'Authorized Partner',
    businessAddress,
    recipientUserId,
    recipientEmail,
    recipientMobile,
    lenderCode,
  };
}

export async function recordAgreementAudit(params: {
  agreementId?: Types.ObjectId | string;
  agreementRef?: string;
  actorId?: Types.ObjectId | string;
  actorName?: string;
  actorRole?: string;
  action: string;
  previousState?: string;
  newState?: string;
  reason?: string;
  ipAddress?: string;
  metadata?: Record<string, unknown>;
}) {
  await LegalAgreementAuditLog.create({
    auditRef: generateRef('LAUD'),
    agreementId: params.agreementId ? new Types.ObjectId(String(params.agreementId)) : undefined,
    agreementRef: params.agreementRef,
    actorId: params.actorId ? new Types.ObjectId(String(params.actorId)) : undefined,
    actorName: params.actorName || 'System',
    actorRole: params.actorRole,
    action: params.action,
    previousState: params.previousState,
    newState: params.newState,
    reason: params.reason,
    ipAddress: params.ipAddress,
    metadata: params.metadata,
  });
}

export async function snapshotAgreementVersion(params: {
  agreement: ILegalAgreement;
  resolvedSnapshot: string;
  resolvedSnapshotHi?: string;
  contentHash: string;
  changeSummary: string;
  actorId?: Types.ObjectId | string;
  actorName: string;
}) {
  const { agreement } = params;
  return LegalAgreementVersion.findOneAndUpdate(
    { agreementId: agreement._id, versionNumber: agreement.version },
    {
      $setOnInsert: { versionRef: generateRef('AVER') },
      $set: {
        agreementRef: agreement.agreementRef,
        title: agreement.title,
        titleHi: agreement.titleHi,
        resolvedSnapshot: params.resolvedSnapshot,
        resolvedSnapshotHi: params.resolvedSnapshotHi,
        contentHash: params.contentHash,
        status: agreement.status,
        effectiveDate: agreement.effectiveDate,
        expiryDate: agreement.expiryDate,
        changeSummary: params.changeSummary,
        createdBy: params.actorId ? new Types.ObjectId(String(params.actorId)) : undefined,
        createdByName: params.actorName,
        approvedBy: agreement.approvedBy,
        approvedByName: agreement.approvedByName,
        approvedAt: agreement.approvedAt,
        issuedAt: agreement.issuedAt,
        acceptedAt: agreement.acceptedAt,
      },
    },
    { upsert: true, new: true }
  );
}

export async function syncExpiredAgreements() {
  const now = new Date();
  const expiredCandidates = await LegalAgreement.find({
    status: { $in: ['active', 'issued', 'pending_acceptance', 'accepted'] },
    expiryDate: { $lt: now },
  }).lean();

  for (const ag of expiredCandidates) {
    await LegalAgreement.findByIdAndUpdate(ag._id, { status: 'expired' });
    await LegalAgreementVersion.updateMany(
      { agreementId: ag._id, versionNumber: ag.version },
      { status: 'expired' }
    );
    await recordAgreementAudit({
      agreementId: ag._id,
      agreementRef: ag.agreementRef,
      action: 'AGREEMENT_EXPIRED',
      previousState: ag.status,
      newState: 'expired',
      reason: 'Agreement reached configured expiry date',
    });
  }
  return expiredCandidates.length;
}

export function generateAgreementPdfBuffer(params: {
  agreement: Record<string, any>;
  versionDoc?: Record<string, any> | null;
  acceptanceDocs?: Array<Record<string, any>>;
}): Buffer {
  const ag = params.agreement;
  const verNum = params.versionDoc?.versionNumber ?? ag.version ?? 1;
  const bodyText = stripHtmlToText(
    params.versionDoc?.resolvedSnapshot || ag.immutableSnapshot || ag.draftContent || ''
  );
  const hash = params.versionDoc?.contentHash || ag.contentHash || 'DRAFT_UNHASHED';
  const effStr = ag.effectiveDate ? new Date(ag.effectiveDate).toISOString().slice(0, 10) : 'On Acceptance';
  const expStr = ag.expiryDate ? new Date(ag.expiryDate).toISOString().slice(0, 10) : 'Perpetual / Until Terminated';

  const summaryItems: Array<[string, string]> = [
    ['Agreement Reference', ag.agreementRef || '—'],
    ['Agreement Type', String(ag.agreementType || '').toUpperCase()],
    ['Version Number', `v${verNum}`],
    ['Partner / Entity', ag.partnerName || '—'],
    ['Status', String(ag.status || '').toUpperCase()],
    ['Effective Date', effStr],
    ['Expiry Date', expStr],
    ['SHA-256 Integrity Hash', hash.slice(0, 32) + '...'],
  ];

  const rows: Array<Array<string | number>> = [];
  const lines = bodyText
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  lines.forEach((line, idx) => {
    rows.push([`Clause ${idx + 1}`, line.slice(0, 140)]);
  });

  for (const sig of ag.signatories || []) {
    rows.push(['Authorized Signatory', `${sig.name || ''} (${sig.role || ''}) - ${sig.organization || ''}`]);
  }

  const accs = params.acceptanceDocs || [];
  if (accs.length === 0) {
    rows.push(['Digital Acceptance', 'No verified acceptance event recorded for this version yet.']);
  } else {
    for (const ac of accs) {
      rows.push([
        `Acceptance (${ac.acceptanceRef})`,
        `${ac.acceptanceStatus.toUpperCase()} by ${ac.recipientName} at ${new Date(ac.acceptedAt).toISOString()} via ${ac.verificationMethod}`,
      ]);
    }
  }

  return buildPdfBuffer({
    title: `${ag.title} (v${verNum})`,
    category: `LEGAL-${String(ag.agreementType || 'GENERAL').toUpperCase()}`,
    dateRangeLabel: `${effStr} to ${expStr}`,
    appliedFiltersLabel: `Ref=${ag.agreementRef} | Partner=${ag.partnerName}`,
    generatedAt: new Date().toISOString(),
    summaryItems,
    headers: ['Section / Record', 'Verified Content / Evidence'],
    rows,
  });
}

export async function getLegalDashboardData() {
  await getOrCreateLegalSettings();
  await syncExpiredAgreements();

  const now = new Date();
  const in7d = new Date(Date.now() + 7 * 86400000);
  const in15d = new Date(Date.now() + 15 * 86400000);
  const in30d = new Date(Date.now() + 30 * 86400000);

  const [agreements, templates, acceptances, lenderAgreements, signedOnboardingCount, commRulesCount] =
    await Promise.all([
      LegalAgreement.find().sort({ updatedAt: -1 }).lean(),
      AgreementTemplate.find({ isArchived: { $ne: true } }).sort({ updatedAt: -1 }).lean(),
      LegalAgreementAcceptance.find().sort({ acceptedAt: -1 }).limit(30).lean(),
      LenderAgreement.find().lean(),
      SignedAgreement.countDocuments({ status: 'signed' }),
      CommissionRule.countDocuments({ isActive: true }),
    ]);

  const byStatus = (st: string[]) => agreements.filter((a) => st.includes(a.status));
  const expiring7 = agreements.filter((a) => a.expiryDate && new Date(a.expiryDate) > now && new Date(a.expiryDate) <= in7d);
  const expiring15 = agreements.filter((a) => a.expiryDate && new Date(a.expiryDate) > now && new Date(a.expiryDate) <= in15d);
  const expiring30 = agreements.filter((a) => a.expiryDate && new Date(a.expiryDate) > now && new Date(a.expiryDate) <= in30d);

  // Charts built strictly from live records
  const createdMonthMap = new Map<string, { month: string; created: number; signed: number }>();
  for (const a of agreements) {
    const m = new Date(a.createdAt).toISOString().slice(0, 7);
    const cur = createdMonthMap.get(m) || { month: m, created: 0, signed: 0 };
    cur.created += 1;
    if (['accepted', 'active'].includes(a.status)) cur.signed += 1;
    createdMonthMap.set(m, cur);
  }

  const typeCountsMap = new Map<string, number>();
  for (const t of ['retailer', 'wholesaler', 'lender', 'platform', 'commission']) typeCountsMap.set(t, 0);
  for (const a of agreements) typeCountsMap.set(a.agreementType, (typeCountsMap.get(a.agreementType) || 0) + 1);

  const expiryMonthMap = new Map<string, number>();
  for (const a of agreements) {
    if (a.expiryDate) {
      const m = new Date(a.expiryDate).toISOString().slice(0, 7);
      expiryMonthMap.set(m, (expiryMonthMap.get(m) || 0) + 1);
    }
  }

  const statusBreakdownForType = (tp: string) => {
    const sub = agreements.filter((a) => a.agreementType === tp);
    return [
      { status: 'Draft/Review', count: sub.filter((a) => ['draft', 'review', 'approved'].includes(a.status)).length },
      { status: 'Pending', count: sub.filter((a) => ['issued', 'pending_acceptance'].includes(a.status)).length },
      { status: 'Active/Accepted', count: sub.filter((a) => ['accepted', 'active'].includes(a.status)).length },
      { status: 'Expired/Terminated', count: sub.filter((a) => ['expired', 'terminated', 'rejected'].includes(a.status)).length },
    ];
  };

  return {
    kpis: {
      totalAgreements: agreements.length,
      activeAgreements: byStatus(['active']).length,
      draftAgreements: byStatus(['draft', 'review']).length,
      pendingAgreements: byStatus(['issued', 'pending_acceptance']).length,
      signedAgreements: byStatus(['accepted', 'active']).length,
      rejectedAgreements: byStatus(['rejected']).length,
      expiredAgreements: byStatus(['expired']).length,
      expiringSoon: expiring30.length,
      awaitingAcceptance: byStatus(['pending_acceptance']).length,
      totalTemplates: templates.length,
      lenderAgreementsTotal: lenderAgreements.length,
      onboardingSignedTotal: signedOnboardingCount,
      activeCommissionRules: commRulesCount,
    },
    charts: {
      createdAndSignedOverTime: Array.from(createdMonthMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
      pendingVsSigned: [
        { label: 'Pending / Issued', count: byStatus(['issued', 'pending_acceptance']).length },
        { label: 'Accepted / Active', count: byStatus(['accepted', 'active']).length },
        { label: 'Draft / Review', count: byStatus(['draft', 'review', 'approved']).length },
      ],
      distributionByType: Array.from(typeCountsMap.entries()).map(([type, count]) => ({ type: type.toUpperCase(), count })),
      expiringByMonth: Array.from(expiryMonthMap.entries())
        .map(([month, count]) => ({ month, count }))
        .sort((a, b) => a.month.localeCompare(b.month)),
      retailerStatus: statusBreakdownForType('retailer'),
      wholesalerStatus: statusBreakdownForType('wholesaler'),
      lenderStatus: statusBreakdownForType('lender'),
    },
    expiryBuckets: {
      in7Days: expiring7.length,
      in15Days: expiring15.length,
      in30Days: expiring30.length,
      expired: byStatus(['expired']).length,
      noExpiry: agreements.filter((a) => !a.expiryDate).length,
    },
    sections: {
      recentlyCreated: agreements.slice(0, 8),
      recentlyAccepted: acceptances.filter((ac) => ac.acceptanceStatus === 'accepted').slice(0, 8),
      pendingSignatures: byStatus(['issued', 'pending_acceptance']).slice(0, 8),
      expiringAgreements: expiring30.slice(0, 8),
      recentTemplates: templates.slice(0, 8),
      attentionRequired: agreements.filter((a) => ['review', 'rejected', 'expired'].includes(a.status)).slice(0, 8),
    },
  };
}
