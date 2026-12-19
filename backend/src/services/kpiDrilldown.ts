import { Types } from 'mongoose';
import {
  BusinessProfile,
  Shop,
  Wholesaler,
} from '../models/Business.js';
import { Category, Inventory, Product } from '../models/Catalog.js';
import {
  LenderApplication,
  Payment,
  Refund,
  Settlement,
  ShopkeeperCreditAccount,
  SupplierCreditAccount,
} from '../models/Finance.js';
import { Delivery, Order, PurchaseOrder } from '../models/Orders.js';
import { CommissionCalculationLog } from '../models/Enterprise.js';
import { Address, User } from '../models/User.js';
import { getBusinessOverviewKPIs } from './businessOverview.js';
import { attachWholesalerSignedDocUrls } from '../modules/b2b/wholesalers.routes.js';
import { AppError } from '../utils/errors.js';

export const KPI_SLUGS = [
  'total-customers',
  'active-customers',
  'total-retailers',
  'active-retailers',
  'total-wholesalers',
  'active-wholesalers',
  'total-products',
  'total-b2c-orders',
  'total-b2b-orders',
  'total-revenue',
  'gmv',
  'platform-commission',
  'total-payout',
  'pending-settlements',
  'refunds',
  'total-credit-issued',
  'total-credit-outstanding',
  'active-credit-accounts',
] as const;

export type KpiSlug = (typeof KPI_SLUGS)[number];

export const KPI_PERMISSION_MAP: Record<KpiSlug, string> = {
  'total-customers': 'customers.manage',
  'active-customers': 'customers.manage',
  'total-retailers': 'shops.manage',
  'active-retailers': 'shops.manage',
  'total-wholesalers': 'wholesalers.manage',
  'active-wholesalers': 'wholesalers.manage',
  'total-products': 'products.moderate',
  'total-b2c-orders': 'orders.view',
  'total-b2b-orders': 'orders.view',
  'total-revenue': 'commissions.manage',
  gmv: 'payments.view',
  'platform-commission': 'commissions.manage',
  'total-payout': 'settlements.manage',
  'pending-settlements': 'settlements.manage',
  refunds: 'refunds.manage',
  'total-credit-issued': 'credit.monitor',
  'total-credit-outstanding': 'credit.monitor',
  'active-credit-accounts': 'credit.monitor',
};

export interface KpiDrilldownFilters {
  startDate?: string;
  endDate?: string;
  period?: string;
  city?: string;
  pincode?: string;
  portal?: 'all' | 'b2c' | 'b2b';
  status?: string;
  paymentStatus?: string;
  sellerType?: string;
  sellerId?: string;
  categoryId?: string;
  brand?: string;
  creditType?: 'all' | 'retail_khata' | 'supplier_credit' | 'lender_credit';
  overdueOnly?: boolean;
  search?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  limit?: number;
  revealSensitive?: boolean;
}

export function maskPan(pan?: string | null, reveal = false): string {
  if (!pan) return '';
  const clean = String(pan).trim().toUpperCase();
  if (reveal || clean.length < 5) return clean;
  return `${clean.slice(0, 2)}XXXXX${clean.slice(-3)}`;
}

