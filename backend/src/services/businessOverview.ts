import { BusinessProfile, DeliveryPartner, Shop, Wholesaler } from '../models/Business.js';
import { Product } from '../models/Catalog.js';
import { CommissionCalculationLog } from '../models/Enterprise.js';
import {
  LenderApplication,
  Payment,
  Refund,
  Settlement,
  ShopkeeperCreditAccount,
  SupplierCreditAccount,
} from '../models/Finance.js';
import { Order, PurchaseOrder } from '../models/Orders.js';
import { User, UserRole } from '../models/User.js';

export interface BusinessOverviewFilters {
  startDate?: string;
  endDate?: string;
  period?: string;
  city?: string;
  pincode?: string;
  portal?: string;
  status?: string;
}

const INELIGIBLE_ORDER_STATUSES = ['cancelled', 'rejected', 'refunded'];

function computePctChange(current: number, previous: number | null): number | null {
  if (previous === null) return null;
  if (previous === 0) return current > 0 ? 100 : 0;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

function resolveDateWindows(filters: BusinessOverviewFilters) {
  const now = new Date();
  let from: Date | null = null;
  let to: Date | null = null;

  if (filters.startDate) {
    const parsed = new Date(filters.startDate);
    if (!Number.isNaN(parsed.getTime())) from = parsed;
  }
  if (filters.endDate) {
    const parsed = new Date(filters.endDate);
    if (!Number.isNaN(parsed.getTime())) {
      if (filters.endDate.length <= 10) parsed.setHours(23, 59, 59, 999);
      to = parsed;
    }
  }

  if (!from && !to && filters.period && filters.period !== 'all') {
    const match = /^(\d+)d$/i.exec(filters.period.trim());
    if (match) {
      const days = Number(match[1]);
      to = now;
      from = new Date(now.getTime() - days * 86400000);
    }
  }

  const effectiveTo = to || now;
  const dateFilter = from || to ? { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: effectiveTo } : {}) } } : {};

  let prevDateFilter: Record<string, unknown> | null = null;
  if (from) {
    const spanMs = Math.max(86400000, effectiveTo.getTime() - from.getTime());
    const prevEnd = new Date(from.getTime() - 1);
    const prevStart = new Date(from.getTime() - spanMs);
    prevDateFilter = { createdAt: { $gte: prevStart, $lte: prevEnd } };
  }

  return { from, to: to || null, dateFilter, prevDateFilter };
}

