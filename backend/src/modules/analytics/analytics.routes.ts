import { Router } from 'express';
import { authenticate, AuthenticatedRequest, requireAdminAccess, requirePermission, requireRole } from '../../middleware/auth.js';
import { Order, PosBill, PurchaseOrder } from '../../models/Orders.js';
import {
  LenderApplication,
  Payment,
  Refund,
  Settlement,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../../models/Finance.js';
import { Inventory, Product } from '../../models/Catalog.js';
import { BusinessProfile, DeliveryPartner, Shop, Wholesaler } from '../../models/Business.js';
import { User } from '../../models/User.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';

const router = Router();

function parseDateRange(query: Record<string, unknown>) {
  const to = query.to ? new Date(String(query.to)) : new Date();
  const from = query.from ? new Date(String(query.from)) : new Date(to.getTime() - 30 * 86400000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new AppError(400, 'Invalid date filter range', 'INVALID_DATE_RANGE');
  }
  const endInclusive = new Date(to);
  endInclusive.setHours(23, 59, 59, 999);
  return { from, to: endInclusive };
}

// 1. CUSTOMER ANALYTICS
router.get(
  '/customer',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { from, to } = parseDateRange(req.query as Record<string, unknown>);
    const [orders, khataAccts, lenderApps] = await Promise.all([
      Order.find({
        buyerId: req.user!._id,
        status: { $nin: ['cancelled', 'rejected', 'refunded'] },
        createdAt: { $gte: from, $lte: to },
      }).lean(),
      ShopkeeperCreditAccount.find({ customerId: req.user!._id }).populate('shopId', 'name').lean(),
      LenderApplication.find({ applicantId: req.user!._id }).lean(),
    ]);

    const monthlyMap = new Map<string, number>();
    const categoryMap = new Map<string, number>();
    const prodIds = orders.flatMap((o) => o.items.map((i) => i.productId));
    const prods = await Product.find({ _id: { $in: prodIds } }).populate('categoryId', 'name').lean();
    const catByProd = new Map(
      prods.map((p) => [String(p._id), (p.categoryId as unknown as { name?: string })?.name || 'Grocery'])
    );

    for (const o of orders) {
      const mKey = new Date((o as unknown as { createdAt: Date }).createdAt).toISOString().slice(0, 7);
      monthlyMap.set(mKey, (monthlyMap.get(mKey) || 0) + o.totalPaise);
      for (const item of o.items) {
        const cat = catByProd.get(String(item.productId)) || 'Grocery';
        categoryMap.set(cat, (categoryMap.get(cat) || 0) + item.lineTotalPaise);
      }
    }

    const totalLimitPaise = khataAccts.reduce((s, a) => s + a.creditLimitPaise, 0);
    const totalOutstandingPaise = khataAccts.reduce((s, a) => s + a.outstandingPaise, 0);

    return ok(res, {
      monthlySpending: Array.from(monthlyMap.entries()).map(([month, amountPaise]) => ({ month, amountPaise })),
      categorySpending: Array.from(categoryMap.entries()).map(([category, amountPaise]) => ({ category, amountPaise })),
      creditUtilization: {
        khataLimitPaise: totalLimitPaise,
        khataOutstandingPaise: totalOutstandingPaise,
        utilizationPct: totalLimitPaise > 0 ? Math.round((totalOutstandingPaise * 100) / totalLimitPaise) : 0,
        lenderOutstandingPaise: lenderApps.reduce((s, l) => s + l.outstandingPaise, 0),
      },
      upcomingDueDates: khataAccts
        .filter((a) => a.outstandingPaise > 0 && a.nextDueDate)
        .map((a) => ({
          shopName: (a.shopId as unknown as { name?: string })?.name || 'Local Store',
          outstandingPaise: a.outstandingPaise,
          dueDate: a.nextDueDate,
        })),
    });
  })
);

