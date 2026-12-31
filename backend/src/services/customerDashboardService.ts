import { Types } from 'mongoose';
import { Coupon, Notification, SupportTicket } from '../models/Platform.js';
import {
  LenderFacility,
  LenderRepayment,
  LenderTransaction,
  Refund,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
  ShopkeeperRepaymentObligation,
  WalletTransaction,
} from '../models/Finance.js';
import { Delivery, Order } from '../models/Orders.js';
import { Shop } from '../models/Business.js';
import { User } from '../models/User.js';
import { LoyaltyTransaction, ReferralTransaction } from '../models/CustomerPromotions.js';
import { getOrCreateLoyaltyAccount } from './promotionEngine.js';

export type DashboardDateRange = 'today' | '7d' | '30d' | '90d' | 'all' | 'custom';

export function resolveCustomerDateBounds(range?: string, fromStr?: string, toStr?: string): { start?: Date; end?: Date; label: DashboardDateRange } {
  const now = new Date();
  const norm = (['today', '7d', '30d', '90d', 'all', 'custom'].includes(String(range || '')) ? range : 'all') as DashboardDateRange;
  if (norm === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    return { start, end: now, label: 'today' };
  }
  if (norm === '7d') return { start: new Date(now.getTime() - 7 * 86400000), end: now, label: '7d' };
  if (norm === '30d') return { start: new Date(now.getTime() - 30 * 86400000), end: now, label: '30d' };
  if (norm === '90d') return { start: new Date(now.getTime() - 90 * 86400000), end: now, label: '90d' };
  if (norm === 'custom' && (fromStr || toStr)) {
    const start = fromStr ? new Date(fromStr) : undefined;
    const end = toStr ? new Date(new Date(toStr).getTime() + 86399999) : now;
    return {
      start: start && !Number.isNaN(start.getTime()) ? start : undefined,
      end: !Number.isNaN(end.getTime()) ? end : now,
      label: 'custom',
    };
  }
  return { label: 'all' };
}

const ACTIVE_ORDER_STATUSES = [
  'pending',
  'confirmed',
  'accepted',
  'processing',
  'packed',
  'ready_for_pickup',
  'dispatched',
  'out_for_delivery',
];