export async function getBusinessOverviewKPIs(filters: BusinessOverviewFilters = {}) {
  const { from, to, dateFilter, prevDateFilter } = resolveDateWindows(filters);
  const now = new Date();

  const cityRegex = filters.city?.trim() ? new RegExp(`^${filters.city.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') : null;
  const pincodeClean = filters.pincode?.trim() || null;
  const portalScope = filters.portal === 'b2c' || filters.portal === 'b2b' ? filters.portal : 'all';

  const shopLocFilter: Record<string, unknown> = {
    ...(cityRegex ? { city: cityRegex } : {}),
    ...(pincodeClean ? { $or: [{ pincode: pincodeClean }, { serviceablePincodes: pincodeClean }] } : {}),
  };
  const wsLocFilter: Record<string, unknown> = {
    ...(cityRegex ? { city: cityRegex } : {}),
    ...(pincodeClean ? { $or: [{ pincode: pincodeClean }, { serviceablePincodes: pincodeClean }] } : {}),
  };
  const orderLocFilter: Record<string, unknown> = {
    ...(cityRegex ? { 'deliveryAddress.city': cityRegex } : {}),
    ...(pincodeClean ? { 'deliveryAddress.pincode': pincodeClean } : {}),
    ...(portalScope !== 'all' ? { orderType: portalScope } : {}),
    ...(filters.status ? { status: filters.status } : {}),
  };

  const customerMatch = { $or: [{ activeRole: 'customer' }, { roles: 'customer' }], status: { $ne: 'deleted' } };

  const [
    totalCustomers,
    activeCustomers,
    custPeriodCount,
    custPrevCount,
    totalBusinessBuyers,
    retailerStatsAgg,
    wholesalerStatsAgg,
    deliveryPartnersCount,
    pendingVerifications,
    productAgg,
    orderAgg,
    prevOrderAgg,
    purchaseOrdersCount,
    commissionAgg,
    prevCommissionAgg,
    settlementAgg,
    prevPayoutAgg,
    refundAgg,
    prevRefundAgg,
    failedPaymentsCount,
    shopCreditList,
    supplierCreditList,
    lenderAppsList,
  ] = await Promise.all([
    User.countDocuments(customerMatch),
    User.countDocuments({ ...customerMatch, status: 'active' }),
    from ? User.countDocuments({ ...customerMatch, ...dateFilter }) : Promise.resolve(null),
    prevDateFilter ? User.countDocuments({ ...customerMatch, ...prevDateFilter }) : Promise.resolve(null),
    BusinessProfile.countDocuments(),
    Shop.aggregate([
      { $match: shopLocFilter },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          approved: { $sum: { $cond: [{ $eq: ['$approvalStatus', 'approved'] }, 1, 0] } },
          active: {
            $sum: {
              $cond: [{ $and: [{ $eq: ['$approvalStatus', 'approved'] }, { $eq: ['$isOpen', true] }] }, 1, 0],
            },
          },
          pending: { $sum: { $cond: [{ $in: ['$approvalStatus', ['pending', 'under_review', 'additional_docs_required']] }, 1, 0] } },
          rejected: { $sum: { $cond: [{ $eq: ['$approvalStatus', 'rejected'] }, 1, 0] } },
          suspended: { $sum: { $cond: [{ $eq: ['$approvalStatus', 'suspended'] }, 1, 0] } },
        },
      },
    ]),
    Wholesaler.aggregate([
      { $match: wsLocFilter },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          approved: { $sum: { $cond: [{ $eq: ['$approvalStatus', 'approved'] }, 1, 0] } },
          pending: { $sum: { $cond: [{ $in: ['$approvalStatus', ['pending', 'under_review', 'additional_docs_required']] }, 1, 0] } },
          rejected: { $sum: { $cond: [{ $eq: ['$approvalStatus', 'rejected'] }, 1, 0] } },
          suspended: { $sum: { $cond: [{ $eq: ['$approvalStatus', 'suspended'] }, 1, 0] } },
        },
      },
    ]),
    DeliveryPartner.countDocuments(),
    UserRole.countDocuments({ approvalStatus: 'pending' }),
    Product.aggregate([
      {
        $facet: {
          uniqueMaster: [
            {
              $group: {
                _id: {
                  nameKey: { $toLower: { $trim: { input: '$name' } } },
                  categoryId: '$categoryId',
                  unit: '$unit',
                },
              },
            },
            { $count: 'count' },
          ],
          listings: [
            {
              $group: {
                _id: null,
                totalListings: { $sum: 1 },
                retailListings: { $sum: { $cond: [{ $eq: ['$sellerType', 'shop'] }, 1, 0] } },
                wholesaleListings: { $sum: { $cond: [{ $eq: ['$sellerType', 'wholesaler'] }, 1, 0] } },
                activeListings: { $sum: { $cond: [{ $eq: ['$isActive', true] }, 1, 0] } },
                inactiveListings: { $sum: { $cond: [{ $eq: ['$isActive', false] }, 1, 0] } },
                pendingApproval: { $sum: { $cond: [{ $eq: ['$moderationStatus', 'pending'] }, 1, 0] } },
              },
            },
          ],
        },
      },
    ]),
    Order.aggregate([
      { $match: { ...orderLocFilter, ...dateFilter } },
      {
        $group: {
          _id: { orderType: '$orderType', status: '$status' },
          count: { $sum: 1 },
          totalPaise: { $sum: '$totalPaise' },
          subtotalPaise: { $sum: '$subtotalPaise' },
          discountPaise: { $sum: '$discountPaise' },
          taxPaise: { $sum: '$taxPaise' },
          deliveryFeePaise: { $sum: '$deliveryFeePaise' },
          platformFeePaise: { $sum: '$platformFeePaise' },
        },
      },
    ]),
    prevDateFilter
      ? Order.aggregate([
          { $match: { ...orderLocFilter, ...prevDateFilter } },
          {
            $group: {
              _id: { orderType: '$orderType', status: '$status' },
              count: { $sum: 1 },
              totalPaise: { $sum: '$totalPaise' },
              platformFeePaise: { $sum: '$platformFeePaise' },
            },
          },
        ])
      : Promise.resolve([]),
    PurchaseOrder.countDocuments(dateFilter),
    CommissionCalculationLog.aggregate([
      { $match: dateFilter },
      {
        $group: {
          _id: { channel: '$channel', isReversal: { $ifNull: ['$isReversal', false] } },
          platformFeePaise: { $sum: '$platformFeePaise' },
          refundPaise: { $sum: '$refundPaise' },
          count: { $sum: 1 },
        },
      },
    ]),
    prevDateFilter
      ? CommissionCalculationLog.aggregate([
          { $match: prevDateFilter },
          {
            $group: {
              _id: { isReversal: { $ifNull: ['$isReversal', false] } },
              platformFeePaise: { $sum: '$platformFeePaise' },
            },
          },
        ])
      : Promise.resolve([]),
    Settlement.aggregate([
      {
        $group: {
          _id: {
            status: '$status',
            sellerType: '$sellerType',
            inWindow: from
              ? { $and: [{ $gte: ['$createdAt', from] }, { $lte: ['$createdAt', to || now] }] }
              : { $literal: true },
          },
          totalNetPaise: { $sum: '$netPayablePaise' },
          totalGrossPaise: { $sum: '$grossPaise' },
          platformFeePaise: { $sum: '$platformFeePaise' },
          count: { $sum: 1 },
        },
      },
    ]),
    prevDateFilter
      ? Settlement.aggregate([
          { $match: { status: { $in: ['settled', 'reconciled'] }, ...prevDateFilter } },
          { $group: { _id: null, totalNetPaise: { $sum: '$netPayablePaise' } } },
        ])
      : Promise.resolve([]),
    Refund.aggregate([
      { $match: dateFilter },
      {
        $lookup: {
          from: 'orders',
          localField: 'orderId',
          foreignField: '_id',
          as: 'orderDoc',
        },
      },
      {
        $unwind: { path: '$orderDoc', preserveNullAndEmptyArrays: true },
      },
      {
        $group: {
          _id: { status: '$status', orderType: { $ifNull: ['$orderDoc.orderType', 'b2c'] } },
          amountPaise: { $sum: '$amountPaise' },
          count: { $sum: 1 },
        },
      },
    ]),
    prevDateFilter
      ? Refund.aggregate([
          { $match: { status: 'processed', ...prevDateFilter } },
          { $group: { _id: null, amountPaise: { $sum: '$amountPaise' } } },
        ])
      : Promise.resolve([]),
    Payment.countDocuments({ status: 'failed', ...dateFilter }),
    ShopkeeperCreditAccount.find().select('creditLimitPaise outstandingPaise status nextDueDate').lean(),
    SupplierCreditAccount.find().select('creditLimitPaise outstandingPaise status nextDueDate').lean(),
    LenderApplication.find().select('status approvedLimitPaise outstandingPaise repaymentSchedule isTestData').lean(),
  ]);

  // 1-6. Participants
  const retStats = retailerStatsAgg[0] || { total: 0, approved: 0, active: 0, pending: 0, rejected: 0, suspended: 0 };
  const wsStats = wholesalerStatsAgg[0] || { total: 0, approved: 0, pending: 0, rejected: 0, suspended: 0 };
  const inactiveCustomers = Math.max(0, totalCustomers - activeCustomers);

  // 7. Products
  const prodFacet = productAgg[0] || {};
  const uniqueMasterProducts = prodFacet.uniqueMaster?.[0]?.count ?? 0;
  const prodListings = prodFacet.listings?.[0] || {
    totalListings: 0,
    retailListings: 0,
    wholesaleListings: 0,
    activeListings: 0,
    inactiveListings: 0,
    pendingApproval: 0,
  };

  // 8-11. Orders & GMV
  let totalB2cOrders = 0;
  let totalB2bOrders = 0;
  let pendingOrders = 0;
  let b2cGmvPaise = 0;
  let b2bGmvPaise = 0;
  let discountsPaise = 0;
  let taxesPaise = 0;
  let deliveryChargesPaise = 0;
  let orderDerivedPlatformFeeB2c = 0;
  let orderDerivedPlatformFeeB2b = 0;
  const b2cStatusBreakdown: Record<string, number> = {};
  const b2bStatusBreakdown: Record<string, number> = {};

  for (const row of orderAgg) {
    const oType = row._id.orderType as 'b2c' | 'b2b';
    const st = row._id.status as string;
    const isEligible = !INELIGIBLE_ORDER_STATUSES.includes(st);
    if (st === 'pending') pendingOrders += row.count;

    if (oType === 'b2c') {
      totalB2cOrders += row.count;
      b2cStatusBreakdown[st] = (b2cStatusBreakdown[st] || 0) + row.count;
      if (isEligible) {
        b2cGmvPaise += row.totalPaise;
        orderDerivedPlatformFeeB2c += row.platformFeePaise;
      }
    } else if (oType === 'b2b') {
      totalB2bOrders += row.count;
      b2bStatusBreakdown[st] = (b2bStatusBreakdown[st] || 0) + row.count;
      if (isEligible) {
        b2bGmvPaise += row.totalPaise;
        orderDerivedPlatformFeeB2b += row.platformFeePaise;
      }
    }
    if (isEligible) {
      discountsPaise += row.discountPaise || 0;
      taxesPaise += row.taxPaise || 0;
      deliveryChargesPaise += row.deliveryFeePaise || 0;
    }
  }

  let prevB2cOrders = 0;
  let prevB2bOrders = 0;
  let prevGmvPaise = 0;
  let prevOrderFeePaise = 0;
  for (const row of prevOrderAgg) {
    const oType = row._id.orderType as 'b2c' | 'b2b';
    const st = row._id.status as string;
    if (oType === 'b2c') prevB2cOrders += row.count;
    if (oType === 'b2b') prevB2bOrders += row.count;
    if (!INELIGIBLE_ORDER_STATUSES.includes(st)) {
      prevGmvPaise += row.totalPaise;
      prevOrderFeePaise += row.platformFeePaise;
    }
  }

  const totalGmvPaise = b2cGmvPaise + b2bGmvPaise;

  // 10 & 12. Platform Commission & Recognized Revenue (ledger/commission logs + order fee reconciliation)
  let logB2cCommission = 0;
  let logB2bCommission = 0;
  let logOtherCommission = 0;
  let reversedCommissionPaise = 0;
  let commissionLogCount = 0;
  for (const row of commissionAgg) {
    commissionLogCount += row.count;
    if (row._id.isReversal) {
      reversedCommissionPaise += Math.abs(row.platformFeePaise || 0);
    } else if (row._id.channel === 'b2c') {
      logB2cCommission += row.platformFeePaise || 0;
    } else if (row._id.channel === 'b2b') {
      logB2bCommission += row.platformFeePaise || 0;
    } else {
      logOtherCommission += row.platformFeePaise || 0;
    }
  }

  const b2cCommissionPaise = logB2cCommission > 0 ? Math.max(0, logB2cCommission) : orderDerivedPlatformFeeB2c;
  const b2bCommissionPaise = logB2bCommission > 0 ? Math.max(0, logB2bCommission) : orderDerivedPlatformFeeB2b;
  const netCommissionPaise = Math.max(0, b2cCommissionPaise + b2bCommissionPaise + logOtherCommission - reversedCommissionPaise);
  const totalRevenuePaise = netCommissionPaise;

  let prevCommissionFromLogs = 0;
  for (const row of prevCommissionAgg) {
    prevCommissionFromLogs += row._id.isReversal ? -Math.abs(row.platformFeePaise || 0) : row.platformFeePaise || 0;
  }
  const prevRevenuePaise = prevDateFilter ? (prevCommissionFromLogs !== 0 ? Math.max(0, prevCommissionFromLogs) : prevOrderFeePaise) : null;

  // 13-14. Payouts & Pending Settlements
  let totalPayoutPaise = 0;
  let payoutCompletedCount = 0;
  let retailerPayoutPaise = 0;
  let wholesalerPayoutPaise = 0;

  let pendingSettlementsPaise = 0;
  let pendingSettlementCount = 0;
  let processingSettlementPaise = 0;
  let processingSettlementCount = 0;
  let failedSettlementPaise = 0;
  let failedSettlementCount = 0;
  let retailerPendingPaise = 0;
  let wholesalerPendingPaise = 0;

  for (const row of settlementAgg) {
    const st = row._id.status as string;
    const sType = row._id.sellerType as 'shop' | 'wholesaler';
    const inWindow = Boolean(row._id.inWindow);
    if (['settled', 'reconciled'].includes(st)) {
      if (inWindow) {
        totalPayoutPaise += row.totalNetPaise;
        payoutCompletedCount += row.count;
        if (sType === 'shop') retailerPayoutPaise += row.totalNetPaise;
        else wholesalerPayoutPaise += row.totalNetPaise;
      }
    } else if (st === 'pending') {
      pendingSettlementsPaise += row.totalNetPaise;
      pendingSettlementCount += row.count;
      if (sType === 'shop') retailerPendingPaise += row.totalNetPaise;
      else wholesalerPendingPaise += row.totalNetPaise;
    } else if (st === 'processing') {
      pendingSettlementsPaise += row.totalNetPaise;
      processingSettlementPaise += row.totalNetPaise;
      processingSettlementCount += row.count;
      if (sType === 'shop') retailerPendingPaise += row.totalNetPaise;
      else wholesalerPendingPaise += row.totalNetPaise;
    } else if (st === 'failed') {
      failedSettlementPaise += row.totalNetPaise;
      failedSettlementCount += row.count;
    }
  }
  const prevPayoutPaise = prevDateFilter ? prevPayoutAgg[0]?.totalNetPaise ?? 0 : null;

  // 15. Refunds
  let processedRefundPaise = 0;
  let processedRefundCount = 0;
  let pendingRefundPaise = 0;
  let pendingRefundCount = 0;
  let rejectedRefundCount = 0;
  let b2cRefundPaise = 0;
  let b2bRefundPaise = 0;
  let totalRefundCount = 0;
  for (const row of refundAgg) {
    const st = row._id.status as string;
    const oType = row._id.orderType as 'b2c' | 'b2b';
    totalRefundCount += row.count;
    if (st === 'processed') {
      processedRefundPaise += row.amountPaise;
      processedRefundCount += row.count;
      if (oType === 'b2b') b2bRefundPaise += row.amountPaise;
      else b2cRefundPaise += row.amountPaise;
    } else if (st === 'requested' || st === 'approved') {
      pendingRefundPaise += row.amountPaise;
      pendingRefundCount += row.count;
    } else if (st === 'rejected') {
      rejectedRefundCount += row.count;
    }
  }
  const prevRefundPaise = prevDateFilter ? prevRefundAgg[0]?.amountPaise ?? 0 : null;

  // 16-18. Credit Systems (Customer-Retailer, Retailer-Wholesaler, Third-Party Lender)
  const retailerCreditIssuedPaise = shopCreditList.reduce((s, a) => s + (a.creditLimitPaise || 0), 0);
  const supplierCreditIssuedPaise = supplierCreditList
    .filter((a) => a.status !== 'rejected')
    .reduce((s, a) => s + (a.creditLimitPaise || 0), 0);
  const lenderEligibleStatuses = ['approved', 'agreement_pending', 'disbursement_pending', 'disbursed', 'repayment_pending', 'closed'];
  const lenderCreditIssuedPaise = lenderAppsList
    .filter((l) => lenderEligibleStatuses.includes(l.status))
    .reduce((s, l) => s + (l.approvedLimitPaise || 0), 0);
  const totalCreditIssuedPaise = retailerCreditIssuedPaise + supplierCreditIssuedPaise + lenderCreditIssuedPaise;

  let shopOverduePaise = 0;
  let shopNonOverduePaise = 0;
  for (const a of shopCreditList) {
    const out = a.outstandingPaise || 0;
    if (out > 0 && a.nextDueDate && new Date(a.nextDueDate) < now) shopOverduePaise += out;
    else shopNonOverduePaise += out;
  }

  let supplierOverduePaise = 0;
  let supplierNonOverduePaise = 0;
  for (const a of supplierCreditList) {
    const out = a.outstandingPaise || 0;
    if (out > 0 && a.nextDueDate && new Date(a.nextDueDate) < now) supplierOverduePaise += out;
    else supplierNonOverduePaise += out;
  }

  let lenderOverduePaise = 0;
  let lenderNonOverduePaise = 0;
  for (const l of lenderAppsList) {
    const out = l.outstandingPaise || 0;
    if (out <= 0) continue;
    const hasOverdueInst = (l.repaymentSchedule || []).some(
      (inst) => inst.status === 'overdue' || (inst.status === 'pending' && inst.dueDate && new Date(inst.dueDate) < now)
    );
    if (hasOverdueInst) lenderOverduePaise += out;
    else lenderNonOverduePaise += out;
  }

  const overdueOutstandingPaise = shopOverduePaise + supplierOverduePaise + lenderOverduePaise;
  const nonOverdueOutstandingPaise = shopNonOverduePaise + supplierNonOverduePaise + lenderNonOverduePaise;
  const totalCreditOutstandingPaise = overdueOutstandingPaise + nonOverdueOutstandingPaise;

  const retailerCreditActive = shopCreditList.filter((a) => a.status === 'active').length;
  const supplierCreditActive = supplierCreditList.filter((a) => a.status === 'active').length;
  const lenderActiveStatuses = ['approved', 'agreement_pending', 'disbursement_pending', 'disbursed', 'repayment_pending'];
  const lenderCreditActive = lenderAppsList.filter((l) => lenderActiveStatuses.includes(l.status)).length;
  const totalActiveCreditAccounts = retailerCreditActive + supplierCreditActive + lenderCreditActive;

  return {
    filtersApplied: {
      startDate: from ? from.toISOString() : null,
      endDate: to ? to.toISOString() : null,
      period: filters.period || (from ? 'custom' : 'all'),
      city: filters.city || null,
      pincode: pincodeClean,
      portal: portalScope,
      status: filters.status || null,
    },
    kpis: {
      totalCustomers: {
        value: totalCustomers,
        inactive: inactiveCustomers,
        periodRegistrations: custPeriodCount,
        changePct: computePctChange(custPeriodCount ?? 0, custPrevCount),
      },
      activeCustomers: {
        value: activeCustomers,
        activePct: totalCustomers > 0 ? Number(((activeCustomers * 100) / totalCustomers).toFixed(1)) : 0,
      },
      totalRetailers: {
        value: retStats.total,
        approved: retStats.approved,
        pending: retStats.pending,
        rejected: retStats.rejected,
        suspended: retStats.suspended,
      },
      activeRetailers: {
        value: retStats.active,
        approvedTotal: retStats.approved,
        activePct: retStats.total > 0 ? Number(((retStats.active * 100) / retStats.total).toFixed(1)) : 0,
      },
      totalWholesalers: {
        value: wsStats.total,
        approved: wsStats.approved,
        pending: wsStats.pending,
        rejected: wsStats.rejected,
        suspended: wsStats.suspended,
      },
      activeWholesalers: {
        value: wsStats.approved,
        activePct: wsStats.total > 0 ? Number(((wsStats.approved * 100) / wsStats.total).toFixed(1)) : 0,
      },
      totalProducts: {
        value: uniqueMasterProducts,
        totalListings: prodListings.totalListings,
        retailListings: prodListings.retailListings,
        wholesaleListings: prodListings.wholesaleListings,
        activeListings: prodListings.activeListings,
        inactiveListings: prodListings.inactiveListings,
        pendingApproval: prodListings.pendingApproval,
      },
      totalB2cOrders: {
        value: totalB2cOrders,
        statusBreakdown: b2cStatusBreakdown,
        changePct: prevDateFilter ? computePctChange(totalB2cOrders, prevB2cOrders) : null,
      },
      totalB2bOrders: {
        value: totalB2bOrders,
        purchaseOrdersCount,
        statusBreakdown: b2bStatusBreakdown,
        changePct: prevDateFilter ? computePctChange(totalB2bOrders, prevB2bOrders) : null,
      },
      totalRevenue: {
        valuePaise: totalRevenuePaise,
        commissionCount: commissionLogCount,
        changePct: computePctChange(totalRevenuePaise, prevRevenuePaise),
      },
      gmv: {
        valuePaise: totalGmvPaise,
        b2cGmvPaise,
        b2bGmvPaise,
        discountsPaise,
        taxesPaise,
        deliveryChargesPaise,
        changePct: prevDateFilter ? computePctChange(totalGmvPaise, prevGmvPaise) : null,
      },
      platformCommission: {
        valuePaise: netCommissionPaise,
        b2cCommissionPaise,
        b2bCommissionPaise,
        otherCommissionPaise: logOtherCommission,
        reversedCommissionPaise,
        changePct: computePctChange(netCommissionPaise, prevRevenuePaise),
      },
      totalPayout: {
        valuePaise: totalPayoutPaise,
        completedCount: payoutCompletedCount,
        retailerPayoutPaise,
        wholesalerPayoutPaise,
        changePct: computePctChange(totalPayoutPaise, prevPayoutPaise),
      },
      pendingSettlements: {
        valuePaise: pendingSettlementsPaise,
        pendingCount: pendingSettlementCount,
        processingCount: processingSettlementCount,
        processingPaise: processingSettlementPaise,
        failedCount: failedSettlementCount,
        failedPaise: failedSettlementPaise,
        retailerPendingPaise,
        wholesalerPendingPaise,
      },
      refunds: {
        valuePaise: processedRefundPaise,
        processedCount: processedRefundCount,
        pendingAmountPaise: pendingRefundPaise,
        pendingCount: pendingRefundCount,
        rejectedCount: rejectedRefundCount,
        totalCount: totalRefundCount,
        b2cRefundPaise,
        b2bRefundPaise,
        changePct: computePctChange(processedRefundPaise, prevRefundPaise),
      },
      totalCreditIssued: {
        valuePaise: totalCreditIssuedPaise,
        retailerCustomerCreditPaise: retailerCreditIssuedPaise,
        wholesalerRetailerCreditPaise: supplierCreditIssuedPaise,
        lenderCreditPaise: lenderCreditIssuedPaise,
      },
      totalCreditOutstanding: {
        valuePaise: totalCreditOutstandingPaise,
        overduePaise: overdueOutstandingPaise,
        nonOverduePaise: nonOverdueOutstandingPaise,
        shopkeeperCreditPaise: shopOverduePaise + shopNonOverduePaise,
        supplierCreditPaise: supplierOverduePaise + supplierNonOverduePaise,
        lenderCreditPaise: lenderOverduePaise + lenderNonOverduePaise,
      },
      totalActiveCreditAccounts: {
        value: totalActiveCreditAccounts,
        retailerCreditActive,
        supplierCreditActive,
        lenderCreditActive,
      },
    },
    legacySummary: {
      businessBuyers: totalBusinessBuyers,
      deliveryPartners: deliveryPartnersCount,
      pendingOrders,
      pendingVerifications,
      failedPayments: failedPaymentsCount,
      lenderTotalApplications: lenderAppsList.length,
      lenderApprovedOrDisbursed: lenderAppsList.filter((l) =>
        ['approved', 'agreement_pending', 'disbursed', 'closed'].includes(l.status)
      ).length,
      lenderRejected: lenderAppsList.filter((l) => l.status === 'rejected').length,
      lenderTestModeCount: lenderAppsList.filter((l) => l.isTestData).length,
    },
  };
}