// 2. SHOPKEEPER ANALYTICS
router.get(
  '/shopkeeper',
  authenticate,
  requireRole('retail_shopkeeper'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const shop = await Shop.findOne({ $or: [{ ownerId: req.user!._id }, { staffIds: req.user!._id }] });
    if (!shop) throw new AppError(404, 'Shop not found');
    const { from, to } = parseDateRange(req.query as Record<string, unknown>);

    const [orders, posBills, inventories, khataAccts, khataTxns] = await Promise.all([
      Order.find({ sellerId: shop._id, createdAt: { $gte: from, $lte: to }, status: { $nin: ['cancelled', 'rejected'] } }).lean(),
      PosBill.find({ shopId: shop._id, createdAt: { $gte: from, $lte: to } }).lean(),
      Inventory.find({ sellerId: shop._id }).populate('productId', 'name sku').lean(),
      ShopkeeperCreditAccount.find({ shopId: shop._id }).populate('customerId', 'fullName mobile').lean(),
      ShopkeeperCreditTransaction.find({ shopId: shop._id, createdAt: { $gte: from, $lte: to } }).lean(),
    ]);

    const dailyMap = new Map<string, { onlinePaise: number; posPaise: number }>();
    const prodSales = new Map<string, { name: string; qty: number; revenuePaise: number }>();

    for (const o of orders) {
      const d = new Date((o as unknown as { createdAt: Date }).createdAt).toISOString().slice(0, 10);
      const cur = dailyMap.get(d) || { onlinePaise: 0, posPaise: 0 };
      cur.onlinePaise += o.totalPaise;
      dailyMap.set(d, cur);
      for (const item of o.items) {
        const pid = String(item.productId);
        const pCur = prodSales.get(pid) || { name: item.name, qty: 0, revenuePaise: 0 };
        pCur.qty += item.quantity;
        pCur.revenuePaise += item.lineTotalPaise;
        prodSales.set(pid, pCur);
      }
    }
    for (const b of posBills) {
      const d = new Date((b as unknown as { createdAt: Date }).createdAt).toISOString().slice(0, 10);
      const cur = dailyMap.get(d) || { onlinePaise: 0, posPaise: 0 };
      cur.posPaise += b.totalPaise;
      dailyMap.set(d, cur);
      for (const item of b.items) {
        const pid = String(item.productId);
        const pCur = prodSales.get(pid) || { name: item.name, qty: 0, revenuePaise: 0 };
        pCur.qty += item.quantity;
        pCur.revenuePaise += item.lineTotalPaise;
        prodSales.set(pid, pCur);
      }
    }

    const creditGrantedPaise = khataTxns.filter((t) => t.type === 'credit_sale').reduce((s, t) => s + t.amountPaise, 0);
    const creditRecoveredPaise = khataTxns.filter((t) => t.type === 'repayment').reduce((s, t) => s + t.amountPaise, 0);
    const grossSalesPaise = orders.reduce((s, o) => s + o.totalPaise, 0) + posBills.reduce((s, b) => s + b.totalPaise, 0);
    const platformFeesPaise = orders.reduce((s, o) => s + o.platformFeePaise, 0);

    return ok(res, {
      dailySales: Array.from(dailyMap.entries()).sort().map(([date, v]) => ({ date, ...v, totalPaise: v.onlinePaise + v.posPaise })),
      bestSellingProducts: Array.from(prodSales.values()).sort((a, b) => b.revenuePaise - a.revenuePaise).slice(0, 10),
      stockReport: {
        totalSkus: inventories.length,
        lowStockCount: inventories.filter((i) => i.availableStock <= i.lowStockThreshold).length,
        totalAvailableUnits: inventories.reduce((s, i) => s + i.availableStock, 0),
        totalReservedUnits: inventories.reduce((s, i) => s + i.reservedStock, 0),
      },
      customerOutstanding: khataAccts.map((a) => ({
        customerName: (a.customerId as unknown as { fullName?: string })?.fullName || 'Customer',
        mobile: (a.customerId as unknown as { mobile?: string })?.mobile,
        outstandingPaise: a.outstandingPaise,
        creditLimitPaise: a.creditLimitPaise,
      })),
      creditRecovery: { creditGrantedPaise, creditRecoveredPaise },
      profitSummary: {
        grossSalesPaise,
        platformFeesPaise,
        netSellerPayablePaise: grossSalesPaise - platformFeesPaise,
      },
    });
  })
);

