import { Types } from 'mongoose';
import { Shop } from '../models/Business.js';
import {
  Payment,
  Refund,
  ShopkeeperCreditAccount,
  ShopkeeperCreditRequest,
  ShopkeeperCreditTransaction,
  ShopkeeperRepaymentObligation,
} from '../models/Finance.js';
import { Order, OrderReturn, PosBill } from '../models/Orders.js';
import {
  IRetailerCustomerRelation,
  RetailerCustomerRelation,
  RetailerCustomerSettings,
  RetailerStaffAuditLog,
} from '../models/RetailerErp.js';
import { User } from '../models/User.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { applyVerifiedCreditRepayment } from './retailerCreditService.js';
import { DomainEventType, publishDomainEvent } from './events.js';

function readCreatedAt(doc: unknown, fallback = new Date()): Date {
  const raw = (doc as { createdAt?: Date | string } | null | undefined)?.createdAt;
  return raw ? new Date(raw) : fallback;
}

export interface CustomerActorContext {
  actorId: Types.ObjectId;
  actorName: string;
  actorRole: string;
  shopId: Types.ObjectId;
  canViewSensitive: boolean;
  canManage: boolean;
  canManageCredit: boolean;
}

const IST_OFFSET_MS = 330 * 60 * 1000;

function istDayBounds(date = new Date()) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const d = shifted.getUTCDate();
  const start = new Date(Date.UTC(y, m, d, 0, 0, 0, 0) - IST_OFFSET_MS);
  const end = new Date(Date.UTC(y, m, d, 23, 59, 59, 999) - IST_OFFSET_MS);
  return { start, end, y, m, d };
}

export function resolveCrmDateWindow(params: {
  preset?: string;
  startDate?: string;
  endDate?: string;
}) {
  const now = new Date();
  const { start: todayStart, end: todayEnd, y, m } = istDayBounds(now);
  const preset = params.preset || 'last_30_days';

  if (preset === 'today') return { preset, from: todayStart, to: todayEnd };
  if (preset === 'yesterday') {
    return {
      preset,
      from: new Date(todayStart.getTime() - 86400000),
      to: new Date(todayStart.getTime() - 1),
    };
  }
  if (preset === 'last_7_days') {
    return { preset, from: new Date(todayStart.getTime() - 6 * 86400000), to: todayEnd };
  }
  if (preset === 'this_month') {
    return { preset, from: new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS), to: todayEnd };
  }
  if (preset === 'last_month') {
    return {
      preset,
      from: new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0) - IST_OFFSET_MS),
      to: new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS - 1),
    };
  }
  if (preset === 'this_year') {
    return { preset, from: new Date(Date.UTC(y, 0, 1, 0, 0, 0, 0) - IST_OFFSET_MS), to: todayEnd };
  }
  if (preset === 'custom' && (params.startDate || params.endDate)) {
    const from = params.startDate ? new Date(`${params.startDate}T00:00:00+05:30`) : new Date(todayStart.getTime() - 29 * 86400000);
    const to = params.endDate ? new Date(`${params.endDate}T23:59:59.999+05:30`) : todayEnd;
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      throw new AppError(400, 'Invalid custom date range', 'INVALID_DATE_RANGE');
    }
    return { preset, from, to };
  }
  return { preset: 'last_30_days', from: new Date(todayStart.getTime() - 29 * 86400000), to: todayEnd };
}

export function maskMobile(mobile?: string): string {
  if (!mobile) return '—';
  const s = String(mobile).trim();
  if (s.length <= 4) return '****';
  return `${s.slice(0, 2)}${'*'.repeat(Math.max(4, s.length - 4))}${s.slice(-2)}`;
}

export function maskEmail(email?: string): string | undefined {
  if (!email) return undefined;
  const parts = String(email).split('@');
  if (parts.length !== 2) return '***';
  const local = parts[0];
  return `${local.slice(0, 1)}***@${parts[1]}`;
}