export function maskBankNumber(acc?: string | null, reveal = false): string {
  if (!acc) return '';
  const clean = String(acc).trim();
  if (reveal || clean.length <= 4) return clean;
  return `${'X'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildDateMatch(startDate?: string, endDate?: string, period?: string): Record<string, unknown> {
  const now = new Date();
  let from: Date | null = null;
  let to: Date | null = null;
  if (startDate || endDate) {
    if (startDate) {
      const d = new Date(startDate);
      if (!Number.isNaN(d.getTime())) from = d;
    }
    if (endDate) {
      const d = new Date(endDate);
      if (!Number.isNaN(d.getTime())) {
        d.setHours(23, 59, 59, 999);
        to = d;
      }
    }
  } else if (period && period !== 'all') {
    const days = period === '7d' ? 7 : period === '90d' ? 90 : period === '30d' ? 30 : 0;
    if (days > 0) {
      from = new Date(now.getTime() - days * 86400000);
      to = now;
    }
  }
  if (!from && !to) return {};
  return {
    createdAt: {
      ...(from ? { $gte: from } : {}),
      ...(to ? { $lte: to } : {}),
    },
  };
}

export async function getKpiDrilldownData(kpiKey: KpiSlug, filters: KpiDrilldownFilters = {}) {
  const page = Math.max(1, Number(filters.page || 1));
  const limit = Math.min(100, Math.max(1, Number(filters.limit || 20)));
  const skip = (page - 1) * limit;
  const sortDirNum = filters.sortDir === 'asc' ? 1 : -1;
  const search = String(filters.search || '').trim();
  const searchRegex = search ? new RegExp(escapeRegex(search), 'i') : null;
  const cityRegex = filters.city?.trim() ? new RegExp(`^${escapeRegex(filters.city.trim())}$`, 'i') : null;
  const pincodeClean = filters.pincode?.trim() || '';
  const dateMatch = buildDateMatch(filters.startDate, filters.endDate, filters.period);
  const reveal = Boolean(filters.revealSensitive);

  // Pull overview summary to guarantee exact dashboard headline reconciliation
  const overview = await getBusinessOverviewKPIs({
    startDate: filters.startDate,
    endDate: filters.endDate,
    period: filters.period,
    city: filters.city,
    pincode: pincodeClean || undefined,
    portal: filters.portal,
  });

  // ------------------------------------------------------------------
  // 1 & 2. CUSTOMERS (Total Customers & Active Customers)
  // ------------------------------------------------------------------
  if (kpiKey === 'total-customers' || kpiKey === 'active-customers') {
    const match: Record<string, unknown> = {
      $or: [{ activeRole: 'customer' }, { roles: 'customer' }],
      status: { $ne: 'deleted' },
      ...dateMatch,
    };

    if (kpiKey === 'active-customers') {
      match.status = 'active';
    } else if (filters.status) {
      if (filters.status === 'inactive') {
        match.status = { $in: ['suspended', 'deletion_requested'] };
      } else if (filters.status === 'blocked') {
        match.status = 'suspended';
      } else {
        match.status = filters.status;
      }
    }

    if (cityRegex || pincodeClean) {
      const addrUserIds = await Address.distinct('userId', {
        ...(cityRegex ? { city: cityRegex } : {}),
        ...(pincodeClean ? { pincode: pincodeClean } : {}),
      });
      const locOr: Record<string, unknown>[] = [{ _id: { $in: addrUserIds } }];
      if (cityRegex) locOr.push({ 'deliveryLocation.city': cityRegex });
      if (pincodeClean) locOr.push({ 'deliveryLocation.pincode': pincodeClean });
      match.$and = [...((match.$and as Record<string, unknown>[]) || []), { $or: locOr }];
    }

    if (searchRegex) {
      const searchOr: Record<string, unknown>[] = [
        { fullName: searchRegex },
        { mobile: searchRegex },
        { email: searchRegex },
      ];
      if (Types.ObjectId.isValid(search)) {
        searchOr.push({ _id: new Types.ObjectId(search) });
      }
      match.$and = [...((match.$and as Record<string, unknown>[]) || []), { $or: searchOr }];
    }

    const sortField = ['fullName', 'status', 'lastLoginAt', 'createdAt'].includes(filters.sortBy || '')
      ? String(filters.sortBy)
      : 'createdAt';

    const [users, total] = await Promise.all([
      User.find(match).select('-passwordHash -__v').sort({ [sortField]: sortDirNum }).skip(skip).limit(limit).lean(),
      User.countDocuments(match),
    ]);

    const userIds = users.map((u) => u._id);
    const [addresses, orderStats, refundStats, creditStats] = await Promise.all([
      Address.find({ userId: { $in: userIds } }).sort({ isDefault: -1 }).lean(),
      Order.aggregate([
        { $match: { buyerId: { $in: userIds }, orderType: 'b2c' } },
        {
          $group: {
            _id: '$buyerId',
            totalOrders: { $sum: 1 },
            totalPurchasePaise: {
              $sum: { $cond: [{ $in: ['$status', ['cancelled', 'rejected']] }, 0, '$totalPaise'] },
            },
          },
        },
      ]),
      Refund.aggregate([
        {
          $lookup: {
            from: 'orders',
            localField: 'orderId',
            foreignField: '_id',
            as: 'orderDoc',
          },
        },
        { $unwind: { path: '$orderDoc', preserveNullAndEmptyArrays: false } },
        { $match: { 'orderDoc.buyerId': { $in: userIds } } },
        {
          $group: {
            _id: '$orderDoc.buyerId',
            totalRefundsPaise: { $sum: '$amountPaise' },
            refundCount: { $sum: 1 },
          },
        },
      ]),
      ShopkeeperCreditAccount.aggregate([
        { $match: { customerId: { $in: userIds } } },
        {
          $group: {
            _id: '$customerId',
            outstandingPaise: { $sum: '$outstandingPaise' },
          },
        },
      ]),
    ]);

    const addrMap = new Map<string, typeof addresses[0]>();
    for (const a of addresses) {
      const uid = String(a.userId);
      if (!addrMap.has(uid) || a.isDefault) addrMap.set(uid, a);
    }
    const ordMap = new Map(orderStats.map((x) => [String(x._id), x]));
    const refMap = new Map(refundStats.map((x) => [String(x._id), x]));
    const crdMap = new Map(creditStats.map((x) => [String(x._id), x]));

    const rows = users.map((u) => {
      const uid = String(u._id);
      const addr = addrMap.get(uid);
      const ord = ordMap.get(uid);
      const ref = refMap.get(uid);
      const crd = crdMap.get(uid);
      return {
        _id: u._id,
        entityType: 'customer',
        customerCode: `CUST-${uid.slice(-6).toUpperCase()}`,
        fullName: u.fullName,
        profilePhoto: null,
        mobile: u.mobile,
        email: u.email || null,
        gender: null,
        address: addr?.line1 || u.deliveryLocation?.areaName || null,
        city: addr?.city || u.deliveryLocation?.city || null,
        district: addr?.line2 || addr?.landmark || u.deliveryLocation?.areaName || null,
        state: addr?.state || u.deliveryLocation?.state || null,
        pincode: addr?.pincode || u.deliveryLocation?.pincode || null,
        createdAt: u.createdAt,
        lastLoginAt: u.lastLoginAt || null,
        status: u.status,
        totalOrders: ord?.totalOrders || 0,
        totalPurchasePaise: ord?.totalPurchasePaise || 0,
        totalRefundsPaise: ref?.totalRefundsPaise || 0,
        refundCount: ref?.refundCount || 0,
        outstandingCreditPaise: crd?.outstandingPaise || 0,
      };
    });

    const headKpi = kpiKey === 'active-customers' ? overview.kpis.activeCustomers : overview.kpis.totalCustomers;
    return {
      kpiKey,
      headline: {
        count: total,
        dashboardValue: headKpi.value,
        subMetrics: [
          { key: 'total', label: 'Matching Customers', labelHi: 'मेल खाने वाले ग्राहक', value: total },
          {
            key: 'active',
            label: 'Active Customers',
            labelHi: 'सक्रिय ग्राहक',
            value: overview.kpis.activeCustomers.value,
          },
          {
            key: 'inactive',
            label: 'Inactive / Suspended',
            labelHi: 'निष्क्रिय / निलंबित',
            value: overview.kpis.totalCustomers.inactive,
          },
        ],
      },
      rows,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  // ------------------------------------------------------------------
  // 3 & 4. RETAILERS (Total Retailers & Active Retailers)
  // ------------------------------------------------------------------
  if (kpiKey === 'total-retailers' || kpiKey === 'active-retailers') {
    const match: Record<string, unknown> = {
      ...dateMatch,
      ...(cityRegex ? { city: cityRegex } : {}),
      ...(pincodeClean ? { $or: [{ pincode: pincodeClean }, { serviceablePincodes: pincodeClean }] } : {}),
    };

    if (kpiKey === 'active-retailers') {
      match.approvalStatus = 'approved';
      match.isOpen = true;
    } else if (filters.status) {
      match.approvalStatus = filters.status;
    }

    if (searchRegex) {
      const matchingOwners = await User.distinct('_id', {
        $or: [{ fullName: searchRegex }, { mobile: searchRegex }, { email: searchRegex }],
      });
      const searchOr: Record<string, unknown>[] = [
        { name: searchRegex },
        { mobile: searchRegex },
        { city: searchRegex },
        { pincode: searchRegex },
        { ownerId: { $in: matchingOwners } },
      ];
      if (Types.ObjectId.isValid(search)) searchOr.push({ _id: new Types.ObjectId(search) });
      match.$and = [...((match.$and as Record<string, unknown>[]) || []), { $or: searchOr }];
    }

    const sortField = ['name', 'city', 'pincode', 'approvalStatus', 'createdAt'].includes(filters.sortBy || '')
      ? String(filters.sortBy)
      : 'createdAt';

    const [shops, total] = await Promise.all([
      Shop.find(match).populate('ownerId', 'fullName mobile email status').sort({ [sortField]: sortDirNum }).skip(skip).limit(limit).lean(),
      Shop.countDocuments(match),
    ]);

    const shopIds = shops.map((s) => s._id);
    const [orderStats, creditStats] = await Promise.all([
      Order.aggregate([
        { $match: { sellerType: 'shop', sellerId: { $in: shopIds } } },
        {
          $group: {
            _id: '$sellerId',
            totalOrders: { $sum: 1 },
            totalSalesPaise: { $sum: { $cond: [{ $in: ['$status', ['cancelled', 'rejected']] }, 0, '$totalPaise'] } },
          },
        },
      ]),
      ShopkeeperCreditAccount.aggregate([
        { $match: { shopId: { $in: shopIds } } },
        { $group: { _id: '$shopId', outstandingPaise: { $sum: '$outstandingPaise' } } },
      ]),
    ]);

    const ordMap = new Map(orderStats.map((x) => [String(x._id), x]));
    const crdMap = new Map(creditStats.map((x) => [String(x._id), x]));

    const rows = shops.map((s) => {
      const sid = String(s._id);
      const owner = s.ownerId as { _id?: unknown; fullName?: string; mobile?: string; email?: string; status?: string } | undefined;
      const ord = ordMap.get(sid);
      const crd = crdMap.get(sid);
      const recAny = s as unknown as { createdAt?: Date; gstin?: string; panNumber?: string; documents?: unknown[] };
      return {
        _id: s._id,
        entityType: 'shop',
        retailerCode: `SHOP-${sid.slice(-6).toUpperCase()}`,
        shopName: s.name,
        ownerId: owner?._id || null,
        ownerName: owner?.fullName || null,
        mobile: s.mobile || owner?.mobile || null,
        email: owner?.email || null,
        address: s.address,
        city: s.city,
        state: s.state,
        pincode: s.pincode,
        serviceablePincodes: s.serviceablePincodes || [s.pincode],
        gstin: recAny.gstin || null,
        panNumber: maskPan(recAny.panNumber, reveal) || null,
        shopPhoto: s.bannerImage || null,
        documentsCount: Array.isArray(recAny.documents) ? recAny.documents.length : 0,
        createdAt: recAny.createdAt || null,
        verificationStatus: s.approvalStatus,
        accountStatus: owner?.status || (s.isOpen ? 'active' : 'closed'),
        isOpen: s.isOpen,
        totalOrders: ord?.totalOrders || 0,
        totalSalesPaise: ord?.totalSalesPaise || 0,
        outstandingCreditPaise: crd?.outstandingPaise || 0,
      };
    });

    return {
      kpiKey,
      headline: {
        count: total,
        dashboardValue: kpiKey === 'active-retailers' ? overview.kpis.activeRetailers.value : overview.kpis.totalRetailers.value,
        subMetrics: [
          { key: 'total', label: 'Total Retailers', labelHi: 'कुल रिटेल दुकानें', value: overview.kpis.totalRetailers.value },
          { key: 'approved', label: 'Approved', labelHi: 'स्वीकृत', value: overview.kpis.totalRetailers.approved },
          { key: 'active', label: 'Active & Open', labelHi: 'सक्रिय व खुली', value: overview.kpis.activeRetailers.value },
          { key: 'pending', label: 'Pending KYC', labelHi: 'लंबित सत्यापन', value: overview.kpis.totalRetailers.pending },
        ],
      },
      rows,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  // ------------------------------------------------------------------
  // 5 & 6. WHOLESALERS (Total Wholesalers & Active Wholesalers)
  // ------------------------------------------------------------------
  if (kpiKey === 'total-wholesalers' || kpiKey === 'active-wholesalers') {
    const match: Record<string, unknown> = {
      ...dateMatch,
      ...(cityRegex ? { city: cityRegex } : {}),
      ...(pincodeClean ? { $or: [{ pincode: pincodeClean }, { serviceablePincodes: pincodeClean }] } : {}),
    };

    if (kpiKey === 'active-wholesalers') {
      match.approvalStatus = 'approved';
    } else if (filters.status) {
      match.approvalStatus = filters.status;
    }

    if (searchRegex) {
      const searchOr: Record<string, unknown>[] = [
        { companyName: searchRegex },
        { wholesalerCode: searchRegex },
        { mobile: searchRegex },
        { email: searchRegex },
        { gstin: searchRegex },
        { panNumber: searchRegex },
        { city: searchRegex },
        { pincode: searchRegex },
        { 'ownerDetails.fullName': searchRegex },
      ];
      if (Types.ObjectId.isValid(search)) searchOr.push({ _id: new Types.ObjectId(search) });
      match.$and = [...((match.$and as Record<string, unknown>[]) || []), { $or: searchOr }];
    }

    const sortField = ['companyName', 'city', 'approvalStatus', 'createdAt'].includes(filters.sortBy || '')
      ? String(filters.sortBy)
      : 'createdAt';

    const [wholesalers, total] = await Promise.all([
      Wholesaler.find(match).populate('ownerId', 'fullName mobile email status').sort({ [sortField]: sortDirNum }).skip(skip).limit(limit).lean(),
      Wholesaler.countDocuments(match),
    ]);

    const wsIds = wholesalers.map((w) => w._id);
    const [prodStats, orderStats, creditStats] = await Promise.all([
      Product.aggregate([
        { $match: { sellerType: 'wholesaler', sellerId: { $in: wsIds } } },
        { $group: { _id: '$sellerId', totalProducts: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { sellerType: 'wholesaler', sellerId: { $in: wsIds } } },
        {
          $group: {
            _id: '$sellerId',
            totalOrders: { $sum: 1 },
            totalSalesPaise: { $sum: { $cond: [{ $in: ['$status', ['cancelled', 'rejected']] }, 0, '$totalPaise'] } },
          },
        },
      ]),
      SupplierCreditAccount.aggregate([
        { $match: { wholesalerId: { $in: wsIds } } },
        { $group: { _id: '$wholesalerId', outstandingPaise: { $sum: '$outstandingPaise' } } },
      ]),
    ]);

    const prodMap = new Map(prodStats.map((x) => [String(x._id), x.totalProducts]));
    const ordMap = new Map(orderStats.map((x) => [String(x._id), x]));
    const crdMap = new Map(creditStats.map((x) => [String(x._id), x]));

    const rows = wholesalers.map((w) => {
      const wid = String(w._id);
      const owner = w.ownerId as { _id?: unknown; fullName?: string; mobile?: string; email?: string; status?: string } | undefined;
      const ord = ordMap.get(wid);
      const crd = crdMap.get(wid);
      const signedDocs = attachWholesalerSignedDocUrls(w.documents as never);
      const docMap = new Map<string, string>();
      for (const d of signedDocs || []) {
        const docItem = d as unknown as { docType?: string; previewUrl?: string; url?: string };
        if (docItem.docType && (docItem.previewUrl || docItem.url)) {
          docMap.set(docItem.docType, docItem.previewUrl || docItem.url || '');
        }
      }
      return {
        _id: w._id,
        entityType: 'wholesaler',
        wholesalerCode: w.wholesalerCode || `WS-${wid.slice(-6).toUpperCase()}`,
        companyName: w.companyName,
        ownerId: owner?._id || null,
        ownerName: w.ownerDetails?.fullName || owner?.fullName || null,
        businessType: w.businessType || w.category,
        mobile: w.mobile || owner?.mobile || null,
        email: w.email || owner?.email || null,
        gstin: w.gstin || null,
        panNumber: maskPan(w.panNumber, reveal) || null,
        warehouseAddress: w.warehouseAddress || w.address,
        city: w.city,
        state: w.state,
        pincode: w.pincode,
        serviceablePincodes: w.serviceablePincodes || [w.pincode],
        gstCertificateUrl: docMap.get('gstCertificate') || null,
        panDocumentUrl: docMap.get('panCard') || docMap.get('panProof') || null,
        businessCertUrl: docMap.get('businessCertificate') || null,
        warehousePhotoUrl: w.bannerImage || docMap.get('companyPhoto') || null,
        bankVerificationStatus: w.bankDetails?.verified ? 'verified' : w.bankDetails?.accountNumberMasked ? 'submitted' : 'pending',
        createdAt: (w as unknown as { createdAt?: Date }).createdAt || w.submittedAt || null,
        approvalStatus: w.approvalStatus,
        totalProducts: prodMap.get(wid) || 0,
        totalOrders: ord?.totalOrders || 0,
        totalSalesPaise: ord?.totalSalesPaise || 0,
        outstandingCreditPaise: crd?.outstandingPaise || 0,
      };
    });

    return {
      kpiKey,
      headline: {
        count: total,
        dashboardValue: kpiKey === 'active-wholesalers' ? overview.kpis.activeWholesalers.value : overview.kpis.totalWholesalers.value,
        subMetrics: [
          { key: 'total', label: 'Total Wholesalers', labelHi: 'कुल थोक विक्रेता', value: overview.kpis.totalWholesalers.value },
          { key: 'approved', label: 'Approved', labelHi: 'स्वीकृत', value: overview.kpis.totalWholesalers.approved },
          { key: 'pending', label: 'Pending', labelHi: 'लंबित', value: overview.kpis.totalWholesalers.pending },
          { key: 'rejected', label: 'Rejected', labelHi: 'अस्वीकृत', value: overview.kpis.totalWholesalers.rejected },
        ],
      },
      rows,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  // ------------------------------------------------------------------
  // 7. TOTAL PRODUCTS (Catalogue with full joins + filters)
  // ------------------------------------------------------------------
  if (kpiKey === 'total-products') {
    const match: Record<string, unknown> = { ...dateMatch };
    if (filters.portal === 'b2c' || filters.sellerType === 'shop') match.sellerType = 'shop';
    else if (filters.portal === 'b2b' || filters.sellerType === 'wholesaler') match.sellerType = 'wholesaler';
    if (filters.sellerId && Types.ObjectId.isValid(filters.sellerId)) {
      match.sellerId = new Types.ObjectId(filters.sellerId);
    }
    if (filters.categoryId && Types.ObjectId.isValid(filters.categoryId)) {
      match.categoryId = new Types.ObjectId(filters.categoryId);
    }
    if (filters.brand?.trim()) {
      match.brand = new RegExp(`^${escapeRegex(filters.brand.trim())}$`, 'i');
    }
    if (filters.status === 'active') match.isActive = true;
    else if (filters.status === 'inactive') match.isActive = false;
    else if (filters.status === 'pending') match.moderationStatus = 'pending';
    else if (filters.status === 'approved') match.moderationStatus = 'approved';
    else if (filters.status === 'flagged') match.moderationStatus = 'flagged';

    if (searchRegex) {
      const searchOr: Record<string, unknown>[] = [
        { name: searchRegex },
        { sku: searchRegex },
        { barcode: searchRegex },
        { brand: searchRegex },
      ];
      if (Types.ObjectId.isValid(search)) searchOr.push({ _id: new Types.ObjectId(search) });
      match.$and = [...((match.$and as Record<string, unknown>[]) || []), { $or: searchOr }];
    }

    const postStockMatch: Record<string, unknown> =
      filters.status === 'out_of_stock' ? { availableStock: { $lte: 0 } } : {};

    const sortKeyMap: Record<string, string> = {
      name: 'name',
      sellingPricePaise: 'sellingPricePaise',
      mrpPaise: 'mrpPaise',
      availableStock: 'availableStock',
      createdAt: 'createdAt',
    };
    const sortField = sortKeyMap[filters.sortBy || ''] || 'createdAt';

    const pipeline: Record<string, unknown>[] = [
      { $match: match },
      {
        $lookup: {
          from: 'inventories',
          let: { pid: '$_id', sid: '$sellerId' },
          pipeline: [
            { $match: { $expr: { $and: [{ $eq: ['$productId', '$$pid'] }, { $eq: ['$sellerId', '$$sid'] }] } } },
            { $project: { availableStock: 1, reservedStock: 1 } },
          ],
          as: 'invDoc',
        },
      },
      {
        $addFields: {
          availableStock: { $ifNull: [{ $arrayElemAt: ['$invDoc.availableStock', 0] }, 0] },
          reservedStock: { $ifNull: [{ $arrayElemAt: ['$invDoc.reservedStock', 0] }, 0] },
        },
      },
      ...(Object.keys(postStockMatch).length > 0 ? [{ $match: postStockMatch }] : []),
      {
        $facet: {
          items: [
            { $sort: { [sortField]: sortDirNum } },
            { $skip: skip },
            { $limit: limit },
            {
              $lookup: {
                from: 'categories',
                localField: 'categoryId',
                foreignField: '_id',
                as: 'catDoc',
              },
            },
            {
              $lookup: {
                from: 'shops',
                localField: 'sellerId',
                foreignField: '_id',
                as: 'shopDoc',
              },
            },
            {
              $lookup: {
                from: 'wholesalers',
                localField: 'sellerId',
                foreignField: '_id',
                as: 'wsDoc',
              },
            },
          ],
          totalCount: [{ $count: 'count' }],
        },
      },
    ];

    const [aggRes, categoriesList, distinctBrands] = await Promise.all([
      Product.aggregate(pipeline as never),
      Category.find().select('name').sort({ displayOrder: 1 }).lean(),
      Product.distinct('brand'),
    ]);

    const items = aggRes[0]?.items || [];
    const total = aggRes[0]?.totalCount[0]?.count || 0;

    const rows = items.map((p: Record<string, unknown>) => {
      const cat = Array.isArray(p.catDoc) && p.catDoc[0] ? (p.catDoc[0] as { _id?: unknown; name?: string }) : null;
      const shop = Array.isArray(p.shopDoc) && p.shopDoc[0] ? (p.shopDoc[0] as { _id?: unknown; name?: string }) : null;
      const ws = Array.isArray(p.wsDoc) && p.wsDoc[0] ? (p.wsDoc[0] as { _id?: unknown; companyName?: string }) : null;
      const isShop = p.sellerType === 'shop';
      return {
        _id: p._id,
        entityType: 'product',
        productCode: `SKU-${String(p.sku || String(p._id).slice(-6))}`,
        name: p.name,
        image: Array.isArray(p.images) && p.images[0] ? p.images[0] : null,
        sku: p.sku,
        barcode: p.barcode || null,
        categoryId: p.categoryId,
        categoryName: cat?.name || null,
        brand: p.brand,
        sellerId: p.sellerId,
        sellerType: p.sellerType,
        sellerEntityType: isShop ? 'shop' : 'wholesaler',
        sellerName: isShop ? shop?.name || 'Kirana Store' : ws?.companyName || 'Wholesaler',
        mrpPaise: p.mrpPaise,
        sellingPricePaise: p.sellingPricePaise,
        wholesalePricePaise: p.wholesalePricePaise || null,
        gstPct: Number(p.gstBps || 0) / 100,
        availableStock: p.availableStock ?? 0,
        reservedStock: p.reservedStock ?? 0,
        unit: p.unit,
        packSize: p.packSize,
        productStatus: p.isActive ? 'active' : 'inactive',
        approvalStatus: p.moderationStatus,
        createdAt: p.createdAt,
      };
    });

    return {
      kpiKey,
      headline: {
        count: total,
        dashboardValue: overview.kpis.totalProducts.value,
        subMetrics: [
          { key: 'unique', label: 'Unique Master SKUs', labelHi: 'विशिष्ट मास्टर उत्पाद', value: overview.kpis.totalProducts.value },
          { key: 'listings', label: 'Total Seller Listings', labelHi: 'कुल विक्रेता लिस्टिंग', value: overview.kpis.totalProducts.totalListings },
          { key: 'retail', label: 'Retail (B2C)', labelHi: 'रिटेल (B2C)', value: overview.kpis.totalProducts.retailListings },
          { key: 'wholesale', label: 'Wholesale (B2B)', labelHi: 'थोक (B2B)', value: overview.kpis.totalProducts.wholesaleListings },
          { key: 'pending', label: 'Pending Approval', labelHi: 'लंबित अनुमोदन', value: overview.kpis.totalProducts.pendingApproval },
        ],
      },
      filterOptions: {
        categories: categoriesList.map((c) => ({ _id: c._id, name: c.name })),
        brands: distinctBrands.filter(Boolean).sort(),
      },
      rows,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  // ------------------------------------------------------------------
  // 8 & 9. ORDERS (Total B2C Orders & Total B2B Orders)
  // ------------------------------------------------------------------
  if (kpiKey === 'total-b2c-orders' || kpiKey === 'total-b2b-orders') {
    const orderType = kpiKey === 'total-b2c-orders' ? 'b2c' : 'b2b';
    const match: Record<string, unknown> = {
      orderType,
      ...dateMatch,
      ...(cityRegex ? { 'deliveryAddress.city': cityRegex } : {}),
      ...(pincodeClean ? { 'deliveryAddress.pincode': pincodeClean } : {}),
    };
    if (filters.status) {
      if (filters.status === 'pending') match.status = { $in: ['pending', 'placed'] };
      else match.status = filters.status;
    }
    if (filters.paymentStatus) match.paymentStatus = filters.paymentStatus;
    if (filters.sellerId && Types.ObjectId.isValid(filters.sellerId)) {
      match.sellerId = new Types.ObjectId(filters.sellerId);
    }

    if (searchRegex) {
      const matchingUsers = await User.distinct('_id', {
        $or: [{ fullName: searchRegex }, { mobile: searchRegex }],
      });
      const searchOr: Record<string, unknown>[] = [
        { orderNumber: searchRegex },
        { invoiceNumber: searchRegex },
        { 'deliveryAddress.recipientName': searchRegex },
        { 'deliveryAddress.pincode': searchRegex },
        { buyerId: { $in: matchingUsers } },
      ];
      if (Types.ObjectId.isValid(search)) searchOr.push({ _id: new Types.ObjectId(search) });
      match.$and = [...((match.$and as Record<string, unknown>[]) || []), { $or: searchOr }];
    }

    const sortField = ['totalPaise', 'status', 'paymentStatus', 'createdAt'].includes(filters.sortBy || '')
      ? String(filters.sortBy)
      : 'createdAt';

    const [orders, total] = await Promise.all([
      Order.find(match).populate('buyerId', 'fullName mobile email activeRole').sort({ [sortField]: sortDirNum }).skip(skip).limit(limit).lean(),
      Order.countDocuments(match),
    ]);

    const orderIds = orders.map((o) => o._id);
    const buyerIds = orders.map((o) => (o.buyerId as { _id?: Types.ObjectId })?._id || o.buyerId);
    const sellerIds = orders.map((o) => o.sellerId);

    const [shops, wholesalers, pos, deliveries, bizProfiles, supplierCredits] = await Promise.all([
      orderType === 'b2c' ? Shop.find({ _id: { $in: sellerIds } }).select('name pincode city').lean() : Promise.resolve([]),
      orderType === 'b2b' ? Wholesaler.find({ _id: { $in: sellerIds } }).select('companyName pincode city').lean() : Promise.resolve([]),
      orderType === 'b2b' ? PurchaseOrder.find({ orderId: { $in: orderIds } }).select('poNumber orderId paymentTerms items').lean() : Promise.resolve([]),
      Delivery.find({ orderId: { $in: orderIds } }).select('orderId status timeline updatedAt').lean(),
      orderType === 'b2b' ? BusinessProfile.find({ userId: { $in: buyerIds } }).select('userId businessName').lean() : Promise.resolve([]),
      orderType === 'b2b' ? SupplierCreditAccount.find({ buyerId: { $in: buyerIds } }).select('buyerId wholesalerId status').lean() : Promise.resolve([]),
    ]);

    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));
    const poMap = new Map(pos.map((po) => [String(po.orderId), po]));
    const delivMap = new Map(deliveries.map((d) => [String(d.orderId), d]));
    const bizMap = new Map(bizProfiles.map((b) => [String(b.userId), b]));
    const scMap = new Map(supplierCredits.map((sc) => [`${String(sc.buyerId)}_${String(sc.wholesalerId)}`, sc.status]));

    const rows = orders.map((o) => {
      const buyer = o.buyerId as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | undefined;
      const oid = String(o._id);
      const bid = String(buyer?._id || o.buyerId);
      const sid = String(o.sellerId);
      const sellerObj = o.sellerType === 'shop' ? shopMap.get(sid) : wsMap.get(sid);
      const sellerName =
        o.sellerType === 'shop'
          ? (sellerObj as { name?: string })?.name || 'Kirana Store'
          : (sellerObj as { companyName?: string })?.companyName || 'Wholesaler';
      const deliv = delivMap.get(oid);
      const po = poMap.get(oid);
      const biz = bizMap.get(bid);
      const deliveredStep = (deliv?.timeline || []).find((t) => t.status === 'delivered');
      const dispatchedStep = (deliv?.timeline || []).find((t) => ['picked_up', 'in_transit'].includes(t.status));
      const totalQty = (o.items || []).reduce((acc, it) => acc + (it.quantity || 0), 0);

      return {
        _id: o._id,
        entityType: 'order',
        orderNumber: o.orderNumber,
        poId: po?._id || null,
        poNumber: po?.poNumber || null,
        orderType: o.orderType,
        buyerId: bid,
        buyerEntityType: biz ? 'business_buyer' : 'customer',
        buyerProfileId: biz?._id || bid,
        customerName: biz?.businessName || buyer?.fullName || o.deliveryAddress?.recipientName || 'Buyer',
        contactName: buyer?.fullName || null,
        customerMobile: buyer?.mobile || o.deliveryAddress?.mobile || null,
        sellerId: o.sellerId,
        sellerEntityType: o.sellerType === 'shop' ? 'shop' : 'wholesaler',
        sellerName,
        productCount: (o.items || []).length,
        orderedQty: totalQty,
        approvedQty: ['cancelled', 'rejected'].includes(o.status) ? 0 : totalQty,
        itemsSummary: (o.items || []).slice(0, 3).map((it) => `${it.name} x${it.quantity}`).join(', '),
        subtotalPaise: o.subtotalPaise,
        discountPaise: o.discountPaise || 0,
        taxPaise: o.taxPaise || 0,
        deliveryFeePaise: o.deliveryFeePaise || 0,
        totalPaise: o.totalPaise,
        paymentMode: o.paymentMode,
        paymentTerms: po?.paymentTerms || (o.paymentMode === 'supplier_credit' ? 'Net Supplier Credit' : 'Immediate'),
        paymentStatus: o.paymentStatus,
        creditStatus: scMap.get(`${bid}_${sid}`) || (o.paymentMode.includes('credit') ? 'active' : 'n/a'),
        orderStatus: o.status,
        deliveryStatus: deliv?.status || 'unassigned',
        city: o.deliveryAddress?.city || null,
        pincode: o.deliveryAddress?.pincode || null,
        createdAt: o.createdAt,
        deliveryDate: deliveredStep?.timestamp || null,
        dispatchDate: dispatchedStep?.timestamp || null,
      };
    });

    const headKpi = orderType === 'b2c' ? overview.kpis.totalB2cOrders : overview.kpis.totalB2bOrders;
    return {
      kpiKey,
      headline: {
        count: total,
        dashboardValue: headKpi.value,
        subMetrics: [
          { key: 'total', label: orderType === 'b2c' ? 'Total B2C Orders' : 'Total B2B Orders', labelHi: orderType === 'b2c' ? 'कुल B2C ऑर्डर' : 'कुल B2B ऑर्डर', value: total },
          ...(orderType === 'b2b'
            ? [{ key: 'pos', label: 'Purchase Orders', labelHi: 'परचेज़ ऑर्डर', value: overview.kpis.totalB2bOrders.purchaseOrdersCount }]
            : []),
        ],
      },
      rows,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  // ------------------------------------------------------------------
  // 10 & 12. TOTAL REVENUE & PLATFORM COMMISSION
  // ------------------------------------------------------------------
  if (kpiKey === 'total-revenue' || kpiKey === 'platform-commission') {
    const portalFilter = filters.portal === 'b2c' || filters.portal === 'b2b' ? filters.portal : null;
    const logMatch: Record<string, unknown> = {
      ...dateMatch,
      ...(portalFilter ? { channel: portalFilter } : {}),
    };
    if (filters.status === 'reversed') logMatch.isReversal = true;
    else if (filters.status === 'recognized') logMatch.isReversal = { $ne: true };

    const logCount = await CommissionCalculationLog.countDocuments(logMatch);

    if (logCount > 0) {
      if (searchRegex) {
        const matchingOrders = await Order.distinct('_id', { orderNumber: searchRegex });
        logMatch.$or = [{ ruleCode: searchRegex }, { orderId: { $in: matchingOrders } }];
      }

      const sortField = ['platformFeePaise', 'grossBasePaise', 'appliedBps', 'createdAt'].includes(filters.sortBy || '')
        ? String(filters.sortBy)
        : 'createdAt';

      const [logs, total] = await Promise.all([
        CommissionCalculationLog.find(logMatch)
          .populate('orderId', 'orderNumber orderType sellerType sellerId buyerId totalPaise discountPaise taxPaise deliveryFeePaise status')
          .populate('ruleId', 'code name channel rateBps')
          .sort({ [sortField]: sortDirNum })
          .skip(skip)
          .limit(limit)
          .lean(),
        CommissionCalculationLog.countDocuments(logMatch),
      ]);

      const sellerPairs = logs
        .map((l) => l.orderId as { sellerType?: string; sellerId?: Types.ObjectId } | undefined)
        .filter((o): o is { sellerType: string; sellerId: Types.ObjectId } => Boolean(o?.sellerId));

      const [shops, wholesalers] = await Promise.all([
        Shop.find({ _id: { $in: sellerPairs.filter((s) => s.sellerType === 'shop').map((s) => s.sellerId) } }).select('name').lean(),
        Wholesaler.find({ _id: { $in: sellerPairs.filter((s) => s.sellerType === 'wholesaler').map((s) => s.sellerId) } }).select('companyName').lean(),
      ]);
      const shopMap = new Map(shops.map((s) => [String(s._id), s.name]));
      const wsMap = new Map(wholesalers.map((w) => [String(w._id), w.companyName]));

      const rows = logs.map((l) => {
        const ord = l.orderId as {
          _id?: Types.ObjectId;
          orderNumber?: string;
          orderType?: string;
          sellerType?: string;
          sellerId?: Types.ObjectId;
          totalPaise?: number;
          status?: string;
        } | undefined;
        const rule = l.ruleId as { code?: string; name?: string; rateBps?: number } | undefined;
        const sid = ord?.sellerId ? String(ord.sellerId) : '';
        const isShop = ord?.sellerType === 'shop';
        const sellerName = isShop ? shopMap.get(sid) || 'Kirana Store' : wsMap.get(sid) || 'Wholesaler';
        const revAmt = l.isReversal ? Math.abs(l.platformFeePaise) : l.refundPaise || 0;
        const netAmt = l.isReversal ? -Math.abs(l.platformFeePaise) : l.platformFeePaise;
        const rateBps = rule?.rateBps ?? Math.round((Math.abs(l.platformFeePaise) * 10000) / Math.max(1, l.grossOrderPaise || 1));

        return {
          _id: l._id,
          entityType: 'commission_log',
          transactionCode: `COMM-${String(l._id).slice(-6).toUpperCase()}`,
          orderId: ord?._id || null,
          orderNumber: ord?.orderNumber || 'Order',
          channel: (l.channel || ord?.orderType || 'b2c').toUpperCase(),
          source: l.channel === 'b2b' ? 'B2B Order Commission' : 'B2C Order Commission',
          ruleCode: rule?.code || l.ruleCode,
          ruleName: rule?.name || l.ruleCode,
          sellerId: ord?.sellerId || null,
          sellerEntityType: isShop ? 'shop' : 'wholesaler',
          sellerType: ord?.sellerType || (l.channel === 'b2b' ? 'wholesaler' : 'shop'),
          sellerName,
          grossAmountPaise: l.grossOrderPaise,
          ratePct: Number((rateBps / 100).toFixed(2)),
          commissionPaise: Math.abs(l.platformFeePaise),
          otherFeesPaise: 0,
          taxTreatment: 'GST Excluded Base',
          reversalPaise: revAmt,
          netRecognizedPaise: netAmt,
          status: l.isReversal ? 'reversed' : 'recognized',
          createdAt: (l as unknown as { createdAt?: Date }).createdAt || null,
        };
      });

      const headPaise = kpiKey === 'total-revenue' ? overview.kpis.totalRevenue.valuePaise : overview.kpis.platformCommission.valuePaise;
      return {
        kpiKey,
        headline: {
          count: total,
          amountPaise: headPaise,
          subMetrics: [
            { key: 'revenue', label: 'Net Recognized Revenue', labelHi: 'शुद्ध प्लेटफ़ॉर्म राजस्व', value: overview.kpis.totalRevenue.valuePaise, rawPaise: overview.kpis.totalRevenue.valuePaise },
            { key: 'b2c', label: 'B2C Commission', labelHi: 'B2C कमीशन', value: overview.kpis.platformCommission.b2cCommissionPaise, rawPaise: overview.kpis.platformCommission.b2cCommissionPaise },
            { key: 'b2b', label: 'B2B Commission', labelHi: 'B2B कमीशन', value: overview.kpis.platformCommission.b2bCommissionPaise, rawPaise: overview.kpis.platformCommission.b2bCommissionPaise },
            { key: 'rev', label: 'Reversals', labelHi: 'रिवर्सल', value: overview.kpis.platformCommission.reversedCommissionPaise, rawPaise: overview.kpis.platformCommission.reversedCommissionPaise },
          ],
        },
        rows,
        pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
      };
    }

    // Fallback cleanly to eligible Orders with platformFeePaise > 0 when CommissionCalculationLog has no rows
    const ordMatch: Record<string, unknown> = {
      status: { $nin: ['cancelled', 'rejected'] },
      platformFeePaise: { $gt: 0 },
      ...dateMatch,
      ...(portalFilter ? { orderType: portalFilter } : {}),
      ...(cityRegex ? { 'deliveryAddress.city': cityRegex } : {}),
      ...(pincodeClean ? { 'deliveryAddress.pincode': pincodeClean } : {}),
      ...(searchRegex ? { orderNumber: searchRegex } : {}),
    };
    const [orders, total] = await Promise.all([
      Order.find(ordMatch).sort({ createdAt: sortDirNum }).skip(skip).limit(limit).lean(),
      Order.countDocuments(ordMatch),
    ]);
    const [shops, wholesalers] = await Promise.all([
      Shop.find({ _id: { $in: orders.filter((o) => o.sellerType === 'shop').map((o) => o.sellerId) } }).select('name').lean(),
      Wholesaler.find({ _id: { $in: orders.filter((o) => o.sellerType === 'wholesaler').map((o) => o.sellerId) } }).select('companyName').lean(),
    ]);
    const shopMap = new Map(shops.map((s) => [String(s._id), s.name]));
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w.companyName]));

    const rows = orders.map((o) => {
      const sid = String(o.sellerId);
      const isShop = o.sellerType === 'shop';
      const base = Math.max(1, (o.totalPaise || 0) - (o.taxPaise || 0) - (o.deliveryFeePaise || 0));
      const ratePct = Number(((o.platformFeePaise * 100) / base).toFixed(2));
      return {
        _id: o._id,
        entityType: 'order',
        transactionCode: `REV-${o.orderNumber}`,
        orderId: o._id,
        orderNumber: o.orderNumber,
        channel: o.orderType.toUpperCase(),
        source: `${o.orderType.toUpperCase()} Platform Fee`,
        ruleCode: 'ORDER_FEE',
        ruleName: 'Platform Order Commission',
        sellerId: o.sellerId,
        sellerEntityType: isShop ? 'shop' : 'wholesaler',
        sellerType: o.sellerType,
        sellerName: isShop ? shopMap.get(sid) || 'Kirana Store' : wsMap.get(sid) || 'Wholesaler',
        grossAmountPaise: o.totalPaise,
        ratePct,
        commissionPaise: o.platformFeePaise,
        otherFeesPaise: 0,
        taxTreatment: 'Platform Fee Derived',
        reversalPaise: o.status === 'refunded' ? o.platformFeePaise : 0,
        netRecognizedPaise: o.status === 'refunded' ? 0 : o.platformFeePaise,
        status: o.status === 'refunded' ? 'reversed' : 'recognized',
        createdAt: (o as unknown as { createdAt?: Date }).createdAt,
      };
    });

    const headPaise = kpiKey === 'total-revenue' ? overview.kpis.totalRevenue.valuePaise : overview.kpis.platformCommission.valuePaise;
    return {
      kpiKey,
      headline: {
        count: total,
        amountPaise: headPaise,
        subMetrics: [
          { key: 'revenue', label: 'Net Recognized Revenue', labelHi: 'शुद्ध प्लेटफ़ॉर्म राजस्व', value: overview.kpis.totalRevenue.valuePaise, rawPaise: overview.kpis.totalRevenue.valuePaise },
          { key: 'b2c', label: 'B2C Commission', labelHi: 'B2C कमीशन', value: overview.kpis.platformCommission.b2cCommissionPaise, rawPaise: overview.kpis.platformCommission.b2cCommissionPaise },
          { key: 'b2b', label: 'B2B Commission', labelHi: 'B2B कमीशन', value: overview.kpis.platformCommission.b2bCommissionPaise, rawPaise: overview.kpis.platformCommission.b2bCommissionPaise },
        ],
      },
      rows,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  // ------------------------------------------------------------------
  // 11. GROSS MERCHANDISE VALUE (GMV) + Multi-Dimension Breakdown
  // ------------------------------------------------------------------
  if (kpiKey === 'gmv') {
    const portalFilter = filters.portal === 'b2c' || filters.portal === 'b2b' ? filters.portal : null;
    const match: Record<string, unknown> = {
      status: { $nin: ['cancelled', 'rejected'] },
      ...dateMatch,
      ...(portalFilter ? { orderType: portalFilter } : {}),
      ...(cityRegex ? { 'deliveryAddress.city': cityRegex } : {}),
      ...(pincodeClean ? { 'deliveryAddress.pincode': pincodeClean } : {}),
      ...(filters.sellerId && Types.ObjectId.isValid(filters.sellerId) ? { sellerId: new Types.ObjectId(filters.sellerId) } : {}),
    };

    if (searchRegex) {
      const matchingUsers = await User.distinct('_id', { $or: [{ fullName: searchRegex }, { mobile: searchRegex }] });
      const searchOr: Record<string, unknown>[] = [{ orderNumber: searchRegex }, { buyerId: { $in: matchingUsers } }];
      if (Types.ObjectId.isValid(search)) searchOr.push({ _id: new Types.ObjectId(search) });
      match.$and = [...((match.$and as Record<string, unknown>[]) || []), { $or: searchOr }];
    }

    const sortField = ['totalPaise', 'createdAt', 'orderType'].includes(filters.sortBy || '') ? String(filters.sortBy) : 'createdAt';

    const [orders, total, sellerAgg, dailyAgg, monthlyAgg, categoryAgg] = await Promise.all([
      Order.find(match).populate('buyerId', 'fullName mobile').sort({ [sortField]: sortDirNum }).skip(skip).limit(limit).lean(),
      Order.countDocuments(match),
      Order.aggregate([
        { $match: match },
        { $group: { _id: { sellerType: '$sellerType', sellerId: '$sellerId' }, gmvPaise: { $sum: '$totalPaise' }, ordersCount: { $sum: 1 } } },
        { $sort: { gmvPaise: -1 } },
        { $limit: 20 },
      ]),
      Order.aggregate([
        { $match: match },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Kolkata' } },
            b2cGmvPaise: { $sum: { $cond: [{ $eq: ['$orderType', 'b2c'] }, '$totalPaise', 0] } },
            b2bGmvPaise: { $sum: { $cond: [{ $eq: ['$orderType', 'b2b'] }, '$totalPaise', 0] } },
            totalGmvPaise: { $sum: '$totalPaise' },
            ordersCount: { $sum: 1 },
          },
        },
        { $sort: { _id: -1 } },
        { $limit: 15 },
      ]),
      Order.aggregate([
        { $match: match },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: 'Asia/Kolkata' } },
            b2cGmvPaise: { $sum: { $cond: [{ $eq: ['$orderType', 'b2c'] }, '$totalPaise', 0] } },
            b2bGmvPaise: { $sum: { $cond: [{ $eq: ['$orderType', 'b2b'] }, '$totalPaise', 0] } },
            totalGmvPaise: { $sum: '$totalPaise' },
            ordersCount: { $sum: 1 },
          },
        },
        { $sort: { _id: -1 } },
        { $limit: 12 },
      ]),
      Order.aggregate([
        { $match: match },
        { $unwind: '$items' },
        {
          $lookup: {
            from: 'products',
            localField: 'items.productId',
            foreignField: '_id',
            as: 'prodDoc',
          },
        },
        { $unwind: { path: '$prodDoc', preserveNullAndEmptyArrays: true } },
        {
          $lookup: {
            from: 'categories',
            localField: 'prodDoc.categoryId',
            foreignField: '_id',
            as: 'catDoc',
          },
        },
        { $unwind: { path: '$catDoc', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: { $ifNull: ['$catDoc.name', 'Uncategorized'] },
            gmvPaise: { $sum: '$items.lineTotalPaise' },
            unitsSold: { $sum: '$items.quantity' },
          },
        },
        { $sort: { gmvPaise: -1 } },
        { $limit: 12 },
      ]),
    ]);

    const allShopIds = [
      ...orders.filter((o) => o.sellerType === 'shop').map((o) => o.sellerId),
      ...sellerAgg.filter((s) => s._id.sellerType === 'shop').map((s) => s._id.sellerId),
    ];
    const allWsIds = [
      ...orders.filter((o) => o.sellerType === 'wholesaler').map((o) => o.sellerId),
      ...sellerAgg.filter((s) => s._id.sellerType === 'wholesaler').map((s) => s._id.sellerId),
    ];

    const [shops, wholesalers] = await Promise.all([
      Shop.find({ _id: { $in: allShopIds } }).select('name').lean(),
      Wholesaler.find({ _id: { $in: allWsIds } }).select('companyName').lean(),
    ]);
    const shopMap = new Map(shops.map((s) => [String(s._id), s.name]));
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w.companyName]));

    const rows = orders.map((o) => {
      const buyer = o.buyerId as { _id?: Types.ObjectId; fullName?: string; mobile?: string } | undefined;
      const sid = String(o.sellerId);
      const isShop = o.sellerType === 'shop';
      return {
        _id: o._id,
        entityType: 'order',
        orderNumber: o.orderNumber,
        channel: o.orderType.toUpperCase(),
        buyerId: buyer?._id || o.buyerId,
        buyerName: buyer?.fullName || o.deliveryAddress?.recipientName || 'Buyer',
        sellerId: o.sellerId,
        sellerEntityType: isShop ? 'shop' : 'wholesaler',
        sellerName: isShop ? shopMap.get(sid) || 'Kirana Store' : wsMap.get(sid) || 'Wholesaler',
        subtotalPaise: o.subtotalPaise,
        discountPaise: o.discountPaise || 0,
        taxPaise: o.taxPaise || 0,
        deliveryFeePaise: o.deliveryFeePaise || 0,
        totalPaise: o.totalPaise,
        status: o.status,
        paymentStatus: o.paymentStatus,
        createdAt: (o as unknown as { createdAt?: Date }).createdAt,
      };
    });

    const retailerWiseGmv = sellerAgg
      .filter((s) => s._id.sellerType === 'shop')
      .map((s) => ({
        sellerId: s._id.sellerId,
        entityType: 'shop',
        name: shopMap.get(String(s._id.sellerId)) || 'Kirana Store',
        gmvPaise: s.gmvPaise,
        ordersCount: s.ordersCount,
      }));
    const wholesalerWiseGmv = sellerAgg
      .filter((s) => s._id.sellerType === 'wholesaler')
      .map((s) => ({
        sellerId: s._id.sellerId,
        entityType: 'wholesaler',
        name: wsMap.get(String(s._id.sellerId)) || 'Wholesaler',
        gmvPaise: s.gmvPaise,
        ordersCount: s.ordersCount,
      }));

    return {
      kpiKey,
      headline: {
        count: total,
        amountPaise: overview.kpis.gmv.valuePaise,
        subMetrics: [
          { key: 'total', label: 'Total GMV', labelHi: 'कुल GMV', value: overview.kpis.gmv.valuePaise, rawPaise: overview.kpis.gmv.valuePaise },
          { key: 'b2c', label: 'B2C GMV', labelHi: 'B2C GMV', value: overview.kpis.gmv.b2cGmvPaise, rawPaise: overview.kpis.gmv.b2cGmvPaise },
          { key: 'b2b', label: 'B2B GMV', labelHi: 'B2B GMV', value: overview.kpis.gmv.b2bGmvPaise, rawPaise: overview.kpis.gmv.b2bGmvPaise },
        ],
      },
      extraBreakdowns: {
        retailerWiseGmv,
        wholesalerWiseGmv,
        categoryWiseGmv: categoryAgg.map((c) => ({ category: c._id, gmvPaise: c.gmvPaise, unitsSold: c.unitsSold })),
        dailyGmv: dailyAgg.map((d) => ({ date: d._id, b2cGmvPaise: d.b2cGmvPaise, b2bGmvPaise: d.b2bGmvPaise, totalGmvPaise: d.totalGmvPaise, ordersCount: d.ordersCount })),
        monthlyGmv: monthlyAgg.map((m) => ({ month: m._id, b2cGmvPaise: m.b2cGmvPaise, b2bGmvPaise: m.b2bGmvPaise, totalGmvPaise: m.totalGmvPaise, ordersCount: m.ordersCount })),
      },
      rows,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  // ------------------------------------------------------------------
  // 13 & 14. SETTLEMENTS (Total Payout & Pending Settlements)
  // ------------------------------------------------------------------
  if (kpiKey === 'total-payout' || kpiKey === 'pending-settlements') {
    const allowedStatuses = kpiKey === 'total-payout' ? ['settled', 'reconciled'] : ['pending', 'processing', 'failed'];
    const match: Record<string, unknown> = {
      status: filters.status && allowedStatuses.includes(filters.status) ? filters.status : { $in: allowedStatuses },
      ...dateMatch,
      ...(filters.sellerType === 'shop' || filters.sellerType === 'wholesaler' ? { sellerType: filters.sellerType } : {}),
    };

    if (searchRegex) {
      match.$or = [{ settlementRef: searchRegex }, { utrNumber: searchRegex }];
    }

    const sortField = ['netPayablePaise', 'grossPaise', 'settledAt', 'createdAt', 'status'].includes(filters.sortBy || '')
      ? String(filters.sortBy)
      : 'createdAt';

    const [settlements, total] = await Promise.all([
      Settlement.find(match).sort({ [sortField]: sortDirNum }).skip(skip).limit(limit).lean(),
      Settlement.countDocuments(match),
    ]);

    const shopIds = settlements.filter((s) => s.sellerType === 'shop').map((s) => s.sellerId);
    const wsIds = settlements.filter((s) => s.sellerType === 'wholesaler').map((s) => s.sellerId);
    const orderIds = settlements.flatMap((s) => s.orderIds || []);

    const [shops, wholesalers, orders] = await Promise.all([
      Shop.find({ _id: { $in: shopIds } }).select('name city pincode').lean(),
      Wholesaler.find({ _id: { $in: wsIds } }).select('companyName bankDetails city pincode').lean(),
      Order.find({ _id: { $in: orderIds } }).select('orderNumber').lean(),
    ]);

    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));
    const ordMap = new Map(orders.map((o) => [String(o._id), o.orderNumber]));

    const rows = settlements.map((s) => {
      const sid = String(s.sellerId);
      const isShop = s.sellerType === 'shop';
      const ws = !isShop ? wsMap.get(sid) : undefined;
      const sh = isShop ? shopMap.get(sid) : undefined;
      const sellerName = isShop ? sh?.name || 'Kirana Store' : ws?.companyName || 'Wholesaler';
      const rawBank = ws?.bankDetails?.accountNumberMasked || null;
      const orderRefs = (s.orderIds || []).map((oid) => ({ _id: oid, orderNumber: ordMap.get(String(oid)) || String(oid).slice(-6) }));
      const sAny = s as unknown as {
        createdAt?: Date;
        updatedAt?: Date;
        deductionsPaise?: number;
        tdsPaise?: number;
        payoutMethod?: string;
        utrNumber?: string;
        settledAt?: Date;
      };

      return {
        _id: s._id,
        entityType: 'settlement',
        settlementRef: s.settlementRef,
        sellerId: s.sellerId,
        sellerEntityType: isShop ? 'shop' : 'wholesaler',
        sellerType: s.sellerType,
        sellerName,
        bankAccountMasked: maskBankNumber(rawBank, reveal) || 'On File / Verified',
        orderRefs,
        grossPaise: s.grossPaise,
        commissionPaise: s.platformFeePaise || 0,
        taxDeductionPaise: sAny.tdsPaise || sAny.deductionsPaise || 0,
        refundAdjustmentPaise: s.refundDeductionPaise || 0,
        netPayablePaise: s.netPayablePaise,
        payoutMethod: sAny.payoutMethod || 'NEFT / IMPS',
        utrNumber: sAny.utrNumber || null,
        status: s.status,
        periodFrom: sAny.createdAt || null,
        periodTo: sAny.settledAt || sAny.updatedAt || null,
        createdAt: sAny.createdAt || null,
        settledAt: sAny.settledAt || null,
      };
    });

    const headAmt =
      kpiKey === 'total-payout' ? overview.kpis.totalPayout.valuePaise : overview.kpis.pendingSettlements.valuePaise;

    return {
      kpiKey,
      headline: {
        count: total,
        amountPaise: headAmt,
        subMetrics:
          kpiKey === 'total-payout'
            ? [
                { key: 'total', label: 'Total Settled Payouts', labelHi: 'कुल निपटाए गए भुगतान', value: overview.kpis.totalPayout.valuePaise, rawPaise: overview.kpis.totalPayout.valuePaise },
                { key: 'retail', label: 'Retailers', labelHi: 'रिटेलर', value: overview.kpis.totalPayout.retailerPayoutPaise, rawPaise: overview.kpis.totalPayout.retailerPayoutPaise },
                { key: 'ws', label: 'Wholesalers', labelHi: 'थोक विक्रेता', value: overview.kpis.totalPayout.wholesalerPayoutPaise, rawPaise: overview.kpis.totalPayout.wholesalerPayoutPaise },
              ]
            : [
                { key: 'pending', label: 'Pending Payable', labelHi: 'लंबित देय', value: overview.kpis.pendingSettlements.valuePaise, rawPaise: overview.kpis.pendingSettlements.valuePaise },
                { key: 'proc', label: 'Processing Count', labelHi: 'प्रक्रियाधीन', value: overview.kpis.pendingSettlements.processingCount },
                { key: 'fail', label: 'Failed Count', labelHi: 'विफल', value: overview.kpis.pendingSettlements.failedCount },
              ],
      },
      rows,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  // ------------------------------------------------------------------
  // 15. REFUNDS
  // ------------------------------------------------------------------
  if (kpiKey === 'refunds') {
    const match: Record<string, unknown> = { ...dateMatch };
    if (filters.status) match.status = filters.status;
    if (searchRegex) {
      match.$or = [{ refundRef: searchRegex }, { reason: searchRegex }, { gatewayRefundId: searchRegex }];
    }

    const sortField = ['amountPaise', 'status', 'createdAt', 'processedAt'].includes(filters.sortBy || '')
      ? String(filters.sortBy)
      : 'createdAt';

    const [refundsList, total] = await Promise.all([
      Refund.find(match)
        .populate('orderId', 'orderNumber orderType buyerId sellerType sellerId totalPaise')
        .populate('paymentId', 'paymentRef mode gateway status')
        .sort({ [sortField]: sortDirNum })
        .skip(skip)
        .limit(limit)
        .lean(),
      Refund.countDocuments(match),
    ]);

    const buyerIds = refundsList
      .map((r) => (r.orderId as { buyerId?: Types.ObjectId } | undefined)?.buyerId)
      .filter(Boolean);
    const shopIds = refundsList
      .map((r) => {
        const o = r.orderId as { sellerType?: string; sellerId?: Types.ObjectId } | undefined;
        return o?.sellerType === 'shop' ? o.sellerId : null;
      })
      .filter(Boolean);
    const wsIds = refundsList
      .map((r) => {
        const o = r.orderId as { sellerType?: string; sellerId?: Types.ObjectId } | undefined;
        return o?.sellerType === 'wholesaler' ? o.sellerId : null;
      })
      .filter(Boolean);

    const [users, shops, wholesalers] = await Promise.all([
      User.find({ _id: { $in: buyerIds } }).select('fullName mobile').lean(),
      Shop.find({ _id: { $in: shopIds } }).select('name').lean(),
      Wholesaler.find({ _id: { $in: wsIds } }).select('companyName').lean(),
    ]);
    const userMap = new Map(users.map((u) => [String(u._id), u]));
    const shopMap = new Map(shops.map((s) => [String(s._id), s.name]));
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w.companyName]));

    const rows = refundsList
      .filter((r) => {
        if (!filters.portal || filters.portal === 'all') return true;
        const o = r.orderId as { orderType?: string } | undefined;
        return o?.orderType === filters.portal;
      })
      .map((r) => {
        const ord = r.orderId as {
          _id?: Types.ObjectId;
          orderNumber?: string;
          orderType?: string;
          buyerId?: Types.ObjectId;
          sellerType?: string;
          sellerId?: Types.ObjectId;
        } | undefined;
        const pay = r.paymentId as { _id?: Types.ObjectId; paymentRef?: string; gatewayPaymentId?: string; mode?: string } | undefined;
        const buyer = ord?.buyerId ? userMap.get(String(ord.buyerId)) : undefined;
        const isShop = ord?.sellerType === 'shop';
        const sellerName = ord?.sellerId
          ? isShop
            ? shopMap.get(String(ord.sellerId)) || 'Kirana Store'
            : wsMap.get(String(ord.sellerId)) || 'Wholesaler'
          : 'N/A';

        return {
          _id: r._id,
          entityType: 'refund',
          refundRef: r.refundRef,
          orderId: ord?._id || null,
          orderNumber: ord?.orderNumber || 'Order',
          channel: (ord?.orderType || 'b2c').toUpperCase(),
          buyerId: ord?.buyerId || null,
          buyerName: buyer?.fullName || 'Customer',
          buyerMobile: buyer?.mobile || null,
          sellerId: ord?.sellerId || null,
          sellerEntityType: isShop ? 'shop' : 'wholesaler',
          sellerName,
          amountPaise: r.amountPaise,
          reason: r.reason,
          paymentId: pay?._id || null,
          paymentMode: pay?.mode || 'gateway',
          paymentReference: pay?.gatewayPaymentId || pay?.paymentRef || null,
          status: r.status,
          createdAt: (r as unknown as { createdAt?: Date }).createdAt || null,
          processedAt: r.status === 'processed' ? ((r as unknown as { updatedAt?: Date }).updatedAt || null) : null,
        };
      });

    return {
      kpiKey,
      headline: {
        count: total,
        amountPaise: overview.kpis.refunds.valuePaise,
        subMetrics: [
          { key: 'processed', label: 'Processed Refunds', labelHi: 'संसाधित रिफंड', value: overview.kpis.refunds.valuePaise, rawPaise: overview.kpis.refunds.valuePaise },
          { key: 'pending', label: 'Pending Amount', labelHi: 'लंबित राशि', value: overview.kpis.refunds.pendingAmountPaise, rawPaise: overview.kpis.refunds.pendingAmountPaise },
          { key: 'rejected', label: 'Rejected Count', labelHi: 'अस्वीकृत संख्या', value: overview.kpis.refunds.rejectedCount },
        ],
      },
      rows,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  // ------------------------------------------------------------------
  // 16, 17 & 18. CREDIT & LENDING (Issued, Outstanding, Active Accounts)
  // ------------------------------------------------------------------
  if (
    kpiKey === 'total-credit-issued' ||
    kpiKey === 'total-credit-outstanding' ||
    kpiKey === 'active-credit-accounts'
  ) {
    const now = new Date();
    const creditFilter = filters.creditType && filters.creditType !== 'all' ? filters.creditType : 'all';
    const lenderEligibleStatuses = ['approved', 'agreement_pending', 'disbursement_pending', 'disbursed', 'repayment_pending', 'closed'];
    const lenderActiveStatuses = ['approved', 'agreement_pending', 'disbursement_pending', 'disbursed', 'repayment_pending'];

    const [shopAccts, supAccts, lenderApps] = await Promise.all([
      creditFilter === 'all' || creditFilter === 'retail_khata'
        ? ShopkeeperCreditAccount.find()
            .populate('shopId', 'name pincode city')
            .populate('customerId', 'fullName mobile email')
            .lean()
        : Promise.resolve([]),
      creditFilter === 'all' || creditFilter === 'supplier_credit'
        ? SupplierCreditAccount.find()
            .populate('wholesalerId', 'companyName pincode city')
            .populate('buyerId', 'fullName mobile email')
            .lean()
        : Promise.resolve([]),
      creditFilter === 'all' || creditFilter === 'lender_credit'
        ? LenderApplication.find()
            .populate('applicantId', 'fullName mobile email activeRole')
            .populate('orderId', 'orderNumber')
            .lean()
        : Promise.resolve([]),
    ]);

    interface NormalizedCreditRow {
      _id: unknown;
      entityType: 'shopkeeper_credit' | 'supplier_credit' | 'lender_app';
      accountCode: string;
      creditType: 'retail_khata' | 'supplier_credit' | 'lender_credit';
      creditTypeLabel: string;
      borrowerId: unknown;
      borrowerEntityType: string;
      borrowerName: string;
      borrowerMobile: string | null;
      borrowerType: string;
      providerId: unknown;
      providerEntityType: string | null;
      creditProvider: string;
      approvedLimitPaise: number;
      totalCreditIssuedPaise: number;
      repaidPaise: number;
      outstandingPaise: number;
      availableCreditPaise: number;
      overdueAmountPaise: number;
      daysOverdue: number;
      nextDueDate: Date | null;
      tenureLabel: string;
      status: string;
      createdAt: Date | null;
    }

    const unified: NormalizedCreditRow[] = [];

    for (const a of shopAccts) {
      const cust = a.customerId as { _id?: unknown; fullName?: string; mobile?: string } | undefined;
      const shop = a.shopId as { _id?: unknown; name?: string } | undefined;
      const out = a.outstandingPaise || 0;
      const due = a.nextDueDate ? new Date(a.nextDueDate) : null;
      const isOverdue = out > 0 && due && due < now;
      const daysOverdue = isOverdue && due ? Math.max(1, Math.ceil((now.getTime() - due.getTime()) / 86400000)) : 0;
      const aAny = a as unknown as { totalRepaidPaise?: number; totalUtilizedPaise?: number; createdAt?: Date; durationDays?: number };
      const limitP = a.creditLimitPaise || 0;
      unified.push({
        _id: a._id,
        entityType: 'shopkeeper_credit',
        accountCode: `KHT-${String(a._id).slice(-6).toUpperCase()}`,
        creditType: 'retail_khata',
        creditTypeLabel: 'Retail Digital Khata',
        borrowerId: cust?._id || a.customerId,
        borrowerEntityType: 'customer',
        borrowerName: cust?.fullName || 'Customer',
        borrowerMobile: cust?.mobile || null,
        borrowerType: 'Customer (B2C)',
        providerId: shop?._id || a.shopId,
        providerEntityType: 'shop',
        creditProvider: shop?.name || 'Kirana Shop',
        approvedLimitPaise: limitP,
        totalCreditIssuedPaise: limitP,
        repaidPaise: aAny.totalRepaidPaise || 0,
        outstandingPaise: out,
        availableCreditPaise: Math.max(0, limitP - out),
        overdueAmountPaise: isOverdue ? out : 0,
        daysOverdue,
        nextDueDate: due,
        tenureLabel: `${aAny.durationDays || 15} Days`,
        status: a.status,
        createdAt: aAny.createdAt || null,
      });
    }

    for (const a of supAccts) {
      if (kpiKey === 'total-credit-issued' && a.status === 'rejected') continue;
      const buyer = a.buyerId as { _id?: unknown; fullName?: string; mobile?: string } | undefined;
      const ws = a.wholesalerId as { _id?: unknown; companyName?: string } | undefined;
      const out = a.outstandingPaise || 0;
      const due = a.nextDueDate ? new Date(a.nextDueDate) : null;
      const isOverdue = out > 0 && due && due < now;
      const daysOverdue = isOverdue && due ? Math.max(1, Math.ceil((now.getTime() - due.getTime()) / 86400000)) : 0;
      const aAny = a as unknown as { totalRepaidPaise?: number; createdAt?: Date; durationDays?: number };
      const limitP = a.creditLimitPaise || 0;
      unified.push({
        _id: a._id,
        entityType: 'supplier_credit',
        accountCode: `SUP-${String(a._id).slice(-6).toUpperCase()}`,
        creditType: 'supplier_credit',
        creditTypeLabel: 'Wholesaler Supplier Credit',
        borrowerId: buyer?._id || a.buyerId,
        borrowerEntityType: 'customer',
        borrowerName: buyer?.fullName || 'Business Buyer',
        borrowerMobile: buyer?.mobile || null,
        borrowerType: 'Business / Retailer (B2B)',
        providerId: ws?._id || a.wholesalerId,
        providerEntityType: 'wholesaler',
        creditProvider: ws?.companyName || 'Wholesaler',
        approvedLimitPaise: limitP,
        totalCreditIssuedPaise: limitP,
        repaidPaise: aAny.totalRepaidPaise || 0,
        outstandingPaise: out,
        availableCreditPaise: Math.max(0, limitP - out),
        overdueAmountPaise: isOverdue ? out : 0,
        daysOverdue,
        nextDueDate: due,
        tenureLabel: `${aAny.durationDays || 30} Days`,
        status: a.status,
        createdAt: aAny.createdAt || null,
      });
    }

    for (const l of lenderApps) {
      if (kpiKey === 'total-credit-issued' && !lenderEligibleStatuses.includes(l.status)) continue;
      if (kpiKey === 'active-credit-accounts' && !lenderActiveStatuses.includes(l.status)) continue;
      const appl = l.applicantId as { _id?: unknown; fullName?: string; mobile?: string; activeRole?: string } | undefined;
      const out = l.outstandingPaise || 0;
      const overdueInst = (l.repaymentSchedule || []).find(
        (inst) => inst.status === 'overdue' || (inst.status === 'pending' && inst.dueDate && new Date(inst.dueDate) < now)
      );
      const nextInst = (l.repaymentSchedule || []).find((inst) => inst.status === 'pending');
      const due = overdueInst?.dueDate ? new Date(overdueInst.dueDate) : nextInst?.dueDate ? new Date(nextInst.dueDate) : null;
      const daysOverdue = overdueInst?.dueDate
        ? Math.max(1, Math.ceil((now.getTime() - new Date(overdueInst.dueDate).getTime()) / 86400000))
        : 0;
      const limitP = l.approvedLimitPaise || l.requestedAmountPaise || 0;
      const repaidP = (l.repaymentSchedule || []).filter((r) => r.status === 'paid').reduce((s, r) => s + (r.amountPaise || 0), 0);
      const lAny = l as unknown as { tenureDays?: number; partnerCode?: string; createdAt?: Date; applicationRef?: string };
      unified.push({
        _id: l._id,
        entityType: 'lender_app',
        accountCode: lAny.applicationRef || `LND-${String(l._id).slice(-6).toUpperCase()}`,
        creditType: 'lender_credit',
        creditTypeLabel: 'Regulated Lender Credit',
        borrowerId: appl?._id || l.applicantId,
        borrowerEntityType: appl?.activeRole === 'business_buyer' ? 'customer' : 'customer',
        borrowerName: appl?.fullName || 'Applicant',
        borrowerMobile: appl?.mobile || null,
        borrowerType: appl?.activeRole || 'Buyer / Shopkeeper',
        providerId: null,
        providerEntityType: null,
        creditProvider: lAny.partnerCode || 'Partner NBFC Lender',
        approvedLimitPaise: limitP,
        totalCreditIssuedPaise: limitP,
        repaidPaise: repaidP,
        outstandingPaise: out,
        availableCreditPaise: Math.max(0, limitP - out),
        overdueAmountPaise: overdueInst ? out : 0,
        daysOverdue,
        nextDueDate: due,
        tenureLabel: `${lAny.tenureDays || 30} Days`,
        status: l.status,
        createdAt: lAny.createdAt || null,
      });
    }

    let filtered = unified.filter((row) => {
      if (kpiKey === 'active-credit-accounts') {
        if (row.entityType !== 'lender_app' && row.status !== 'active') return false;
      }
      if (kpiKey === 'total-credit-outstanding' && row.outstandingPaise <= 0) return false;
      if (filters.overdueOnly && row.overdueAmountPaise <= 0) return false;
      if (filters.status && row.status !== filters.status) return false;
      if (searchRegex) {
        const hit =
          searchRegex.test(row.accountCode) ||
          searchRegex.test(row.borrowerName) ||
          (row.borrowerMobile && searchRegex.test(row.borrowerMobile)) ||
          searchRegex.test(row.creditProvider);
        if (!hit) return false;
      }
      return true;
    });

    const sortKey = filters.sortBy || 'outstandingPaise';
    filtered = filtered.sort((a, b) => {
      const va = (a as unknown as Record<string, unknown>)[sortKey];
      const vb = (b as unknown as Record<string, unknown>)[sortKey];
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * sortDirNum;
      return String(va || '').localeCompare(String(vb || '')) * sortDirNum;
    });

    const total = filtered.length;
    const rows = filtered.slice(skip, skip + limit);

    const headSub =
      kpiKey === 'total-credit-issued'
        ? [
            { key: 'total', label: 'Total Credit Issued', labelHi: 'कुल जारी क्रेडिट', value: overview.kpis.totalCreditIssued.valuePaise, rawPaise: overview.kpis.totalCreditIssued.valuePaise },
            { key: 'khata', label: 'Retail Khata', labelHi: 'रिटेल खाता', value: overview.kpis.totalCreditIssued.retailerCustomerCreditPaise, rawPaise: overview.kpis.totalCreditIssued.retailerCustomerCreditPaise },
            { key: 'sup', label: 'Supplier Credit', labelHi: 'सप्लायर क्रेडिट', value: overview.kpis.totalCreditIssued.wholesalerRetailerCreditPaise, rawPaise: overview.kpis.totalCreditIssued.wholesalerRetailerCreditPaise },
            { key: 'lender', label: 'Lender Credit', labelHi: 'ऋणदाता क्रेडिट', value: overview.kpis.totalCreditIssued.lenderCreditPaise, rawPaise: overview.kpis.totalCreditIssued.lenderCreditPaise },
          ]
        : kpiKey === 'total-credit-outstanding'
        ? [
            { key: 'out', label: 'Total Outstanding', labelHi: 'कुल बकाया', value: overview.kpis.totalCreditOutstanding.valuePaise, rawPaise: overview.kpis.totalCreditOutstanding.valuePaise },
            { key: 'over', label: 'Overdue Amount', labelHi: 'अतिदेय राशि', value: overview.kpis.totalCreditOutstanding.overduePaise, rawPaise: overview.kpis.totalCreditOutstanding.overduePaise },
            { key: 'on', label: 'On-track Balance', labelHi: 'समय पर शेष', value: overview.kpis.totalCreditOutstanding.nonOverduePaise, rawPaise: overview.kpis.totalCreditOutstanding.nonOverduePaise },
          ]
        : [
            { key: 'active', label: 'Active Accounts', labelHi: 'सक्रिय खाते', value: overview.kpis.totalActiveCreditAccounts.value },
            { key: 'khata', label: 'Khata', labelHi: 'खाता', value: overview.kpis.totalActiveCreditAccounts.retailerCreditActive },
            { key: 'sup', label: 'Supplier', labelHi: 'सप्लायर', value: overview.kpis.totalActiveCreditAccounts.supplierCreditActive },
            { key: 'lender', label: 'Lender', labelHi: 'ऋणदाता', value: overview.kpis.totalActiveCreditAccounts.lenderCreditActive },
          ];

    return {
      kpiKey,
      headline: {
        count: total,
        amountPaise:
          kpiKey === 'total-credit-issued'
            ? overview.kpis.totalCreditIssued.valuePaise
            : kpiKey === 'total-credit-outstanding'
            ? overview.kpis.totalCreditOutstanding.valuePaise
            : undefined,
        dashboardValue:
          kpiKey === 'active-credit-accounts'
            ? overview.kpis.totalActiveCreditAccounts.value
            : undefined,
        subMetrics: headSub,
      },
      rows,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  throw new AppError(400, `Unsupported KPI slug: ${kpiKey}`, 'INVALID_KPI_SLUG');
}

export function rowsToCsvString(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return '\uFEFFNo matching records\n';
  const keys = Array.from(
    rows.reduce((set, r) => {
      Object.keys(r).forEach((k) => {
        if (!['orderRefs'].includes(k)) set.add(k);
      });
      return set;
    }, new Set<string>())
  );
  const esc = (v: unknown) => {
    const str = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };
  const lines = [keys.join(','), ...rows.map((r) => keys.map((k) => esc(r[k])).join(','))];
  return `\uFEFF${lines.join('\n')}\n`;
}