// 3. WHOLESALER ANALYTICS
router.get(
  '/wholesaler',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ws = await Wholesaler.findOne({ $or: [{ ownerId: req.user!._id }, { staffIds: req.user!._id }] });
    if (!ws) throw new AppError(404, 'Wholesaler not found');
    const { from, to } = parseDateRange(req.query as Record<string, unknown>);

    const [orders, pos, supAccts, supTxns] = await Promise.all([
      Order.find({ sellerId: ws._id, orderType: 'b2b', createdAt: { $gte: from, $lte: to } }).populate('buyerId', 'fullName mobile').lean(),
      PurchaseOrder.find({ wholesalerId: ws._id, createdAt: { $gte: from, $lte: to } }).lean(),
      SupplierCreditAccount.find({ wholesalerId: ws._id }).populate('buyerId', 'fullName mobile').lean(),
      SupplierCreditTransaction.find({ wholesalerId: ws._id, createdAt: { $gte: from, $lte: to } }).lean(),
    ]);

    const validOrders = orders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
    const buyerMap = new Map<string, { buyerName: string; totalPaise: number; orderCount: number }>();
    const prodMap = new Map<string, { name: string; qty: number; revenuePaise: number }>();

    for (const o of validOrders) {
      const bid = String((o.buyerId as unknown as { _id?: string })?._id || o.buyerId);
      const bName = (o.buyerId as unknown as { fullName?: string })?.fullName || 'Business Buyer';
      const bCur = buyerMap.get(bid) || { buyerName: bName, totalPaise: 0, orderCount: 0 };
      bCur.totalPaise += o.totalPaise;
      bCur.orderCount += 1;
      buyerMap.set(bid, bCur);
      for (const item of o.items) {
        const pid = String(item.productId);
        const pCur = prodMap.get(pid) || { name: item.name, qty: 0, revenuePaise: 0 };
        pCur.qty += item.quantity;
        pCur.revenuePaise += item.lineTotalPaise;
        prodMap.set(pid, pCur);
      }
    }

    const grossSalesPaise = validOrders.reduce((s, o) => s + o.totalPaise, 0);
    const platformFeesPaise = validOrders.reduce((s, o) => s + o.platformFeePaise, 0);

    return ok(res, {
      wholesaleSalesPaise: grossSalesPaise,
      netSellerPayablePaise: grossSalesPaise - platformFeesPaise,
      buyerWiseSales: Array.from(buyerMap.values()).sort((a, b) => b.totalPaise - a.totalPaise),
      productWiseSales: Array.from(prodMap.values()).sort((a, b) => b.revenuePaise - a.revenuePaise),
      purchaseOrdersCount: pos.length,
      dispatchSummary: {
        dispatched: validOrders.filter((o) => ['dispatched', 'delivered'].includes(o.status)).length,
        pendingDispatch: validOrders.filter((o) => !['dispatched', 'delivered'].includes(o.status)).length,
      },
      returnsCount: orders.filter((o) => o.goodsReceipt?.claimStatus && o.goodsReceipt.claimStatus !== 'none').length,
      outstandingSummary: {
        totalSupplierCreditDuePaise: supAccts.reduce((s, a) => s + a.outstandingPaise, 0),
        creditRecoveredPaise: supTxns.filter((t) => t.type === 'repayment').reduce((s, t) => s + t.amountPaise, 0),
      },
    });
  })
);

