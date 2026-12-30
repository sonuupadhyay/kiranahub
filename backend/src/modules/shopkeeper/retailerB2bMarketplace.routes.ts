import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { Wholesaler } from '../../models/Business.js';
import { Product } from '../../models/Catalog.js';
import { CreditRequest, SupplierCreditRepayment } from '../../models/CreditManagement.js';
import { SupplierCreditAccount, SupplierCreditTransaction } from '../../models/Finance.js';
import { B2BReturn, Cart, Order } from '../../models/Orders.js';
import { RetailerB2BPurchaseReceipt } from '../../models/RetailerErp.js';
import { Address } from '../../models/User.js';
import { WholesaleInvoice } from '../../models/WholesalerErp.js';
import {
  buildB2bReportsAndPayments,
  buildMarketplaceDashboard,
  checkoutMarketplaceOrder,
  compareWholesalePrices,
  createRetailerB2bReturn,
  emitB2bMarketplaceEvent,
  getMarketplaceCartSummary,
  getOrCreateMarketplaceSettings,
  getWholesalerFullProfile,
  listBulkOffersAndSlabs,
  listMarketplaceWholesalers,
  listRetailerB2bOrders,
  listWholesaleCatalogue,
  payWholesaleInvoice,
  recordRetailerGrnWithEvents,
} from '../../services/retailerB2bMarketplaceService.js';
import {
  creditSupplierCreditAtomic,
  releaseSupplierCreditReservationAtomic,
} from '../../services/supplierCreditService.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { resolveRetailerShopAccess } from './shopkeeperErp.routes.js';

