import { Router } from 'express';
import { Types } from 'mongoose';
import { AuthenticatedRequest } from '../../middleware/auth.js';
import {
  BusinessProfile,
  DeliveryPartner,
  Shop,
  Wholesaler,
} from '../../models/Business.js';
import { Inventory, Product, QuantityPriceSlab } from '../../models/Catalog.js';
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
import { AuditLog, Review } from '../../models/Platform.js';
import { Address, User, UserRole } from '../../models/User.js';
import { attachSignedDocumentUrls } from '../b2b/businessBuyers.routes.js';
import { attachWholesalerSignedDocUrls } from '../b2b/wholesalers.routes.js';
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
};

function assertEntityPermission(req: AuthenticatedRequest, entityType: string) {
  const perm = ENTITY_PERMISSION_MAP[entityType];
  if (!perm) {
    throw new AppError(400, `Unsupported record entity type: ${entityType}`, 'INVALID_ENTITY_TYPE');
  }
  const perms = req.adminPermissions || [];
  const isSuper = req.user?.roles.includes('super_admin');
  // Allow verification officers with sellers.verify to inspect onboarding entities
  const isVerificationEntity = ['business_buyer', 'shop', 'wholesaler', 'delivery', 'product'].includes(entityType);
  if (
    !isSuper &&
    !perms.includes(perm) &&
    !(isVerificationEntity && perms.includes('sellers.verify'))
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

    const auditLogs = await AuditLog.find({ resourceId: id })
      .populate('actorId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .limit(25)
      .lean();

    if (entityType === 'customer') {
      const user = await User.findById(id).select('-passwordHash -__v').lean();
      if (!user) throw new AppError(404, 'Customer not found', 'NOT_FOUND');

      const [roleApprovals, addresses, orders, shopCredit, lenderApps] = await Promise.all([
        UserRole.find({ userId: user._id }).lean(),
        Address.find({ userId: user._id }).sort({ isDefault: -1 }).lean(),
        Order.find({ buyerId: user._id }).sort({ createdAt: -1 }).limit(30).lean(),
        ShopkeeperCreditAccount.find({ customerId: user._id }).populate('shopId', 'name pincode').lean(),
        LenderApplication.find({ applicantId: user._id }).sort({ createdAt: -1 }).limit(15).lean(),
      ]);

      const totalSpendPaise = orders
        .filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status))
        .reduce((sum, o) => sum + (o.totalPaise || 0), 0);

      return ok(res, {
        entityType,
        record: user,
        stats: {
          ordersCount: orders.length,
          totalSpendPaise,
          addressesCount: addresses.length,
          creditOutstandingPaise: shopCredit.reduce((s, c) => s + (c.outstandingPaise || 0), 0),
        },
        related: { roleApprovals, addresses, orders, shopCredit, lenderApps, auditLogs },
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

      const [products, inventories, orders, purchaseOrders, supplierCredit, settlements] = await Promise.all([
        Product.find({ sellerType: 'wholesaler', sellerId: w._id }).populate('categoryId', 'name').sort({ createdAt: -1 }).limit(50).lean(),
        Inventory.find({ sellerType: 'wholesaler', sellerId: w._id }).lean(),
        Order.find({ sellerType: 'wholesaler', sellerId: w._id }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(30).lean(),
        PurchaseOrder.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(20).lean(),
        SupplierCreditAccount.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile').lean(),
        Settlement.find({ sellerType: 'wholesaler', sellerId: w._id }).sort({ createdAt: -1 }).limit(20).lean(),
      ]);

      const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
      const totalSalesPaise = orders
        .filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status))
        .reduce((s, o) => s + (o.totalPaise || 0), 0);

      return ok(res, {
        entityType,
        record: { ...w, documents: attachWholesalerSignedDocUrls(w.documents) },
        stats: {
          productsCount: products.length,
          ordersCount: orders.length,
          totalSalesPaise,
          creditAccountsCount: supplierCredit.length,
        },
        related: {
          products: products.map((p) => ({ ...p, inventory: invMap.get(String(p._id)) || null })),
          orders,
          purchaseOrders,
          supplierCredit,
          settlements,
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
        Product.find({ sellerType: 'shop', sellerId: s._id }).populate('categoryId', 'name').sort({ createdAt: -1 }).limit(50).lean(),
        Inventory.find({ sellerType: 'shop', sellerId: s._id }).lean(),
        Order.find({ sellerType: 'shop', sellerId: s._id }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).limit(30).lean(),
        Settlement.find({ sellerType: 'shop', sellerId: s._id }).sort({ createdAt: -1 }).limit(20).lean(),
        ShopkeeperCreditAccount.find({ shopId: s._id }).populate('customerId', 'fullName mobile').lean(),
      ]);

      const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
      return ok(res, {
        entityType,
        record: s,
        stats: {
          productsCount: products.length,
          ordersCount: orders.length,
          totalSalesPaise: orders.reduce((sum, o) => sum + (o.totalPaise || 0), 0),
          khataAccountsCount: khataAccounts.length,
        },
        related: {
          products: products.map((p) => ({ ...p, inventory: invMap.get(String(p._id)) || null })),
          orders,
          settlements,
          shopCredit: khataAccounts,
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

      const [inventory, slabs, reviews, seller] = await Promise.all([
        Inventory.findOne({ sellerId: p.sellerId, productId: p._id }).lean(),
        QuantityPriceSlab.find({ productId: p._id }).sort({ minQty: 1 }).lean(),
        Review.find({ targetType: 'product', targetId: p._id }).populate('authorId', 'fullName mobile').sort({ createdAt: -1 }).limit(20).lean(),
        p.sellerType === 'shop'
          ? Shop.findById(p.sellerId).select('name companyName pincode serviceablePincodes city approvalStatus mobile').lean()
          : Wholesaler.findById(p.sellerId).select('companyName pincode serviceablePincodes city approvalStatus mobile wholesalerCode').lean(),
      ]);

      return ok(res, {
        entityType,
        record: p,
        stats: {
          availableStock: inventory?.availableStock ?? 0,
          reservedStock: inventory?.reservedStock ?? 0,
          slabsCount: slabs.length,
          reviewsCount: reviews.length,
        },
        related: { inventory, slabs, reviews, seller, auditLogs },
      });
    }

    if (entityType === 'order') {
      const o = await Order.findById(id)
        .populate('buyerId', 'fullName mobile email')
        .lean();
      if (!o) throw new AppError(404, 'Order not found', 'NOT_FOUND');

      const [seller, payment, refunds, delivery, returns] = await Promise.all([
        o.sellerType === 'shop'
          ? Shop.findById(o.sellerId).select('name mobile pincode city address').lean()
          : Wholesaler.findById(o.sellerId).select('companyName wholesalerCode mobile pincode city address').lean(),
        Payment.findOne({ orderId: o._id }).lean(),
        Refund.find({ orderId: o._id }).sort({ createdAt: -1 }).lean(),
        Delivery.findOne({ orderId: o._id }).lean(),
        B2BReturn.find({ orderId: o._id }).sort({ createdAt: -1 }).lean(),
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
        related: { seller, payment, refunds, delivery, returns, auditLogs },
      });
    }

    if (entityType === 'purchase_order') {
      const po = await PurchaseOrder.findById(id)
        .populate('buyerId', 'fullName mobile email')
        .populate('wholesalerId', 'companyName wholesalerCode mobile pincode city')
        .populate('rfqId', 'rfqNumber productName status')
        .populate('orderId', 'orderNumber status totalPaise')
        .lean();
      if (!po) throw new AppError(404, 'Purchase order not found', 'NOT_FOUND');
      return ok(res, {
        entityType,
        record: po,
        stats: { totalPaise: po.totalPaise, itemsCount: po.items?.length || 0 },
        related: { auditLogs },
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
        .populate('paymentId', 'paymentRef mode amountPaise status')
        .populate('orderId', 'orderNumber totalPaise status orderType')
        .populate('processedBy', 'fullName mobile')
        .lean();
      if (!r) throw new AppError(404, 'Refund not found', 'NOT_FOUND');
      return ok(res, {
        entityType,
        record: r,
        stats: { amountPaise: r.amountPaise },
        related: { auditLogs },
      });
    }

    if (entityType === 'settlement') {
      const st = await Settlement.findById(id).lean();
      if (!st) throw new AppError(404, 'Settlement not found', 'NOT_FOUND');
      const [seller, orders] = await Promise.all([
        st.sellerType === 'shop'
          ? Shop.findById(st.sellerId).select('name mobile pincode city').lean()
          : Wholesaler.findById(st.sellerId).select('companyName wholesalerCode mobile pincode city').lean(),
        Order.find({ _id: { $in: st.orderIds || [] } }).select('orderNumber totalPaise platformFeePaise sellerPayablePaise status createdAt').lean(),
      ]);
      return ok(res, {
        entityType,
        record: st,
        stats: {
          grossPaise: st.grossPaise,
          platformFeePaise: st.platformFeePaise,
          netPayablePaise: st.netPayablePaise,
        },
        related: { seller, orders, auditLogs },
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