// 4. ADMIN ENTERPRISE ANALYTICS (12 visualizations + date filtering + real DB metrics)
router.get(
  '/admin',
  authenticate,
  requireAdminAccess,
  requirePermission('reports.view'),
  asyncHandler(async (req, res) => {
    const { from, to } = parseDateRange(req.query as Record<string, unknown>);

    const [orders, payments, refunds, settlements, users, shops, wholesalers, shopCredit, supCredit, lenderApps] =
      await Promise.all([
        Order.find({ createdAt: { $gte: from, $lte: to } }).lean(),
        Payment.find({ createdAt: { $gte: from, $lte: to } }).lean(),
        Refund.find({ createdAt: { $gte: from, $lte: to } }).lean(),
        Settlement.find({ createdAt: { $gte: from, $lte: to } }).lean(),
        User.find({ createdAt: { $gte: from, $lte: to } }).select('roles createdAt').lean(),
        Shop.find().select('name ratingAvg createdAt').lean(),
        Wholesaler.find().select('companyName ratingAvg createdAt').lean(),
        ShopkeeperCreditAccount.find().select('creditLimitPaise outstandingPaise').lean(),
        SupplierCreditAccount.find().select('creditLimitPaise outstandingPaise').lean(),
        LenderApplication.find().select('status approvedLimitPaise outstandingPaise isTestData').lean(),
      ]);

    const dailyRevMap = new Map<string, { b2cGmvPaise: number; b2bGmvPaise: number; platformRevenuePaise: number; orders: number }>();
    const statusMap = new Map<string, number>();
    const shopSalesMap = new Map<string, number>();
    const wsSalesMap = new Map<string, number>();
    const citySalesMap = new Map<string, number>();
    const pincodeSalesMap = new Map<string, number>();
    const categorySalesMap = new Map<string, number>();
    const paymentDistMap = new Map<string, { count: number; amountPaise: number }>();

    const allOrderProdIds = orders.flatMap((o) => o.items.map((i) => i.productId));
    const ordProds = await Product.find({ _id: { $in: allOrderProdIds } }).populate('categoryId', 'name').lean();
    const catNameByProd = new Map(ordProds.map((p) => [String(p._id), (p.categoryId as unknown as { name?: string })?.name || 'Grocery']));

    for (const o of orders) {
      statusMap.set(o.status, (statusMap.get(o.status) || 0) + 1);
      if (['cancelled', 'rejected', 'refunded'].includes(o.status)) continue;
      const day = new Date((o as unknown as { createdAt: Date }).createdAt).toISOString().slice(0, 10);
      const cur = dailyRevMap.get(day) || { b2cGmvPaise: 0, b2bGmvPaise: 0, platformRevenuePaise: 0, orders: 0 };
      if (o.orderType === 'b2c') {
        cur.b2cGmvPaise += o.totalPaise;
        shopSalesMap.set(String(o.sellerId), (shopSalesMap.get(String(o.sellerId)) || 0) + o.totalPaise);
      } else {
        cur.b2bGmvPaise += o.totalPaise;
        wsSalesMap.set(String(o.sellerId), (wsSalesMap.get(String(o.sellerId)) || 0) + o.totalPaise);
      }
      cur.platformRevenuePaise += o.platformFeePaise;
      cur.orders += 1;
      dailyRevMap.set(day, cur);

      const cityKey = o.deliveryAddress?.city || 'Bhopal';
      const pinKey = o.deliveryAddress?.pincode || '462001';
      citySalesMap.set(cityKey, (citySalesMap.get(cityKey) || 0) + o.totalPaise);
      pincodeSalesMap.set(pinKey, (pincodeSalesMap.get(pinKey) || 0) + o.totalPaise);

      const pmKey = String(o.paymentMode || 'upi');
      const pmCur = paymentDistMap.get(pmKey) || { count: 0, amountPaise: 0 };
      pmCur.count += 1;
      pmCur.amountPaise += o.totalPaise;
      paymentDistMap.set(pmKey, pmCur);

      for (const item of o.items) {
        const cName = catNameByProd.get(String(item.productId)) || 'Grocery';
        categorySalesMap.set(cName, (categorySalesMap.get(cName) || 0) + item.lineTotalPaise);
      }
    }

    const shopNameMap = new Map(shops.map((s) => [String(s._id), s.name]));
    const wsNameMap = new Map(wholesalers.map((w) => [String(w._id), w.companyName]));

    const userGrowthMap = new Map<string, { customers: number; businessBuyers: number }>();
    for (const u of users) {
      const day = new Date((u as unknown as { createdAt: Date }).createdAt).toISOString().slice(0, 10);
      const cur = userGrowthMap.get(day) || { customers: 0, businessBuyers: 0 };
      if (u.roles.includes('business_buyer')) cur.businessBuyers += 1;
      else cur.customers += 1;
      userGrowthMap.set(day, cur);
    }

    const payTrendMap = new Map<string, { verified: number; failed: number; pending: number }>();
    for (const p of payments) {
      const day = new Date((p as unknown as { createdAt: Date }).createdAt).toISOString().slice(0, 10);
      const cur = payTrendMap.get(day) || { verified: 0, failed: 0, pending: 0 };
      if (p.status === 'verified') cur.verified += 1;
      else if (p.status === 'failed') cur.failed += 1;
      else cur.pending += 1;
      payTrendMap.set(day, cur);
    }

    return ok(res, {
      range: { from, to },
      revenueSeries: Array.from(dailyRevMap.entries()).sort().map(([date, v]) => ({ date, ...v })),
      orderStatusDistribution: Array.from(statusMap.entries()).map(([status, count]) => ({ status, count })),
      topShops: Array.from(shopSalesMap.entries())
        .map(([id, gmvPaise]) => ({ id, name: shopNameMap.get(id) || 'Shop', gmvPaise }))
        .sort((a, b) => b.gmvPaise - a.gmvPaise)
        .slice(0, 5),
      topWholesalers: Array.from(wsSalesMap.entries())
        .map(([id, gmvPaise]) => ({ id, name: wsNameMap.get(id) || 'Wholesaler', gmvPaise }))
        .sort((a, b) => b.gmvPaise - a.gmvPaise)
        .slice(0, 5),
      growthSeries: Array.from(userGrowthMap.entries()).sort().map(([date, v]) => ({ date, ...v })),
      sellerCounts: { retailShops: shops.length, wholesalers: wholesalers.length },
      creditPortfolio: [
        {
          portfolio: 'Shopkeeper Khata',
          limitPaise: shopCredit.reduce((s, a) => s + a.creditLimitPaise, 0),
          outstandingPaise: shopCredit.reduce((s, a) => s + a.outstandingPaise, 0),
        },
        {
          portfolio: 'Supplier Credit',
          limitPaise: supCredit.reduce((s, a) => s + a.creditLimitPaise, 0),
          outstandingPaise: supCredit.reduce((s, a) => s + a.outstandingPaise, 0),
        },
        {
          portfolio: 'Lender Loans (Sandbox)',
          limitPaise: lenderApps.reduce((s, l) => s + l.approvedLimitPaise, 0),
          outstandingPaise: lenderApps.reduce((s, l) => s + l.outstandingPaise, 0),
        },
      ],
      paymentTrends: Array.from(payTrendMap.entries()).sort().map(([date, v]) => ({ date, ...v })),
      refundStats: {
        totalCount: refunds.length,
        totalPaise: refunds.reduce((s, r) => s + r.amountPaise, 0),
        processedCount: refunds.filter((r) => r.status === 'processed').length,
      },
      settlementReconciliation: {
        totalBatches: settlements.length,
        settledPaise: settlements.filter((s) => s.status === 'settled' || s.status === 'reconciled').reduce((acc, s) => acc + s.netPayablePaise, 0),
        pendingPaise: settlements.filter((s) => s.status === 'pending' || s.status === 'processing').reduce((acc, s) => acc + s.netPayablePaise, 0),
      },
      citySales: Array.from(citySalesMap.entries()).map(([city, gmvPaise]) => ({ city, gmvPaise })).sort((a, b) => b.gmvPaise - a.gmvPaise),
      pincodeSales: Array.from(pincodeSalesMap.entries()).map(([pincode, gmvPaise]) => ({ pincode, gmvPaise })).sort((a, b) => b.gmvPaise - a.gmvPaise).slice(0, 10),
      categorySales: Array.from(categorySalesMap.entries()).map(([category, gmvPaise]) => ({ category, gmvPaise })).sort((a, b) => b.gmvPaise - a.gmvPaise).slice(0, 8),
      paymentDistribution: Array.from(paymentDistMap.entries()).map(([mode, v]) => ({ mode, ...v })),
    });
  })
);

