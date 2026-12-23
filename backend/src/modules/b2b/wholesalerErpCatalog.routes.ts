import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { WholesalerWarehouse } from '../../models/Business.js';
import {
  Category,
  Inventory,
  MasterProduct,
  Product,
  ProductApprovalRequest,
  QuantityPriceSlab,
  StockMovement,
  WholesalePriceHistory,
  WholesalePriceSchedule,
} from '../../models/Catalog.js';
import {
  Payment,
  Refund,
  Settlement,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../../models/Finance.js';
import { B2BReturn, Order } from '../../models/Orders.js';
import { RetailerRelationship, WholesalerImportJob } from '../../models/WholesalerErp.js';
import { publishDomainEvent } from '../../services/events.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { csvCell, resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';

const router = Router();

function computeDateWindow(query: Record<string, unknown>) {
  const range = String(query.range || '30d');
  const now = new Date();
  let to = query.to ? new Date(String(query.to)) : new Date(now);
  let from: Date;

  if (range === '7d') {
    from = new Date(to.getTime() - 7 * 86400000);
  } else if (range === '90d') {
    from = new Date(to.getTime() - 90 * 86400000);
  } else if (range === 'custom' && query.from) {
    from = new Date(String(query.from));
  } else {
    from = query.from ? new Date(String(query.from)) : new Date(to.getTime() - 30 * 86400000);
  }

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new AppError(400, 'Invalid date filter range', 'INVALID_DATE_RANGE');
  }
  to.setHours(23, 59, 59, 999);
  from.setHours(0, 0, 0, 0);
  return { range, from, to };
}

