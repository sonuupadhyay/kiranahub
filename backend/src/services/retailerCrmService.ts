import { Types } from 'mongoose';
import { BusinessProfile, Shop, Wholesaler } from '../models/Business.js';
import { SupplierCreditAccount } from '../models/Finance.js';
import { Order } from '../models/Orders.js';
import { User } from '../models/User.js';
import {
  IWholesalerRetailerSettings,
  RetailerActivity,
  RetailerRelationship,
  WholesalerRetailerSettings,
} from '../models/WholesalerErp.js';
import { AppError } from '../utils/errors.js';

export function maskGstinForViewer(gstin: string | undefined, shouldMask: boolean): string {
  if (!gstin) return '—';
  if (!shouldMask || gstin.length < 8) return gstin;
  return `${gstin.slice(0, 4)}******${gstin.slice(-3)}`;
}

export async function getRetailerSettingsDoc(
  wholesalerId: Types.ObjectId | string
): Promise<IWholesalerRetailerSettings> {
  const ws = await Wholesaler.findById(wholesalerId).select('requireRetailerApproval').lean();
  return WholesalerRetailerSettings.findOneAndUpdate(
    { wholesalerId },
    { $setOnInsert: { wholesalerId, requireRetailerApproval: Boolean(ws?.requireRetailerApproval) } },
    { upsert: true, new: true }
  );
}

export async function recordRetailerActivity(params: {
  wholesalerId: Types.ObjectId | string;
  retailerId?: Types.ObjectId | string;
  buyerId: Types.ObjectId | string;
  eventType: string;
  title: string;
  description?: string;
  sourceType: string;
  sourceRef: string;
  metadata?: Record<string, unknown>;
  actorId?: Types.ObjectId | string;
  actorName?: string;
  actorRole?: string;
}) {
  let relId = params.retailerId;
  if (!relId) {
    const rel = await RetailerRelationship.findOne({
      wholesalerId: params.wholesalerId,
      buyerId: params.buyerId,
    })
      .select('_id')
      .lean();
    relId = rel?._id;
  }
  if (!relId) return null;

  return RetailerActivity.create({
    wholesalerId: params.wholesalerId,
    retailerId: relId,
    buyerId: params.buyerId,
    eventType: params.eventType,
    title: params.title,
    description: params.description,
    sourceType: params.sourceType,
    sourceRef: params.sourceRef,
    metadata: params.metadata,
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
  });
}

/**
 * Ensures any buyer who already has B2B orders or credit accounts with this wholesaler
 * is synced cleanly into RetailerRelationship without duplicating existing records.
 */
export async function syncRetailerRelationshipsFromActivity(wholesalerId: Types.ObjectId) {
  const [existingRels, orders, creditAccts] = await Promise.all([
    RetailerRelationship.find({ wholesalerId }).select('buyerId').lean(),
    Order.find({ sellerType: 'wholesaler', sellerId: wholesalerId }).select('buyerId').lean(),
    SupplierCreditAccount.find({ wholesalerId }).select('buyerId').lean(),
  ]);

  const existingSet = new Set(existingRels.map((r) => String(r.buyerId)));
  const discoveredIds = new Set<string>([
    ...orders.map((o) => String(o.buyerId)),
    ...creditAccts.map((c) => String(c.buyerId)),
  ]);
  const missing = Array.from(discoveredIds).filter((id) => !existingSet.has(id));
  if (missing.length === 0) return;

  const [users, profiles, shops] = await Promise.all([
    User.find({ _id: { $in: missing } }).select('fullName mobile email').lean(),
    BusinessProfile.find({ userId: { $in: missing } }).lean(),
    Shop.find({ ownerId: { $in: missing } }).lean(),
  ]);
  const profMap = new Map(profiles.map((p) => [String(p.userId), p]));
  const shopMap = new Map(shops.map((s) => [String(s.ownerId), s]));

  for (const u of users) {
    const bp = profMap.get(String(u._id));
    const sh = shopMap.get(String(u._id));
    try {
      await RetailerRelationship.create({
        wholesalerId,
        buyerId: u._id,
        shopId: sh?._id,
        businessProfileId: bp?._id,
        businessName: bp?.businessName || sh?.name || `${u.fullName} Enterprise`,
        ownerName: bp?.ownerName || u.fullName,
        mobile: u.mobile,
        email: bp?.businessEmail || u.email,
        address: bp?.businessAddress || sh?.address || '',
        city: bp?.city || 'Bhopal',
        state: bp?.state || 'Madhya Pradesh',
        pincode: bp?.pincode || sh?.pincode || '',
        gstin: bp?.gstin || '',
        status: 'active',
        onboardingStage: 'approved',
      });
    } catch {
      // Ignore concurrent duplicate insertion
    }
  }
}

/**
 * Backend-enforced access control verifying whether a retailer/buyer is permitted
 * to view restricted wholesale products, negotiated prices, or place wholesale orders.
 */
export async function assertRetailerEligibleForWholesaler(params: {
  wholesalerId: Types.ObjectId | string;
  buyerId?: Types.ObjectId | string;
  companyName?: string;
  requireRetailerApproval?: boolean;
}) {
  if (!params.buyerId) {
    if (params.requireRetailerApproval) {
      throw new AppError(
        401,
        'Authentication and approved retailer trade relationship required.',
        'RETAILER_APPROVAL_REQUIRED'
      );
    }
    return { rel: null };
  }

  const [rel, settings] = await Promise.all([
    RetailerRelationship.findOne({
      wholesalerId: params.wholesalerId,
      buyerId: params.buyerId,
    }).lean(),
    getRetailerSettingsDoc(params.wholesalerId),
  ]);

  if (rel) {
    if (rel.status === 'blocked' || rel.status === 'rejected') {
      throw new AppError(
        403,
        `Trade access blocked or rejected by ${params.companyName || 'wholesaler'}${rel.blockingReason ? `: ${rel.blockingReason}` : ''}`,
        'RETAILER_BLOCKED'
      );
    }
    if (rel.status === 'inactive' && settings.restrictOrderingWhenInactive) {
      throw new AppError(
        403,
        `Your retailer relationship with ${params.companyName || 'this wholesaler'} is inactive. Request reactivation to resume ordering.`,
        'RETAILER_INACTIVE'
      );
    }
  }

  const approvalRequired = Boolean(params.requireRetailerApproval || settings.requireRetailerApproval);
  if (approvalRequired && (!rel || !['approved', 'active'].includes(rel.status))) {
    throw new AppError(
      403,
      `${params.companyName || 'This wholesaler'} requires retailer approval before accessing wholesale trade or placing orders.`,
      'RETAILER_APPROVAL_REQUIRED'
    );
  }

  return { rel };
}