// 4B. MULTI-DIMENSION ENTERPRISE REPORTS (Customer, Retailer, Wholesaler, Financial)
router.get(
  '/reports',
  authenticate,
  requireAdminAccess,
  requirePermission('reports.view'),
  asyncHandler(async (req, res) => {
    const { from, to } = parseDateRange(req.query as Record<string, unknown>);
    const reportType = String(req.query.reportType || 'financial');
    const city = req.query.city ? String(req.query.city).trim() : '';
    const pincode = req.query.pincode ? String(req.query.pincode).trim() : '';
    const orderStatus = req.query.status ? String(req.query.status) : '';
    const paymentStatus = req.query.paymentStatus ? String(req.query.paymentStatus) : '';

    const ordFilter: Record<string, unknown> = { createdAt: { $gte: from, $lte: to } };
    if (city) ordFilter['deliveryAddress.city'] = { $regex: city, $options: 'i' };
    if (pincode) ordFilter['deliveryAddress.pincode'] = pincode;
    if (orderStatus) ordFilter.status = orderStatus;
    if (paymentStatus) ordFilter.paymentStatus = paymentStatus;

    if (reportType === 'customers') {
      const [users, orders, khata] = await Promise.all([
        User.find({ roles: 'customer' }).select('fullName mobile status createdAt deliveryLocation').sort({ createdAt: -1 }).lean(),
        Order.find({ orderType: 'b2c', ...ordFilter }).lean(),
        ShopkeeperCreditAccount.find().lean(),
      ]);
      const rows = users.map((u) => {
        const uOrds = orders.filter((o) => String(o.buyerId) === String(u._id));
        const uCred = khata.filter((k) => String(k.customerId) === String(u._id));
        return {
          customerId: String(u._id),
          name: u.fullName,
          mobile: u.mobile,
          status: u.status,
          city: u.deliveryLocation?.city || 'Bhopal',
          pincode: u.deliveryLocation?.pincode || '462001',
          ordersCount: uOrds.length,
          totalSpendPaise: uOrds.reduce((s, o) => s + o.totalPaise, 0),
          creditOutstandingPaise: uCred.reduce((s, k) => s + k.outstandingPaise, 0),
          registeredAt: u.createdAt,
        };
      });
      return ok(res, { reportType, rows });
    }

    if (reportType === 'retailers') {
      const [shops, orders, settlements, khata] = await Promise.all([
        Shop.find(city ? { city: { $regex: city, $options: 'i' } } : {}).lean(),
        Order.find({ sellerType: 'shop', ...ordFilter }).lean(),
        Settlement.find({ sellerType: 'shop' }).lean(),
        ShopkeeperCreditAccount.find().lean(),
      ]);
      const rows = shops.map((s) => {
        const sOrds = orders.filter((o) => String(o.sellerId) === String(s._id));
        const sStl = settlements.filter((st) => String(st.sellerId) === String(s._id));
        const sKhata = khata.filter((k) => String(k.shopId) === String(s._id));
        return {
          shopId: String(s._id),
          name: s.name,
          city: s.city,
          pincode: s.pincode,
          approvalStatus: s.approvalStatus,
          ordersCount: sOrds.length,
          gmvPaise: sOrds.reduce((a, o) => a + o.totalPaise, 0),
          commissionPaise: sOrds.reduce((a, o) => a + o.platformFeePaise, 0),
          settledPaise: sStl.filter((st) => st.status === 'settled').reduce((a, st) => a + st.netPayablePaise, 0),
          creditIssuedPaise: sKhata.reduce((a, k) => a + k.creditLimitPaise, 0),
        };
      });
      return ok(res, { reportType, rows });
    }

    if (reportType === 'wholesalers') {
      const [wsList, orders, settlements, supCred] = await Promise.all([
        Wholesaler.find(city ? { city: { $regex: city, $options: 'i' } } : {}).lean(),
        Order.find({ sellerType: 'wholesaler', ...ordFilter }).lean(),
        Settlement.find({ sellerType: 'wholesaler' }).lean(),
        SupplierCreditAccount.find().lean(),
      ]);
      const rows = wsList.map((w) => {
        const wOrds = orders.filter((o) => String(o.sellerId) === String(w._id));
        const wStl = settlements.filter((st) => String(st.sellerId) === String(w._id));
        const wCred = supCred.filter((k) => String(k.wholesalerId) === String(w._id));
        return {
          wholesalerId: String(w._id),
          name: w.companyName,
          city: w.city || 'Bhopal',
          pincode: w.pincode,
          approvalStatus: w.approvalStatus,
          ordersCount: wOrds.length,
          revenuePaise: wOrds.reduce((a, o) => a + o.totalPaise, 0),
          commissionPaise: wOrds.reduce((a, o) => a + o.platformFeePaise, 0),
          settledPaise: wStl.filter((st) => st.status === 'settled').reduce((a, st) => a + st.netPayablePaise, 0),
          creditIssuedPaise: wCred.reduce((a, k) => a + k.creditLimitPaise, 0),
        };
      });
      return ok(res, { reportType, rows });
    }

    // Default: Financial report row-by-row order economics
    const orders = await Order.find(ordFilter).sort({ createdAt: -1 }).limit(300).lean();
    const rows = orders.map((o) => ({
      orderNumber: o.orderNumber,
      orderType: o.orderType,
      status: o.status,
      paymentMode: o.paymentMode,
      paymentStatus: o.paymentStatus,
      city: o.deliveryAddress?.city || 'Bhopal',
      pincode: o.deliveryAddress?.pincode || '',
      grossPaise: o.totalPaise,
      taxPaise: o.taxPaise,
      commissionPaise: o.platformFeePaise,
      sellerPayablePaise: o.sellerPayablePaise,
      createdAt: (o as unknown as { createdAt: Date }).createdAt,
    }));
    return ok(res, { reportType: 'financial', rows });
  })
);