// 1. Enterprise Wholesaler Dashboard KPIs + 8 Real Charts
router.get(
  '/erp/dashboard',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const { range, from, to } = computeDateWindow(req.query as Record<string, unknown>);

    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const startOf7d = new Date(now.getTime() - 7 * 86400000);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const expiryCutoff = new Date(now.getTime() + 45 * 86400000);

    const [
      allOrders,
      rangeOrders,
      products,
      inventories,
      retailerRels,
      creditAccounts,
      creditTxns,
      settlements,
      returns,
    ] = await Promise.all([
      Order.find({ sellerType: 'wholesaler', sellerId: w._id }).populate('buyerId', 'fullName mobile').lean(),
      Order.find({
        sellerType: 'wholesaler',
        sellerId: w._id,
        createdAt: { $gte: from, $lte: to },
      })
        .populate('buyerId', 'fullName mobile')
        .lean(),
      Product.find({ sellerType: 'wholesaler', sellerId: w._id }).populate('categoryId', 'name').lean(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: w._id }).lean(),
      RetailerRelationship.find({ wholesalerId: w._id }).lean(),
      SupplierCreditAccount.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile').lean(),
      SupplierCreditTransaction.find({ wholesalerId: w._id, createdAt: { $gte: from, $lte: to } }).lean(),
      Settlement.find({ sellerType: 'wholesaler', sellerId: w._id }).lean(),
      B2BReturn.find({ wholesalerId: w._id }).lean(),
    ]);

    const orderIds = allOrders.map((o) => o._id);
    const [payments, refunds] = await Promise.all([
      Payment.find({ orderId: { $in: orderIds } }).lean(),
      Refund.find({ orderId: { $in: orderIds } }).lean(),
    ]);

    const isValidOrder = (o: { status: string }) => !['cancelled', 'rejected', 'refunded'].includes(o.status);
    const validAll = allOrders.filter(isValidOrder);
    const validRange = rangeOrders.filter(isValidOrder);

    // Revenue KPIs
    const totalRevenuePaise = validAll.reduce((s, o) => s + (o.totalPaise || 0), 0);
    const grossRangeSalesPaise = validRange.reduce((s, o) => s + (o.totalPaise || 0), 0);
    const netRevenuePaise = validAll.reduce((s, o) => s + (o.sellerPayablePaise || o.totalPaise || 0), 0);
    const todayRevenuePaise = validAll
      .filter((o) => new Date((o as { createdAt?: Date }).createdAt || 0) >= startOfToday)
      .reduce((s, o) => s + (o.totalPaise || 0), 0);
    const weeklyRevenuePaise = validAll
      .filter((o) => new Date((o as { createdAt?: Date }).createdAt || 0) >= startOf7d)
      .reduce((s, o) => s + (o.totalPaise || 0), 0);
    const monthlyRevenuePaise = validAll
      .filter((o) => new Date((o as { createdAt?: Date }).createdAt || 0) >= startOfMonth)
      .reduce((s, o) => s + (o.totalPaise || 0), 0);

    // Retailers KPIs
    const distinctBuyers = new Set(allOrders.map((o) => String((o.buyerId as { _id?: unknown })?._id || o.buyerId)));
    const totalRetailers = Math.max(retailerRels.length, distinctBuyers.size);
    const activeRetailers = retailerRels.filter((r) => r.status === 'active' || r.status === 'approved').length || distinctBuyers.size;
    const newRetailers = retailerRels.filter((r) => new Date((r as { createdAt?: Date }).createdAt || 0) >= startOfMonth).length;
    const pendingRetailerRequests = retailerRels.filter((r) => r.status === 'pending').length;
    const blockedRetailers = retailerRels.filter((r) => r.status === 'blocked').length;

    // Orders KPIs
    const newOrders = rangeOrders.filter((o) => o.status === 'pending').length;
    const pendingAcceptance = allOrders.filter((o) => o.status === 'pending').length;
    const processing = allOrders.filter((o) => ['accepted', 'confirmed', 'processing', 'packed', 'ready_for_pickup'].includes(o.status)).length;
    const dispatched = allOrders.filter((o) => ['dispatched', 'out_for_delivery'].includes(o.status)).length;
    const delivered = allOrders.filter((o) => o.status === 'delivered').length;
    const cancelled = allOrders.filter((o) => ['cancelled', 'rejected'].includes(o.status)).length;

    // Products KPIs
    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const activeProducts = products.filter((p) => p.isActive && p.moderationStatus === 'approved').length;
    const pendingApproval = products.filter((p) => p.moderationStatus === 'pending' || p.status === 'pending').length;
    const lowStock = inventories.filter((i) => i.availableStock > 0 && i.availableStock <= i.lowStockThreshold).length;
    const outOfStock = inventories.filter((i) => i.availableStock <= 0).length;
    const expiringProducts = products.filter((p) => p.expiryDate && new Date(p.expiryDate) <= expiryCutoff).length +
      inventories.filter((i) => i.batches?.some((b) => b.expiryDate && new Date(b.expiryDate) <= expiryCutoff)).length;

    // Finance KPIs
    const totalCommissionPaise = validAll.reduce((s, o) => s + (o.platformFeePaise || 0), 0);
    const applicableTaxesPaise = validAll.reduce((s, o) => s + (o.taxPaise || 0), 0);
    const completedSettlementPaise = settlements
      .filter((s) => ['settled', 'reconciled'].includes(s.status))
      .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);
    const pendingSettlementPaise = settlements
      .filter((s) => ['pending', 'processing'].includes(s.status))
      .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);
    const refundsPaise = refunds
      .filter((r) => r.status === 'processed' || r.status === 'approved')
      .reduce((s, r) => s + (r.amountPaise || 0), 0);
    const availableBalancePaise = Math.max(0, netRevenuePaise - completedSettlementPaise - refundsPaise);

    // Credit KPIs
    const activeCreditAccts = creditAccounts.filter((a) => a.status === 'active');
    const creditIssuedPaise = activeCreditAccts.reduce((s, a) => s + (a.creditLimitPaise || 0), 0);
    const creditOutstandingPaise = creditAccounts.reduce((s, a) => s + (a.outstandingPaise || 0), 0);
    const availableCreditCapacityPaise = Math.max(0, creditIssuedPaise - creditOutstandingPaise);
    const amountCollectedPaise = creditTxns.filter((t) => t.type === 'repayment').reduce((s, t) => s + (t.amountPaise || 0), 0);
    const overdueAmountPaise = creditAccounts
      .filter((a) => a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate) < now)
      .reduce((s, a) => s + (a.outstandingPaise || 0), 0);
    const upcomingRepaymentsPaise = Math.max(0, creditOutstandingPaise - overdueAmountPaise);

    // Build 8 real DB charts
    const dailyMap = new Map<string, { date: string; salesPaise: number; netPaise: number; orders: number; pending: number; processing: number; dispatched: number; delivered: number; cancelled: number }>();
    const monthlyMap = new Map<string, { month: string; grossPaise: number; commissionPaise: number; netPaise: number }>();
    const retailerMap = new Map<string, { name: string; revenuePaise: number; orders: number }>();
    const prodCategoryMap = new Map(
      products.map((p) => [
        String(p._id),
        (p.categoryId as unknown as { name?: string })?.name || 'Wholesale Grocery',
      ])
    );
    const categoryMap = new Map<string, { category: string; revenuePaise: number; qty: number }>();
    const topProdMap = new Map<string, { name: string; sku: string; qty: number; revenuePaise: number }>();

    for (const o of rangeOrders) {
      const created = new Date((o as { createdAt?: Date }).createdAt || now);
      const dayKey = created.toISOString().slice(0, 10);
      const monthKey = created.toISOString().slice(0, 7);

      const dRow = dailyMap.get(dayKey) || {
        date: dayKey,
        salesPaise: 0,
        netPaise: 0,
        orders: 0,
        pending: 0,
        processing: 0,
        dispatched: 0,
        delivered: 0,
        cancelled: 0,
      };
      dRow.orders += 1;
      if (o.status === 'pending') dRow.pending += 1;
      else if (['accepted', 'confirmed', 'processing', 'packed', 'ready_for_pickup'].includes(o.status)) dRow.processing += 1;
      else if (['dispatched', 'out_for_delivery'].includes(o.status)) dRow.dispatched += 1;
      else if (o.status === 'delivered') dRow.delivered += 1;
      else if (['cancelled', 'rejected'].includes(o.status)) dRow.cancelled += 1;

      if (isValidOrder(o)) {
        dRow.salesPaise += o.totalPaise || 0;
        dRow.netPaise += o.sellerPayablePaise || o.totalPaise || 0;
      }
      dailyMap.set(dayKey, dRow);

      if (isValidOrder(o)) {
        const mRow = monthlyMap.get(monthKey) || { month: monthKey, grossPaise: 0, commissionPaise: 0, netPaise: 0 };
        mRow.grossPaise += o.totalPaise || 0;
        mRow.commissionPaise += o.platformFeePaise || 0;
        mRow.netPaise += o.sellerPayablePaise || o.totalPaise || 0;
        monthlyMap.set(monthKey, mRow);

        const bObj = o.buyerId as { _id?: unknown; fullName?: string } | undefined;
        const bKey = String(bObj?._id || o.buyerId);
        const rRow = retailerMap.get(bKey) || { name: bObj?.fullName || 'Retailer', revenuePaise: 0, orders: 0 };
        rRow.revenuePaise += o.totalPaise || 0;
        rRow.orders += 1;
        retailerMap.set(bKey, rRow);

        for (const item of o.items) {
          const cat = prodCategoryMap.get(String(item.productId)) || 'Wholesale Grocery';
          const cRow = categoryMap.get(cat) || { category: cat, revenuePaise: 0, qty: 0 };
          cRow.revenuePaise += item.lineTotalPaise || 0;
          cRow.qty += item.quantity || 0;
          categoryMap.set(cat, cRow);

          const pKey = String(item.productId);
          const pRow = topProdMap.get(pKey) || { name: item.name, sku: item.sku || '', qty: 0, revenuePaise: 0 };
          pRow.qty += item.quantity || 0;
          pRow.revenuePaise += item.lineTotalPaise || 0;
          topProdMap.set(pKey, pRow);
        }
      }
    }

    const creditUtilChart = creditAccounts.slice(0, 10).map((a) => ({
      name: (a.buyerId as unknown as { fullName?: string })?.fullName || 'Retailer',
      limitPaise: a.creditLimitPaise || 0,
      outstandingPaise: a.outstandingPaise || 0,
    }));

    const paymentModeMap = new Map<string, { mode: string; collectedPaise: number; pendingPaise: number }>();
    for (const p of payments) {
      const m = p.mode || 'upi';
      const cur = paymentModeMap.get(m) || { mode: m.toUpperCase(), collectedPaise: 0, pendingPaise: 0 };
      if (p.status === 'verified') cur.collectedPaise += p.amountPaise || 0;
      else if (p.status === 'pending' || p.status === 'initiated') cur.pendingPaise += p.amountPaise || 0;
      paymentModeMap.set(m, cur);
    }

    return ok(res, {
      range,
      from,
      to,
      stats: {
        revenue: {
          totalRevenuePaise,
          todayRevenuePaise,
          weeklyRevenuePaise,
          monthlyRevenuePaise,
          grossWholesaleSalesPaise: grossRangeSalesPaise,
          netRevenuePaise,
        },
        retailers: {
          totalRetailers,
          activeRetailers,
          newRetailers,
          pendingRetailerRequests,
          blockedRetailers,
        },
        orders: {
          totalOrders: allOrders.length,
          newOrders,
          pendingAcceptance,
          processing,
          dispatched,
          delivered,
          cancelled,
          returned: returns.length,
        },
        products: {
          totalProducts: products.length,
          activeProducts,
          pendingApproval,
          lowStock,
          outOfStock,
          expiringProducts,
        },
        finance: {
          totalCommissionPaise,
          applicableTaxesPaise,
          pendingSettlementPaise,
          completedSettlementPaise,
          availableBalancePaise,
          refundsPaise,
        },
        credit: {
          creditIssuedPaise,
          creditOutstandingPaise,
          availableCreditCapacityPaise,
          amountCollectedPaise,
          overdueAmountPaise,
          upcomingRepaymentsPaise,
        },
      },
      charts: {
        dailySales: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
        monthlyRevenue: Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
        orderTrends: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
        retailerRevenue: Array.from(retailerMap.values()).sort((a, b) => b.revenuePaise - a.revenuePaise).slice(0, 10),
        categorySales: Array.from(categoryMap.values()).sort((a, b) => b.revenuePaise - a.revenuePaise),
        topProducts: Array.from(topProdMap.values()).sort((a, b) => b.revenuePaise - a.revenuePaise).slice(0, 10),
        creditUtilization: creditUtilChart,
        paymentCollection: Array.from(paymentModeMap.values()),
      },
    });
  })
);