export function maskGatewayRef(ref?: string): string {
  if (!ref) return '—';
  const s = String(ref).trim();
  if (s.length <= 6) return s;
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

export async function getOrCreateCustomerSettings(shopId: Types.ObjectId | string) {
  return RetailerCustomerSettings.findOneAndUpdate(
    { shopId },
    { $setOnInsert: { shopId } },
    { upsert: true, new: true }
  );
}

async function recordCrmAudit(
  actor: CustomerActorContext,
  action: string,
  targetId: string,
  details?: Record<string, unknown>
) {
  await RetailerStaffAuditLog.create({
    shopId: actor.shopId,
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorRole: actor.actorRole,
    action,
    targetType: 'RetailerCustomer',
    targetId,
    details,
  }).catch(() => undefined);
}

export async function upsertCustomerRelationOnEvent(params: {
  shopId: Types.ObjectId | string;
  customerId: Types.ObjectId | string;
  orderId?: Types.ObjectId | string;
  eventAt?: Date;
  source?: 'b2c_order' | 'pos_bill' | 'khata_credit' | 'manual_sync';
  emitEvents?: DomainEventType[];
  payload?: Record<string, unknown>;
}) {
  const shopObjId = new Types.ObjectId(String(params.shopId));
  const custObjId = new Types.ObjectId(String(params.customerId));
  const now = params.eventAt || new Date();

  const existing = await RetailerCustomerRelation.findOne({ shopId: shopObjId, customerId: custObjId });
  let isNewRelation = false;
  let isFirstOrder = false;

  if (!existing) {
    isNewRelation = true;
    isFirstOrder = Boolean(params.orderId);
    await RetailerCustomerRelation.findOneAndUpdate(
      { shopId: shopObjId, customerId: custObjId },
      {
        $setOnInsert: {
          shopId: shopObjId,
          customerId: custObjId,
          associationSource: params.source || 'b2c_order',
          status: 'active',
          firstOrderId: params.orderId ? new Types.ObjectId(String(params.orderId)) : undefined,
          firstOrderAt: params.orderId ? now : undefined,
          latestOrderId: params.orderId ? new Types.ObjectId(String(params.orderId)) : undefined,
          latestOrderAt: params.orderId ? now : undefined,
          tags: [],
          internalNotes: [],
        },
      },
      { upsert: true, new: true }
    );
  } else if (params.orderId) {
    if (!existing.firstOrderAt) {
      existing.firstOrderId = new Types.ObjectId(String(params.orderId));
      existing.firstOrderAt = now;
      isFirstOrder = true;
    }
    if (!existing.latestOrderAt || now >= existing.latestOrderAt) {
      existing.latestOrderId = new Types.ObjectId(String(params.orderId));
      existing.latestOrderAt = now;
    }
    existing.status = existing.status === 'restricted' ? 'restricted' : 'active';
    await existing.save();
  }

  if (params.emitEvents && params.emitEvents.length > 0) {
    const shop = await Shop.findById(shopObjId).select('ownerId name').lean();
    const targetUserIds = shop?.ownerId ? [String(shop.ownerId)] : [];
    const evts = new Set<DomainEventType>(params.emitEvents);
    if (isNewRelation) evts.add('customer:created');
    if (isFirstOrder) evts.add('customer:first-purchase');
    evts.add('customer:activity-updated');

    for (const evt of evts) {
      await publishDomainEvent({
        eventType: evt,
        aggregateType: 'RetailerCustomer',
        aggregateId: `${String(shopObjId)}:${String(custObjId)}`,
        payload: {
          shopId: String(shopObjId),
          customerId: String(custObjId),
          isNewRelation,
          isFirstOrder,
          ...params.payload,
        },
        targetRoles: ['retail_shopkeeper', 'super_admin', 'admin'],
        targetUserIds,
      }).catch(() => undefined);
    }
  }
}

export async function syncShopCustomerRelations(shopId: Types.ObjectId) {
  const [orderCustIds, creditCustIds, reqCustIds, posCustIds, existingRelations] = await Promise.all([
    Order.distinct('buyerId', { sellerType: 'shop', sellerId: shopId, orderType: 'b2c' }),
    ShopkeeperCreditAccount.distinct('customerId', { shopId }),
    ShopkeeperCreditRequest.distinct('customerId', { shopId }),
    PosBill.distinct('customerId', { shopId, customerId: { $exists: true, $ne: null } }),
    RetailerCustomerRelation.find({ shopId }).select('customerId').lean(),
  ]);

  const existingSet = new Set(existingRelations.map((r) => String(r.customerId)));
  const candidates: Array<{ cid: Types.ObjectId; source: 'b2c_order' | 'pos_bill' | 'khata_credit' }> = [];
  const seen = new Set<string>();

  for (const id of orderCustIds) {
    const s = String(id);
    if (!existingSet.has(s) && !seen.has(s)) {
      seen.add(s);
      candidates.push({ cid: id as Types.ObjectId, source: 'b2c_order' });
    }
  }
  for (const id of creditCustIds) {
    const s = String(id);
    if (!existingSet.has(s) && !seen.has(s)) {
      seen.add(s);
      candidates.push({ cid: id as Types.ObjectId, source: 'khata_credit' });
    }
  }
  for (const id of reqCustIds) {
    const s = String(id);
    if (!existingSet.has(s) && !seen.has(s)) {
      seen.add(s);
      candidates.push({ cid: id as Types.ObjectId, source: 'khata_credit' });
    }
  }
  for (const id of posCustIds) {
    if (!id) continue;
    const s = String(id);
    if (!existingSet.has(s) && !seen.has(s)) {
      seen.add(s);
      candidates.push({ cid: id as Types.ObjectId, source: 'pos_bill' });
    }
  }

  if (candidates.length > 0) {
    await RetailerCustomerRelation.bulkWrite(
      candidates.map((c) => ({
        updateOne: {
          filter: { shopId, customerId: c.cid },
          update: {
            $setOnInsert: {
              shopId,
              customerId: c.cid,
              associationSource: c.source,
              status: 'active',
              tags: [],
              internalNotes: [],
            },
          },
          upsert: true,
        },
      })),
      { ordered: false }
    ).catch(() => undefined);
  }
}

export interface ComputedCustomerSummary {
  customerId: string;
  customerCode: string;
  fullName: string;
  profilePhotoUrl?: string;
  mobile: string;
  email?: string;
  city?: string;
  pincode?: string;
  registeredAt?: Date;
  accountStatus: string;
  relationStatus: string;
  totalOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  returnedOrders: number;
  qualifyingOrdersCount: number;
  grossOrderValuePaise: number;
  totalDiscountsPaise: number;
  totalRefundsPaise: number;
  netPurchaseValuePaise: number;
  averageOrderValuePaise: number;
  lifetimeValuePaise: number;
  purchaseFrequencyDays?: number;
  cashAndDigitalPaidPaise: number;
  creditUsedOrderPaise: number;
  firstPurchaseAt?: Date;
  firstOrderId?: string;
  firstOrderNumber?: string;
  firstOrderAmountPaise?: number;
  lastPurchaseAt?: Date;
  latestOrderId?: string;
  latestOrderNumber?: string;
  lastActivityAt?: Date;
  customerType: 'new' | 'regular' | 'occasional' | 'inactive' | 'prospect';
  segments: string[];
  tags: string[];
  creditAccountId?: string;
  creditLimitPaise: number;
  creditOutstandingPaise: number;
  availableCreditPaise: number;
  overdueAmountPaise: number;
  creditFacilityStatus: string;
  creditEligibilityStatus:
    | 'Not Evaluated'
    | 'Eligible'
    | 'Pending Review'
    | 'Approved'
    | 'Rejected'
    | 'Suspended'
    | 'Not Eligible'
    | 'Overdue – Restricted';
  nextDueDate?: Date;
  pendingCreditRequestId?: string;
  notesCount: number;
}

async function computeShopCustomersDataset(actor: CustomerActorContext) {
  await syncShopCustomerRelations(actor.shopId);

  const [settings, relations, orders, posBills, creditAccounts, creditRequests, obligations, returns] =
    await Promise.all([
      getOrCreateCustomerSettings(actor.shopId),
      RetailerCustomerRelation.find({ shopId: actor.shopId }).lean(),
      Order.find({ sellerType: 'shop', sellerId: actor.shopId, orderType: 'b2c' })
        .select(
          'orderNumber buyerId totalPaise subtotalPaise discountPaise taxPaise deliveryFeePaise status paymentMode paymentStatus deliveryAddress returnStatus createdAt deliveredAt updatedAt'
        )
        .sort({ createdAt: 1 })
        .lean(),
      PosBill.find({ shopId: actor.shopId, customerId: { $exists: true, $ne: null } })
        .select('billNumber customerId totalPaise discountPaise paymentMode createdAt')
        .lean(),
      ShopkeeperCreditAccount.find({ shopId: actor.shopId }).lean(),
      ShopkeeperCreditRequest.find({ shopId: actor.shopId }).sort({ createdAt: -1 }).lean(),
      ShopkeeperRepaymentObligation.find({
        shopId: actor.shopId,
        status: { $in: ['open', 'partial', 'overdue'] },
        remainingPaise: { $gt: 0 },
      }).lean(),
      OrderReturn.find({ shopId: actor.shopId }).select('customerId orderId status requestedAmountPaise').lean(),
    ]);

  const orderIds = orders.map((o) => o._id);
  const [refunds, payments] = await Promise.all([
    orderIds.length > 0
      ? Refund.find({ orderId: { $in: orderIds }, status: { $in: ['successful', 'processed'] } })
          .select('orderId requesterId amountPaise')
          .lean()
      : [],
    orderIds.length > 0
      ? Payment.find({ orderId: { $in: orderIds } })
          .select('orderId payerId amountPaise mode status gatewayPaymentId paymentRef createdAt updatedAt')
          .lean()
      : [],
  ]);

  const customerIds = relations.map((r) => r.customerId);
  const users = await User.find({ _id: { $in: customerIds } })
    .select('fullName mobile email profilePhotoUrl status deliveryLocation createdAt lastActiveAt')
    .lean();

  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const relationMap = new Map(relations.map((r) => [String(r.customerId), r]));
  const creditAcctMap = new Map(creditAccounts.map((a) => [String(a.customerId), a]));

  const refundByOrder = new Map<string, number>();
  for (const rf of refunds) {
    const oid = String(rf.orderId);
    refundByOrder.set(oid, (refundByOrder.get(oid) || 0) + Number(rf.amountPaise || 0));
  }

  const now = new Date();
  const newWindowCutoff = new Date(now.getTime() - settings.newCustomerWindowDays * 86400000);
  const regularEvalCutoff = new Date(now.getTime() - settings.regularEvaluationDays * 86400000);
  const regularRecentCutoff = new Date(now.getTime() - settings.regularRecentActivityDays * 86400000);
  const inactiveCutoff = new Date(now.getTime() - settings.inactiveAfterDays * 86400000);

  const maskSensitive = !actor.canViewSensitive && settings.maskContactForBasicStaff;

  const ordersByCust = new Map<string, typeof orders>();
  for (const o of orders) {
    const cid = String(o.buyerId);
    const list = ordersByCust.get(cid) || [];
    list.push(o);
    ordersByCust.set(cid, list);
  }

  const posByCust = new Map<string, typeof posBills>();
  for (const pb of posBills) {
    if (!pb.customerId) continue;
    const cid = String(pb.customerId);
    const list = posByCust.get(cid) || [];
    list.push(pb);
    posByCust.set(cid, list);
  }

  const reqByCust = new Map<string, typeof creditRequests>();
  for (const rq of creditRequests) {
    const cid = String(rq.customerId);
    const list = reqByCust.get(cid) || [];
    list.push(rq);
    reqByCust.set(cid, list);
  }

  const obligationsByCust = new Map<string, typeof obligations>();
  for (const ob of obligations) {
    const cid = String(ob.customerId);
    const list = obligationsByCust.get(cid) || [];
    list.push(ob);
    obligationsByCust.set(cid, list);
  }

  const returnsByCust = new Map<string, typeof returns>();
  for (const rt of returns) {
    const cid = String(rt.customerId);
    const list = returnsByCust.get(cid) || [];
    list.push(rt);
    returnsByCust.set(cid, list);
  }

  const summaries: ComputedCustomerSummary[] = [];

  for (const rel of relations) {
    const cid = String(rel.customerId);
    const u = userMap.get(cid);
    if (!u) continue;

    const cOrders = ordersByCust.get(cid) || [];
    const cPos = posByCust.get(cid) || [];
    const cReqs = reqByCust.get(cid) || [];
    const cObs = obligationsByCust.get(cid) || [];
    const cRets = returnsByCust.get(cid) || [];
    const acct = creditAcctMap.get(cid);

    let completedOrders = 0;
    let cancelledOrders = 0;
    let grossOrderValuePaise = 0;
    let totalDiscountsPaise = 0;
    let totalRefundsPaise = 0;
    let cashAndDigitalPaidPaise = 0;
    let creditUsedOrderPaise = 0;
    let qualifyingOrdersCount = 0;
    let completedInEvalWindow = 0;

    let firstQualOrder: (typeof orders)[number] | undefined;
    let lastQualOrder: (typeof orders)[number] | undefined;
    let lastActivityAt: Date | undefined = rel.updatedAt;

    for (const o of cOrders) {
      const oDt = o.createdAt ? new Date(o.createdAt) : now;
      if (!lastActivityAt || oDt > lastActivityAt) lastActivityAt = oDt;

      const refundedAmt = refundByOrder.get(String(o._id)) || 0;
      totalRefundsPaise += refundedAmt;

      const isCancelledOrRejected = o.status === 'cancelled' || o.status === 'rejected';
      const isFullyRefunded = o.status === 'refunded' || refundedAmt >= (o.totalPaise || 0);

      if (isCancelledOrRejected) {
        cancelledOrders += 1;
        continue;
      }

      if (!isFullyRefunded) {
        qualifyingOrdersCount += 1;
        if (!firstQualOrder) firstQualOrder = o;
        lastQualOrder = o;
        grossOrderValuePaise += Number(o.totalPaise || 0);
        totalDiscountsPaise += Number(o.discountPaise || 0);

        if (o.status === 'delivered') {
          completedOrders += 1;
          if (oDt >= regularEvalCutoff) completedInEvalWindow += 1;
        }

        if (o.paymentMode === 'shopkeeper_credit') {
          creditUsedOrderPaise += Number(o.totalPaise || 0);
        } else if (o.paymentStatus === 'paid') {
          cashAndDigitalPaidPaise += Math.max(0, Number(o.totalPaise || 0) - refundedAmt);
        }
      }
    }

    // Include linked POS bills into completed/net purchase value cleanly
    for (const pb of cPos) {
      const pbDt = readCreatedAt(pb, now);
      if (!lastActivityAt || pbDt > lastActivityAt) lastActivityAt = pbDt;
      qualifyingOrdersCount += 1;
      completedOrders += 1;
      if (pbDt >= regularEvalCutoff) completedInEvalWindow += 1;
      grossOrderValuePaise += Number(pb.totalPaise || 0);
      totalDiscountsPaise += Number(pb.discountPaise || 0);
      if (pb.paymentMode === 'shopkeeper_credit') {
        creditUsedOrderPaise += Number(pb.totalPaise || 0);
      } else {
        cashAndDigitalPaidPaise += Number(pb.totalPaise || 0);
      }
    }

    const netPurchaseValuePaise = Math.max(0, grossOrderValuePaise - totalRefundsPaise);
    const totalOrders = cOrders.length + cPos.length;
    const returnedOrders = cRets.length;
    const averageOrderValuePaise =
      qualifyingOrdersCount > 0 ? Math.round(netPurchaseValuePaise / qualifyingOrdersCount) : 0;

    const firstPurchaseAt = firstQualOrder?.createdAt
      ? new Date(firstQualOrder.createdAt)
      : rel.firstOrderAt
        ? new Date(rel.firstOrderAt)
        : undefined;
    const lastPurchaseAt = lastQualOrder?.createdAt
      ? new Date(lastQualOrder.createdAt)
      : rel.latestOrderAt
        ? new Date(rel.latestOrderAt)
        : undefined;

    let purchaseFrequencyDays: number | undefined;
    if (qualifyingOrdersCount >= 2 && firstPurchaseAt && lastPurchaseAt && lastPurchaseAt > firstPurchaseAt) {
      purchaseFrequencyDays = Math.max(
        1,
        Math.round((lastPurchaseAt.getTime() - firstPurchaseAt.getTime()) / (86400000 * (qualifyingOrdersCount - 1)))
      );
    }

    // Credit integration with ShopkeeperCreditAccount + Obligations
    const creditLimitPaise = acct?.creditLimitPaise || 0;
    const creditOutstandingPaise = acct?.outstandingPaise || 0;
    const availableCreditPaise = acct ? Math.max(0, creditLimitPaise - creditOutstandingPaise) : 0;
    const overdueObs = cObs.filter((ob) => ob.status === 'overdue' || new Date(ob.dueDate) < now);
    const overdueAmountPaise = overdueObs.reduce((s, ob) => s + Number(ob.remainingPaise || 0), 0);
    const openObs = cObs
      .filter((ob) => Number(ob.remainingPaise || 0) > 0)
      .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());
    const nextDueDate = openObs[0]?.dueDate ? new Date(openObs[0].dueDate) : acct?.nextDueDate;

    const latestReq = cReqs[0];
    const hasPendingReq = cReqs.some((r) => ['pending', 'under_review', 'more_info_required'].includes(r.status));
    const creditFacilityStatus = acct ? acct.facilityStatus || acct.status : 'none';

    let creditEligibilityStatus: ComputedCustomerSummary['creditEligibilityStatus'] = 'Not Evaluated';
    if (overdueAmountPaise > 0) {
      creditEligibilityStatus = 'Overdue – Restricted';
    } else if (rel.manualCreditRestriction?.restricted || creditFacilityStatus === 'suspended' || acct?.status === 'blocked') {
      creditEligibilityStatus = 'Suspended';
    } else if (acct && ['active', 'approved'].includes(creditFacilityStatus) && acct.isCustomerVerified) {
      creditEligibilityStatus = 'Approved';
    } else if (hasPendingReq) {
      creditEligibilityStatus = 'Pending Review';
    } else if (latestReq?.status === 'rejected' || creditFacilityStatus === 'rejected') {
      creditEligibilityStatus = 'Rejected';
    } else if (
      completedOrders >= settings.creditEligibilityMinOrders &&
      netPurchaseValuePaise >= settings.creditEligibilityMinSpendPaise
    ) {
      creditEligibilityStatus = 'Eligible';
    } else if (totalOrders > 0) {
      creditEligibilityStatus = 'Not Eligible';
    }

    // Dynamic segmentation (settings-driven)
    const isRegular =
      completedInEvalWindow >= settings.regularMinCompletedOrders &&
      Boolean(lastPurchaseAt && lastPurchaseAt >= regularRecentCutoff);
    const isNew =
      !isRegular &&
      qualifyingOrdersCount >= 1 &&
      Boolean(firstPurchaseAt && firstPurchaseAt >= newWindowCutoff);
    const isInactive =
      (lastPurchaseAt ? lastPurchaseAt < inactiveCutoff : (rel.createdAt || now) < inactiveCutoff) ||
      rel.status === 'inactive';

    let customerType: ComputedCustomerSummary['customerType'] = 'occasional';
    if (totalOrders === 0) customerType = 'prospect';
    else if (isRegular) customerType = 'regular';
    else if (isNew) customerType = 'new';
    else if (isInactive) customerType = 'inactive';

    const segments: string[] = [];
    if (isNew) segments.push('new_customers');
    if (isRegular) segments.push('regular_customers');
    if (netPurchaseValuePaise >= settings.highValueMinSpentPaise) segments.push('high_value');
    if (qualifyingOrdersCount >= settings.regularMinCompletedOrders) segments.push('frequent_buyers');
    if (isInactive) segments.push('inactive_customers');
    else segments.push('recently_active');
    if (acct && ['active', 'approved'].includes(creditFacilityStatus)) segments.push('credit_customers');
    if (overdueAmountPaise > 0) segments.push('overdue_credit');
    if (purchaseFrequencyDays && purchaseFrequencyDays <= 14) segments.push('high_frequency');
    else if (qualifyingOrdersCount > 0) segments.push('low_frequency');

    const lastOrderAddr = cOrders[cOrders.length - 1]?.deliveryAddress;
    const city = lastOrderAddr?.city || u.deliveryLocation?.city;
    const pincode = lastOrderAddr?.pincode || u.deliveryLocation?.pincode;

    summaries.push({
      customerId: cid,
      customerCode: `CUS-${cid.slice(-6).toUpperCase()}`,
      fullName: u.fullName,
      profilePhotoUrl: u.profilePhotoUrl,
      mobile: maskSensitive ? maskMobile(u.mobile) : u.mobile,
      email: u.email ? (maskSensitive ? maskEmail(u.email) : u.email) : undefined,
      city,
      pincode,
      registeredAt: u.createdAt,
      accountStatus: u.status,
      relationStatus: rel.status,
      totalOrders,
      completedOrders,
      cancelledOrders,
      returnedOrders,
      qualifyingOrdersCount,
      grossOrderValuePaise,
      totalDiscountsPaise,
      totalRefundsPaise,
      netPurchaseValuePaise,
      averageOrderValuePaise,
      lifetimeValuePaise: netPurchaseValuePaise,
      purchaseFrequencyDays,
      cashAndDigitalPaidPaise,
      creditUsedOrderPaise,
      firstPurchaseAt,
      firstOrderId: firstQualOrder ? String(firstQualOrder._id) : undefined,
      firstOrderNumber: firstQualOrder?.orderNumber,
      firstOrderAmountPaise: firstQualOrder?.totalPaise,
      lastPurchaseAt,
      latestOrderId: lastQualOrder ? String(lastQualOrder._id) : undefined,
      latestOrderNumber: lastQualOrder?.orderNumber,
      lastActivityAt,
      customerType,
      segments,
      tags: rel.tags || [],
      creditAccountId: acct ? String(acct._id) : undefined,
      creditLimitPaise,
      creditOutstandingPaise,
      availableCreditPaise,
      overdueAmountPaise,
      creditFacilityStatus,
      creditEligibilityStatus,
      nextDueDate,
      pendingCreditRequestId: hasPendingReq ? String(cReqs.find((r) => ['pending', 'under_review', 'more_info_required'].includes(r.status))?._id || '') : undefined,
      notesCount: (rel.internalNotes || []).filter((n) => !n.isDeleted).length,
    });
  }

  return {
    settings,
    summaries,
    orders,
    payments,
    refunds,
    creditAccounts,
    creditRequests,
    obligations,
    relationMap,
    userMap,
    maskSensitive,
  };
}