function csvCell(v: unknown): string {
  const s = String(v ?? '').replace(/"/g, '""');
  return `"${s}"`;
}

export function createRetailerB2bMarketplaceRouter() {
  const router = Router();

  // 1. Marketplace Dashboard (16 KPIs + 9 charts + 6 date presets)
  router.get(
    '/dashboard',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const data = await buildMarketplaceDashboard({
        shop,
        preset: req.query.preset ? String(req.query.preset) : undefined,
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      });
      return ok(res, data);
    })
  );

  // 2 & 3. Discover Wholesalers / Nearby Wholesalers (PIN serviceability + warehouse distance + filters)
  router.get(
    '/wholesalers',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const rows = await listMarketplaceWholesalers({
        shop,
        q: req.query.q ? String(req.query.q) : undefined,
        pincode: req.query.pincode ? String(req.query.pincode) : undefined,
        city: req.query.city ? String(req.query.city) : undefined,
        district: req.query.district ? String(req.query.district) : undefined,
        state: req.query.state ? String(req.query.state) : undefined,
        category: req.query.category ? String(req.query.category) : undefined,
        onlyServiceable: req.query.onlyServiceable === 'true',
        creditEnabledOnly: req.query.creditEnabledOnly === 'true',
        maxDistanceKm: req.query.maxDistanceKm ? Number(req.query.maxDistanceKm) : undefined,
        sort: req.query.sort ? String(req.query.sort) : undefined,
      });
      return ok(res, {
        storePincode: shop.pincode,
        storeCity: shop.city,
        storeState: shop.state,
        wholesalers: rows,
      });
    })
  );

  // 4. Wholesaler Full Profile + Warehouses + Serviceability + Active Slabs
  router.get(
    '/wholesalers/:id/profile',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const profile = await getWholesalerFullProfile(shop, String(req.params.id));
      return ok(res, profile);
    })
  );

  // 5. Wholesale Product Catalogue (search + filters + slabs + retailer low-stock signal)
  router.get(
    '/products',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const data = await listWholesaleCatalogue({
        shop,
        wholesalerId: req.query.wholesalerId ? String(req.query.wholesalerId) : undefined,
        categoryId: req.query.categoryId ? String(req.query.categoryId) : undefined,
        brand: req.query.brand ? String(req.query.brand) : undefined,
        q: req.query.q ? String(req.query.q) : undefined,
        onlyServiceable: req.query.onlyServiceable === 'true',
        inStockOnly: req.query.inStockOnly === 'true',
        creditEligibleOnly: req.query.creditEligibleOnly === 'true',
        minMoq: req.query.minMoq ? Number(req.query.minMoq) : undefined,
        maxMoq: req.query.maxMoq ? Number(req.query.maxMoq) : undefined,
        minPricePaise: req.query.minPricePaise ? Number(req.query.minPricePaise) : undefined,
        maxPricePaise: req.query.maxPricePaise ? Number(req.query.maxPricePaise) : undefined,
        sort: req.query.sort ? String(req.query.sort) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 40,
      });
      return ok(res, data);
    })
  );

  // 6. Product Price Comparison across Wholesalers (including slab + delivery + GST landed cost)
  router.get(
    '/compare-prices',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const data = await compareWholesalePrices({
        shop,
        productId: req.query.productId ? String(req.query.productId) : undefined,
        q: req.query.q ? String(req.query.q) : undefined,
        qty: req.query.qty ? Number(req.query.qty) : 10,
        sort: req.query.sort ? String(req.query.sort) : undefined,
      });
      return ok(res, data);
    })
  );

  // 7. Bulk Offers & Price Slabs
  router.get(
    '/bulk-offers',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const data = await listBulkOffersAndSlabs(shop);
      return ok(res, data);
    })
  );

  // 8. Wholesale Shopping Cart (GET / POST / PATCH / DELETE)
  router.get(
    '/cart',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const data = await getMarketplaceCartSummary(
        shop,
        req.query.fulfillmentType ? String(req.query.fulfillmentType) : 'wholesaler_delivery',
        req.query.couponCode ? String(req.query.couponCode) : undefined
      );
      return ok(res, data);
    })
  );

  router.post(
    '/cart/items',
    validate(
      z.object({
        productId: z.string().min(12),
        quantity: z.number().int().positive(),
        replaceCartIfDifferentWholesaler: z.boolean().default(false),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.order');
      const prod = await Product.findOne({ _id: req.body.productId, sellerType: 'wholesaler', isActive: true }).lean();
      if (!prod) throw new AppError(404, 'Wholesale product not found', 'PRODUCT_NOT_FOUND');
      if (req.body.quantity < (prod.moq || 1)) {
        throw new AppError(400, `Minimum order quantity (MOQ) for ${prod.name} is ${prod.moq || 1}`, 'MOQ_NOT_MET');
      }

      let cart = await Cart.findOne({ userId: shop.ownerId, mode: 'b2b' });
      if (!cart) {
        cart = await Cart.create({ userId: shop.ownerId, mode: 'b2b', items: [] });
      }

      if (cart.items.length > 0) {
        const existingProducts = await Product.find({
          _id: { $in: cart.items.map((i) => i.productId) },
          sellerType: 'wholesaler',
        })
          .select('sellerId')
          .lean();
        const existingSellerIds = new Set(existingProducts.map((p) => String(p.sellerId)));
        if (existingSellerIds.size > 0 && !existingSellerIds.has(String(prod.sellerId))) {
          if (!req.body.replaceCartIfDifferentWholesaler) {
            throw new AppError(
              409,
              'Your wholesale cart contains items from another wholesaler. Clear or replace the cart to keep purchase orders separated per wholesaler.',
              'DIFFERENT_WHOLESALER_CART_CONFLICT'
            );
          }
          cart.items = [];
        }
      }

      const idx = cart.items.findIndex((i) => String(i.productId) === String(prod._id));
      if (idx >= 0) {
        cart.items[idx].quantity = req.body.quantity;
      } else {
        cart.items.push({
          productId: prod._id,
          sellerType: 'wholesaler',
          sellerId: prod.sellerId,
          quantity: req.body.quantity,
          addedAt: new Date(),
        });
      }
      await cart.save();

      await emitB2bMarketplaceEvent({
        eventType: 'marketplace:cart_updated',
        shop,
        aggregateType: 'Cart',
        aggregateId: String(cart._id),
        payload: { productId: String(prod._id), quantity: req.body.quantity },
      });

      const summary = await getMarketplaceCartSummary(shop);
      return ok(res, summary, 'Item added to wholesale cart');
    })
  );

  router.patch(
    '/cart/items/:productId',
    validate(z.object({ quantity: z.number().int().min(0) })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.order');
      const cart = await Cart.findOne({ userId: shop.ownerId, mode: 'b2b' });
      if (!cart) throw new AppError(404, 'Wholesale cart not found', 'NOT_FOUND');

      if (req.body.quantity === 0) {
        cart.items = cart.items.filter((i) => String(i.productId) !== req.params.productId);
      } else {
        const prod = await Product.findOne({ _id: req.params.productId, sellerType: 'wholesaler' }).lean();
        if (!prod) throw new AppError(404, 'Wholesale product not found', 'PRODUCT_NOT_FOUND');
        if (req.body.quantity < (prod.moq || 1)) {
          throw new AppError(400, `Minimum order quantity (MOQ) is ${prod.moq || 1}`, 'MOQ_NOT_MET');
        }
        const item = cart.items.find((i) => String(i.productId) === req.params.productId);
        if (!item) throw new AppError(404, 'Cart item not found', 'NOT_FOUND');
        item.quantity = req.body.quantity;
      }
      await cart.save();
      await emitB2bMarketplaceEvent({
        eventType: 'marketplace:cart_updated',
        shop,
        aggregateType: 'Cart',
        aggregateId: String(cart._id),
        payload: { productId: req.params.productId, quantity: req.body.quantity },
      });
      return ok(res, await getMarketplaceCartSummary(shop), 'Cart updated');
    })
  );

  router.delete(
    '/cart',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.order');
      await Cart.updateOne({ userId: shop.ownerId, mode: 'b2b' }, { $set: { items: [] } });
      await emitB2bMarketplaceEvent({
        eventType: 'marketplace:cart_updated',
        shop,
        aggregateType: 'Cart',
        aggregateId: String(shop.ownerId),
        payload: { cleared: true },
      });
      return ok(res, await getMarketplaceCartSummary(shop), 'Wholesale cart cleared');
    })
  );

  // Saved Retailer Addresses for Checkout
  router.get(
    '/addresses',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const addresses = await Address.find({ userId: shop.ownerId }).sort({ isDefault: -1, createdAt: -1 }).lean();
      return ok(res, {
        storePrimary: {
          _id: 'store_primary',
          label: `${shop.name} (Primary Store)`,
          recipientName: shop.ownerDisplayName || shop.name,
          mobile: shop.mobile,
          line1: shop.address,
          city: shop.city,
          state: shop.state,
          pincode: shop.pincode,
        },
        savedAddresses: addresses,
      });
    })
  );

  // 9. Checkout & Purchase Order Creation (Strict single-wholesaler, MOQ, min-order, GST, SupplierCredit, zero retail stock added)
  router.post(
    '/checkout',
    validate(
      z.object({
        wholesalerId: z.string().min(12),
        items: z
          .array(z.object({ productId: z.string().min(12), quantity: z.number().int().positive() }))
          .optional(),
        paymentMode: z.enum(['upi', 'card', 'netbanking', 'gateway', 'supplier_credit']).default('upi'),
        fulfillmentType: z.enum(['wholesaler_delivery', 'third_party_transport', 'buyer_pickup']).default('wholesaler_delivery'),
        deliveryAddressId: z.string().optional(),
        notes: z.string().max(400).optional(),
        couponCode: z.string().max(40).optional(),
        idempotencyKey: z.string().max(120).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.order');
      const result = await checkoutMarketplaceOrder({
        shop,
        user: { _id: req.user!._id, fullName: req.user!.fullName, mobile: req.user!.mobile },
        wholesalerId: req.body.wholesalerId,
        items: req.body.items,
        paymentMode: req.body.paymentMode,
        fulfillmentType: req.body.fulfillmentType,
        deliveryAddressId: req.body.deliveryAddressId,
        notes: req.body.notes,
        couponCode: req.body.couponCode,
        idempotencyKey: req.body.idempotencyKey,
      });

      await recordAudit({
        actorId: req.user!._id,
        action: 'RETAILER_B2B_PO_CREATED',
        resourceType: 'Order',
        resourceId: String(result.order._id),
        details: { orderNumber: result.order.orderNumber, totalPaise: result.order.totalPaise, paymentMode: req.body.paymentMode },
        req,
      });

      return ok(
        res,
        result,
        result.idempotentReplay ? 'Purchase order already recorded' : 'Wholesale purchase order placed successfully',
        result.idempotentReplay ? 200 : 201
      );
    })
  );

  // 10 & 11 & 18. Purchase Orders, Live Tracking & Purchase History
  router.get(
    '/orders',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const orders = await listRetailerB2bOrders({
        shop,
        status: req.query.status ? String(req.query.status) : undefined,
        wholesalerId: req.query.wholesalerId ? String(req.query.wholesalerId) : undefined,
        q: req.query.q ? String(req.query.q) : undefined,
        onlyPendingGrn: req.query.onlyPendingGrn === 'true',
      });
      return ok(res, orders);
    })
  );

  router.post(
    '/orders/:orderId/cancel',
    validate(z.object({ reason: z.string().min(3).max(400) })),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.order');
      const order = await Order.findOne({ _id: req.params.orderId, orderType: 'b2b', buyerId: shop.ownerId });
      if (!order) throw new AppError(404, 'B2B Purchase Order not found', 'NOT_FOUND');
      if (!['pending', 'pending_acceptance', 'accepted'].includes(order.status)) {
        throw new AppError(400, `Cannot cancel purchase order in ${order.status} stage`, 'CANNOT_CANCEL_ORDER');
      }

      const prevStatus = order.status;
      order.status = 'cancelled';
      order.cancellationReason = req.body.reason;
      order.statusHistory.push({
        previousStatus: prevStatus,
        status: 'cancelled',
        timestamp: new Date(),
        updatedBy: req.user!._id,
        actorName: req.user!.fullName,
        actorRole: 'retailer',
        note: `Retailer cancelled PO: ${req.body.reason}`,
      });
      await order.save();

      if (order.paymentMode === 'supplier_credit') {
        const relRes = await releaseSupplierCreditReservationAtomic({
          orderId: order._id,
          orderNumber: order.orderNumber,
          reason: req.body.reason,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        });
        if (!relRes.releasedPaise) {
          const acct = await SupplierCreditAccount.findOne({ wholesalerId: order.sellerId, buyerId: shop.ownerId });
          if (acct && acct.outstandingPaise > 0) {
            await creditSupplierCreditAtomic({
              accountId: acct._id,
              amountPaise: Math.min(order.totalPaise, acct.outstandingPaise),
              type: 'reversal',
              orderId: order._id,
              idempotencyKey: `PO_CANCEL_${order.orderNumber}`,
              notes: `Cancelled PO ${order.orderNumber}: ${req.body.reason}`,
              actorId: req.user!._id,
              actorName: req.user!.fullName,
            });
          }
        }
      }

      const ws = await Wholesaler.findById(order.sellerId).select('ownerId').lean();
      await emitB2bMarketplaceEvent({
        eventType: 'b2b:order_status_updated',
        shop,
        wholesalerOwnerId: ws?.ownerId,
        aggregateType: 'Order',
        aggregateId: String(order._id),
        payload: { orderNumber: order.orderNumber, status: 'cancelled' },
      });

      return ok(res, order, 'Purchase order cancelled');
    })
  );

  // 12 & 13. Goods Receipt / GRN & Partial Goods Receipt (ONLY point where Retailer stock increases)
  router.get(
    '/grn',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const receipts = await RetailerB2BPurchaseReceipt.find({ shopId: shop._id })
        .populate('wholesalerId', 'companyName city')
        .sort({ receivedAt: -1 })
        .lean();
      return ok(res, receipts);
    })
  );

  router.post(
    '/orders/:orderId/grn',
    validate(
      z.object({
        createMissingShopProducts: z.boolean().default(true),
        notes: z.string().max(400).optional(),
        warehouseId: z.string().optional(),
        idempotencyKey: z.string().max(120).optional(),
        items: z
          .array(
            z.object({
              wholesalerProductId: z.string().min(12),
              receivedQty: z.number().int().min(0).optional(),
              acceptedQty: z.number().int().min(0).optional(),
              damagedQty: z.number().int().min(0).default(0),
              missingQty: z.number().int().min(0).default(0),
              rejectedQty: z.number().int().min(0).default(0),
              batchNo: z.string().optional(),
              expiryDate: z.string().optional(),
            })
          )
          .min(1),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop, roleCode } = await resolveRetailerShopAccess(req.user!._id, 'b2b.grn.manage');
      const result = await recordRetailerGrnWithEvents({
        shop,
        orderId: String(req.params.orderId),
        createMissingShopProducts: req.body.createMissingShopProducts,
        notes: req.body.notes,
        warehouseId: req.body.warehouseId,
        idempotencyKey: req.body.idempotencyKey,
        items: req.body.items,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        roleCode,
      });

      return ok(
        res,
        result,
        result.idempotentReplay
          ? `GRN already recorded (${result.grn.grnNumber})`
          : `GRN ${result.grn.grnNumber} verified & ${result.grn.totalAcceptedQty} accepted unit(s) added to inventory`,
        result.idempotentReplay ? 200 : 201
      );
    })
  );

  // 14. Purchase Returns
  router.get(
    '/returns',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const rows = await B2BReturn.find({ buyerId: shop.ownerId })
        .populate('wholesalerId', 'companyName city mobile')
        .sort({ createdAt: -1 })
        .lean();
      return ok(res, rows);
    })
  );

  router.post(
    '/returns',
    validate(
      z.object({
        orderId: z.string().min(12),
        type: z.enum(['short_qty', 'damaged', 'replacement', 'return']).default('damaged'),
        notes: z.string().min(5).max(500),
        items: z
          .array(z.object({ productId: z.string().min(12), returnQty: z.number().int().positive(), reason: z.string().optional() }))
          .optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.grn.manage');
      const ret = await createRetailerB2bReturn({
        shop,
        user: { _id: req.user!._id, fullName: req.user!.fullName },
        orderId: req.body.orderId,
        type: req.body.type,
        notes: req.body.notes,
        items: req.body.items,
      });
      return ok(res, ret, `Purchase return ${ret.returnNumber} submitted`, 201);
    })
  );

  // 15 & 16. Purchase Invoices & Payment Management
  router.get(
    '/purchase-invoices',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const invoices = await WholesaleInvoice.find({ buyerId: shop.ownerId })
        .populate('wholesalerId', 'companyName gstin city mobile')
        .sort({ createdAt: -1 })
        .lean();
      return ok(res, invoices);
    })
  );

  router.post(
    '/purchase-invoices/:invoiceId/pay',
    validate(
      z.object({
        amountPaise: z.number().int().positive().optional(),
        method: z.enum(['upi', 'card', 'netbanking', 'bank_transfer', 'cash']).default('upi'),
        transactionRef: z.string().max(120).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.order');
      const result = await payWholesaleInvoice({
        shop,
        user: { _id: req.user!._id, fullName: req.user!.fullName },
        invoiceId: String(req.params.invoiceId),
        amountPaise: req.body.amountPaise,
        method: req.body.method,
        transactionRef: req.body.transactionRef,
      });
      return ok(res, result, `Payment recorded for invoice ${result.invoice.invoiceNumber}`);
    })
  );

  // 17. Wholesaler Credit / Udhaar (Strictly isolated SupplierCreditAccount — NEVER Customer Khata)
  router.get(
    '/credit',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const [accounts, transactions, requests, repayments] = await Promise.all([
        SupplierCreditAccount.find({ buyerId: shop.ownerId })
          .populate('wholesalerId', 'companyName city mobile supplierCreditEnabled')
          .lean(),
        SupplierCreditTransaction.find({ buyerId: shop.ownerId }).sort({ createdAt: -1 }).limit(150).lean(),
        CreditRequest.find({ buyerId: shop.ownerId, creditSystem: 'retailer_wholesaler' }).sort({ createdAt: -1 }).lean(),
        SupplierCreditRepayment.find({ buyerId: shop.ownerId }).sort({ createdAt: -1 }).limit(100).lean(),
      ]);
      return ok(res, { accounts, transactions, requests, repayments });
    })
  );

  router.post(
    '/credit/apply',
    validate(
      z.object({
        wholesalerId: z.string().min(12),
        requestedLimitPaise: z.number().int().positive(),
        durationDays: z.number().int().min(1).max(365).default(30),
        reason: z.string().min(3).max(500).default('Retailer B2B supplier credit application'),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      if (!Types.ObjectId.isValid(req.body.wholesalerId)) throw new AppError(400, 'Invalid wholesaler ID', 'INVALID_ID');
      const ws = await Wholesaler.findById(req.body.wholesalerId).lean();
      if (!ws || ws.approvalStatus !== 'approved') throw new AppError(404, 'Wholesaler not found', 'NOT_FOUND');
      if (!ws.supplierCreditEnabled) throw new AppError(400, `${ws.companyName} has supplier credit disabled`, 'SUPPLIER_CREDIT_DISABLED');

      let acct = await SupplierCreditAccount.findOne({ wholesalerId: ws._id, buyerId: shop.ownerId });
      if (!acct) {
        acct = await SupplierCreditAccount.create({
          wholesalerId: ws._id,
          buyerId: shop.ownerId,
          creditLimitPaise: req.body.requestedLimitPaise,
          durationDays: req.body.durationDays,
          creditPeriodDays: req.body.durationDays,
          status: 'pending',
        });
      }
      const cr = await CreditRequest.create({
        requestNumber: generateRef('CREQ'),
        creditSystem: 'retailer_wholesaler',
        requestType: 'new_facility',
        accountId: acct._id,
        wholesalerId: ws._id,
        buyerId: shop.ownerId,
        retailerName: shop.name,
        counterpartyName: ws.companyName,
        currentLimitPaise: acct.creditLimitPaise || 0,
        requestedLimitPaise: req.body.requestedLimitPaise,
        requestedTenureDays: req.body.durationDays,
        requestedPeriodDays: req.body.durationDays,
        businessReason: req.body.reason,
        status: 'submitted',
        wholesalerApprovalRequired: true,
        wholesalerDecisionStatus: 'pending',
        requestedBy: req.user!._id,
      });

      await emitB2bMarketplaceEvent({
        eventType: 'b2b:credit_updated',
        shop,
        wholesalerOwnerId: ws.ownerId,
        aggregateType: 'CreditRequest',
        aggregateId: String(cr._id),
        payload: { requestNumber: cr.requestNumber, requestedLimitPaise: req.body.requestedLimitPaise },
      });

      return ok(res, { request: cr, account: acct }, 'Wholesaler credit application submitted', 201);
    })
  );

  router.post(
    '/credit/:accountId/repay',
    validate(
      z.object({
        amountPaise: z.number().int().positive(),
        paymentMode: z.enum(['upi', 'bank_transfer', 'cash', 'card', 'cheque']).default('upi'),
        transactionRef: z.string().max(120).optional(),
        notes: z.string().max(300).optional(),
        idempotencyKey: z.string().max(120).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'wholesale.credit.manage');
      const acct = await SupplierCreditAccount.findOne({ _id: String(req.params.accountId), buyerId: shop.ownerId });
      if (!acct) throw new AppError(404, 'Wholesaler credit account not found', 'NOT_FOUND');

      const result = await creditSupplierCreditAtomic({
        accountId: acct._id,
        amountPaise: req.body.amountPaise,
        type: req.body.amountPaise >= acct.outstandingPaise ? 'full_repayment' : 'partial_repayment',
        idempotencyKey: req.body.idempotencyKey,
        notes: req.body.notes || `Retailer B2B repayment via ${req.body.paymentMode}`,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
      });

      const ws = await Wholesaler.findById(acct.wholesalerId).select('ownerId').lean();
      await emitB2bMarketplaceEvent({
        eventType: 'b2b:credit_updated',
        shop,
        wholesalerOwnerId: ws?.ownerId,
        aggregateType: 'SupplierCreditAccount',
        aggregateId: String(acct._id),
        payload: { outstandingPaise: result.account?.outstandingPaise },
      });

      return ok(res, result, 'Wholesaler credit repayment recorded');
    })
  );

  // 19. Wholesale Reports & Analytics (JSON or CSV export)
  router.get(
    '/reports',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const data = await buildB2bReportsAndPayments({
        shop,
        preset: req.query.preset ? String(req.query.preset) : undefined,
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      });

      if (req.query.export === 'csv') {
        const headers = ['PO Number', 'Date', 'Status', 'Payment Mode', 'Payment Status', 'Subtotal INR', 'Discount INR', 'GST INR', 'Delivery INR', 'Total INR'];
        const rows = data.purchaseHistory.map((o: {
          orderNumber: string;
          createdAt?: Date;
          status: string;
          paymentMode: string;
          paymentStatus: string;
          subtotalPaise?: number;
          discountPaise?: number;
          taxPaise?: number;
          deliveryFeePaise?: number;
          totalPaise?: number;
        }) => [
          csvCell(o.orderNumber),
          csvCell(o.createdAt ? new Date(o.createdAt).toISOString() : ''),
          csvCell(o.status),
          csvCell(o.paymentMode),
          csvCell(o.paymentStatus),
          csvCell(((o.subtotalPaise || 0) / 100).toFixed(2)),
          csvCell(((o.discountPaise || 0) / 100).toFixed(2)),
          csvCell(((o.taxPaise || 0) / 100).toFixed(2)),
          csvCell(((o.deliveryFeePaise || 0) / 100).toFixed(2)),
          csvCell(((o.totalPaise || 0) / 100).toFixed(2)),
        ]);
        const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="b2b-marketplace-report.csv"`);
        return res.status(200).send(csv);
      }

      return ok(res, data);
    })
  );

  // 20. Marketplace Settings
  router.get(
    '/settings',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.view');
      const settings = await getOrCreateMarketplaceSettings(shop._id);
      return ok(res, settings);
    })
  );

  router.put(
    '/settings',
    validate(
      z.object({
        defaultDeliveryAddressId: z.string().nullable().optional(),
        preferredFulfillmentType: z.enum(['wholesaler_delivery', 'third_party_transport', 'buyer_pickup']).optional(),
        preferredPaymentMethod: z.enum(['upi', 'card', 'netbanking', 'gateway', 'supplier_credit']).optional(),
        autoCreateMissingProducts: z.boolean().optional(),
        allowPartialGrn: z.boolean().optional(),
        requireDamageNotesOnGrn: z.boolean().optional(),
        lowStockAutoReorderAlert: z.boolean().optional(),
        showGstInclusivePrices: z.boolean().optional(),
        notifyOrderUpdates: z.boolean().optional(),
        notifyPriceSlabs: z.boolean().optional(),
        notifyCreditDue: z.boolean().optional(),
        maxDistanceKm: z.number().int().min(1).max(500).optional(),
        defaultSort: z.enum(['recommended', 'nearest', 'rating', 'lowest_min_order', 'fastest_dispatch']).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'b2b.marketplace.order');
      const settings = await getOrCreateMarketplaceSettings(shop._id);
      const updatable = [
        'preferredFulfillmentType',
        'preferredPaymentMethod',
        'autoCreateMissingProducts',
        'allowPartialGrn',
        'requireDamageNotesOnGrn',
        'lowStockAutoReorderAlert',
        'showGstInclusivePrices',
        'notifyOrderUpdates',
        'notifyPriceSlabs',
        'notifyCreditDue',
        'maxDistanceKm',
        'defaultSort',
      ] as const;
      for (const k of updatable) {
        if (req.body[k] !== undefined) {
          (settings as unknown as Record<string, unknown>)[k] = req.body[k];
        }
      }
      if (req.body.defaultDeliveryAddressId !== undefined) {
        settings.defaultDeliveryAddressId =
          req.body.defaultDeliveryAddressId && Types.ObjectId.isValid(req.body.defaultDeliveryAddressId)
            ? new Types.ObjectId(req.body.defaultDeliveryAddressId)
            : undefined;
      }
      settings.updatedBy = req.user!._id;
      await settings.save();
      return ok(res, settings, 'Marketplace settings saved');
    })
  );

  return router;
}