// Export Dashboard Summary (CSV or Excel-compatible CSV/TSV)
router.get(
  '/erp/dashboard/export',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    const { from, to } = computeDateWindow(req.query as Record<string, unknown>);
    const format = String(req.query.format || 'csv').toLowerCase();
    const sep = format === 'excel' ? '\t' : ',';

    const orders = await Order.find({
      sellerType: 'wholesaler',
      sellerId: actor.wholesaler._id,
      createdAt: { $gte: from, $lte: to },
    })
      .populate('buyerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .lean();

    const headers = ['Order Number', 'Date', 'Buyer', 'Mobile', 'Status', 'Payment Mode', 'Subtotal (INR)', 'Tax (INR)', 'Platform Fee (INR)', 'Total (INR)', 'Net Payable (INR)'];
    const lines = [
      headers.map(csvCell).join(sep),
      ...orders.map((o) => {
        const buyer = o.buyerId as { fullName?: string; mobile?: string } | undefined;
        return [
          o.orderNumber,
          new Date((o as { createdAt?: Date }).createdAt || Date.now()).toISOString().slice(0, 10),
          buyer?.fullName || 'Retailer',
          buyer?.mobile || '',
          o.status,
          o.paymentMode,
          (o.subtotalPaise / 100).toFixed(2),
          (o.taxPaise / 100).toFixed(2),
          (o.platformFeePaise / 100).toFixed(2),
          (o.totalPaise / 100).toFixed(2),
          (o.sellerPayablePaise / 100).toFixed(2),
        ]
          .map(csvCell)
          .join(sep);
      }),
    ];

    const body = (format === 'excel' ? '\uFEFF' : '') + lines.join('\r\n');
    res.setHeader('Content-Type', format === 'excel' ? 'application/vnd.ms-excel; charset=utf-8' : 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="wholesaler-dashboard-${from.toISOString().slice(0, 10)}.${format === 'excel' ? 'xls' : 'csv'}"`
    );
    return res.status(200).send(body);
  })
);

// 2. Full Wholesale Product Management (Create, Edit, Schedules, Price History)
router.get(
  '/erp/products',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const search = req.query.search ? String(req.query.search).trim() : '';
    const statusFilter = req.query.status ? String(req.query.status).trim() : '';
    const categoryId = req.query.categoryId ? String(req.query.categoryId).trim() : '';

    const filter: Record<string, unknown> = { sellerType: 'wholesaler', sellerId: actor.wholesaler._id };
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { sku: { $regex: search, $options: 'i' } },
        { brand: { $regex: search, $options: 'i' } },
        { barcode: { $regex: search, $options: 'i' } },
      ];
    }
    if (categoryId && Types.ObjectId.isValid(categoryId)) {
      filter.categoryId = new Types.ObjectId(categoryId);
    }
    if (statusFilter) {
      filter.status = statusFilter;
    }

    const products = await Product.find(filter).populate('categoryId', 'name slug').sort({ createdAt: -1 }).lean();
    const productIds = products.map((p) => p._id);
    const [invs, slabs, schedules] = await Promise.all([
      Inventory.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id, productId: { $in: productIds } }).lean(),
      QuantityPriceSlab.find({ productId: { $in: productIds }, wholesalerId: actor.wholesaler._id }).sort({ minQty: 1 }).lean(),
      WholesalePriceSchedule.find({ productId: { $in: productIds }, wholesalerId: actor.wholesaler._id, isActive: true }).lean(),
    ]);

    const invMap = new Map(invs.map((i) => [String(i.productId), i]));
    return ok(
      res,
      products.map((p) => ({
        ...p,
        inventory: invMap.get(String(p._id)) || null,
        slabs: slabs.filter((s) => String(s.productId) === String(p._id)),
        schedules: schedules.filter((s) => String(s.productId) === String(p._id)),
      }))
    );
  })
);

const createErpProductSchema = z.object({
  masterProductId: z.string().optional(),
  categoryId: z.string().optional(),
  subcategory: z.string().optional(),
  name: z.string().min(2).optional(),
  nameHi: z.string().optional(),
  brand: z.string().min(1).optional(),
  sku: z.string().min(2).optional(),
  barcode: z.string().optional(),
  description: z.string().default(''),
  images: z.array(z.string()).default([]),
  unit: z.enum(['piece', 'kg', 'g', 'l', 'ml', 'pack', 'box', 'carton', 'bag', 'dozen', 'bottle', 'packet']).default('carton'),
  packagingType: z.string().default('Standard Pack'),
  packSize: z.string().default('25 KG Bag'),
  cartonQuantity: z.number().int().min(1).default(10),
  hsnCode: z.string().optional(),
  gstBps: z.number().int().min(0).max(2800).default(500),
  mrpPaise: z.number().int().positive().optional(),
  wholesalePricePaise: z.number().int().positive(),
  bulkPricePaise: z.number().int().positive().optional(),
  moq: z.number().int().min(1).default(1),
  maxOrderQty: z.number().int().min(1).default(1000),
  initialStock: z.number().int().min(0).default(0),
  lowStockThreshold: z.number().int().min(0).default(20),
  warehouseId: z.string().optional(),
  expiryDate: z.string().optional(),
  status: z.enum(['draft', 'pending', 'active', 'inactive']).default('active'),
  slabs: z
    .array(
      z.object({
        minQty: z.number().int().min(1),
        maxQty: z.number().int().positive().optional(),
        pricePaise: z.number().int().positive(),
      })
    )
    .default([]),
});

router.get(
  '/erp/master-catalogue',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const search = req.query.search ? String(req.query.search).trim() : '';
    const filter: Record<string, unknown> = {
      isActive: true,
      status: { $in: ['active', 'approved'] },
      visibility: { $in: ['public', 'b2b_only'] },
    };
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { brand: rx }, { sku: rx }, { barcode: rx }];
    }
    const [items, adopted] = await Promise.all([
      MasterProduct.find(filter).populate('categoryId', 'name slug').sort({ createdAt: -1 }).limit(80).lean(),
      Product.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id, masterProductId: { $ne: null } })
        .select('masterProductId')
        .lean(),
    ]);
    const adoptedSet = new Set(adopted.map((p) => String(p.masterProductId)));
    return ok(
      res,
      items.map((m) => ({ ...m, alreadyListed: adoptedSet.has(String(m._id)) }))
    );
  })
);

router.get(
  '/erp/product-requests',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const items = await ProductApprovalRequest.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id })
      .populate('categoryId', 'name')
      .populate('masterProductId', 'name sku status')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, items);
  })
);

router.post(
  '/erp/product-requests',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      name: z.string().min(2),
      sku: z.string().min(2),
      barcode: z.string().optional(),
      description: z.string().default(''),
      categoryId: z.string(),
      brand: z.string().min(1),
      unit: z.enum(['piece', 'kg', 'g', 'l', 'ml', 'pack', 'box', 'carton', 'bag', 'dozen', 'bottle', 'packet']).default('carton'),
      packSize: z.string().default('25 KG Bag'),
      packagingType: z.string().default('Carton'),
      suggestedMrpPaise: z.number().int().positive(),
      wholesalePricePaise: z.number().int().positive(),
      initialStock: z.number().int().min(0).default(100),
      moq: z.number().int().min(1).default(1),
      images: z.array(z.string()).default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const doc = await ProductApprovalRequest.create({
      requestNumber: generateRef('WPR'),
      requestedBy: actor.actorId,
      requesterRole: 'wholesaler',
      sellerType: 'wholesaler',
      sellerId: actor.wholesaler._id,
      sellerName: actor.wholesaler.companyName,
      ...req.body,
      sku: req.body.sku.trim().toUpperCase(),
      sellerPricePaise: req.body.wholesalePricePaise,
      history: [{ action: 'SUBMITTED', notes: 'Wholesale missing product request submitted', actorId: actor.actorId, timestamp: new Date() }],
    });
    return ok(res, doc, 'Wholesale product request submitted for Admin review', 201);
  })
);

router.post(
  '/erp/products',
  authenticate,
  requireRole('wholesaler'),
  validate(createErpProductSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const w = actor.wholesaler;
    const master = req.body.masterProductId
      ? await MasterProduct.findOne({
          _id: req.body.masterProductId,
          isActive: true,
          status: { $in: ['active', 'approved'] },
        }).lean()
      : null;
    if (req.body.masterProductId && !master) {
      throw new AppError(404, 'Approved Master Product not found', 'MASTER_PRODUCT_NOT_FOUND');
    }
    if (master) {
      const dupAdopt = await Product.findOne({ sellerType: 'wholesaler', sellerId: w._id, masterProductId: master._id }).lean();
      if (dupAdopt) throw new AppError(409, 'Master product already listed in your wholesale catalog', 'ALREADY_LISTED');
    }

    const catId = req.body.categoryId || (master ? String(master.categoryId) : '');
    const cat = catId ? await Category.findById(catId) : null;
    if (!cat) throw new AppError(404, 'Category not found', 'CATEGORY_NOT_FOUND');

    const finalName = req.body.name?.trim() || master?.name;
    const finalBrand = req.body.brand?.trim() || master?.brand;
    const finalSku = req.body.sku?.trim() || (master ? `${master.sku}-${String(w._id).slice(-4).toUpperCase()}` : '');
    if (!finalName || !finalBrand || !finalSku) {
      throw new AppError(400, 'Name, brand, and SKU (or masterProductId) required', 'VALIDATION_ERROR');
    }

    const slug = `${finalName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const taxClass = master?.taxClass || `GST ${Math.round(req.body.gstBps / 100)}%`;
    const isActive = req.body.status === 'active';
    const moderationStatus = req.body.status === 'pending' ? 'pending' : 'approved';

    const product = await Product.create({
      masterProductId: master?._id,
      sellerType: 'wholesaler',
      sellerId: w._id,
      categoryId: cat._id,
      subcategoryId: master?.subcategoryId,
      subcategory: req.body.subcategory || master?.subcategory,
      name: finalName,
      nameI18n: { en: finalName, hi: req.body.nameHi || master?.nameI18n?.hi || '' },
      slug,
      description: req.body.description || master?.description || '',
      brand: finalBrand,
      sku: finalSku,
      barcode: req.body.barcode?.trim() || master?.barcode || undefined,
      images: req.body.images?.length ? req.body.images : master?.images || [],
      unit: master?.unit || req.body.unit,
      packagingType: req.body.packagingType || master?.packagingType,
      packSize: master?.packSize || req.body.packSize,
      cartonQuantity: req.body.cartonQuantity,
      attributes: master?.attributes || {},
      hsnCode: req.body.hsnCode?.trim() || master?.hsnCode || undefined,
      taxClass,
      gstBps: master?.gstBps ?? req.body.gstBps,
      mrpPaise: req.body.mrpPaise ?? master?.suggestedMrpPaise ?? req.body.wholesalePricePaise,
      sellingPricePaise: req.body.wholesalePricePaise,
      wholesalePricePaise: req.body.wholesalePricePaise,
      bulkPricePaise: req.body.bulkPricePaise,
      moq: req.body.moq,
      maxOrderQty: req.body.maxOrderQty,
      expiryDate: req.body.expiryDate ? new Date(req.body.expiryDate) : undefined,
      status: req.body.status,
      isActive,
      moderationStatus,
    });

    let whDoc = null;
    if (req.body.warehouseId && Types.ObjectId.isValid(req.body.warehouseId)) {
      whDoc = await WholesalerWarehouse.findOne({ _id: req.body.warehouseId, wholesalerId: w._id });
    } else {
      whDoc = await WholesalerWarehouse.findOne({ wholesalerId: w._id, isPrimary: true });
    }

    const inv = await Inventory.create({
      sellerType: 'wholesaler',
      sellerId: w._id,
      productId: product._id,
      totalStock: req.body.initialStock,
      reservedStock: 0,
      availableStock: req.body.initialStock,
      lowStockThreshold: req.body.lowStockThreshold,
      warehouseStocks: whDoc
        ? [{ warehouseId: whDoc._id, warehouseName: whDoc.name, qty: req.body.initialStock }]
        : [],
      batches: req.body.initialStock > 0
        ? [
            {
              batchNo: generateRef('BCH'),
              qty: req.body.initialStock,
              warehouseId: whDoc?._id,
              expiryDate: req.body.expiryDate ? new Date(req.body.expiryDate) : undefined,
              receivedAt: new Date(),
            },
          ]
        : [],
    });

    if (req.body.initialStock > 0) {
      await StockMovement.create({
        inventoryId: inv._id,
        sellerId: w._id,
        productId: product._id,
        warehouseId: whDoc?._id,
        warehouseName: whDoc?.name || 'Primary Warehouse',
        type: 'stock_in',
        deltaQty: req.body.initialStock,
        previousStock: 0,
        updatedStock: req.body.initialStock,
        referenceType: 'ProductCreation',
        referenceId: product.sku,
        notes: 'Initial opening stock',
        createdBy: actor.actorId,
        staffMemberName: actor.actorName,
      });
    }

    if (req.body.slabs?.length) {
      await QuantityPriceSlab.insertMany(
        req.body.slabs.map((s: { minQty: number; maxQty?: number; pricePaise: number }) => ({
          productId: product._id,
          wholesalerId: w._id,
          ...s,
          isActive: true,
        }))
      );
    }

    await WholesalePriceHistory.create({
      wholesalerId: w._id,
      productId: product._id,
      priceType: 'wholesale',
      previousPricePaise: 0,
      newPricePaise: req.body.wholesalePricePaise,
      reason: 'Initial SKU listing',
      changedBy: actor.actorId,
      changedByName: actor.actorName,
    });

    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Product',
      aggregateId: String(product._id),
      targetRoles: ['business_buyer', 'retail_shopkeeper', 'super_admin', 'admin'],
      payload: { kind: 'WHOLESALE_PRODUCT_CREATED', wholesalerId: String(w._id), sku: product.sku },
    });

    return ok(res, product, 'Wholesale SKU created', 201);
  })
);