export async function getRetailerCustomerDashboard(
  actor: CustomerActorContext,
  query: { datePreset?: string; startDate?: string; endDate?: string }
) {
  const { preset, from, to } = resolveCrmDateWindow({
    preset: query.datePreset,
    startDate: query.startDate,
    endDate: query.endDate,
  });

  const ds = await computeShopCustomersDataset(actor);
  const now = new Date();
  const { start: todayStart, end: todayEnd, y, m } = istDayBounds(now);
  const monthStart = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS);

  const inWindowOrders = ds.orders.filter((o) => {
    const dt = o.createdAt ? new Date(o.createdAt) : now;
    return dt >= from && dt <= to;
  });
  const todayOrders = ds.orders.filter((o) => {
    const dt = o.createdAt ? new Date(o.createdAt) : now;
    return dt >= todayStart && dt <= todayEnd && !['cancelled', 'rejected'].includes(o.status);
  });
  const monthOrders = ds.orders.filter((o) => {
    const dt = o.createdAt ? new Date(o.createdAt) : now;
    return dt >= monthStart && dt <= todayEnd && !['cancelled', 'rejected'].includes(o.status);
  });

  const qualifyingWindowOrders = inWindowOrders.filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status));
  const totalSalesPaise = qualifyingWindowOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);
  const todaySalesPaise = todayOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);
  const monthlySalesPaise = monthOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);

  const activeCustomers = ds.summaries.filter((c) => c.customerType !== 'inactive');
  const withOrders = ds.summaries.filter((c) => c.totalOrders > 0);
  const avgLtv =
    withOrders.length > 0
      ? Math.round(withOrders.reduce((s, c) => s + c.lifetimeValuePaise, 0) / withOrders.length)
      : 0;
  const avgOrderVal =
    qualifyingWindowOrders.length > 0 ? Math.round(totalSalesPaise / qualifyingWindowOrders.length) : 0;

  const totalPaymentsReceivedPaise = ds.orders
    .filter((o) => {
      const dt = o.createdAt ? new Date(o.createdAt) : now;
      return dt >= from && dt <= to && o.paymentStatus === 'paid' && o.paymentMode !== 'shopkeeper_credit';
    })
    .reduce((s, o) => s + Number(o.totalPaise || 0), 0);

  const kpis = {
    totalCustomers: ds.summaries.length,
    newCustomers: ds.summaries.filter((c) => c.customerType === 'new').length,
    activeCustomers: activeCustomers.length,
    regularCustomers: ds.summaries.filter((c) => c.customerType === 'regular').length,
    inactiveCustomers: ds.summaries.filter((c) => c.customerType === 'inactive').length,
    customersWithOrders: withOrders.length,
    customersWithoutOrders: ds.summaries.filter((c) => c.totalOrders === 0).length,
    todaysNewCustomers: ds.summaries.filter(
      (c) => c.firstPurchaseAt && c.firstPurchaseAt >= todayStart && c.firstPurchaseAt <= todayEnd
    ).length,
    monthlyNewCustomers: ds.summaries.filter(
      (c) => c.firstPurchaseAt && c.firstPurchaseAt >= monthStart && c.firstPurchaseAt <= todayEnd
    ).length,
    totalPurchaseOrders: qualifyingWindowOrders.length,
    totalCustomerSalesPaise: totalSalesPaise,
    todaysCustomerSalesPaise: todaySalesPaise,
    monthlyCustomerSalesPaise: monthlySalesPaise,
    averageOrderValuePaise: avgOrderVal,
    averageCustomerLifetimeValuePaise: avgLtv,
    totalCreditEligibleCustomers: ds.summaries.filter((c) => ['Eligible', 'Approved'].includes(c.creditEligibilityStatus)).length,
    customersWithActiveCredit: ds.summaries.filter((c) => ['active', 'approved'].includes(c.creditFacilityStatus)).length,
    totalCreditOutstandingPaise: ds.summaries.reduce((s, c) => s + c.creditOutstandingPaise, 0),
    overdueCreditAmountPaise: ds.summaries.reduce((s, c) => s + c.overdueAmountPaise, 0),
    totalPaymentsReceivedPaise,
  };

  // Chart 1: Customer Registration / First-Association Trends
  const regMap = new Map<string, { date: string; acquired: number }>();
  for (const c of ds.summaries) {
    const dtRef = c.firstPurchaseAt || c.registeredAt;
    if (!dtRef || dtRef < from || dtRef > to) continue;
    const key = new Date(dtRef.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
    const cur = regMap.get(key) || { date: key, acquired: 0 };
    cur.acquired += 1;
    regMap.set(key, cur);
  }
  const registrationTrends = Array.from(regMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  // Chart 2: New vs Regular Customers
  const newVsRegular = [
    { segment: 'New', count: kpis.newCustomers },
    { segment: 'Regular', count: kpis.regularCustomers },
    { segment: 'Occasional', count: ds.summaries.filter((c) => c.customerType === 'occasional').length },
    { segment: 'Inactive', count: kpis.inactiveCustomers },
  ];

  // Chart 3 & 4: Daily Customer Sales & Monthly Customer Revenue
  const dailySalesMap = new Map<string, { date: string; salesPaise: number; orders: number }>();
  for (const o of qualifyingWindowOrders) {
    const key = new Date(new Date(o.createdAt || now).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
    const cur = dailySalesMap.get(key) || { date: key, salesPaise: 0, orders: 0 };
    cur.salesPaise += Number(o.totalPaise || 0);
    cur.orders += 1;
    dailySalesMap.set(key, cur);
  }
  const dailyCustomerSales = Array.from(dailySalesMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((x) => ({ date: x.date, salesRupees: Number((x.salesPaise / 100).toFixed(2)), orders: x.orders }));

  const sixMonthsAgo = new Date(Date.UTC(y, m - 5, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
  const monthlyRevMap = new Map<string, { month: string; revenuePaise: number; orders: number }>();
  for (const o of ds.orders) {
    if (['cancelled', 'rejected', 'refunded'].includes(o.status)) continue;
    const dt = o.createdAt ? new Date(o.createdAt) : now;
    if (dt < sixMonthsAgo || dt > todayEnd) continue;
    const key = new Date(dt.getTime() + IST_OFFSET_MS).toISOString().slice(0, 7);
    const cur = monthlyRevMap.get(key) || { month: key, revenuePaise: 0, orders: 0 };
    cur.revenuePaise += Number(o.totalPaise || 0);
    cur.orders += 1;
    monthlyRevMap.set(key, cur);
  }
  const monthlyCustomerRevenue = Array.from(monthlyRevMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((x) => ({ month: x.month, revenueRupees: Number((x.revenuePaise / 100).toFixed(2)), orders: x.orders }));

  // Chart 5: Customer Purchase Frequency buckets
  const purchaseFrequency = [
    { bucket: '1 Order', customers: ds.summaries.filter((c) => c.qualifyingOrdersCount === 1).length },
    { bucket: '2-3 Orders', customers: ds.summaries.filter((c) => c.qualifyingOrdersCount >= 2 && c.qualifyingOrdersCount <= 3).length },
    { bucket: '4-7 Orders', customers: ds.summaries.filter((c) => c.qualifyingOrdersCount >= 4 && c.qualifyingOrdersCount <= 7).length },
    { bucket: '8+ Orders', customers: ds.summaries.filter((c) => c.qualifyingOrdersCount >= 8).length },
  ];

  // Chart 6: Top Customers by Purchase Value
  const topCustomers = [...ds.summaries]
    .filter((c) => c.netPurchaseValuePaise > 0)
    .sort((a, b) => b.netPurchaseValuePaise - a.netPurchaseValuePaise)
    .slice(0, 8)
    .map((c) => ({
      name: c.fullName,
      purchaseRupees: Number((c.netPurchaseValuePaise / 100).toFixed(2)),
      orders: c.qualifyingOrdersCount,
    }));

  // Chart 7: Customer Order Distribution (by status)
  const ordDistMap = new Map<string, number>();
  for (const o of inWindowOrders) {
    ordDistMap.set(o.status, (ordDistMap.get(o.status) || 0) + 1);
  }
  const orderDistribution = Array.from(ordDistMap.entries()).map(([status, count]) => ({ status, count }));

  // Chart 8: Payment Method Distribution
  const payDistMap = new Map<string, { method: string; count: number; amountPaise: number }>();
  for (const o of inWindowOrders) {
    if (['cancelled', 'rejected'].includes(o.status)) continue;
    const cur = payDistMap.get(o.paymentMode) || { method: o.paymentMode, count: 0, amountPaise: 0 };
    cur.count += 1;
    cur.amountPaise += Number(o.totalPaise || 0);
    payDistMap.set(o.paymentMode, cur);
  }
  const paymentMethodDistribution = Array.from(payDistMap.values()).map((x) => ({
    method: x.method,
    count: x.count,
    amountRupees: Number((x.amountPaise / 100).toFixed(2)),
  }));

  // Chart 9: Credit Outstanding Trends (credit issued vs repayments by day from Khata txns)
  const creditTxns = await ShopkeeperCreditTransaction.find({
    shopId: actor.shopId,
    createdAt: { $gte: from, $lte: to },
  })
    .sort({ createdAt: 1 })
    .lean();
  const credTrendMap = new Map<string, { date: string; issuedPaise: number; repaidPaise: number; balancePaise: number }>();
  for (const ct of creditTxns) {
    const dt = readCreatedAt(ct, now);
    const key = new Date(dt.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
    const cur = credTrendMap.get(key) || { date: key, issuedPaise: 0, repaidPaise: 0, balancePaise: 0 };
    if (ct.type === 'credit_sale') cur.issuedPaise += Number(ct.amountPaise || 0);
    if (['repayment', 'partial_repayment', 'full_repayment'].includes(ct.type)) cur.repaidPaise += Number(ct.amountPaise || 0);
    cur.balancePaise = Number(ct.balanceAfterPaise || cur.balancePaise);
    credTrendMap.set(key, cur);
  }
  const creditOutstandingTrends = Array.from(credTrendMap.values()).map((x) => ({
    date: x.date,
    issuedRupees: Number((x.issuedPaise / 100).toFixed(2)),
    repaidRupees: Number((x.repaidPaise / 100).toFixed(2)),
    outstandingRupees: Number((x.balancePaise / 100).toFixed(2)),
  }));

  // Chart 10: Customer Retention Trends (Monthly New vs Repeat buyers)
  const retMap = new Map<string, { month: string; newBuyers: Set<string>; repeatBuyers: Set<string> }>();
  const firstOrderMonthByCust = new Map<string, string>();
  for (const c of ds.summaries) {
    if (c.firstPurchaseAt) {
      firstOrderMonthByCust.set(
        c.customerId,
        new Date(c.firstPurchaseAt.getTime() + IST_OFFSET_MS).toISOString().slice(0, 7)
      );
    }
  }
  for (const o of ds.orders) {
    if (['cancelled', 'rejected', 'refunded'].includes(o.status)) continue;
    const dt = o.createdAt ? new Date(o.createdAt) : now;
    if (dt < sixMonthsAgo || dt > todayEnd) continue;
    const mo = new Date(dt.getTime() + IST_OFFSET_MS).toISOString().slice(0, 7);
    const cur = retMap.get(mo) || { month: mo, newBuyers: new Set<string>(), repeatBuyers: new Set<string>() };
    const cid = String(o.buyerId);
    if (firstOrderMonthByCust.get(cid) === mo) cur.newBuyers.add(cid);
    else cur.repeatBuyers.add(cid);
    retMap.set(mo, cur);
  }
  const retentionTrends = Array.from(retMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((x) => ({
      month: x.month,
      newCustomers: x.newBuyers.size,
      returningCustomers: x.repeatBuyers.size,
    }));

  return {
    window: { preset, from, to },
    kpis,
    charts: {
      registrationTrends,
      newVsRegular,
      dailyCustomerSales,
      monthlyCustomerRevenue,
      purchaseFrequency,
      topCustomers,
      orderDistribution,
      paymentMethodDistribution,
      creditOutstandingTrends,
      retentionTrends,
    },
  };
}

export async function listRetailerCustomers(
  actor: CustomerActorContext,
  query: {
    filter?: string;
    segment?: string;
    search?: string;
    sortBy?: string;
    datePreset?: string;
    startDate?: string;
    endDate?: string;
    minSpendPaise?: number;
    page?: number;
    limit?: number;
  }
) {
  const ds = await computeShopCustomersDataset(actor);
  let rows = ds.summaries;

  // Optional search including Order ID match
  if (query.search?.trim()) {
    const rawQ = query.search.trim().toLowerCase();
    const matchedOrderCustomerIds = new Set(
      ds.orders
        .filter((o) => o.orderNumber.toLowerCase().includes(rawQ))
        .map((o) => String(o.buyerId))
    );
    rows = rows.filter((c) => {
      const u = ds.userMap.get(c.customerId);
      const unmaskedMobile = u?.mobile?.toLowerCase() || '';
      const unmaskedEmail = u?.email?.toLowerCase() || '';
      return (
        c.fullName.toLowerCase().includes(rawQ) ||
        c.customerCode.toLowerCase().includes(rawQ) ||
        c.customerId.toLowerCase().includes(rawQ) ||
        c.mobile.toLowerCase().includes(rawQ) ||
        (actor.canViewSensitive && unmaskedMobile.includes(rawQ)) ||
        (actor.canViewSensitive && unmaskedEmail.includes(rawQ)) ||
        matchedOrderCustomerIds.has(c.customerId)
      );
    });
  }

  const f = query.filter || 'all';
  if (f === 'new') rows = rows.filter((c) => c.customerType === 'new');
  else if (f === 'regular') rows = rows.filter((c) => c.customerType === 'regular');
  else if (f === 'active') rows = rows.filter((c) => c.customerType !== 'inactive');
  else if (f === 'inactive') rows = rows.filter((c) => c.customerType === 'inactive');
  else if (f === 'with_orders') rows = rows.filter((c) => c.totalOrders > 0);
  else if (f === 'without_orders') rows = rows.filter((c) => c.totalOrders === 0);
  else if (f === 'credit_eligible') rows = rows.filter((c) => ['Eligible', 'Approved'].includes(c.creditEligibilityStatus));
  else if (f === 'credit_outstanding') rows = rows.filter((c) => c.creditOutstandingPaise > 0);
  else if (f === 'overdue') rows = rows.filter((c) => c.overdueAmountPaise > 0);

  if (query.segment && query.segment !== 'all') {
    rows = rows.filter((c) => c.segments.includes(query.segment!));
  }

  if (typeof query.minSpendPaise === 'number' && query.minSpendPaise > 0) {
    rows = rows.filter((c) => c.netPurchaseValuePaise >= query.minSpendPaise!);
  }

  if (query.datePreset || query.startDate || query.endDate) {
    const { from, to } = resolveCrmDateWindow({
      preset: query.datePreset,
      startDate: query.startDate,
      endDate: query.endDate,
    });
    rows = rows.filter((c) => {
      const refDt = f === 'new' ? c.firstPurchaseAt : c.lastPurchaseAt || c.registeredAt;
      return refDt ? refDt >= from && refDt <= to : false;
    });
  }

  const sort = query.sortBy || 'recent_purchase';
  rows = [...rows].sort((a, b) => {
    if (sort === 'newest') return (b.firstPurchaseAt?.getTime() || b.registeredAt?.getTime() || 0) - (a.firstPurchaseAt?.getTime() || a.registeredAt?.getTime() || 0);
    if (sort === 'oldest') return (a.firstPurchaseAt?.getTime() || a.registeredAt?.getTime() || 0) - (b.firstPurchaseAt?.getTime() || b.registeredAt?.getTime() || 0);
    if (sort === 'highest_value') return b.netPurchaseValuePaise - a.netPurchaseValuePaise;
    if (sort === 'lowest_value') return a.netPurchaseValuePaise - b.netPurchaseValuePaise;
    if (sort === 'most_orders') return b.totalOrders - a.totalOrders;
    if (sort === 'highest_credit') return b.creditOutstandingPaise - a.creditOutstandingPaise;
    return (b.lastPurchaseAt?.getTime() || 0) - (a.lastPurchaseAt?.getTime() || 0);
  });

  const page = Math.max(1, Number(query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit || 20)));
  const total = rows.length;
  const items = rows.slice((page - 1) * limit, page * limit);

  return {
    items,
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    settings: ds.settings,
  };
}

async function assertCustomerRelationOrThrow(shopId: Types.ObjectId, customerId: string) {
  if (!Types.ObjectId.isValid(customerId)) {
    throw new AppError(404, 'Customer record not found for this store', 'CUSTOMER_NOT_FOUND');
  }
  await syncShopCustomerRelations(shopId);
  const rel = await RetailerCustomerRelation.findOne({ shopId, customerId });
  if (!rel) {
    throw new AppError(404, 'Customer is not associated with your store', 'CUSTOMER_NOT_ASSOCIATED');
  }
  return rel;
}

export async function getRetailerCustomerProfile(actor: CustomerActorContext, customerId: string) {
  await assertCustomerRelationOrThrow(actor.shopId, customerId);
  const ds = await computeShopCustomersDataset(actor);
  const summary = ds.summaries.find((c) => c.customerId === customerId);
  if (!summary) throw new AppError(404, 'Customer record not found', 'CUSTOMER_NOT_FOUND');

  const rel = ds.relationMap.get(customerId) as IRetailerCustomerRelation | undefined;
  const cOrders = ds.orders.filter((o) => String(o.buyerId) === customerId).reverse();
  const cPayments = ds.payments.filter((p) => String(p.payerId) === customerId);
  const cCredit = await getRetailerCustomerCreditDetail(actor, customerId);
  const activity = await getRetailerCustomerActivity(actor, customerId);

  if (ds.settings.auditSensitiveReads && actor.canViewSensitive) {
    await recordCrmAudit(actor, 'VIEW_CUSTOMER_PROFILE', summary.customerCode, { customerId });
  }

  const paymentSummary = {
    totalPayments: cPayments.length + cOrders.filter((o) => o.paymentMode === 'cash' && o.paymentStatus === 'paid').length,
    successfulPayments: cPayments.filter((p) => p.status === 'verified').length + cOrders.filter((o) => o.paymentMode === 'cash' && o.paymentStatus === 'paid').length,
    pendingPayments: cOrders.filter((o) => o.paymentStatus === 'pending' && !['cancelled', 'rejected'].includes(o.status)).length,
    failedPayments: cPayments.filter((p) => p.status === 'failed').length,
    refundedPayments: ds.refunds.filter((r) => String(r.requesterId) === customerId).length,
    methods: Array.from(new Set(cOrders.map((o) => o.paymentMode))),
    latestTransactionAt: cOrders[0]?.createdAt,
  };

  return {
    summary,
    orders: cOrders.slice(0, 20),
    payments: cPayments.slice(0, 20).map((p) => ({
      ...p,
      gatewayPaymentId: maskGatewayRef(p.gatewayPaymentId),
    })),
    paymentSummary,
    credit: cCredit,
    activity: activity.slice(0, 25),
    internalNotes: (rel?.internalNotes || []).filter((n) => !n.isDeleted).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    tags: rel?.tags || [],
  };
}

export async function getRetailerCustomerPurchases(
  actor: CustomerActorContext,
  customerId: string,
  query: { search?: string; status?: string; paymentStatus?: string; sortDir?: string; page?: number; limit?: number }
) {
  await assertCustomerRelationOrThrow(actor.shopId, customerId);
  const filter: Record<string, unknown> = {
    sellerType: 'shop',
    sellerId: actor.shopId,
    buyerId: new Types.ObjectId(customerId),
    orderType: 'b2c',
  };
  if (query.status && query.status !== 'all') filter.status = query.status;
  if (query.paymentStatus && query.paymentStatus !== 'all') filter.paymentStatus = query.paymentStatus;
  if (query.search?.trim()) {
    const q = new RegExp(query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ orderNumber: q }, { invoiceNumber: q }];
  }

  const page = Math.max(1, Number(query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit || 20)));
  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort({ createdAt: query.sortDir === 'asc' ? 1 : -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Order.countDocuments(filter),
  ]);

  const orderIds = orders.map((o) => o._id);
  const refunds = orderIds.length
    ? await Refund.find({ orderId: { $in: orderIds } }).select('orderId refundRef amountPaise status').lean()
    : [];
  const refundMap = new Map<string, typeof refunds>();
  for (const r of refunds) {
    const k = String(r.orderId);
    const list = refundMap.get(k) || [];
    list.push(r);
    refundMap.set(k, list);
  }

  return {
    items: orders.map((o) => ({
      ...o,
      refunds: refundMap.get(String(o._id)) || [],
    })),
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function getRetailerCustomerCreditDetail(actor: CustomerActorContext, customerId: string) {
  await assertCustomerRelationOrThrow(actor.shopId, customerId);
  const custObjId = new Types.ObjectId(customerId);
  const [account, requests, transactions, obligations] = await Promise.all([
    ShopkeeperCreditAccount.findOne({ shopId: actor.shopId, customerId: custObjId }).lean(),
    ShopkeeperCreditRequest.find({ shopId: actor.shopId, customerId: custObjId }).sort({ createdAt: -1 }).lean(),
    ShopkeeperCreditTransaction.find({ shopId: actor.shopId, customerId: custObjId }).sort({ createdAt: -1 }).limit(100).lean(),
    ShopkeeperRepaymentObligation.find({ shopId: actor.shopId, customerId: custObjId }).sort({ dueDate: 1 }).lean(),
  ]);

  const now = new Date();
  const overdueAmountPaise = obligations
    .filter((ob) => (ob.status === 'overdue' || new Date(ob.dueDate) < now) && ob.remainingPaise > 0)
    .reduce((s, ob) => s + Number(ob.remainingPaise || 0), 0);

  return {
    account: account
      ? {
          ...account,
          availableCreditPaise: Math.max(0, (account.creditLimitPaise || 0) - (account.outstandingPaise || 0)),
          overdueAmountPaise,
        }
      : null,
    requests,
    transactions,
    obligations,
  };
}

export async function getRetailerCustomerActivity(actor: CustomerActorContext, customerId?: string) {
  const orderMatch: Record<string, unknown> = { sellerType: 'shop', sellerId: actor.shopId, orderType: 'b2c' };
  const credMatch: Record<string, unknown> = { shopId: actor.shopId };
  const reqMatch: Record<string, unknown> = { shopId: actor.shopId };
  const retMatch: Record<string, unknown> = { shopId: actor.shopId };

  if (customerId) {
    await assertCustomerRelationOrThrow(actor.shopId, customerId);
    const cid = new Types.ObjectId(customerId);
    orderMatch.buyerId = cid;
    credMatch.customerId = cid;
    reqMatch.customerId = cid;
    retMatch.customerId = cid;
  }

  const [orders, creditTxns, creditReqs, returns] = await Promise.all([
    Order.find(orderMatch)
      .populate('buyerId', 'fullName')
      .select('orderNumber buyerId totalPaise status paymentMode paymentStatus statusHistory createdAt deliveredAt')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean(),
    ShopkeeperCreditTransaction.find(credMatch)
      .populate('customerId', 'fullName')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean(),
    ShopkeeperCreditRequest.find(reqMatch)
      .populate('customerId', 'fullName')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
    OrderReturn.find(retMatch)
      .populate('customerId', 'fullName')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
  ]);

  const orderIds = orders.map((o) => o._id);
  const refunds = orderIds.length
    ? await Refund.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).limit(50).lean()
    : [];

  const events: Array<{
    eventId: string;
    activityType: string;
    timestamp: Date;
    customerId: string;
    customerName: string;
    reference: string;
    status: string;
    amountPaise?: number;
    actorName?: string;
    details?: string;
  }> = [];

  for (const o of orders) {
    const buyerObj = o.buyerId as unknown as { _id?: Types.ObjectId; fullName?: string } | null;
    const cid = String(buyerObj?._id || o.buyerId);
    const cname = buyerObj?.fullName || 'Customer';
    events.push({
      eventId: `ord_placed_${o._id}`,
      activityType: 'Order Placed',
      timestamp: o.createdAt ? new Date(o.createdAt) : new Date(),
      customerId: cid,
      customerName: cname,
      reference: o.orderNumber,
      status: o.status,
      amountPaise: o.totalPaise,
      details: `${o.paymentMode} • ${o.paymentStatus}`,
    });
    if (o.deliveredAt) {
      events.push({
        eventId: `ord_deliv_${o._id}`,
        activityType: 'Order Delivered',
        timestamp: new Date(o.deliveredAt),
        customerId: cid,
        customerName: cname,
        reference: o.orderNumber,
        status: 'delivered',
        amountPaise: o.totalPaise,
      });
    }
  }

  for (const ct of creditTxns) {
    const custObj = ct.customerId as unknown as { _id?: Types.ObjectId; fullName?: string } | null;
    events.push({
      eventId: `ct_${ct._id}`,
      activityType: ct.type === 'credit_sale' ? 'Credit Utilized' : ct.type.includes('repayment') ? 'Credit Repaid' : 'Credit Adjustment',
      timestamp: readCreatedAt(ct),
      customerId: String(custObj?._id || ct.customerId),
      customerName: custObj?.fullName || 'Customer',
      reference: ct.transactionRef,
      status: ct.verificationStatus || 'verified',
      amountPaise: ct.amountPaise,
      details: ct.notes,
    });
  }

  for (const rq of creditReqs) {
    const custObj = rq.customerId as unknown as { _id?: Types.ObjectId; fullName?: string } | null;
    events.push({
      eventId: `creq_${rq._id}`,
      activityType: rq.status === 'approved' ? 'Credit Approved' : 'Credit Application',
      timestamp: rq.decidedAt ? new Date(rq.decidedAt) : new Date((rq as { createdAt?: Date }).createdAt || Date.now()),
      customerId: String(custObj?._id || rq.customerId),
      customerName: custObj?.fullName || 'Customer',
      reference: rq.requestNumber,
      status: rq.status,
      amountPaise: rq.approvedLimitPaise || rq.requestedLimitPaise,
    });
  }

  for (const rt of returns) {
    const custObj = rt.customerId as unknown as { _id?: Types.ObjectId; fullName?: string } | null;
    events.push({
      eventId: `ret_${rt._id}`,
      activityType: 'Return Requested',
      timestamp: rt.createdAt ? new Date(rt.createdAt) : new Date(),
      customerId: String(custObj?._id || rt.customerId),
      customerName: custObj?.fullName || 'Customer',
      reference: rt.returnRef,
      status: rt.status,
      amountPaise: rt.requestedAmountPaise,
      details: rt.reason,
    });
  }

  for (const rf of refunds) {
    events.push({
      eventId: `rfd_${rf._id}`,
      activityType: 'Refund Processed',
      timestamp: rf.processedAt ? new Date(rf.processedAt) : new Date(rf.createdAt || Date.now()),
      customerId: String(rf.requesterId || ''),
      customerName: 'Customer',
      reference: rf.refundRef,
      status: rf.status,
      amountPaise: rf.amountPaise,
      details: rf.reason,
    });
  }

  return events.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()).slice(0, 120);
}

export async function listRetailerCustomerPayments(
  actor: CustomerActorContext,
  query: {
    customerId?: string;
    paymentMethod?: string;
    status?: string;
    search?: string;
    datePreset?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
  }
) {
  const ds = await computeShopCustomersDataset(actor);
  if (query.customerId) {
    await assertCustomerRelationOrThrow(actor.shopId, query.customerId);
  }

  const orderMap = new Map(ds.orders.map((o) => [String(o._id), o]));
  const refundByOrder = new Map<string, (typeof ds.refunds)[number][]>();
  for (const r of ds.refunds) {
    const k = String(r.orderId);
    const list = refundByOrder.get(k) || [];
    list.push(r);
    refundByOrder.set(k, list);
  }

  const creditLedgerTxns = await ShopkeeperCreditTransaction.find({
    shopId: actor.shopId,
    ...(query.customerId ? { customerId: new Types.ObjectId(query.customerId) } : {}),
  })
    .populate('customerId', 'fullName')
    .sort({ createdAt: -1 })
    .limit(120)
    .lean();

  const records: Array<{
    transactionId: string;
    orderId?: string;
    orderNumber?: string;
    customerId: string;
    customerName: string;
    paymentDate: Date;
    paymentMethod: string;
    amountPaise: number;
    transactionReference: string;
    paymentStatus: string;
    refundStatus: string;
    refundedPaise: number;
    isCreditLedger: boolean;
  }> = [];

  for (const o of ds.orders) {
    const cid = String(o.buyerId);
    if (query.customerId && cid !== query.customerId) continue;
    const u = ds.userMap.get(cid);
    const ordRefunds = refundByOrder.get(String(o._id)) || [];
    const refundedAmt = ordRefunds.reduce((s, r) => s + Number(r.amountPaise || 0), 0);
    const payDoc = ds.payments.find((p) => String(p.orderId) === String(o._id));

    let payStatusLabel = 'Pending';
    if (o.paymentStatus === 'refunded' || refundedAmt >= o.totalPaise) payStatusLabel = 'Refunded';
    else if (refundedAmt > 0) payStatusLabel = 'Partially Refunded';
    else if (o.paymentStatus === 'paid') payStatusLabel = 'Successful';
    else if (o.paymentStatus === 'failed') payStatusLabel = 'Failed';

    records.push({
      transactionId: payDoc?.paymentRef || `TXN-${o.orderNumber}`,
      orderId: String(o._id),
      orderNumber: o.orderNumber,
      customerId: cid,
      customerName: u?.fullName || 'Customer',
      paymentDate: payDoc ? readCreatedAt(payDoc) : readCreatedAt(o),
      paymentMethod: o.paymentMode,
      amountPaise: o.totalPaise,
      transactionReference: maskGatewayRef(payDoc?.gatewayPaymentId || payDoc?.paymentRef || o.orderNumber),
      paymentStatus: payStatusLabel,
      refundStatus: refundedAmt > 0 ? (refundedAmt >= o.totalPaise ? 'refunded' : 'partial') : 'none',
      refundedPaise: refundedAmt,
      isCreditLedger: o.paymentMode === 'shopkeeper_credit',
    });
  }

  for (const ct of creditLedgerTxns) {
    if (!['repayment', 'partial_repayment', 'full_repayment'].includes(ct.type)) continue;
    const cust = ct.customerId as unknown as { _id?: Types.ObjectId; fullName?: string } | null;
    records.push({
      transactionId: ct.transactionRef,
      orderId: ct.orderId ? String(ct.orderId) : undefined,
      orderNumber: ct.orderNumber || 'KHATA-REPAY',
      customerId: String(cust?._id || ct.customerId),
      customerName: cust?.fullName || 'Customer',
      paymentDate: readCreatedAt(ct),
      paymentMethod: ct.paymentMethod || 'khata_repayment',
      amountPaise: ct.amountPaise,
      transactionReference: maskGatewayRef(ct.paymentReference || ct.transactionRef),
      paymentStatus: ct.verificationStatus === 'verified' ? 'Successful' : ct.verificationStatus === 'rejected' ? 'Failed' : 'Pending',
      refundStatus: 'none',
      refundedPaise: 0,
      isCreditLedger: true,
    });
  }

  let filtered = records.sort((a, b) => b.paymentDate.getTime() - a.paymentDate.getTime());
  if (query.paymentMethod && query.paymentMethod !== 'all') {
    filtered = filtered.filter((r) => r.paymentMethod === query.paymentMethod);
  }
  if (query.status && query.status !== 'all') {
    filtered = filtered.filter((r) => r.paymentStatus.toLowerCase().replace(/\s+/g, '_') === query.status!.toLowerCase());
  }
  if (query.search?.trim()) {
    const q = query.search.trim().toLowerCase();
    filtered = filtered.filter(
      (r) =>
        r.transactionId.toLowerCase().includes(q) ||
        (r.orderNumber || '').toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q)
    );
  }
  if (query.datePreset || query.startDate || query.endDate) {
    const { from, to } = resolveCrmDateWindow({
      preset: query.datePreset,
      startDate: query.startDate,
      endDate: query.endDate,
    });
    filtered = filtered.filter((r) => r.paymentDate >= from && r.paymentDate <= to);
  }

  const page = Math.max(1, Number(query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit || 20)));
  const total = filtered.length;
  return {
    items: filtered.slice((page - 1) * limit, page * limit),
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    orderCountRef: orderMap.size,
  };
}

export async function getRetailerCustomerSalesAnalytics(
  actor: CustomerActorContext,
  query: { datePreset?: string; startDate?: string; endDate?: string }
) {
  const { preset, from, to } = resolveCrmDateWindow({
    preset: query.datePreset,
    startDate: query.startDate,
    endDate: query.endDate,
  });
  const ds = await computeShopCustomersDataset(actor);

  const windowOrders = ds.orders.filter((o) => {
    const dt = o.createdAt ? new Date(o.createdAt) : new Date();
    return dt >= from && dt <= to && !['cancelled', 'rejected'].includes(o.status);
  });

  const refundIds = new Set(windowOrders.map((o) => String(o._id)));
  const windowRefunds = ds.refunds.filter((r) => refundIds.has(String(r.orderId)));

  const totalGrossPaise = windowOrders.reduce((s, o) => s + Number(o.totalPaise || 0), 0);
  const totalDiscountsPaise = windowOrders.reduce((s, o) => s + Number(o.discountPaise || 0), 0);
  const totalRefundsPaise = windowRefunds.reduce((s, r) => s + Number(r.amountPaise || 0), 0);
  const netCustomerSalesPaise = Math.max(0, totalGrossPaise - totalRefundsPaise);

  // Strict accounting segregation: credit sales != immediate received cash/digital payments
  const creditUtilizedOrdersPaise = windowOrders
    .filter((o) => o.paymentMode === 'shopkeeper_credit')
    .reduce((s, o) => s + Number(o.totalPaise || 0), 0);
  const collectedNonCreditPaise = windowOrders
    .filter((o) => o.paymentMode !== 'shopkeeper_credit' && o.paymentStatus === 'paid')
    .reduce((s, o) => s + Number(o.totalPaise || 0), 0);
  const pendingCollectionPaise = windowOrders
    .filter((o) => o.paymentMode !== 'shopkeeper_credit' && o.paymentStatus !== 'paid')
    .reduce((s, o) => s + Number(o.totalPaise || 0), 0);

  // Sales by customer
  const byCustomer = [...ds.summaries]
    .filter((c) => c.netPurchaseValuePaise > 0)
    .sort((a, b) => b.netPurchaseValuePaise - a.netPurchaseValuePaise)
    .slice(0, 50);

  // Sales by payment method
  const byMethodMap = new Map<string, { method: string; orders: number; grossPaise: number; collectedPaise: number }>();
  for (const o of windowOrders) {
    const cur = byMethodMap.get(o.paymentMode) || { method: o.paymentMode, orders: 0, grossPaise: 0, collectedPaise: 0 };
    cur.orders += 1;
    cur.grossPaise += Number(o.totalPaise || 0);
    if (o.paymentMode !== 'shopkeeper_credit' && o.paymentStatus === 'paid') {
      cur.collectedPaise += Number(o.totalPaise || 0);
    }
    byMethodMap.set(o.paymentMode, cur);
  }

  // Sales by product
  const fullWindowOrders = await Order.find({
    sellerType: 'shop',
    sellerId: actor.shopId,
    orderType: 'b2c',
    status: { $nin: ['cancelled', 'rejected', 'refunded'] },
    createdAt: { $gte: from, $lte: to },
  })
    .select('items buyerId')
    .lean();
  const prodMap = new Map<string, { name: string; sku: string; qty: number; revenuePaise: number; uniqueBuyers: Set<string> }>();
  for (const fo of fullWindowOrders) {
    for (const it of fo.items) {
      const pid = String(it.productId);
      const cur = prodMap.get(pid) || { name: it.name, sku: it.sku, qty: 0, revenuePaise: 0, uniqueBuyers: new Set<string>() };
      cur.qty += Number(it.quantity || 0);
      cur.revenuePaise += Number(it.lineTotalPaise || 0);
      cur.uniqueBuyers.add(String(fo.buyerId));
      prodMap.set(pid, cur);
    }
  }
  const salesByProduct = Array.from(prodMap.values())
    .map((p) => ({ name: p.name, sku: p.sku, qty: p.qty, revenuePaise: p.revenuePaise, uniqueCustomers: p.uniqueBuyers.size }))
    .sort((a, b) => b.revenuePaise - a.revenuePaise)
    .slice(0, 20);

  // Sales by segment
  const salesBySegment = [
    { segment: 'New', customers: ds.summaries.filter((c) => c.customerType === 'new').length, revenuePaise: ds.summaries.filter((c) => c.customerType === 'new').reduce((s, c) => s + c.netPurchaseValuePaise, 0) },
    { segment: 'Regular', customers: ds.summaries.filter((c) => c.customerType === 'regular').length, revenuePaise: ds.summaries.filter((c) => c.customerType === 'regular').reduce((s, c) => s + c.netPurchaseValuePaise, 0) },
    { segment: 'Occasional', customers: ds.summaries.filter((c) => c.customerType === 'occasional').length, revenuePaise: ds.summaries.filter((c) => c.customerType === 'occasional').reduce((s, c) => s + c.netPurchaseValuePaise, 0) },
    { segment: 'Inactive', customers: ds.summaries.filter((c) => c.customerType === 'inactive').length, revenuePaise: ds.summaries.filter((c) => c.customerType === 'inactive').reduce((s, c) => s + c.netPurchaseValuePaise, 0) },
  ];

  return {
    window: { preset, from, to },
    summary: {
      totalGrossOrderValuePaise: totalGrossPaise,
      totalDiscountsPaise,
      totalRefundsPaise,
      netCustomerSalesPaise,
      collectedNonCreditPaymentsPaise: collectedNonCreditPaise,
      pendingPaymentsPaise: pendingCollectionPaise,
      creditUtilizedOrdersPaise,
      averageOrderValuePaise: windowOrders.length > 0 ? Math.round(netCustomerSalesPaise / windowOrders.length) : 0,
    },
    salesByCustomer: byCustomer,
    salesByMethod: Array.from(byMethodMap.values()),
    salesByProduct,
    salesBySegment,
  };
}

export async function decideCustomerCreditAction(
  actor: CustomerActorContext,
  customerId: string,
  body: {
    action: 'approve_request' | 'reject_request' | 'configure_limit' | 'suspend' | 'reactivate' | 'record_repayment';
    requestId?: string;
    creditLimitPaise?: number;
    durationDays?: 7 | 15 | 30;
    reason?: string;
    repaymentAmountPaise?: number;
    paymentMethod?: string;
    paymentReference?: string;
  }
) {
  await assertCustomerRelationOrThrow(actor.shopId, customerId);
  const custObjId = new Types.ObjectId(customerId);
  const shop = await Shop.findById(actor.shopId);
  if (!shop) throw new AppError(404, 'Store not found', 'SHOP_NOT_FOUND');

  if (body.action === 'approve_request') {
    const reqDoc = body.requestId
      ? await ShopkeeperCreditRequest.findOne({ _id: body.requestId, shopId: actor.shopId, customerId: custObjId })
      : await ShopkeeperCreditRequest.findOne({ shopId: actor.shopId, customerId: custObjId, status: { $in: ['pending', 'under_review', 'more_info_required'] } });
    if (!reqDoc) throw new AppError(404, 'Pending credit request not found', 'CREDIT_REQUEST_NOT_FOUND');

    const finalLimit = body.creditLimitPaise ?? reqDoc.requestedLimitPaise;
    const finalDays = body.durationDays ?? reqDoc.preferredTenureDays;
    reqDoc.status = 'approved';
    reqDoc.approvedLimitPaise = finalLimit;
    reqDoc.approvedTenureDays = finalDays;
    reqDoc.decidedBy = actor.actorId;
    reqDoc.decidedAt = new Date();
    reqDoc.auditHistory.push({
      action: 'approved',
      actorId: actor.actorId,
      actorName: actor.actorName,
      actorRole: actor.actorRole,
      notes: body.reason || `Approved ₹${(finalLimit / 100).toFixed(2)}`,
      timestamp: new Date(),
    });
    await reqDoc.save();

    const acct = await ShopkeeperCreditAccount.findOneAndUpdate(
      { shopId: actor.shopId, customerId: custObjId },
      {
        shopId: actor.shopId,
        customerId: custObjId,
        creditLimitPaise: finalLimit,
        durationDays: finalDays,
        status: 'active',
        facilityStatus: 'active',
        isCustomerVerified: true,
        approvedBy: actor.actorId,
        approvedAt: new Date(),
        activatedAt: new Date(),
      },
      { upsert: true, new: true }
    );
    await publishDomainEvent({
      eventType: 'customer:credit-approved',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(acct._id),
      payload: { shopId: String(actor.shopId), customerId, creditLimitPaise: finalLimit },
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      targetUserIds: [String(shop.ownerId), customerId],
    }).catch(() => undefined);
    await recordCrmAudit(actor, 'CRM_CREDIT_APPROVED', customerId, { limitPaise: finalLimit });
    return acct;
  }

  if (body.action === 'reject_request') {
    if (!body.reason?.trim()) throw new AppError(400, 'Rejection reason is required', 'REASON_REQUIRED');
    const reqDoc = body.requestId
      ? await ShopkeeperCreditRequest.findOne({ _id: body.requestId, shopId: actor.shopId, customerId: custObjId })
      : await ShopkeeperCreditRequest.findOne({ shopId: actor.shopId, customerId: custObjId, status: { $in: ['pending', 'under_review', 'more_info_required'] } });
    if (!reqDoc) throw new AppError(404, 'Credit request not found', 'CREDIT_REQUEST_NOT_FOUND');
    reqDoc.status = 'rejected';
    reqDoc.rejectionReason = body.reason.trim();
    reqDoc.decidedBy = actor.actorId;
    reqDoc.decidedAt = new Date();
    reqDoc.auditHistory.push({
      action: 'rejected',
      actorId: actor.actorId,
      actorName: actor.actorName,
      actorRole: actor.actorRole,
      notes: body.reason.trim(),
      timestamp: new Date(),
    });
    await reqDoc.save();
    await recordCrmAudit(actor, 'CRM_CREDIT_REJECTED', customerId, { reason: body.reason.trim() });
    return reqDoc;
  }

  if (body.action === 'configure_limit') {
    if (!body.creditLimitPaise || body.creditLimitPaise < 10000) {
      throw new AppError(400, 'Approved credit limit must be at least ₹100', 'INVALID_LIMIT');
    }
    const acct = await ShopkeeperCreditAccount.findOneAndUpdate(
      { shopId: actor.shopId, customerId: custObjId },
      {
        shopId: actor.shopId,
        customerId: custObjId,
        creditLimitPaise: body.creditLimitPaise,
        durationDays: body.durationDays || 15,
        status: 'active',
        facilityStatus: 'active',
        isCustomerVerified: true,
        approvedBy: actor.actorId,
        approvedAt: new Date(),
      },
      { upsert: true, new: true }
    );
    await RetailerCustomerRelation.updateOne(
      { shopId: actor.shopId, customerId: custObjId },
      { 'manualCreditRestriction.restricted': false }
    );
    await publishDomainEvent({
      eventType: 'customer:credit-approved',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(acct._id),
      payload: { shopId: String(actor.shopId), customerId, creditLimitPaise: acct.creditLimitPaise },
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      targetUserIds: [String(shop.ownerId), customerId],
    }).catch(() => undefined);
    await recordCrmAudit(actor, 'CRM_CREDIT_LIMIT_CONFIGURED', customerId, { limitPaise: body.creditLimitPaise });
    return acct;
  }

  const acct = await ShopkeeperCreditAccount.findOne({ shopId: actor.shopId, customerId: custObjId });
  if (!acct) throw new AppError(404, 'Customer credit account not found for this store', 'CREDIT_ACCOUNT_NOT_FOUND');

  if (body.action === 'suspend') {
    acct.status = 'blocked';
    acct.facilityStatus = 'suspended';
    acct.suspendedAt = new Date();
    acct.suspensionReason = body.reason || 'Suspended by retailer';
    await acct.save();
    await RetailerCustomerRelation.updateOne(
      { shopId: actor.shopId, customerId: custObjId },
      { manualCreditRestriction: { restricted: true, reason: acct.suspensionReason, updatedBy: actor.actorId, updatedAt: new Date() } }
    );
    await recordCrmAudit(actor, 'CRM_CREDIT_SUSPENDED', customerId, { reason: acct.suspensionReason });
    return acct;
  }

  if (body.action === 'reactivate') {
    acct.status = 'active';
    acct.facilityStatus = 'active';
    await acct.save();
    await RetailerCustomerRelation.updateOne(
      { shopId: actor.shopId, customerId: custObjId },
      { manualCreditRestriction: { restricted: false, updatedBy: actor.actorId, updatedAt: new Date() } }
    );
    await recordCrmAudit(actor, 'CRM_CREDIT_REACTIVATED', customerId);
    return acct;
  }

  if (body.action === 'record_repayment') {
    if (!body.repaymentAmountPaise || body.repaymentAmountPaise <= 0) {
      throw new AppError(400, 'Positive repayment amount required', 'INVALID_AMOUNT');
    }
    const res = await applyVerifiedCreditRepayment({
      accountId: acct._id,
      amountPaise: body.repaymentAmountPaise,
      paymentMethod: body.paymentMethod || 'cash',
      paymentReference: body.paymentReference || generateRef('REP'),
      actorId: actor.actorId,
      actorRole: 'retail_shopkeeper',
      notes: body.reason || 'Recorded via Retailer CRM',
      idempotencyKey: `crm_rep_${String(acct._id)}_${body.paymentReference || Date.now()}`,
    });
    await publishDomainEvent({
      eventType: 'customer:credit-repaid',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(acct._id),
      payload: { shopId: String(actor.shopId), customerId, amountPaise: body.repaymentAmountPaise },
      targetRoles: ['retail_shopkeeper', 'customer', 'admin'],
      targetUserIds: [String(shop.ownerId), customerId],
    }).catch(() => undefined);
    return res;
  }

  throw new AppError(400, 'Unsupported credit action', 'UNSUPPORTED_ACTION');
}

export async function addCustomerInternalNote(
  actor: CustomerActorContext,
  customerId: string,
  content: string
) {
  const rel = await assertCustomerRelationOrThrow(actor.shopId, customerId);
  const noteId = generateRef('NOTE');
  const now = new Date();
  rel.internalNotes.push({
    noteId,
    content: content.trim(),
    authorId: actor.actorId,
    authorName: actor.actorName,
    authorRole: actor.actorRole,
    isPrivate: true,
    isDeleted: false,
    editHistory: [],
    createdAt: now,
    updatedAt: now,
  });
  await rel.save();
  await recordCrmAudit(actor, 'CRM_NOTE_ADDED', `${customerId}:${noteId}`);
  return rel.internalNotes.filter((n) => !n.isDeleted);
}

export async function updateCustomerInternalNote(
  actor: CustomerActorContext,
  customerId: string,
  noteId: string,
  content: string
) {
  const rel = await assertCustomerRelationOrThrow(actor.shopId, customerId);
  const note = rel.internalNotes.find((n) => n.noteId === noteId && !n.isDeleted);
  if (!note) throw new AppError(404, 'Internal note not found', 'NOTE_NOT_FOUND');
  note.editHistory.push({
    previousContent: note.content,
    editedBy: actor.actorId,
    editedByName: actor.actorName,
    editedAt: new Date(),
  });
  note.content = content.trim();
  note.updatedAt = new Date();
  await rel.save();
  await recordCrmAudit(actor, 'CRM_NOTE_UPDATED', `${customerId}:${noteId}`);
  return rel.internalNotes.filter((n) => !n.isDeleted);
}

export async function deleteCustomerInternalNote(
  actor: CustomerActorContext,
  customerId: string,
  noteId: string
) {
  const rel = await assertCustomerRelationOrThrow(actor.shopId, customerId);
  const note = rel.internalNotes.find((n) => n.noteId === noteId && !n.isDeleted);
  if (!note) throw new AppError(404, 'Internal note not found', 'NOTE_NOT_FOUND');
  note.isDeleted = true;
  note.updatedAt = new Date();
  await rel.save();
  await recordCrmAudit(actor, 'CRM_NOTE_DELETED', `${customerId}:${noteId}`);
  return rel.internalNotes.filter((n) => !n.isDeleted);
}

export async function updateCustomerTags(
  actor: CustomerActorContext,
  customerId: string,
  tags: string[]
) {
  const rel = await assertCustomerRelationOrThrow(actor.shopId, customerId);
  rel.tags = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean))).slice(0, 15);
  await rel.save();
  await recordCrmAudit(actor, 'CRM_TAGS_UPDATED', customerId, { tags: rel.tags });
  return rel.tags;
}