export async function buildCustomerDashboardOverview(params: {
  customerId: Types.ObjectId;
  range?: string;
  from?: string;
  to?: string;
}) {
  const bounds = resolveCustomerDateBounds(params.range, params.from, params.to);
  const dateFilter: Record<string, unknown> = {};
  if (bounds.start || bounds.end) {
    const cond: Record<string, Date> = {};
    if (bounds.start) cond.$gte = bounds.start;
    if (bounds.end) cond.$lte = bounds.end;
    dateFilter.createdAt = cond;
  }

  const now = new Date();
  const soon = new Date(now.getTime() + 7 * 86400000);

  const [
    userDoc,
    orders,
    khataAccounts,
    khataObs,
    khataTxns,
    lenderFacilities,
    lenderReps,
    lenderTxns,
    walletTxns,
    refunds,
    loyaltyAcct,
    loyaltyTxns,
    referralTxns,
    tickets,
    unreadNotificationsCount,
  ] = await Promise.all([
    User.findById(params.customerId)
      .select('fullName mobile email profilePhotoUrl status deliveryLocation wishlistProductIds preferredLanguage')
      .lean(),
    Order.find({ buyerId: params.customerId, ...dateFilter }).sort({ createdAt: -1 }).lean(),
    ShopkeeperCreditAccount.find({ customerId: params.customerId }).populate('shopId', 'name slug').lean(),
    ShopkeeperRepaymentObligation.find({ customerId: params.customerId }).populate('shopId', 'name').sort({ dueDate: 1 }).lean(),
    ShopkeeperCreditTransaction.find({ customerId: params.customerId }).populate('shopId', 'name').sort({ createdAt: -1 }).limit(15).lean(),
    LenderFacility.find({ customerId: params.customerId }).sort({ createdAt: -1 }).lean(),
    LenderRepayment.find({ customerId: params.customerId }).sort({ dueDate: 1 }).lean(),
    LenderTransaction.find({ applicationId: { $in: [] } }).limit(0).lean().catch(() => [] as any[]),
    WalletTransaction.find({ userId: params.customerId }).sort({ createdAt: -1 }).limit(50).lean(),
    Refund.find({ requesterId: params.customerId }).sort({ createdAt: -1 }).limit(25).lean(),
    getOrCreateLoyaltyAccount(params.customerId),
    LoyaltyTransaction.find({ customerId: params.customerId }).sort({ createdAt: -1 }).limit(10).lean(),
    ReferralTransaction.find({ referrerId: params.customerId }).sort({ createdAt: -1 }).limit(10).lean(),
    SupportTicket.find({ userId: params.customerId }).sort({ updatedAt: -1 }).limit(20).lean(),
    Notification.countDocuments({ userId: params.customerId, isRead: false }),
  ]);
  void lenderTxns;

  // Enrich seller names for recent orders cleanly
  const sellerIds = [...new Set(orders.slice(0, 15).map((o) => String(o.sellerId)))];
  const shops = sellerIds.length > 0 ? await Shop.find({ _id: { $in: sellerIds } }).select('name slug estimatedDeliveryMins').lean() : [];
  const shopNameMap = new Map(shops.map((s) => [String(s._id), s.name]));
  const shopEtaMap = new Map(shops.map((s) => [String(s._id), s.estimatedDeliveryMins ?? null]));

  const deliveries =
    orders.length > 0
      ? await Delivery.find({ orderId: { $in: orders.slice(0, 15).map((o) => o._id) } })
          .select('orderId status timeline')
          .lean()
      : [];
  const deliveryMap = new Map(deliveries.map((d) => [String(d.orderId), d]));

  // Order KPIs (strictly database-derived)
  const totalOrders = orders.length;
  const activeOrdersList = orders.filter((o) => ACTIVE_ORDER_STATUSES.includes(o.status));
  const completedOrdersList = orders.filter((o) => o.status === 'delivered');
  const cancelledOrdersList = orders.filter((o) => ['cancelled', 'rejected'].includes(o.status));

  // Total Savings on valid completed/delivered orders (no double-counting overlapping promotions)
  let totalSavingsPaise = 0;
  for (const o of completedOrdersList) {
    const itemSavings = (o.items || []).reduce((s, it) => s + (it.discountPaise || 0), 0);
    totalSavingsPaise += itemSavings + (o.discountPaise || 0);
  }

  // Strictly separated Credit Outstandings
  const retailerOutstandingPaise = khataAccounts.reduce((s, a) => s + Math.max(0, a.outstandingPaise || 0), 0);
  const retailerLimitPaise = khataAccounts
    .filter(
      (a) =>
        a.status === 'active' &&
        a.isCustomerVerified &&
        a.creditEnabled !== false &&
        (!a.facilityStatus || ['active', 'approved'].includes(a.facilityStatus))
    )
    .reduce((s, a) => s + Math.max(0, a.creditLimitPaise || 0), 0);
  const retailerAvailablePaise = khataAccounts
    .filter(
      (a) =>
        a.status === 'active' &&
        a.isCustomerVerified &&
        a.creditEnabled !== false &&
        (!a.facilityStatus || ['active', 'approved'].includes(a.facilityStatus))
    )
    .reduce((s, a) => s + Math.max(0, (a.creditLimitPaise || 0) - (a.outstandingPaise || 0)), 0);
  const retailerIsOverLimit = retailerOutstandingPaise > retailerLimitPaise;
  const retailerOverLimitPaise = Math.max(0, retailerOutstandingPaise - retailerLimitPaise);

  const lenderOutstandingPaise = lenderFacilities.reduce((s, f) => s + Math.max(0, f.outstandingPaise || 0), 0);
  const lenderLimitPaise = lenderFacilities
    .filter((f) => f.facilityStatus === 'active')
    .reduce((s, f) => s + Math.max(0, f.approvedLimitPaise || 0), 0);

  const aggregateCreditOutstandingPaise = retailerOutstandingPaise + lenderOutstandingPaise;

  // Upcoming non-overdue unpaid obligations
  const retailerUpcomingObs = khataObs.filter(
    (o) => ['open', 'partial', 'partially_paid'].includes(o.status) && o.remainingPaise > 0 && new Date(o.dueDate) >= now
  );
  const lenderUpcomingObs = lenderReps.filter(
    (r) => ['upcoming', 'due', 'partially_paid'].includes(r.paymentStatus) && r.remainingPaise > 0 && new Date(r.dueDate) >= now
  );
  const retailerOverdueObs = khataObs.filter(
    (o) => (o.status === 'overdue' || (['open', 'partial', 'partially_paid'].includes(o.status) && new Date(o.dueDate) < now)) && o.remainingPaise > 0
  );
  const lenderOverdueObs = lenderReps.filter(
    (r) => (r.paymentStatus === 'overdue' || (['upcoming', 'due', 'partially_paid'].includes(r.paymentStatus) && new Date(r.dueDate) < now)) && r.remainingPaise > 0
  );

  const retailerUpcomingPaise = retailerUpcomingObs.reduce((s, o) => s + o.remainingPaise, 0);
  const lenderUpcomingPaise = lenderUpcomingObs.reduce((s, r) => s + r.remainingPaise, 0);
  const upcomingRepaymentsList = [
    ...retailerUpcomingObs.slice(0, 5).map((o) => ({
      id: String(o._id),
      creditType: 'retailer' as const,
      creditorName: (o.shopId as unknown as { name?: string })?.name || 'Retail Store',
      reference: o.obligationNumber,
      amountPaise: o.remainingPaise,
      dueDate: o.dueDate,
      isDueSoon: new Date(o.dueDate) <= soon,
    })),
    ...lenderUpcomingObs.slice(0, 5).map((r) => ({
      id: String(r._id),
      creditType: 'lender' as const,
      creditorName: r.lenderCode,
      reference: r.repaymentRef,
      amountPaise: r.remainingPaise,
      dueDate: r.dueDate,
      isDueSoon: new Date(r.dueDate) <= soon,
    })),
  ].sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

  // Wallet & Cashback metrics
  const creditTotal = walletTxns
    .filter((t) => ['credit', 'refund', 'cashback', 'referral'].includes(t.type))
    .reduce((s, t) => s + t.amountPaise, 0);
  const debitTotal = walletTxns.filter((t) => t.type === 'debit').reduce((s, t) => s + t.amountPaise, 0);
  const walletBalancePaise = Math.max(0, creditTotal - debitTotal);
  const cashbackTotalPaise = walletTxns
    .filter((t) => t.type === 'cashback' || t.type === 'referral')
    .reduce((s, t) => s + t.amountPaise, 0);
  const pendingRefundsPaise = refunds
    .filter((r) => ['requested', 'approved', 'processing'].includes(r.status))
    .reduce((s, r) => s + r.amountPaise, 0);

  // Active coupons for customer pincode
  const custPin = userDoc?.deliveryLocation?.pincode;
  const availableCoupons = await Coupon.find({
    isActive: true,
    targetChannel: { $in: ['b2c', 'both'] },
    validFrom: { $lte: now },
    validUntil: { $gte: now },
    $expr: { $lt: ['$usedCount', '$usageLimit'] },
    ...(custPin ? { $or: [{ targetPincodes: { $size: 0 } }, { targetPincodes: custPin }] } : {}),
  })
    .sort({ priority: 1, createdAt: -1 })
    .limit(6)
    .lean();

  const recentTransactions = [
    ...walletTxns.slice(0, 8).map((w) => ({
      id: String(w._id),
      source: 'wallet' as const,
      reference: w.reference,
      type: w.type,
      description: w.description,
      amountPaise: w.amountPaise,
      createdAt: w.createdAt || new Date(),
    })),
    ...khataTxns.slice(0, 8).map((k) => ({
      id: String(k._id),
      source: 'retailer_credit' as const,
      reference: k.transactionRef,
      type: k.type,
      description: `${(k.shopId as unknown as { name?: string })?.name || 'Store'} • ${k.notes || k.type}`,
      amountPaise: k.amountPaise,
      createdAt: (k as unknown as { createdAt?: Date }).createdAt || new Date(),
    })),
  ]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 10);

  return {
    dateRange: bounds.label,
    stats: {
      totalOrders,
      activeOrders: activeOrdersList.length,
      completedOrders: completedOrdersList.length,
      cancelledOrders: cancelledOrdersList.length,
      totalSavingsPaise,
      retailerOutstandingPaise,
      lenderOutstandingPaise,
      aggregateCreditOutstandingPaise,
      upcomingRepaymentsPaise: retailerUpcomingPaise + lenderUpcomingPaise,
      upcomingRepaymentsCount: retailerUpcomingObs.length + lenderUpcomingObs.length,
      overdueObligationsCount: retailerOverdueObs.length + lenderOverdueObs.length,
      walletBalancePaise,
      pendingRefundsPaise,
      cashbackTotalPaise,
      loyaltyPoints: loyaltyAcct.availablePoints,
      wishlistCount: (userDoc?.wishlistProductIds || []).length,
      openSupportTicketsCount: tickets.filter((t) => !['resolved', 'closed'].includes(t.status)).length,
      unreadNotificationsCount,
    },
    creditSummary: {
      retailer: {
        accountsCount: khataAccounts.length,
        limitPaise: retailerLimitPaise,
        usedPaise: retailerOutstandingPaise,
        outstandingPaise: retailerOutstandingPaise,
        availablePaise: retailerAvailablePaise,
        isOverLimit: retailerIsOverLimit,
        overLimitPaise: retailerOverLimitPaise,
        upcomingPaise: retailerUpcomingPaise,
        overdueCount: retailerOverdueObs.length,
      },
      lender: {
        facilitiesCount: lenderFacilities.length,
        limitPaise: lenderLimitPaise,
        outstandingPaise: lenderOutstandingPaise,
        availablePaise: lenderFacilities.filter((f) => f.facilityStatus === 'active').reduce((s, f) => s + f.availableCreditPaise, 0),
        upcomingPaise: lenderUpcomingPaise,
        overdueCount: lenderOverdueObs.length,
      },
      aggregateNote: 'Combined total across strictly independent Retailer Khata and Regulated Lender ledgers',
      aggregateOutstandingPaise: aggregateCreditOutstandingPaise,
    },
    recentOrders: orders.slice(0, 6).map((o) => ({
      _id: o._id,
      orderNumber: o.orderNumber,
      sellerName: shopNameMap.get(String(o.sellerId)) || 'Local Store',
      totalPaise: o.totalPaise,
      status: o.status,
      paymentMode: o.paymentMode,
      paymentStatus: o.paymentStatus,
      itemCount: o.items.length,
      createdAt: o.createdAt,
    })),
    activeTrackingOrders: activeOrdersList.slice(0, 5).map((o) => {
      const dlv = deliveryMap.get(String(o._id));
      return {
        _id: o._id,
        orderNumber: o.orderNumber,
        sellerName: shopNameMap.get(String(o.sellerId)) || 'Local Store',
        status: o.status,
        deliveryStatus: dlv?.status || 'unassigned',
        etaMinutes: shopEtaMap.get(String(o.sellerId)) ?? null,
        totalPaise: o.totalPaise,
        deliverySlotWindow: o.deliverySlotWindow,
        createdAt: o.createdAt,
      };
    }),
    recentTransactions,
    upcomingRepayments: upcomingRepaymentsList,
    availableCoupons,
    cashbackSummary: {
      totalEarnedPaise: cashbackTotalPaise,
      availableWalletBalancePaise: walletBalancePaise,
      pendingRefundsPaise,
      referralRewardsEarnedPaise: referralTxns
        .filter((rt) => rt.status === 'rewarded')
        .reduce((s, rt) => s + (rt.referrerRewardPaise || 0), 0),
    },
    loyaltySummary: {
      availablePoints: loyaltyAcct.availablePoints,
      lifetimeEarned: loyaltyAcct.lifetimeEarnedPoints,
      lifetimeRedeemed: loyaltyAcct.lifetimeRedeemedPoints,
      recentEntries: loyaltyTxns,
    },
    supportUpdates: tickets.slice(0, 5).map((t) => ({
      _id: t._id,
      ticketNumber: t.ticketNumber,
      subject: t.subject,
      category: t.category,
      status: t.status,
      priority: t.priority,
      updatedAt: t.updatedAt,
    })),
  };
}