router.patch(
  '/erp/products/:productId',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      name: z.string().min(2).optional(),
      subcategory: z.string().optional(),
      brand: z.string().optional(),
      barcode: z.string().optional(),
      description: z.string().optional(),
      unit: z.enum(['piece', 'kg', 'g', 'l', 'ml', 'pack', 'box', 'carton', 'bag']).optional(),
      packagingType: z.string().optional(),
      packSize: z.string().optional(),
      cartonQuantity: z.number().int().min(1).optional(),
      hsnCode: z.string().optional(),
      gstBps: z.number().int().min(0).max(2800).optional(),
      mrpPaise: z.number().int().positive().optional(),
      wholesalePricePaise: z.number().int().positive().optional(),
      bulkPricePaise: z.number().int().positive().optional(),
      moq: z.number().int().min(1).optional(),
      maxOrderQty: z.number().int().min(1).optional(),
      expiryDate: z.string().nullable().optional(),
      status: z.enum(['draft', 'pending', 'active', 'inactive', 'out_of_stock']).optional(),
      isActive: z.boolean().optional(),
      priceChangeReason: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const product = await Product.findOne({ _id: req.params.productId, sellerType: 'wholesaler', sellerId: w._id });
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const prevWsPrice = product.wholesalePricePaise ?? product.sellingPricePaise;
    const prevBulkPrice = product.bulkPricePaise;

    const updates = { ...req.body } as Record<string, unknown>;
    delete updates.priceChangeReason;

    if (req.body.expiryDate === null) updates.expiryDate = undefined;
    else if (req.body.expiryDate) updates.expiryDate = new Date(req.body.expiryDate);

    if (typeof req.body.gstBps === 'number') {
      updates.taxClass = `GST ${Math.round(req.body.gstBps / 100)}%`;
    }
    if (req.body.status) {
      updates.isActive = req.body.status === 'active';
      if (req.body.status === 'pending') updates.moderationStatus = 'pending';
    }
    if (req.body.wholesalePricePaise) {
      updates.sellingPricePaise = req.body.wholesalePricePaise;
    }

    Object.assign(product, updates);
    await product.save();

    if (req.body.wholesalePricePaise && req.body.wholesalePricePaise !== prevWsPrice) {
      await WholesalePriceHistory.create({
        wholesalerId: w._id,
        productId: product._id,
        priceType: 'wholesale',
        previousPricePaise: prevWsPrice,
        newPricePaise: req.body.wholesalePricePaise,
        reason: req.body.priceChangeReason || 'Wholesale rate updated',
        changedBy: actor.actorId,
        changedByName: actor.actorName,
      });
    }
    if (req.body.bulkPricePaise && req.body.bulkPricePaise !== prevBulkPrice) {
      await WholesalePriceHistory.create({
        wholesalerId: w._id,
        productId: product._id,
        priceType: 'bulk',
        previousPricePaise: prevBulkPrice || prevWsPrice,
        newPricePaise: req.body.bulkPricePaise,
        reason: req.body.priceChangeReason || 'Bulk tier rate updated',
        changedBy: actor.actorId,
        changedByName: actor.actorName,
      });
    }

    return ok(res, product, 'Wholesale product updated');
  })
);

