import { Router } from 'express';
import { Types } from 'mongoose';
import { AuthenticatedRequest } from '../../middleware/auth.js';
import {
  BusinessProfile,
  DeliveryPartner,
  Shop,
  Wholesaler,
  WholesalerWarehouse,
} from '../../models/Business.js';
import { Inventory, Product, QuantityPriceSlab } from '../../models/Catalog.js';
import { CommissionCalculationLog } from '../../models/Enterprise.js';
import {
  FinancialLedgerEntry,
  LenderApplication,
  LenderTransaction,
  Payment,
  Refund,
  Settlement,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../../models/Finance.js';
import { B2BReturn, Delivery, Order, PurchaseOrder, Quotation, RFQ } from '../../models/Orders.js';
import { AuditLog, Review, SupportTicket } from '../../models/Platform.js';
import { Address, User, UserRole } from '../../models/User.js';
import { attachSignedDocumentUrls } from '../b2b/businessBuyers.routes.js';
import { attachWholesalerSignedDocUrls } from '../b2b/wholesalers.routes.js';
import { maskBankNumber, maskPan } from '../../services/kpiDrilldown.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';

const router = Router();

const ENTITY_PERMISSION_MAP: Record<string, string> = {
  customer: 'customers.manage',
  business_buyer: 'businesses.manage',
  shop: 'shops.manage',
  wholesaler: 'wholesalers.manage',
  delivery: 'delivery.manage',
  product: 'products.moderate',
  order: 'orders.view',
  purchase_order: 'orders.view',
  rfq: 'rfqs.view',
  payment: 'payments.view',
  refund: 'refunds.manage',
  settlement: 'settlements.manage',
  shopkeeper_credit: 'credit.monitor',
  supplier_credit: 'credit.monitor',
  lender_app: 'lenders.view_restricted',
  commission_log: 'commissions.manage',
};

function canRevealSensitive(req: AuthenticatedRequest): boolean {
  const isSuper = req.user?.roles.includes('super_admin');
  const perms = req.adminPermissions || [];
  return Boolean(isSuper || perms.includes('sellers.verify') || perms.includes('settlements.manage'));
}

function assertEntityPermission(req: AuthenticatedRequest, entityType: string) {
  const perm = ENTITY_PERMISSION_MAP[entityType];
  if (!perm) {
    throw new AppError(400, `Unsupported record entity type: ${entityType}`, 'INVALID_ENTITY_TYPE');
  }
  const perms = req.adminPermissions || [];
    const isSuper = req.user?.roles.includes('super_admin');
  // Allow verification officers with sellers.verify to inspect onboarding entities
  const isVerificationEntity = ['business_buyer', 'shop', 'wholesaler', 'delivery', 'product'].includes(entityType);
  const isFinancePermitted =
    entityType === 'commission_log' && (perms.includes('payments.view') || perms.includes('reports.view'));
  if (
    !isSuper &&
    !perms.includes(perm) &&
    !(isVerificationEntity && perms.includes('sellers.verify')) &&
    !isFinancePermitted
  ) {
    throw new AppError(403, `Forbidden: requires permission ${perm}`, 'FORBIDDEN_PERMISSION');
  }
}

router.get(
  '/:entityType/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const entityType = String(req.params.entityType || '').trim();
    const id = String(req.params.id || '').trim();
    assertEntityPermission(req, entityType);

    if (!Types.ObjectId.isValid(id)) {
      throw new AppError(400, 'Invalid record ID', 'INVALID_ID');
    }

    const reveal = req.query.revealSensitive === 'true' && canRevealSensitive(req);

    const auditLogs = await AuditLog.find({ $or: [{ resourceId: id }, { actorId: id }] })
      .populate('actorId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .limit(35)
      .lean();

    if (entityType === 'customer') {
      const user = await User.findById(id).select('-passwordHash -__v').lean();
      if (!user) throw new AppError(404, 'Customer not found', 'NOT_FOUND');

      const [roleApprovals, addresses, orders, shopCredit, lenderApps, payments, complaints] = await Promise.all([
        UserRole.find({ userId: user._id }).lean(),
        Address.find({ userId: user._id }).sort({ isDefault: -1 }).lean(),
        Order.find({ buyerId: user._id }).sort({ createdAt: -1 }).limit(40).lean(),
        ShopkeeperCreditAccount.find({ customerId: user._id }).populate('shopId', 'name pincode').lean(),
        LenderApplication.find({ applicantId: user._id }).sort({ createdAt: -1 }).limit(15).lean(),
        Payment.find({ payerId: user._id }).populate('orderId', 'orderNumber orderType').sort({ createdAt: -1 }).limit(30).lean(),
        SupportTicket.find({ userId: user._id }).populate('orderId', 'orderNumber').sort({ createdAt: -1 }).limit(20).lean(),
      ]);
      const refunds = orders.length
        ? await Refund.find({ orderId: { $in: orders.map((o) => o._id) } })
            .populate('orderId', 'orderNumber orderType')
            .sort({ createdAt: -1 })
            .lean()
        : [];

      const totalSpendPaise = orders
        .filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status))
        .reduce((sum, o) => sum + (o.totalPaise || 0), 0);
      const totalRefundsPaise = refunds.reduce((sum, r) => sum + (r.amountPaise || 0), 0);

      return ok(res, {
        entityType,
        record: user,
        stats: {
          ordersCount: orders.length,
          totalSpendPaise,
          successfulPaymentsCount: payments.filter((p) => p.status === 'verified').length,
          refundsCount: refunds.length,
          totalRefundsPaise,
          addressesCount: addresses.length,
          creditOutstandingPaise: shopCredit.reduce((s, c) => s + (c.outstandingPaise || 0), 0),
          complaintsCount: complaints.length,
        },
        related: {
          roleApprovals,
          addresses,
          orders,
          payments,
          refunds,
          shopCredit,
          lenderApps,
          complaints,
          auditLogs,
        },
      });
    }

    if (entityType === 'business_buyer') {
      const b = await BusinessProfile.findById(id)
        .populate('userId', 'fullName mobile email status lastLoginAt')
        .lean();
      if (!b) throw new AppError(404, 'Business buyer application not found', 'NOT_FOUND');

      const buyerUserId = (b.userId as { _id?: unknown })?._id || b.userId;
      const [orders, rfqs, addresses, supplierCredit] = await Promise.all([
        Order.find({ buyerId: buyerUserId, orderType: 'b2b' }).sort({ createdAt: -1 }).limit(30).lean(),
        RFQ.find({ buyerId: buyerUserId }).sort({ createdAt: -1 }).limit(20).lean(),
        Address.find({ userId: buyerUserId }).sort({ isDefault: -1 }).lean(),
        SupplierCreditAccount.find({ buyerId: buyerUserId }).populate('wholesalerId', 'companyName pincode').lean(),
      ]);

      return ok(res, {
        entityType,
        record: { ...b, documents: attachSignedDocumentUrls(b.documents) },
        stats: {
          ordersCount: orders.length,
          totalSpendPaise: orders.reduce((s, o) => s + (o.totalPaise || 0), 0),
          rfqCount: rfqs.length,
          creditLimitPaise: supplierCredit.reduce((s, a) => s + (a.creditLimitPaise || 0), 0),
        },
        related: { orders, rfqs, addresses, supplierCredit, auditLogs },
      });
    }

    if (entityType === 'wholesaler') {
      const w = await Wholesaler.findById(id)
        .populate('ownerId', 'fullName mobile email status lastLoginAt')
        .lean();
      if (!w) throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');

      const [products, inventories, warehouses, orders, purchaseOrders, quotations, supplierCredit, settlements] = await Promise.all([
        Product.find({ sellerType: 'wholesaler', sellerId: w._id }).populate('categoryId', 'name').sort({ createdAt: -1 }).limit(60).lean(),
        Inventory.find({ sellerType: 'wholesaler', sellerId: w._id }).lean(),
        WholesalerWarehouse.find({ wholesalerId: w._id }).lean(),
        Order.find({ sellerType: 'wholesaler', sellerId: w._id }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(40).lean(),
        PurchaseOrder.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(30).lean(),
        Quotation.find({ wholesalerId: w._id }).populate('rfqId', 'rfqNumber productName status').sort({ createdAt: -1 }).limit(25).lean(),
        SupplierCreditAccount.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile').lean(),
        Settlement.find({ sellerType: 'wholesaler', sellerId: w._id }).sort({ createdAt: -1 }).limit(30).lean(),
      ]);

      const wsOrderIds = orders.map((o) => o._id);
      const wsProductIds = products.map((p) => p._id);
      const [payments, commissionLogs, deliveries, slabs] = await Promise.all([
        wsOrderIds.length ? Payment.find({ orderId: { $in: wsOrderIds } }).populate('orderId', 'orderNumber').sort({ createdAt: -1 }).limit(30).lean() : Promise.resolve([]),
        wsOrderIds.length ? CommissionCalculationLog.find({ orderId: { $in: wsOrderIds } }).populate('orderId', 'orderNumber').sort({ createdAt: -1 }).limit(30).lean() : Promise.resolve([]),
        wsOrderIds.length ? Delivery.find({ orderId: { $in: wsOrderIds } }).populate('orderId', 'orderNumber').sort({ createdAt: -1 }).limit(30).lean() : Promise.resolve([]),
        wsProductIds.length ? QuantityPriceSlab.find({ productId: { $in: wsProductIds } }).populate('productId', 'name sku').sort({ minQty: 1 }).lean() : Promise.resolve([]),
      ]);

      const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
      const totalSalesPaise = orders
        .filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status))
        .reduce((s, o) => s + (o.totalPaise || 0), 0);
      const pendingSettlementsPaise = settlements
        .filter((st) => ['pending', 'processing'].includes(st.status))
        .reduce((s, st) => s + (st.netPayablePaise || 0), 0);

      const safeBank = w.bankDetails
        ? {
            ...w.bankDetails,
            accountNumberMasked: maskBankNumber(w.bankDetails.accountNumberMasked, reveal),
            accountNumberEncrypted: undefined,
          }
        : undefined;

      return ok(res, {
        entityType,
        record: {
          ...w,
          panNumber: maskPan(w.panNumber, reveal),
          bankDetails: safeBank,
          documents: attachWholesalerSignedDocUrls(w.documents),
        },
        stats: {
          productsCount: products.length,
          ordersCount: orders.length,
          totalSalesPaise,
          pendingSettlementsPaise,
          outstandingCreditPaise: supplierCredit.reduce((s, c) => s + (c.outstandingPaise || 0), 0),
          creditAccountsCount: supplierCredit.length,
          warehousesCount: warehouses.length,
        },
        related: {
          products: products.map((p) => ({ ...p, inventory: invMap.get(String(p._id)) || null })),
          warehouses,
          slabs,
          orders,
          purchaseOrders,
          quotations,
          supplierCredit,
          payments,
          commissionLogs,
          settlements,
          deliveries,
          auditLogs,
        },
      });
    }

    if (entityType === 'shop') {
      const s = await Shop.findById(id)
        .populate('ownerId', 'fullName mobile email status lastLoginAt')
        .lean();
      if (!s) throw new AppError(404, 'Retail shop not found', 'NOT_FOUND');

      const [products, inventories, orders, settlements, khataAccounts] = await Promise.all([
        Product.find({ sellerType: 'shop', sellerId: s._id }).populate('categoryId', 'name').sort({ createdAt: -1 }).limit(60).lean(),
        Inventory.find({ sellerType: 'shop', sellerId: s._id }).lean(),
        Order.find({ sellerType: 'shop', sellerId: s._id }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(40).lean(),
        Settlement.find({ sellerType: 'shop', sellerId: s._id }).sort({ createdAt: -1 }).limit(30).lean(),
        ShopkeeperCreditAccount.find({ shopId: s._id }).populate('customerId', 'fullName mobile').lean(),
      ]);

      const shopOrderIds = orders.map((o) => o._id);
      const [payments, commissionLogs, complaints] = await Promise.all([
        shopOrderIds.length ? Payment.find({ orderId: { $in: shopOrderIds } }).populate('orderId', 'orderNumber').sort({ createdAt: -1 }).limit(30).lean() : Promise.resolve([]),
        shopOrderIds.length ? CommissionCalculationLog.find({ orderId: { $in: shopOrderIds } }).populate('orderId', 'orderNumber').sort({ createdAt: -1 }).limit(30).lean() : Promise.resolve([]),
        shopOrderIds.length ? SupportTicket.find({ orderId: { $in: shopOrderIds } }).populate('userId', 'fullName mobile').sort({ createdAt: -1 }).limit(20).lean() : Promise.resolve([]),
      ]);

      const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
      return ok(res, {
        entityType,
        record: s,
        stats: {
          productsCount: products.length,
          ordersCount: orders.length,
          totalSalesPaise: orders.filter((o) => !['cancelled', 'rejected'].includes(o.status)).reduce((sum, o) => sum + (o.totalPaise || 0), 0),
          khataAccountsCount: khataAccounts.length,
          khataOutstandingPaise: khataAccounts.reduce((sum, k) => sum + (k.outstandingPaise || 0), 0),
        },
        related: {
          products: products.map((p) => ({ ...p, inventory: invMap.get(String(p._id)) || null })),
          orders,
          payments,
          commissionLogs,
          settlements,
          shopCredit: khataAccounts,
          complaints,
          auditLogs,
        },
      });
    }

    if (entityType === 'delivery') {
      const dp = await DeliveryPartner.findById(id)
        .populate('userId', 'fullName mobile email status lastLoginAt')
        .lean();
      if (!dp) throw new AppError(404, 'Delivery partner not found', 'NOT_FOUND');

      const partnerUserId = (dp.userId as { _id?: unknown })?._id || dp.userId;
      const deliveries = await Delivery.find({ deliveryPartnerId: dp._id })
        .populate('orderId', 'orderNumber totalPaise status orderType deliveryAddress')
        .sort({ createdAt: -1 })
        .limit(40)
        .lean();
      const userAddresses = await Address.find({ userId: partnerUserId }).lean();

      return ok(res, {
        entityType,
        record: dp,
        stats: {
          totalDeliveries: dp.totalDeliveries || deliveries.length,
          totalEarningsPaise: dp.totalEarningsPaise || 0,
          ratingAvg: dp.ratingAvg || 4.7,
        },
        related: { deliveries, addresses: userAddresses, auditLogs },
      });
    }

    if (entityType === 'product') {
      const p = await Product.findById(id).populate('categoryId', 'name slug').lean();
      if (!p) throw new AppError(404, 'Product not found', 'NOT_FOUND');

      const [inventory, slabs, reviews, seller, orders] = await Promise.all([
        Inventory.findOne({ sellerId: p.sellerId, productId: p._id }).lean(),
        QuantityPriceSlab.find({ productId: p._id }).sort({ minQty: 1 }).lean(),
        Review.find({ targetType: 'product', targetId: p._id }).populate('authorId', 'fullName mobile').sort({ createdAt: -1 }).limit(20).lean(),
        p.sellerType === 'shop'
          ? Shop.findById(p.sellerId).select('name companyName pincode serviceablePincodes city approvalStatus mobile').lean()
          : Wholesaler.findById(p.sellerId).select('companyName pincode serviceablePincodes city approvalStatus mobile wholesalerCode').lean(),
        Order.find({ 'items.productId': p._id }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(25).lean(),
      ]);

      let unitsSold = 0;
      let salesRevenuePaise = 0;
      for (const ord of orders) {
        if (['cancelled', 'rejected'].includes(ord.status)) continue;
        for (const it of ord.items || []) {
          if (String(it.productId) === String(p._id)) {
            unitsSold += it.quantity || 0;
            salesRevenuePaise += it.lineTotalPaise || 0;
          }
        }
      }

      return ok(res, {
        entityType,
        record: p,
        stats: {
          availableStock: inventory?.availableStock ?? 0,
          reservedStock: inventory?.reservedStock ?? 0,
          slabsCount: slabs.length,
          reviewsCount: reviews.length,
          unitsSold,
          salesRevenuePaise,
        },
        related: { inventory, slabs, orders, reviews, seller, auditLogs },
      });
    }

    if (entityType === 'order') {
      const o = await Order.findById(id)
        .populate('buyerId', 'fullName mobile email')
        .lean();
      if (!o) throw new AppError(404, 'Order not found', 'NOT_FOUND');

      const [seller, payment, refunds, delivery, returns, purchaseOrder, commissionLogs] = await Promise.all([
        o.sellerType === 'shop'
          ? Shop.findById(o.sellerId).select('name mobile pincode city address').lean()
          : Wholesaler.findById(o.sellerId).select('companyName wholesalerCode mobile pincode city address').lean(),
        Payment.findOne({ orderId: o._id }).lean(),
        Refund.find({ orderId: o._id }).sort({ createdAt: -1 }).lean(),
        Delivery.findOne({ orderId: o._id }).populate({ path: 'deliveryPartnerId', populate: { path: 'userId', select: 'fullName mobile' } }).lean(),
        B2BReturn.find({ orderId: o._id }).sort({ createdAt: -1 }).lean(),
        PurchaseOrder.findOne({ orderId: o._id }).lean(),
        CommissionCalculationLog.find({ orderId: o._id }).populate('ruleId', 'code name').lean(),
      ]);

      return ok(res, {
        entityType,
        record: o,
        stats: {
          totalPaise: o.totalPaise,
          platformFeePaise: o.platformFeePaise || 0,
          sellerPayablePaise: o.sellerPayablePaise || 0,
          taxPaise: o.taxPaise || 0,
        },
        related: { seller, payment, refunds, delivery, returns, purchaseOrder, commissionLogs, auditLogs },
      });
    }

    if (entityType === 'purchase_order') {
      const po = await PurchaseOrder.findById(id)
        .populate('buyerId', 'fullName mobile email')
        .populate('wholesalerId', 'companyName wholesalerCode mobile pincode city')
        .populate('rfqId', 'rfqNumber productName status')
        .populate('quotationId', 'quotationNumber status validUntil')
        .populate('orderId', 'orderNumber status totalPaise paymentStatus invoiceNumber')
        .lean();
      if (!po) throw new AppError(404, 'Purchase order not found', 'NOT_FOUND');
      const ordId = (po.orderId as { _id?: Types.ObjectId } | undefined)?._id || po.orderId;
      const [payment, delivery, returns] = ordId
        ? await Promise.all([
            Payment.findOne({ orderId: ordId }).lean(),
            Delivery.findOne({ orderId: ordId }).lean(),
            B2BReturn.find({ orderId: ordId }).lean(),
          ])
        : [null, null, []];
      return ok(res, {
        entityType,
        record: po,
        stats: { totalPaise: po.totalPaise, itemsCount: po.items?.length || 0 },
        related: { payment, delivery, returns, auditLogs },
      });
    }

    if (entityType === 'commission_log') {
      const log = await CommissionCalculationLog.findById(id)
        .populate('orderId', 'orderNumber orderType sellerType sellerId buyerId totalPaise subtotalPaise discountPaise taxPaise deliveryFeePaise status')
        .populate('ruleId', 'code name channel rateBps')
        .lean();
      if (!log) throw new AppError(404, 'Commission transaction not found', 'NOT_FOUND');
      const ord = log.orderId as { _id?: Types.ObjectId; sellerType?: string; sellerId?: Types.ObjectId } | undefined;
      const [seller, refunds] = await Promise.all([
        ord?.sellerId
          ? ord.sellerType === 'shop'
            ? Shop.findById(ord.sellerId).select('name mobile pincode city').lean()
            : Wholesaler.findById(ord.sellerId).select('companyName wholesalerCode mobile pincode city').lean()
          : Promise.resolve(null),
        ord?._id ? Refund.find({ orderId: ord._id }).lean() : Promise.resolve([]),
      ]);
      const ruleObj = log.ruleId as { rateBps?: number } | undefined;
      return ok(res, {
        entityType,
        record: log,
        stats: {
          grossOrderPaise: log.grossOrderPaise,
          platformFeePaise: log.platformFeePaise,
          rateBps: ruleObj?.rateBps ?? Math.round((log.platformFeePaise * 10000) / Math.max(1, log.grossOrderPaise)),
          refundPaise: log.refundPaise || 0,
        },
        related: { seller, refunds, auditLogs },
      });
    }

    if (entityType === 'rfq') {
      const rfq = await RFQ.findById(id)
        .populate('buyerId', 'fullName mobile email')
        .populate('categoryId', 'name')
        .lean();
      if (!rfq) throw new AppError(404, 'RFQ not found', 'NOT_FOUND');
      const quotations = await Quotation.find({ rfqId: rfq._id })
        .populate('wholesalerId', 'companyName wholesalerCode mobile city')
        .sort({ createdAt: -1 })
        .lean();
      return ok(res, {
        entityType,
        record: rfq,
        stats: {
          requiredQuantity: rfq.requiredQuantity,
          expectedPricePaise: rfq.expectedPricePaise,
          quotationsCount: quotations.length,
        },
        related: { quotations, auditLogs },
      });
    }

    if (entityType === 'payment') {
      const pay = await Payment.findById(id)
        .populate('payerId', 'fullName mobile email')
        .populate('orderId', 'orderNumber orderType totalPaise status sellerType sellerId')
        .lean();
      if (!pay) throw new AppError(404, 'Payment not found', 'NOT_FOUND');
      const [refunds, ledgerEntries] = await Promise.all([
        Refund.find({ paymentId: pay._id }).sort({ createdAt: -1 }).lean(),
        FinancialLedgerEntry.find({ referenceId: pay.paymentRef }).sort({ createdAt: -1 }).lean(),
      ]);
      return ok(res, {
        entityType,
        record: pay,
        stats: { amountPaise: pay.amountPaise, refundsCount: refunds.length },
        related: { refunds, ledgerEntries, auditLogs },
      });
    }

    if (entityType === 'refund') {
      const r = await Refund.findById(id)
        .populate('paymentId', 'paymentRef mode amountPaise status gateway')
        .populate('orderId', 'orderNumber totalPaise status orderType buyerId sellerType sellerId createdAt')
        .populate('processedBy', 'fullName mobile')
        .lean();
      if (!r) throw new AppError(404, 'Refund not found', 'NOT_FOUND');
      const ord = r.orderId as { buyerId?: Types.ObjectId; sellerType?: string; sellerId?: Types.ObjectId } | undefined;
      const [buyer, seller] = await Promise.all([
        ord?.buyerId ? User.findById(ord.buyerId).select('fullName mobile email').lean() : Promise.resolve(null),
        ord?.sellerId
          ? ord.sellerType === 'shop'
            ? Shop.findById(ord.sellerId).select('name mobile pincode city').lean()
            : Wholesaler.findById(ord.sellerId).select('companyName wholesalerCode mobile pincode city').lean()
          : Promise.resolve(null),
      ]);
      return ok(res, {
        entityType,
        record: r,
        stats: { amountPaise: r.amountPaise },
        related: { buyer, seller, auditLogs },
      });
    }

    if (entityType === 'settlement') {
      const st = await Settlement.findById(id).lean();
      if (!st) throw new AppError(404, 'Settlement not found', 'NOT_FOUND');
      const [sellerRaw, orders, refunds, commissionLogs] = await Promise.all([
        st.sellerType === 'shop'
          ? Shop.findById(st.sellerId).select('name mobile pincode city').lean()
          : Wholesaler.findById(st.sellerId).select('companyName wholesalerCode mobile pincode city bankDetails').lean(),
        Order.find({ _id: { $in: st.orderIds || [] } }).select('orderNumber totalPaise platformFeePaise sellerPayablePaise status createdAt').lean(),
        (st.orderIds || []).length ? Refund.find({ orderId: { $in: st.orderIds } }).lean() : Promise.resolve([]),
        (st.orderIds || []).length ? CommissionCalculationLog.find({ orderId: { $in: st.orderIds } }).lean() : Promise.resolve([]),
      ]);
      const wsBank = (sellerRaw as { bankDetails?: { accountNumberMasked?: string } } | null)?.bankDetails;
      const seller = sellerRaw
        ? {
            ...sellerRaw,
            ...(wsBank
              ? { bankDetails: { ...wsBank, accountNumberMasked: maskBankNumber(wsBank.accountNumberMasked, reveal) } }
              : {}),
          }
        : null;
      return ok(res, {
        entityType,
        record: st,
        stats: {
          grossPaise: st.grossPaise,
          platformFeePaise: st.platformFeePaise,
          netPayablePaise: st.netPayablePaise,
        },
        related: { seller, orders, refunds, commissionLogs, auditLogs },
      });
    }

    if (entityType === 'shopkeeper_credit') {
      const acct = await ShopkeeperCreditAccount.findById(id)
        .populate('shopId', 'name mobile pincode city')
        .populate('customerId', 'fullName mobile email')
        .lean();
      if (!acct) throw new AppError(404, 'Shopkeeper credit account not found', 'NOT_FOUND');
      const transactions = await ShopkeeperCreditTransaction.find({ accountId: acct._id })
        .sort({ createdAt: -1 })
        .limit(40)
        .lean();
      return ok(res, {
        entityType,
        record: acct,
        stats: {
          creditLimitPaise: acct.creditLimitPaise,
          outstandingPaise: acct.outstandingPaise,
          transactionsCount: transactions.length,
        },
        related: { transactions, auditLogs },
      });
    }

    if (entityType === 'supplier_credit') {
      const acct = await SupplierCreditAccount.findById(id)
        .populate('wholesalerId', 'companyName wholesalerCode mobile pincode city')
        .populate('buyerId', 'fullName mobile email')
        .lean();
      if (!acct) throw new AppError(404, 'Supplier credit account not found', 'NOT_FOUND');
      const transactions = await SupplierCreditTransaction.find({ accountId: acct._id })
        .sort({ createdAt: -1 })
        .limit(40)
        .lean();
      return ok(res, {
        entityType,
        record: acct,
        stats: {
          creditLimitPaise: acct.creditLimitPaise,
          outstandingPaise: acct.outstandingPaise,
          transactionsCount: transactions.length,
        },
        related: { transactions, auditLogs },
      });
    }

    if (entityType === 'lender_app') {
      const appDoc = await LenderApplication.findById(id)
        .populate('applicantId', 'fullName mobile email')
        .populate('orderId', 'orderNumber totalPaise status')
        .lean();
      if (!appDoc) throw new AppError(404, 'Lender application not found', 'NOT_FOUND');
      const transactions = await LenderTransaction.find({ applicationId: appDoc._id })
        .sort({ createdAt: -1 })
        .limit(30)
        .lean();
      return ok(res, {
        entityType,
        record: appDoc,
        stats: {
          requestedAmountPaise: appDoc.requestedAmountPaise,
          approvedLimitPaise: appDoc.approvedLimitPaise,
          outstandingPaise: appDoc.outstandingPaise,
        },
        related: { transactions, auditLogs },
      });
    }

    throw new AppError(400, 'Unsupported record type', 'INVALID_ENTITY_TYPE');
  })
);

export default router;