export async function getRetailerCustomerReports(
  actor: CustomerActorContext,
  query: { reportType?: string; datePreset?: string; startDate?: string; endDate?: string }
) {
  const type = query.reportType || 'all_customers';
  const { preset, from, to } = resolveCrmDateWindow({
    preset: query.datePreset,
    startDate: query.startDate,
    endDate: query.endDate,
  });

  const ds = await computeShopCustomersDataset(actor);
  let rows: any[] = [];

  if (type === 'new_customers') {
    rows = ds.summaries.filter((c) => c.customerType === 'new' || (c.firstPurchaseAt && c.firstPurchaseAt >= from && c.firstPurchaseAt <= to));
  } else if (type === 'regular_customers') {
    rows = ds.summaries.filter((c) => c.customerType === 'regular');
  } else if (type === 'inactive_customers') {
    rows = ds.summaries.filter((c) => c.customerType === 'inactive');
  } else if (type === 'top_customers' || type === 'lifetime_value') {
    rows = [...ds.summaries].sort((a, b) => b.lifetimeValuePaise - a.lifetimeValuePaise);
  } else if (type === 'credit' || type === 'credit_outstanding') {
    rows = ds.summaries.filter((c) => c.creditAccountId || c.creditOutstandingPaise > 0);
  } else if (type === 'payment_history') {
    const payRes = await listRetailerCustomerPayments(actor, {
      datePreset: query.datePreset,
      startDate: query.startDate,
      endDate: query.endDate,
      limit: 100,
    });
    return {
      reportType: type,
      window: { preset, from, to },
      summary: { totalRows: payRes.items.length, totalAmountPaise: payRes.items.reduce((s, r) => s + r.amountPaise, 0) },
      rows: payRes.items,
    };
  } else {
    rows = ds.summaries;
  }

  return {
    reportType: type,
    window: { preset, from, to },
    summary: {
      totalCustomers: rows.length,
      totalSalesPaise: rows.reduce((s, c) => s + (c.netPurchaseValuePaise || 0), 0),
      totalCreditOutstandingPaise: rows.reduce((s, c) => s + (c.creditOutstandingPaise || 0), 0),
    },
    rows,
  };
}

// Re-export placeholder check to avoid unused warning if applyVerifiedCreditRepayment is swapped
export { applyVerifiedCreditRepayment };