router.get(
  '/erp/products/:productId/price-history',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const [history, schedules] = await Promise.all([
      WholesalePriceHistory.find({ wholesalerId: actor.wholesaler._id, productId: req.params.productId })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      WholesalePriceSchedule.find({ wholesalerId: actor.wholesaler._id, productId: req.params.productId })
        .sort({ startsAt: -1 })
        .lean(),
    ]);
    return ok(res, { history, schedules });
  })
);

router.post(
  '/erp/products/:productId/schedules',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      title: z.string().min(2),
      scheduleType: z.enum(['promotional', 'scheduled', 'bulk_discount']).default('promotional'),
      pricePaise: z.number().int().positive(),
      minQty: z.number().int().min(1).default(1),
      startsAt: z.string(),
      endsAt: z.string(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const prod = await Product.findOne({ _id: req.params.productId, sellerId: actor.wholesaler._id });
    if (!prod) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const schedule = await WholesalePriceSchedule.create({
      wholesalerId: actor.wholesaler._id,
      productId: prod._id,
      title: req.body.title,
      scheduleType: req.body.scheduleType,
      pricePaise: req.body.pricePaise,
      minQty: req.body.minQty,
      startsAt: new Date(req.body.startsAt),
      endsAt: new Date(req.body.endsAt),
      createdBy: actor.actorId,
    });
    await WholesalePriceHistory.create({
      wholesalerId: actor.wholesaler._id,
      productId: prod._id,
      priceType: req.body.scheduleType === 'promotional' ? 'promotional' : 'scheduled',
      previousPricePaise: prod.wholesalePricePaise || prod.sellingPricePaise,
      newPricePaise: req.body.pricePaise,
      reason: `Schedule: ${req.body.title}`,
      changedBy: actor.actorId,
      changedByName: actor.actorName,
    });
    return ok(res, schedule, 'Scheduled price rule activated', 201);
  })
);

router.delete(
  '/erp/schedules/:scheduleId',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'delete');
    await WholesalePriceSchedule.updateOne(
      { _id: req.params.scheduleId, wholesalerId: actor.wholesaler._id },
      { $set: { isActive: false } }
    );
    return ok(res, { id: req.params.scheduleId, isActive: false }, 'Price schedule deactivated');
  })
);