// 5. CSV REPORT EXPORT
router.get(
  '/export',
  authenticate,
  requireAdminAccess,
  requirePermission('reports.view'),
  asyncHandler(async (req, res) => {
    const { from, to } = parseDateRange(req.query as Record<string, unknown>);
    const orders = await Order.find({ createdAt: { $gte: from, $lte: to } }).sort({ createdAt: -1 }).lean();
    const header = 'OrderNumber,Type,Status,PaymentMode,PaymentStatus,SubtotalINR,DiscountINR,TaxINR,DeliveryINR,PlatformFeeINR,SellerPayableINR,TotalINR,CreatedAt\n';
    const rows = orders
      .map((o) =>
        [
          o.orderNumber,
          o.orderType,
          o.status,
          o.paymentMode,
          o.paymentStatus,
          (o.subtotalPaise / 100).toFixed(2),
          (o.discountPaise / 100).toFixed(2),
          (o.taxPaise / 100).toFixed(2),
          (o.deliveryFeePaise / 100).toFixed(2),
          (o.platformFeePaise / 100).toFixed(2),
          (o.sellerPayablePaise / 100).toFixed(2),
          (o.totalPaise / 100).toFixed(2),
          new Date((o as unknown as { createdAt: Date }).createdAt).toISOString(),
        ].join(',')
      )
      .join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="rashanhub-orders-report.csv"');
    return res.send(header + rows);
  })
);

export default router;