// 3. Multi-Warehouse Management & Inventory Audit Ledger
router.get(
  '/erp/warehouses',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    let warehouses = await WholesalerWarehouse.find({ wholesalerId: w._id }).sort({ isPrimary: -1, createdAt: 1 }).lean();

    if (warehouses.length === 0) {
      await WholesalerWarehouse.create({
        wholesalerId: w._id,
        code: `${w.wholesalerCode || 'WH'}-01`,
        name: `${w.companyName} Main Godown`,
        address: w.warehouseAddress || w.address,
        city: w.city || 'Bhopal',
        state: w.state || 'Madhya Pradesh',
        pincode: w.pincode,
        managerName: w.ownerDetails?.fullName || 'Warehouse Lead',
        managerMobile: w.mobile,
        capacityUnits: 25000,
        isPrimary: true,
        isActive: true,
      });
      warehouses = await WholesalerWarehouse.find({ wholesalerId: w._id }).sort({ isPrimary: -1, createdAt: 1 }).lean();
    }
    return ok(res, warehouses);
  })
);

router.post(
  '/erp/warehouses',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      code: z.string().min(2).max(20),
      name: z.string().min(2),
      address: z.string().min(5),
      city: z.string().default('Bhopal'),
      state: z.string().default('Madhya Pradesh'),
      pincode: z.string().regex(/^\d{6}$/),
      managerName: z.string().optional(),
      managerMobile: z.string().optional(),
      capacityUnits: z.number().int().min(0).default(10000),
      isPrimary: z.boolean().default(false),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    if (req.body.isPrimary) {
      await WholesalerWarehouse.updateMany({ wholesalerId: actor.wholesaler._id }, { $set: { isPrimary: false } });
    }
    const wh = await WholesalerWarehouse.create({
      wholesalerId: actor.wholesaler._id,
      ...req.body,
      code: req.body.code.toUpperCase().trim(),
    });
    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_WAREHOUSE_CREATED',
      resourceType: 'WholesalerWarehouse',
      resourceId: String(wh._id),
      req,
      details: { code: wh.code, pincode: wh.pincode },
    });
    return ok(res, wh, 'Warehouse created', 201);
  })
);

router.patch(
  '/erp/warehouses/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      name: z.string().min(2).optional(),
      address: z.string().optional(),
      city: z.string().optional(),
      pincode: z.string().regex(/^\d{6}$/).optional(),
      managerName: z.string().optional(),
      managerMobile: z.string().optional(),
      capacityUnits: z.number().int().min(0).optional(),
      isPrimary: z.boolean().optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    if (req.body.isPrimary) {
      await WholesalerWarehouse.updateMany({ wholesalerId: actor.wholesaler._id }, { $set: { isPrimary: false } });
    }
    const wh = await WholesalerWarehouse.findOneAndUpdate(
      { _id: req.params.id, wholesalerId: actor.wholesaler._id },
      req.body,
      { new: true }
    );
    if (!wh) throw new AppError(404, 'Warehouse not found', 'NOT_FOUND');
    return ok(res, wh, 'Warehouse updated');
  })
);

router.post(
  '/erp/inventory/:productId/movement',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      type: z.enum(['stock_in', 'stock_out', 'damaged', 'expired', 'adjustment']),
      qty: z.number().int().positive(),
      warehouseId: z.string().optional(),
      batchNo: z.string().optional(),
      expiryDate: z.string().optional(),
      lowStockThreshold: z.number().int().min(0).optional(),
      notes: z.string().min(2),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    const w = actor.wholesaler;
    const product = await Product.findOne({ _id: req.params.productId, sellerType: 'wholesaler', sellerId: w._id });
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    let inv = await Inventory.findOne({ sellerType: 'wholesaler', sellerId: w._id, productId: product._id });
    if (!inv) {
      inv = await Inventory.create({
        sellerType: 'wholesaler',
        sellerId: w._id,
        productId: product._id,
        totalStock: 0,
        reservedStock: 0,
        availableStock: 0,
        damagedStock: 0,
        lowStockThreshold: 20,
      });
    }

    const whDoc = req.body.warehouseId && Types.ObjectId.isValid(req.body.warehouseId)
      ? await WholesalerWarehouse.findOne({ _id: req.body.warehouseId, wholesalerId: w._id }).lean()
      : await WholesalerWarehouse.findOne({ wholesalerId: w._id, isPrimary: true }).lean();

    const prevStock = inv.totalStock;
    let delta = req.body.qty;
    if (req.body.type === 'stock_out' || req.body.type === 'damaged' || req.body.type === 'expired') {
      if (inv.availableStock < req.body.qty) {
        throw new AppError(400, 'Insufficient available stock for deduction', 'INSUFFICIENT_STOCK');
      }
      delta = -req.body.qty;
      inv.totalStock -= req.body.qty;
      if (req.body.type === 'damaged') inv.damagedStock += req.body.qty;
      if (req.body.type === 'expired') inv.expiredStock = (inv.expiredStock || 0) + req.body.qty;
    } else if (req.body.type === 'stock_in') {
      inv.totalStock += req.body.qty;
      inv.batches.push({
        batchNo: req.body.batchNo || generateRef('BCH'),
        qty: req.body.qty,
        warehouseId: whDoc?._id,
        expiryDate: req.body.expiryDate ? new Date(req.body.expiryDate) : undefined,
        receivedAt: new Date(),
      });
    } else if (req.body.type === 'adjustment') {
      // Adjustment sets absolute totalStock = req.body.qty when positive
      delta = req.body.qty - prevStock;
      if (req.body.qty < inv.reservedStock) {
        throw new AppError(400, 'Adjusted stock cannot be less than reserved stock', 'RESERVED_CONFLICT');
      }
      inv.totalStock = req.body.qty;
    }

    if (typeof req.body.lowStockThreshold === 'number') {
      inv.lowStockThreshold = req.body.lowStockThreshold;
    }

    if (whDoc) {
      const wsList = inv.warehouseStocks || [];
      const existing = wsList.find((s) => String(s.warehouseId) === String(whDoc._id));
      if (existing) {
        existing.qty = Math.max(0, existing.qty + delta);
      } else {
        wsList.push({
          warehouseId: whDoc._id,
          warehouseName: whDoc.name,
          qty: Math.max(0, delta),
        });
      }
      inv.warehouseStocks = wsList;
    }

    inv.availableStock = Math.max(0, inv.totalStock - inv.reservedStock);
    await inv.save();

    const movement = await StockMovement.create({
      inventoryId: inv._id,
      sellerId: w._id,
      productId: product._id,
      warehouseId: whDoc?._id,
      warehouseName: whDoc?.name || 'Main Godown',
      type: req.body.type,
      deltaQty: delta,
      previousStock: prevStock,
      updatedStock: inv.totalStock,
      batchNo: req.body.batchNo,
      expiryDate: req.body.expiryDate ? new Date(req.body.expiryDate) : undefined,
      referenceType: 'ManualInventoryMovement',
      referenceId: generateRef('INV'),
      notes: req.body.notes,
      createdBy: actor.actorId,
      staffMemberName: actor.actorName,
    });

    await publishDomainEvent({
      eventType: 'STOCK_UPDATED',
      aggregateType: 'Inventory',
      aggregateId: String(inv._id),
      targetRoles: ['wholesaler', 'business_buyer', 'super_admin'],
      payload: { productId: String(product._id), availableStock: inv.availableStock },
    });

    return ok(res, { inventory: inv, movement }, 'Inventory movement recorded');
  })
);

router.post(
  '/erp/warehouses/transfer',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      productId: z.string(),
      fromWarehouseId: z.string(),
      toWarehouseId: z.string(),
      qty: z.number().int().positive(),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_inventory');
    if (req.body.fromWarehouseId === req.body.toWarehouseId) {
      throw new AppError(400, 'Source and destination warehouses must be different', 'SAME_WAREHOUSE');
    }

    const [fromWh, toWh, inv] = await Promise.all([
      WholesalerWarehouse.findOne({ _id: req.body.fromWarehouseId, wholesalerId: actor.wholesaler._id }),
      WholesalerWarehouse.findOne({ _id: req.body.toWarehouseId, wholesalerId: actor.wholesaler._id }),
      Inventory.findOne({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id, productId: req.body.productId }),
    ]);

    if (!fromWh || !toWh || !inv) {
      throw new AppError(404, 'Warehouse or inventory record not found', 'NOT_FOUND');
    }

    const wsList = inv.warehouseStocks || [];
    const src = wsList.find((s) => String(s.warehouseId) === String(fromWh._id));
    if (src && src.qty < req.body.qty) {
      throw new AppError(400, `Insufficient stock in ${fromWh.name} (available ${src.qty})`, 'INSUFFICIENT_WAREHOUSE_STOCK');
    }
    if (src) src.qty -= req.body.qty;

    const dst = wsList.find((s) => String(s.warehouseId) === String(toWh._id));
    if (dst) dst.qty += req.body.qty;
    else wsList.push({ warehouseId: toWh._id, warehouseName: toWh.name, qty: req.body.qty });

    inv.warehouseStocks = wsList;
    await inv.save();

    const movement = await StockMovement.create({
      inventoryId: inv._id,
      sellerId: actor.wholesaler._id,
      productId: inv.productId,
      warehouseId: toWh._id,
      warehouseName: `${fromWh.name} -> ${toWh.name}`,
      type: 'transfer',
      deltaQty: req.body.qty,
      previousStock: inv.totalStock,
      updatedStock: inv.totalStock,
      referenceType: 'WarehouseTransfer',
      referenceId: generateRef('TRF'),
      notes: req.body.notes || `Transferred ${req.body.qty} units from ${fromWh.code} to ${toWh.code}`,
      createdBy: actor.actorId,
      staffMemberName: actor.actorName,
    });

    return ok(res, { inventory: inv, movement }, `Transferred ${req.body.qty} units to ${toWh.name}`);
  })
);

router.get(
  '/erp/inventory/movements',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const filter: Record<string, unknown> = { sellerId: actor.wholesaler._id };
    if (req.query.productId && Types.ObjectId.isValid(String(req.query.productId))) {
      filter.productId = new Types.ObjectId(String(req.query.productId));
    }
    if (req.query.type) filter.type = String(req.query.type);

    const movements = await StockMovement.find(filter)
      .populate('productId', 'name sku unit')
      .sort({ createdAt: -1 })
      .limit(150)
      .lean();
    return ok(res, movements);
  })
);

// ─── BULK PRODUCT CSV/EXCEL IMPORT, BULK PRICE/STOCK UPDATE & IMPORT HISTORY ──────
const bulkImportRowSchema = z.object({
  name: z.string().min(2).max(160),
  brand: z.string().min(1).max(80).default('Generic'),
  sku: z.string().min(2).max(60),
  barcode: z.string().optional(),
  categoryId: z.string().optional(),
  categoryName: z.string().optional(),
  hsnCode: z.string().optional(),
  unit: z.string().default('pack'),
  packSize: z.string().default('1 Unit'),
  gstBps: z.number().int().min(0).max(2800).default(500),
  mrpRupees: z.number().positive(),
  wholesaleRupees: z.number().positive(),
  bulkRupees: z.number().positive().optional(),
  moq: z.number().int().min(1).default(1),
  initialStock: z.number().int().min(0).default(0),
});

router.post(
  '/erp/products/bulk-import',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      dryRun: z.boolean().default(false),
      rows: z.array(z.record(z.unknown())).min(1).max(500),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const w = actor.wholesaler;
    const allCats = await Category.find({ isActive: true }).lean();
    const defaultCat = allCats[0];

    const rowErrors: Array<{ row: number; sku?: string; error: string }> = [];
    const validPayloads: Array<z.infer<typeof bulkImportRowSchema>> = [];
    const seenSkus = new Set<string>();
    const seenBarcodes = new Set<string>();

    const existingProds = await Product.find({ sellerType: 'wholesaler', sellerId: w._id }).select('sku barcode').lean();
    const existingSkus = new Set(existingProds.map((p) => String(p.sku || '').toUpperCase()));
    const existingBarcodes = new Set(existingProds.filter((p) => p.barcode).map((p) => String(p.barcode).toUpperCase()));

    req.body.rows.forEach((rawRow: Record<string, unknown>, idx: number) => {
      const normalized = {
        ...rawRow,
        mrpRupees: Number(rawRow.mrpRupees ?? rawRow.mrp ?? 0),
        wholesaleRupees: Number(rawRow.wholesaleRupees ?? rawRow.wholesalePrice ?? 0),
        bulkRupees: rawRow.bulkRupees !== undefined ? Number(rawRow.bulkRupees) : undefined,
        moq: Number(rawRow.moq || 1),
        gstBps: Number(rawRow.gstBps ?? 500),
        initialStock: Number(rawRow.initialStock ?? rawRow.stock ?? 0),
      };
      const parsed = bulkImportRowSchema.safeParse(normalized);
      if (!parsed.success) {
        rowErrors.push({
          row: idx + 1,
          sku: String(rawRow.sku || ''),
          error: parsed.error.issues[0]?.message || 'Invalid product row fields',
        });
        return;
      }
      const d = parsed.data;
      const skuUp = d.sku.trim().toUpperCase();
      if (seenSkus.has(skuUp) || existingSkus.has(skuUp)) {
        rowErrors.push({ row: idx + 1, sku: d.sku, error: `Duplicate SKU "${d.sku}"` });
        return;
      }
      if (d.barcode) {
        const bcUp = d.barcode.trim().toUpperCase();
        if (seenBarcodes.has(bcUp) || existingBarcodes.has(bcUp)) {
          rowErrors.push({ row: idx + 1, sku: d.sku, error: `Duplicate barcode "${d.barcode}"` });
          return;
        }
        seenBarcodes.add(bcUp);
      }
      if (d.wholesaleRupees > d.mrpRupees) {
        rowErrors.push({ row: idx + 1, sku: d.sku, error: 'Wholesale price cannot exceed MRP' });
        return;
      }
      seenSkus.add(skuUp);
      validPayloads.push(d);
    });

    if (req.body.dryRun) {
      return ok(res, {
        dryRun: true,
        totalRows: req.body.rows.length,
        validCount: validPayloads.length,
        errorCount: rowErrors.length,
        rowErrors,
        previewRows: validPayloads.slice(0, 20),
      });
    }

    let successCount = 0;
    for (const d of validPayloads) {
      const matchedCat =
        allCats.find((c) => c._id && String(c._id) === d.categoryId) ||
        allCats.find((c) => d.categoryName && c.name.toLowerCase() === d.categoryName.toLowerCase()) ||
        defaultCat;
      if (!matchedCat) {
        rowErrors.push({ row: 0, sku: d.sku, error: 'No active category found' });
        continue;
      }
      const mrpPaise = Math.round(d.mrpRupees * 100);
      const wholesalePaise = Math.round(d.wholesaleRupees * 100);
      const bulkPaise = d.bulkRupees ? Math.round(d.bulkRupees * 100) : wholesalePaise;

      const slug = `${d.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}-${successCount}`;
      const prod = await Product.create({
        sellerType: 'wholesaler',
        sellerId: w._id,
        categoryId: matchedCat._id,
        name: d.name.trim(),
        nameI18n: { en: d.name.trim(), hi: '' },
        slug,
        description: '',
        brand: d.brand.trim(),
        sku: d.sku.trim(),
        barcode: d.barcode?.trim() || undefined,
        hsnCode: d.hsnCode || '1101',
        taxClass: `GST ${Math.round(d.gstBps / 100)}%`,
        unit: d.unit as any,
        packSize: d.packSize,
        gstBps: d.gstBps,
        mrpPaise,
        sellingPricePaise: wholesalePaise,
        wholesalePricePaise: wholesalePaise,
        bulkPricePaise: bulkPaise,
        moq: d.moq,
        maxOrderQty: 500,
        status: 'pending',
        moderationStatus: 'pending',
        isActive: false,
        availablePincodes: w.serviceablePincodes || [w.pincode],
      });
      await Inventory.create({
        sellerType: 'wholesaler',
        sellerId: w._id,
        productId: prod._id,
        totalStock: d.initialStock,
        reservedStock: 0,
        availableStock: d.initialStock,
        damagedStock: 0,
        lowStockThreshold: 20,
      });
      successCount += 1;
    }

    const job = await WholesalerImportJob.create({
      jobRef: generateRef('IMP'),
      wholesalerId: w._id,
      operation: 'import_products',
      totalRows: req.body.rows.length,
      successCount,
      errorCount: rowErrors.length,
      rowErrors: rowErrors.slice(0, 100),
      createdBy: actor.actorId,
      createdByName: actor.actorName,
    });

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_BULK_IMPORT',
      resourceType: 'WholesalerImportJob',
      resourceId: job.jobRef,
      req,
      details: { totalRows: req.body.rows.length, successCount, errorCount: rowErrors.length },
    });

    return ok(res, { job, successCount, errorCount: rowErrors.length, rowErrors }, 'Bulk import executed', 201);
  })
);

router.post(
  '/erp/products/bulk-update',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      updates: z
        .array(
          z.object({
            productId: z.string(),
            wholesaleRupees: z.number().positive().optional(),
            bulkRupees: z.number().positive().optional(),
            moq: z.number().int().min(1).optional(),
            stockTotal: z.number().int().min(0).optional(),
            isActive: z.boolean().optional(),
          })
        )
        .min(1)
        .max(200),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    const rowErrors: Array<{ row: number; sku?: string; error: string }> = [];
    let successCount = 0;

    for (let i = 0; i < req.body.updates.length; i++) {
      const u = req.body.updates[i];
      if (!Types.ObjectId.isValid(u.productId)) {
        rowErrors.push({ row: i + 1, error: 'Invalid productId' });
        continue;
      }
      const p = await Product.findOne({ _id: u.productId, sellerType: 'wholesaler', sellerId: w._id });
      if (!p) {
        rowErrors.push({ row: i + 1, error: 'Product not found for wholesaler tenant' });
        continue;
      }
      if (u.wholesaleRupees !== undefined) {
        const nextPaise = Math.round(u.wholesaleRupees * 100);
        if (nextPaise > p.mrpPaise) {
          rowErrors.push({ row: i + 1, sku: p.sku, error: 'Wholesale price cannot exceed MRP' });
          continue;
        }
        p.wholesalePricePaise = nextPaise;
        p.sellingPricePaise = nextPaise;
      }
      if (u.bulkRupees !== undefined) p.bulkPricePaise = Math.round(u.bulkRupees * 100);
      if (u.moq !== undefined) p.moq = u.moq;
      if (u.isActive !== undefined && p.moderationStatus === 'approved') p.isActive = u.isActive;
      await p.save();

      if (u.stockTotal !== undefined) {
        const inv = await Inventory.findOne({ sellerType: 'wholesaler', sellerId: w._id, productId: p._id });
        if (inv && u.stockTotal >= inv.reservedStock) {
          inv.totalStock = u.stockTotal;
          inv.availableStock = Math.max(0, inv.totalStock - inv.reservedStock);
          await inv.save();
        }
      }
      successCount += 1;
    }

    const job = await WholesalerImportJob.create({
      jobRef: generateRef('BLK'),
      wholesalerId: w._id,
      operation: 'bulk_update',
      totalRows: req.body.updates.length,
      successCount,
      errorCount: rowErrors.length,
      rowErrors,
      createdBy: actor.actorId,
      createdByName: actor.actorName,
    });

    return ok(res, { job, successCount, errorCount: rowErrors.length, rowErrors }, 'Bulk update completed');
  })
);

router.get(
  '/erp/products/import-history',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const items = await WholesalerImportJob.find({ wholesalerId: actor.wholesaler._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return ok(res, items);
  })
);

router.get(
  '/erp/products/import-history/:jobId/errors-csv',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    const job = await WholesalerImportJob.findOne({
      _id: req.params.jobId,
      wholesalerId: actor.wholesaler._id,
    }).lean();
    if (!job) throw new AppError(404, 'Import job not found', 'NOT_FOUND');

    const lines = [
      'Row,SKU,Error',
      ...(job.rowErrors || []).map((e) => `${e.row},${csvCell(e.sku || '')},${csvCell(e.error)}`),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${job.jobRef}-errors.csv"`);
    return res.status(200).send(lines.join('\r\n'));
  })
);

export default router;
