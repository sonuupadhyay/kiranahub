import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, recordAudit, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { BusinessProfile, DeliveryPartner, Shop } from '../../models/Business.js';
import { ContractPrice, Inventory, Product, StockMovement } from '../../models/Catalog.js';
import { CommissionTransaction } from '../../models/CommissionManagement.js';
import { SupportDispute } from '../../models/SupportDisputeManagement.js';
import { PromotionCampaign } from '../../models/EnterpriseGovernance.js';
import {
  B2BCategoryOffer,
  B2BFlashSale,
  B2BFlashSaleProduct,
  B2BProductPromotion,
  B2BPromotionalBanner,
  B2BPromotionUsage,
  BulkDiscountRule,
  RetailerSpecificOffer,
  WholesaleCoupon,
} from '../../models/B2BPromotions.js';
import { syncB2BPromotionLifecycles } from '../../services/b2bPromotionEngine.js';
import {
  FinancialLedgerEntry,
  Payment,
  Refund,
  Settlement,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../../models/Finance.js';
import { B2BDispute, B2BReturn, Delivery, Order, PurchaseOrder } from '../../models/Orders.js';
import { AuditLog } from '../../models/Platform.js';
import { Session, User, UserRole } from '../../models/User.js';
import {
  RetailerRelationship,
  WHOLESALER_STAFF_PERMISSIONS,
  WholesaleInvoice,
  WholesalerStaffMember,
} from '../../models/WholesalerErp.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { recordRetailerActivity } from '../../services/retailerCrmService.js';
import { commitReservedStockAtomic, releaseInventoryAtomic } from '../orders/b2c.routes.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { buildCsvBuffer, buildPdfBuffer, buildXlsxBuffer } from '../../utils/reportExporters.js';
import { csvCell, resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';

const router = Router();

// ─── 1. RETAILER CRM & ACCESS CONTROL ──────────────────────────────────────────

router.get(
  '/erp/retailers',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const statusFilter = req.query.status ? String(req.query.status).trim() : '';
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';

    // Auto-sync any buyer who has placed orders or applied for supplier credit if no RetailerRelationship row exists yet
    const [existingRels, orders, creditAccts, contracts] = await Promise.all([
      RetailerRelationship.find({ wholesalerId: w._id }).lean(),
      Order.find({ sellerType: 'wholesaler', sellerId: w._id }).lean(),
      SupplierCreditAccount.find({ wholesalerId: w._id }).lean(),
      ContractPrice.find({ wholesalerId: w._id, isActive: true }).lean(),
    ]);

    const relByBuyer = new Map(existingRels.map((r) => [String(r.buyerId), r]));
    const discoveredBuyerIds = new Set<string>([
      ...orders.map((o) => String(o.buyerId)),
      ...creditAccts.map((a) => String(a.buyerId)),
    ]);

    const missingBuyerIds = Array.from(discoveredBuyerIds).filter((bid) => !relByBuyer.has(bid));
    if (missingBuyerIds.length > 0) {
      const [users, profiles, shops] = await Promise.all([
        User.find({ _id: { $in: missingBuyerIds } }).select('fullName mobile email').lean(),
        BusinessProfile.find({ userId: { $in: missingBuyerIds } }).lean(),
        Shop.find({ ownerId: { $in: missingBuyerIds } }).lean(),
      ]);
      const profMap = new Map(profiles.map((p) => [String(p.userId), p]));
      const shopMap = new Map(shops.map((s) => [String(s.ownerId), s]));

      for (const u of users) {
        const bp = profMap.get(String(u._id));
        const sh = shopMap.get(String(u._id));
        try {
          await RetailerRelationship.create({
            wholesalerId: w._id,
            buyerId: u._id,
            shopId: sh?._id,
            businessProfileId: bp?._id,
            businessName: bp?.businessName || sh?.name || `${u.fullName} Enterprise`,
            ownerName: bp?.ownerName || u.fullName,
            mobile: u.mobile,
            email: bp?.businessEmail || u.email,
            address: bp?.businessAddress || sh?.address || '',
            pincode: bp?.pincode || sh?.pincode || '',
            gstin: bp?.gstin || '',
            status: 'active',
          });
          const leanDoc = await RetailerRelationship.findOne({ wholesalerId: w._id, buyerId: u._id }).lean();
          if (leanDoc) relByBuyer.set(String(u._id), leanDoc);
        } catch {
          // Ignore race duplicate
        }
      }
    }

    const creditByBuyer = new Map(creditAccts.map((c) => [String(c.buyerId), c]));
    let rows = Array.from(relByBuyer.values()).map((r) => {
      const bid = String(r.buyerId);
      const bOrders = orders.filter((o) => String(o.buyerId) === bid);
      const validOrders = bOrders.filter((o) => !['cancelled', 'rejected'].includes(o.status));
      const credit = creditByBuyer.get(bid);
      const contractCount = contracts.filter((c) => String(c.buyerId) === bid).length;
      return {
        ...r,
        totalOrders: bOrders.length,
        totalPurchasePaise: validOrders.reduce((s, o) => s + (o.totalPaise || 0), 0),
        lastOrderAt: bOrders[0] ? (bOrders[0] as { createdAt?: Date }).createdAt : undefined,
        creditLimitPaise: credit?.creditLimitPaise || 0,
        outstandingPaise: credit?.outstandingPaise || 0,
        creditStatus: credit?.status || 'none',
        creditAccountId: credit?._id ? String(credit._id) : null,
        contractCount,
      };
    });

    if (statusFilter && statusFilter !== 'all') {
      rows = rows.filter((r) => r.status === statusFilter);
    }
    if (search) {
      rows = rows.filter(
        (r) =>
          r.businessName.toLowerCase().includes(search) ||
          r.ownerName.toLowerCase().includes(search) ||
          r.mobile.includes(search) ||
          (r.pincode || '').includes(search)
      );
    }

    rows.sort((a, b) => b.totalPurchasePaise - a.totalPurchasePaise);
    return ok(res, rows);
  })
);

router.get(
  '/erp/retailers/:id',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const rel = await RetailerRelationship.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id }).lean();
    if (!rel) throw new AppError(404, 'Retailer record not found', 'NOT_FOUND');

    const [orders, creditAccount, ledger, contracts] = await Promise.all([
      Order.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id, buyerId: rel.buyerId })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      SupplierCreditAccount.findOne({ wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId }).lean(),
      SupplierCreditTransaction.find({ wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      ContractPrice.find({ wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId, isActive: true })
        .populate('productId', 'name sku wholesalePricePaise')
        .lean(),
    ]);

    const orderIds = orders.map((o) => o._id);
    const payments = await Payment.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean();

    return ok(res, {
      retailer: rel,
      orders,
      payments,
      creditAccount,
      ledger,
      contracts,
      summary: {
        totalOrders: orders.length,
        totalPurchasePaise: orders
          .filter((o) => !['cancelled', 'rejected'].includes(o.status))
          .reduce((s, o) => s + (o.totalPaise || 0), 0),
        outstandingPaise: creditAccount?.outstandingPaise || 0,
        creditLimitPaise: creditAccount?.creditLimitPaise || 0,
      },
    });
  })
);

router.patch(
  '/erp/retailers/:id/status',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      status: z.enum(['pending', 'approved', 'rejected', 'active', 'inactive', 'blocked']),
      priceListName: z.string().optional(),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'approve');
    const rel = await RetailerRelationship.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!rel) throw new AppError(404, 'Retailer record not found', 'NOT_FOUND');

    rel.status = req.body.status;
    if (req.body.priceListName) rel.priceListName = req.body.priceListName;
    if (req.body.notes !== undefined) rel.notes = req.body.notes;
    if (req.body.status === 'approved' || req.body.status === 'active') {
      rel.approvedBy = actor.actorId;
      rel.approvedAt = new Date();
    }
    await rel.save();

    await notificationService.dispatch({
      userId: String(rel.buyerId),
      event: 'RETAILER_ACCESS_UPDATED',
      title: `Wholesale Buyer Status: ${req.body.status.toUpperCase()}`,
      message: `${actor.wholesaler.companyName} updated your wholesale trade relationship to ${req.body.status}.`,
      metadata: { wholesalerId: String(actor.wholesaler._id), status: req.body.status },
    });

    await publishDomainEvent({
      eventType: 'SELLER_APPROVED',
      aggregateType: 'RetailerRelationship',
      aggregateId: String(rel._id),
      targetUserIds: [String(rel.buyerId)],
      targetRoles: ['wholesaler', 'business_buyer'],
      payload: { wholesalerId: String(actor.wholesaler._id), status: rel.status },
    });

    return ok(res, rel, `Retailer status updated to ${req.body.status}`);
  })
);

router.post(
  '/erp/retailers/:id/credit',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      creditLimitPaise: z.number().int().min(0),
      durationDays: z.number().int().min(1).max(180).default(30),
      status: z.enum(['active', 'blocked']).default('active'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const rel = await RetailerRelationship.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id }).lean();
    if (!rel) throw new AppError(404, 'Retailer record not found', 'NOT_FOUND');

    const acct = await SupplierCreditAccount.findOneAndUpdate(
      { wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId },
      {
        wholesalerId: actor.wholesaler._id,
        buyerId: rel.buyerId,
        creditLimitPaise: req.body.creditLimitPaise,
        durationDays: req.body.durationDays,
        status: req.body.status,
        approvedBy: actor.actorId,
        approvedAt: new Date(),
      },
      { upsert: true, new: true }
    );

    return ok(res, acct, 'Retailer credit limit saved');
  })
);

router.post(
  '/erp/retailers/:id/price-list',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      priceListName: z.string().optional(),
      items: z
        .array(
          z.object({
            productId: z.string(),
            contractPricePaise: z.number().int().positive(),
            validUntil: z.string().optional(),
          })
        )
        .min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const rel = await RetailerRelationship.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!rel) throw new AppError(404, 'Retailer record not found', 'NOT_FOUND');

    if (req.body.priceListName) {
      rel.priceListName = req.body.priceListName;
      await rel.save();
    }

    const saved = [];
    for (const item of req.body.items as Array<{ productId: string; contractPricePaise: number; validUntil?: string }>) {
      const prod = await Product.findOne({ _id: item.productId, sellerId: actor.wholesaler._id });
      if (!prod) continue;
      const cp = await ContractPrice.findOneAndUpdate(
        { wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId, productId: prod._id },
        {
          wholesalerId: actor.wholesaler._id,
          buyerId: rel.buyerId,
          productId: prod._id,
          contractPricePaise: item.contractPricePaise,
          validUntil: item.validUntil ? new Date(item.validUntil) : undefined,
          isActive: true,
        },
        { upsert: true, new: true }
      );
      saved.push(cp);
    }

    return ok(res, saved, `Assigned ${saved.length} retailer-specific contract prices`);
  })
);

router.get(
  '/erp/retailers/:id/statement',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    const rel = await RetailerRelationship.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id }).lean();
    if (!rel) throw new AppError(404, 'Retailer record not found', 'NOT_FOUND');

    const [orders, txns] = await Promise.all([
      Order.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id, buyerId: rel.buyerId })
        .sort({ createdAt: -1 })
        .lean(),
      SupplierCreditTransaction.find({ wholesalerId: actor.wholesaler._id, buyerId: rel.buyerId })
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const lines = [
      ['Date', 'Entry Type', 'Reference', 'Debit / Order (INR)', 'Credit / Repayment (INR)', 'Balance / Status']
        .map(csvCell)
        .join(','),
      ...orders.map((o) =>
        [
          new Date((o as { createdAt?: Date }).createdAt || Date.now()).toISOString().slice(0, 10),
          'ORDER',
          o.orderNumber,
          (o.totalPaise / 100).toFixed(2),
          '0.00',
          o.status,
        ]
          .map(csvCell)
          .join(',')
      ),
      ...txns.map((t) =>
        [
          new Date((t as { createdAt?: Date }).createdAt || Date.now()).toISOString().slice(0, 10),
          `CREDIT_${t.type.toUpperCase()}`,
          t.transactionRef,
          t.type === 'credit_sale' ? (t.amountPaise / 100).toFixed(2) : '0.00',
          t.type === 'repayment' ? (t.amountPaise / 100).toFixed(2) : '0.00',
          (t.balanceAfterPaise / 100).toFixed(2),
        ]
          .map(csvCell)
          .join(',')
      ),
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="retailer-statement-${rel.mobile}.csv"`);
    return res.status(200).send(lines.join('\r\n'));
  })
);

// ─── 2. B2B ORDERS WORKFLOW, MODIFICATION PROPOSAL & DELIVERY LOGISTICS ─────────

router.get(
  '/erp/orders',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const statusParam = req.query.status ? String(req.query.status).trim() : '';
    const search = req.query.search ? String(req.query.search).trim() : '';

    const filter: Record<string, unknown> = { sellerType: 'wholesaler', sellerId: w._id };
    if (statusParam && statusParam !== 'all' && statusParam !== 'returns') {
      if (statusParam === 'dispatched') filter.status = { $in: ['dispatched', 'out_for_delivery'] };
      else if (statusParam === 'partially_delivered') filter['goodsReceipt.claimStatus'] = { $in: ['reported', 'replacement_approved'] };
      else filter.status = statusParam;
    }
    if (search) {
      filter.$or = [{ orderNumber: { $regex: search, $options: 'i' } }];
    }

    const orders = await Order.find(filter)
      .populate('buyerId', 'fullName mobile email')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    const orderIds = orders.map((o) => o._id);
    const [deliveries, invoices] = await Promise.all([
      Delivery.find({ orderId: { $in: orderIds } }).populate('deliveryPartnerId', 'vehicleType vehicleNumber').lean(),
      WholesaleInvoice.find({ orderId: { $in: orderIds } }).select('orderId invoiceNumber documentType status').lean(),
    ]);

    const delMap = new Map(deliveries.map((d) => [String(d.orderId), d]));
    const invMap = new Map<string, typeof invoices>();
    for (const inv of invoices) {
      const oid = String(inv.orderId);
      const list = invMap.get(oid) || [];
      list.push(inv);
      invMap.set(oid, list);
    }

    return ok(
      res,
      orders.map((o) => ({
        ...o,
        delivery: delMap.get(String(o._id)) || null,
        invoices: invMap.get(String(o._id)) || [],
      }))
    );
  })
);

router.post(
  '/erp/orders/:id/propose-modification',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      reason: z.string().min(3),
      proposedItems: z
        .array(
          z.object({
            productId: z.string(),
            quantity: z.number().int().min(1),
            unitPricePaise: z.number().int().positive(),
          })
        )
        .min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_orders');
    const order = await Order.findOne({ _id: req.params.id, sellerId: actor.wholesaler._id, orderType: 'b2b' });
    if (!order) throw new AppError(404, 'B2B order not found', 'NOT_FOUND');

    // Never silently mutate buyer-approved prices/quantities: propose & require explicit buyer approval
    order.pendingModification = {
      proposedItems: req.body.proposedItems.map((i: { productId: string; quantity: number; unitPricePaise: number }) => ({
        productId: new Types.ObjectId(i.productId),
        quantity: i.quantity,
        unitPricePaise: i.unitPricePaise,
      })),
      reason: req.body.reason,
      proposedBy: actor.actorId,
      proposedAt: new Date(),
      buyerApproved: undefined,
    };
    order.statusHistory.push({
      status: order.status,
      timestamp: new Date(),
      updatedBy: actor.actorId,
      note: `Proposed order modification: ${req.body.reason}`,
    });
    await order.save();

    await notificationService.dispatch({
      userId: String(order.buyerId),
      event: 'B2B_ORDER_MODIFICATION_PROPOSED',
      title: `Approval Needed: ${order.orderNumber}`,
      message: `${actor.wholesaler.companyName} proposed a quantity/price adjustment (${req.body.reason}). Please review in your dashboard.`,
      metadata: { orderId: String(order._id), orderNumber: order.orderNumber },
    });

    return ok(res, order, 'Modification proposal sent to buyer for approval');
  })
);

router.get(
  '/erp/delivery-partners',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    await resolveApprovedWholesalerActor(req, 'view');
    const partners = await DeliveryPartner.find({ verificationStatus: 'approved' })
      .populate('userId', 'fullName mobile')
      .lean();
    return ok(res, partners);
  })
);

router.post(
  '/erp/orders/:id/assign-delivery',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      deliveryPartnerId: z.string().optional(),
      fulfillmentType: z.enum(['wholesaler_delivery', 'third_party_transport', 'buyer_pickup', 'platform_delivery']).optional(),
      transportName: z.string().optional(),
      trackingCode: z.string().optional(),
      deliveryChargePaise: z.number().int().min(0).optional(),
      proofUrl: z.string().optional(),
      dispatchNow: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_orders');
    const w = actor.wholesaler;
    const order = await Order.findOne({ _id: req.params.id, sellerId: w._id, orderType: 'b2b' });
    if (!order) throw new AppError(404, 'B2B order not found', 'NOT_FOUND');

    let dp = null;
    if (req.body.deliveryPartnerId && Types.ObjectId.isValid(req.body.deliveryPartnerId)) {
      dp = await DeliveryPartner.findById(req.body.deliveryPartnerId).populate('userId', 'fullName mobile');
      if (!dp) throw new AppError(404, 'Delivery partner not found', 'NOT_FOUND');
    }

    if (req.body.fulfillmentType) order.fulfillmentType = req.body.fulfillmentType;
    if (req.body.dispatchNow) {
      order.status = 'dispatched';
      order.statusHistory.push({
        status: 'dispatched',
        timestamp: new Date(),
        updatedBy: actor.actorId,
        note: dp
          ? `Assigned delivery partner (${(dp.userId as unknown as { fullName?: string })?.fullName || dp.vehicleNumber})`
          : `Dispatched via ${req.body.transportName || order.fulfillmentType}`,
      });
    }
    await order.save();

    const noteParts = [
      req.body.transportName ? `Transport: ${req.body.transportName}` : '',
      req.body.trackingCode ? `Tracking: ${req.body.trackingCode}` : '',
    ].filter(Boolean);

    const delivery = await Delivery.findOneAndUpdate(
      { orderId: order._id },
      {
        orderId: order._id,
        orderType: 'b2b',
        sellerId: w._id,
        buyerId: order.buyerId,
        ...(dp ? { deliveryPartnerId: dp._id } : {}),
        status: req.body.dispatchNow ? (dp ? 'assigned' : 'in_transit') : 'assigned',
        pickupAddress: `${w.companyName}, ${w.warehouseAddress || w.address}`,
        dropAddress: `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.city || ''} - ${order.deliveryAddress?.pincode || ''}`,
        pincode: order.deliveryAddress?.pincode || w.pincode,
        ...(typeof req.body.deliveryChargePaise === 'number' ? { deliveryChargePaise: req.body.deliveryChargePaise } : {}),
        ...(req.body.proofUrl ? { proofUrl: req.body.proofUrl } : {}),
        $push: {
          timeline: {
            status: req.body.dispatchNow ? 'in_transit' : 'assigned',
            timestamp: new Date(),
            note: noteParts.join(' | ') || 'Assigned for dispatch',
          },
        },
      },
      { upsert: true, new: true }
    );

    if (dp) {
      await notificationService.dispatch({
        userId: String((dp.userId as unknown as { _id?: unknown })?._id || dp.userId),
        event: 'DELIVERY_ASSIGNED',
        title: `New B2B Pickup Assigned: ${order.orderNumber}`,
        message: `Pickup from ${w.companyName} (${w.pincode}) to ${order.deliveryAddress?.pincode || ''}`,
        metadata: { orderId: String(order._id), deliveryRef: delivery.deliveryRef },
      });
    }

    await notificationService.dispatch({
      userId: String(order.buyerId),
      event: 'ORDER_DISPATCHED',
      title: `Order ${order.orderNumber} ${req.body.dispatchNow ? 'Dispatched' : 'Logistics Assigned'}`,
      message: noteParts.join(' · ') || 'Your wholesale shipment is ready for delivery.',
      metadata: { orderId: String(order._id), deliveryRef: delivery.deliveryRef },
    });

    await publishDomainEvent({
      eventType: 'ORDER_DISPATCHED',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      targetUserIds: [String(order.buyerId), ...(dp ? [String((dp.userId as unknown as { _id?: unknown })?._id || dp.userId)] : [])],
      targetRoles: ['wholesaler', 'delivery_partner', 'business_buyer', 'super_admin'],
      payload: { orderNumber: order.orderNumber, status: order.status, deliveryRef: delivery.deliveryRef },
    });

    return ok(res, { order, delivery }, 'Logistics assignment synchronized across portals');
  })
);

// ─── 3. RETAILER CREDIT / UDHAAR DASHBOARD, SETTINGS & REPAYMENTS ──────────────

router.get(
  '/erp/credit/overview',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const now = new Date();

    const [accounts, transactions] = await Promise.all([
      SupplierCreditAccount.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile email').lean(),
      SupplierCreditTransaction.find({ wholesalerId: w._id })
        .populate('buyerId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .limit(120)
        .lean(),
    ]);

    const active = accounts.filter((a) => a.status === 'active');
    const totalIssuedPaise = active.reduce((s, a) => s + (a.creditLimitPaise || 0), 0);
    const totalOutstandingPaise = accounts.reduce((s, a) => s + (a.outstandingPaise || 0), 0);
    const availableCapacityPaise = Math.max(0, totalIssuedPaise - totalOutstandingPaise);
    const amountCollectedPaise = transactions
      .filter((t) => t.type === 'repayment')
      .reduce((s, t) => s + (t.amountPaise || 0), 0);
    const overdueAmountPaise = accounts
      .filter((a) => a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate) < now)
      .reduce((s, a) => s + (a.outstandingPaise || 0), 0);
    const upcomingRepaymentsPaise = Math.max(0, totalOutstandingPaise - overdueAmountPaise);

    return ok(res, {
      kpis: {
        totalIssuedPaise,
        totalOutstandingPaise,
        availableCapacityPaise,
        amountCollectedPaise,
        overdueAmountPaise,
        upcomingRepaymentsPaise,
      },
      settings: w.creditSettings || {
        defaultTenureDays: 30,
        maxOutstandingPaise: 50000000,
        requireApproval: true,
        terms: 'Standard B2B net credit settlement terms',
      },
      supplierCreditEnabled: w.supplierCreditEnabled,
      accounts,
      transactions,
    });
  })
);

router.patch(
  '/erp/credit/settings',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      supplierCreditEnabled: z.boolean().optional(),
      defaultTenureDays: z.number().int().min(1).max(180).optional(),
      maxOutstandingPaise: z.number().int().min(0).optional(),
      requireApproval: z.boolean().optional(),
      terms: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    if (typeof req.body.supplierCreditEnabled === 'boolean') {
      w.supplierCreditEnabled = req.body.supplierCreditEnabled;
    }
    w.creditSettings = {
      defaultTenureDays: req.body.defaultTenureDays ?? w.creditSettings?.defaultTenureDays ?? 30,
      maxOutstandingPaise: req.body.maxOutstandingPaise ?? w.creditSettings?.maxOutstandingPaise ?? 50000000,
      requireApproval: req.body.requireApproval ?? w.creditSettings?.requireApproval ?? true,
      terms: req.body.terms ?? w.creditSettings?.terms ?? 'Standard B2B credit terms',
    };
    await w.save();
    return ok(res, { supplierCreditEnabled: w.supplierCreditEnabled, creditSettings: w.creditSettings }, 'Credit settings saved');
  })
);

router.post(
  '/erp/credit/:accountId/repayment',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      amountPaise: z.number().int().positive(),
      paymentMethod: z.string().default('upi'),
      paymentReference: z.string().optional(),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.accountId, wholesalerId: actor.wholesaler._id });
    if (!acct) throw new AppError(404, 'Supplier credit account not found', 'NOT_FOUND');
    if (req.body.amountPaise > acct.outstandingPaise) {
      throw new AppError(400, 'Repayment exceeds outstanding credit balance', 'OVERPAYMENT');
    }

    const before = acct.outstandingPaise;
    acct.outstandingPaise -= req.body.amountPaise;
    await acct.save();

    const txnRef = generateRef('SUP-RPY');
    const txn = await SupplierCreditTransaction.create({
      transactionRef: txnRef,
      accountId: acct._id,
      wholesalerId: actor.wholesaler._id,
      buyerId: acct.buyerId,
      type: 'repayment',
      amountPaise: req.body.amountPaise,
      balanceBeforePaise: before,
      balanceAfterPaise: acct.outstandingPaise,
      paymentMethod: req.body.paymentMethod,
      paymentReference: req.body.paymentReference || generateRef('UTR'),
      notes: req.body.notes || 'Recorded by wholesaler',
      createdBy: actor.actorId,
    });

    await FinancialLedgerEntry.create({
      entryRef: generateRef('LDG'),
      domain: 'supplier_credit',
      accountId: String(acct._id),
      debitPaise: 0,
      creditPaise: req.body.amountPaise,
      referenceType: 'CreditRepayment',
      referenceId: txnRef,
      description: `Retailer repayment ${txnRef}`,
    });

    await notificationService.dispatch({
      userId: String(acct.buyerId),
      event: 'SUPPLIER_CREDIT_REPAID',
      title: `Credit Repayment Recorded (${txnRef})`,
      message: `${actor.wholesaler.companyName} recorded ₹${(req.body.amountPaise / 100).toFixed(2)} repayment. Remaining due: ₹${(acct.outstandingPaise / 100).toFixed(2)}.`,
      metadata: { accountId: String(acct._id), txnRef },
    });

    await publishDomainEvent({
      eventType: 'CREDIT_REPAID',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(acct._id),
      targetUserIds: [String(acct.buyerId)],
      targetRoles: ['wholesaler', 'business_buyer', 'super_admin'],
      payload: { accountId: String(acct._id), outstandingPaise: acct.outstandingPaise, txnRef },
    });

    await recordRetailerActivity({
      wholesalerId: actor.wholesaler._id,
      buyerId: acct.buyerId,
      eventType: 'retailer_credit_repaid',
      title: `Credit Repayment Recorded: ₹${(req.body.amountPaise / 100).toFixed(2)}`,
      description: `Remaining outstanding: ₹${(acct.outstandingPaise / 100).toFixed(2)}.`,
      sourceType: 'CreditRepayment',
      sourceRef: txnRef,
      actorId: actor.actorId,
      actorName: actor.actorName,
    }).catch(() => {});

    await publishDomainEvent({
      eventType: 'retailer_credit_repaid',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(acct._id),
      targetUserIds: [String(acct.buyerId), String(actor.wholesaler.ownerId)],
      payload: { wholesalerId: String(actor.wholesaler._id), outstandingPaise: acct.outstandingPaise, txnRef },
    }).catch(() => {});

    return ok(res, { account: acct, transaction: txn }, 'Repayment recorded in credit ledger', 201);
  })
);

router.get(
  '/erp/credit/:accountId/ledger',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.accountId, wholesalerId: actor.wholesaler._id })
      .populate('buyerId', 'fullName mobile email')
      .lean();
    if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');

    const txns = await SupplierCreditTransaction.find({ accountId: acct._id }).sort({ createdAt: -1 }).lean();
    if (req.query.format === 'csv') {
      const lines = [
        ['Date', 'Transaction Ref', 'Type', 'Amount (INR)', 'Before (INR)', 'After (INR)', 'Method', 'Reference', 'Notes']
          .map(csvCell)
          .join(','),
        ...txns.map((t) =>
          [
            new Date((t as { createdAt?: Date }).createdAt || Date.now()).toISOString().slice(0, 10),
            t.transactionRef,
            t.type,
            (t.amountPaise / 100).toFixed(2),
            (t.balanceBeforePaise / 100).toFixed(2),
            (t.balanceAfterPaise / 100).toFixed(2),
            t.paymentMethod || '',
            t.paymentReference || '',
            t.notes || '',
          ]
            .map(csvCell)
            .join(',')
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="credit-ledger-${acct._id}.csv"`);
      return res.status(200).send(lines.join('\r\n'));
    }

    return ok(res, { account: acct, transactions: txns });
  })
);

// ─── 4. INVOICE & TAX MANAGEMENT ───────────────────────────────────────────────

router.get(
  '/erp/invoices',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const filter: Record<string, unknown> = { wholesalerId: actor.wholesaler._id };
    if (req.query.documentType && req.query.documentType !== 'all') {
      filter.documentType = String(req.query.documentType);
    }
    const invoices = await WholesaleInvoice.find(filter)
      .populate('buyerId', 'fullName mobile email')
      .sort({ createdAt: -1 })
      .limit(150)
      .lean();
    return ok(res, { invoices, invoiceConfig: actor.wholesaler.invoiceConfig });
  })
);

router.post(
  '/erp/invoices',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      orderId: z.string(),
      documentType: z.enum(['tax_invoice', 'proforma_invoice', 'delivery_challan', 'credit_note', 'debit_note']),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const w = actor.wholesaler;
    const order = await Order.findOne({ _id: req.body.orderId, sellerType: 'wholesaler', sellerId: w._id }).populate(
      'buyerId',
      'fullName mobile email'
    );
    if (!order) throw new AppError(404, 'B2B order not found', 'NOT_FOUND');

    const buyerDoc = order.buyerId as unknown as { _id: Types.ObjectId; fullName: string; mobile: string; email?: string };
    const buyerProfile = await BusinessProfile.findOne({ userId: buyerDoc._id }).lean();

    let seq = w.invoiceConfig?.nextSeq || 1001;
    const defaultWholesalerPrefix = `RH-${String(w._id).slice(-4).toUpperCase()}`;
    const basePrefix =
      w.invoiceConfig?.seriesPrefix && w.invoiceConfig.seriesPrefix !== 'RH-INV'
        ? w.invoiceConfig.seriesPrefix
        : defaultWholesalerPrefix;
    const typePrefixMap: Record<string, string> = {
      tax_invoice: basePrefix,
      proforma_invoice: `${basePrefix}-PI`,
      delivery_challan: `${basePrefix}-DC`,
      credit_note: `${basePrefix}-CN`,
      debit_note: `${basePrefix}-DN`,
    };
    const prefix = typePrefixMap[req.body.documentType] || basePrefix;
    let invoiceNumber = `${prefix}-${seq}`;
    while (await WholesaleInvoice.exists({ invoiceNumber })) {
      seq += 1;
      invoiceNumber = `${prefix}-${seq}`;
    }

    w.invoiceConfig = {
      seriesPrefix: basePrefix,
      nextSeq: seq + 1,
      defaultTerms: w.invoiceConfig?.defaultTerms || '',
    };
    await w.save();

    const sellerState = (w.state || 'Madhya Pradesh').trim().toLowerCase();
    const buyerState = (order.deliveryAddress?.state || w.state || 'Madhya Pradesh').trim().toLowerCase();
    const intraState = sellerState === buyerState;

    const prodIds = order.items.map((i) => i.productId);
    const prods = await Product.find({ _id: { $in: prodIds } }).select('hsnCode').lean();
    const hsnMap = new Map(prods.map((p) => [String(p._id), p.hsnCode || '1001']));

    let totalCgst = 0;
    let totalSgst = 0;
    let totalIgst = 0;

    const invItems = order.items.map((item) => {
      const taxablePaise = item.unitPricePaise * item.quantity;
      const tax = item.taxPaise || 0;
      const cgst = intraState ? Math.floor(tax / 2) : 0;
      const sgst = intraState ? tax - cgst : 0;
      const igst = intraState ? 0 : tax;
      totalCgst += cgst;
      totalSgst += sgst;
      totalIgst += igst;

      return {
        productId: item.productId,
        name: item.name,
        sku: item.sku,
        hsnCode: hsnMap.get(String(item.productId)) || '1001',
        unit: item.unit,
        quantity: item.quantity,
        unitPricePaise: item.unitPricePaise,
        taxablePaise,
        gstBps: item.gstBps || 0,
        cgstPaise: cgst,
        sgstPaise: sgst,
        igstPaise: igst,
        lineTotalPaise: item.lineTotalPaise,
      };
    });

    const invoice = await WholesaleInvoice.create({
      invoiceNumber,
      invoiceSeries: prefix,
      documentType: req.body.documentType,
      wholesalerId: w._id,
      buyerId: buyerDoc._id,
      orderId: order._id,
      orderNumber: order.orderNumber,
      sellerTaxInfo: {
        companyName: w.companyName,
        gstin: w.gstin,
        panNumber: w.panNumber,
        address: w.warehouseAddress || w.address,
        state: w.state,
        pincode: w.pincode,
      },
      buyerTaxInfo: {
        name: buyerProfile?.businessName || buyerDoc.fullName,
        gstin: buyerProfile?.gstin,
        mobile: buyerDoc.mobile,
        email: buyerDoc.email,
        address: `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.city || ''}`,
        state: order.deliveryAddress?.state || w.state,
        pincode: order.deliveryAddress?.pincode || '',
      },
      items: invItems,
      subtotalPaise: order.subtotalPaise,
      cgstPaise: totalCgst,
      sgstPaise: totalSgst,
      igstPaise: totalIgst,
      taxPaise: order.taxPaise,
      deliveryPaise: order.deliveryFeePaise,
      totalPaise: order.totalPaise,
      notes: req.body.notes || w.invoiceConfig?.defaultTerms,
      status: 'issued',
      createdBy: actor.actorId,
    });

    if (req.body.documentType === 'tax_invoice') {
      order.invoiceNumber = invoiceNumber;
      order.invoiceGeneratedAt = new Date();
      await order.save();
    }

    return ok(res, invoice, `Generated ${req.body.documentType.replace(/_/g, ' ')} ${invoiceNumber}`, 201);
  })
);

router.post(
  '/erp/invoices/:id/send',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const inv = await WholesaleInvoice.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!inv) throw new AppError(404, 'Invoice not found', 'NOT_FOUND');

    inv.status = 'sent';
    inv.sentAt = new Date();
    inv.sentToEmail = inv.buyerTaxInfo?.email || 'in-app';
    await inv.save();

    await notificationService.dispatch({
      userId: String(inv.buyerId),
      event: 'WHOLESALE_INVOICE_SENT',
      title: `${inv.documentType.replace(/_/g, ' ').toUpperCase()} ${inv.invoiceNumber}`,
      message: `${actor.wholesaler.companyName} sent ${inv.invoiceNumber} (₹${(inv.totalPaise / 100).toFixed(2)}) for order ${inv.orderNumber || ''}.`,
      metadata: { invoiceId: String(inv._id), invoiceNumber: inv.invoiceNumber },
    });

    return ok(res, inv, `Invoice ${inv.invoiceNumber} dispatched to retailer`);
  })
);

router.patch(
  '/erp/invoice-series',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      seriesPrefix: z.string().min(2).max(16),
      nextSeq: z.number().int().min(1).optional(),
      defaultTerms: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const w = actor.wholesaler;
    w.invoiceConfig = {
      seriesPrefix: req.body.seriesPrefix.toUpperCase().trim(),
      nextSeq: req.body.nextSeq ?? w.invoiceConfig?.nextSeq ?? 1001,
      defaultTerms: req.body.defaultTerms ?? w.invoiceConfig?.defaultTerms ?? '',
    };
    await w.save();
    return ok(res, w.invoiceConfig, 'Invoice number series updated');
  })
);

// ─── 5. FINANCE & PAYOUTS ──────────────────────────────────────────────────────

router.get(
  '/erp/finance/summary',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const orders = await Order.find({ sellerType: 'wholesaler', sellerId: w._id }).sort({ createdAt: -1 }).lean();
    const orderIds = orders.map((o) => o._id);

    const [payments, refunds, settlements] = await Promise.all([
      Payment.find({ orderId: { $in: orderIds } }).populate('orderId', 'orderNumber totalPaise status').sort({ createdAt: -1 }).lean(),
      Refund.find({ orderId: { $in: orderIds } }).populate('orderId', 'orderNumber').sort({ createdAt: -1 }).lean(),
      Settlement.find({ sellerType: 'wholesaler', sellerId: w._id }).sort({ createdAt: -1 }).lean(),
    ]);

    const validOrders = orders.filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status));
    const gmvPaise = validOrders.reduce((s, o) => s + (o.totalPaise || 0), 0);
    const grossRevenuePaise = validOrders.reduce((s, o) => s + (o.subtotalPaise || 0), 0);
    const platformCommissionPaise = validOrders.reduce((s, o) => s + (o.platformFeePaise || 0), 0);
    const applicableTaxesPaise = validOrders.reduce((s, o) => s + (o.taxPaise || 0), 0);
    const netPayablePaise = validOrders.reduce((s, o) => s + (o.sellerPayablePaise || 0), 0);
    const completedSettlementPaise = settlements
      .filter((s) => ['settled', 'reconciled'].includes(s.status))
      .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);
    const pendingSettlementPaise = settlements
      .filter((s) => ['pending', 'processing'].includes(s.status))
      .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);
    const refundsPaise = refunds
      .filter((r) => r.status === 'processed' || r.status === 'approved')
      .reduce((sum, r) => sum + (r.amountPaise || 0), 0);
    const availableBalancePaise = Math.max(0, netPayablePaise - completedSettlementPaise - refundsPaise);

    return ok(res, {
      metrics: {
        gmvPaise,
        grossRevenuePaise,
        platformCommissionPaise,
        applicableTaxesPaise,
        netPayablePaise,
        pendingSettlementPaise,
        completedSettlementPaise,
        refundsPaise,
        availableBalancePaise,
      },
      bankAccount: w.bankDetails || null,
      payments,
      refunds,
      settlements,
    });
  })
);

// ─── 6. OFFERS & PROMOTIONS ────────────────────────────────────────────────────

router.get(
  '/erp/promotions',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const promos = await PromotionCampaign.find({ targetSellerId: actor.wholesaler._id })
      .populate('targetCategoryId', 'name')
      .populate('targetProductId', 'name sku')
      .sort({ createdAt: -1 })
      .lean();
    return ok(res, promos);
  })
);

router.post(
  '/erp/promotions',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      code: z.string().min(3).max(24),
      title: z.string().min(2),
      titleHi: z.string().optional(),
      campaignType: z.enum(['discount_rule', 'flash_sale', 'product_offer', 'category_offer']).default('discount_rule'),
      discountType: z.enum(['percentage', 'flat']).default('percentage'),
      discountValue: z.number().int().positive(),
      minOrderPaise: z.number().int().min(0).default(0),
      maxDiscountPaise: z.number().int().positive().optional(),
      targetCategoryId: z.string().optional(),
      targetProductId: z.string().optional(),
      startsAt: z.string().optional(),
      endsAt: z.string(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    if (req.body.discountType === 'percentage' && req.body.discountValue > 5000) {
      throw new AppError(400, 'Platform policy caps promotional percentage at 50% (5000 bps)', 'PROMO_CAP_EXCEEDED');
    }

    const promo = await PromotionCampaign.create({
      code: `${actor.wholesaler.wholesalerCode?.slice(-4) || 'WS'}-${req.body.code.toUpperCase().trim()}`,
      title: req.body.title,
      titleHi: req.body.titleHi,
      channel: 'b2b',
      campaignType: req.body.campaignType,
      discountType: req.body.discountType,
      discountValue: req.body.discountValue,
      minOrderPaise: req.body.minOrderPaise,
      maxDiscountPaise: req.body.maxDiscountPaise,
      targetPincodes: actor.wholesaler.serviceablePincodes,
      targetCategoryId: req.body.targetCategoryId || undefined,
      targetProductId: req.body.targetProductId || undefined,
      targetSellerId: actor.wholesaler._id,
      startsAt: req.body.startsAt ? new Date(req.body.startsAt) : new Date(),
      endsAt: new Date(req.body.endsAt),
      isActive: true,
    });
    return ok(res, promo, 'Wholesale promotion created', 201);
  })
);

router.patch(
  '/erp/promotions/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ isActive: z.boolean() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const promo = await PromotionCampaign.findOneAndUpdate(
      { _id: req.params.id, targetSellerId: actor.wholesaler._id },
      { isActive: req.body.isActive },
      { new: true }
    );
    if (!promo) throw new AppError(404, 'Promotion not found', 'NOT_FOUND');
    return ok(res, promo, 'Promotion updated');
  })
);

router.get(
  '/erp/b2b-promotions',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    await syncB2BPromotionLifecycles();
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const wsId = actor.wholesaler._id;
    const now = new Date();

    const [coupons, bulkDiscounts, retailerOffers, productPromos, categoryOffers, flashSales, banners, usages, promoOrders] = await Promise.all([
      WholesaleCoupon.find({
        lifecycleStatus: { $ne: 'archived' },
        $or: [{ wholesalerScope: 'all' }, { targetWholesalerIds: wsId }],
      })
        .sort({ createdAt: -1 })
        .lean(),
      BulkDiscountRule.find({
        lifecycleStatus: { $ne: 'archived' },
        $or: [{ eligibleWholesalerIds: { $size: 0 } }, { eligibleWholesalerIds: wsId }],
      })
        .populate('productId', 'name sku unit')
        .populate('categoryId', 'name')
        .sort({ createdAt: -1 })
        .lean(),
      RetailerSpecificOffer.find({
        lifecycleStatus: { $ne: 'archived' },
        $or: [{ wholesalerIds: { $size: 0 } }, { wholesalerIds: wsId }],
      })
        .sort({ createdAt: -1 })
        .lean(),
      B2BProductPromotion.find({
        lifecycleStatus: { $ne: 'archived' },
        wholesalerId: wsId,
      })
        .populate('productId', 'name sku unit wholesalePricePaise')
        .sort({ createdAt: -1 })
        .lean(),
      B2BCategoryOffer.find({
        lifecycleStatus: { $ne: 'archived' },
        $or: [{ wholesalerIds: { $size: 0 } }, { wholesalerIds: wsId }],
      })
        .populate('categoryIds', 'name')
        .sort({ createdAt: -1 })
        .lean(),
      B2BFlashSale.find({
        lifecycleStatus: { $ne: 'archived' },
        $or: [{ wholesalerId: { $exists: false } }, { wholesalerId: null }, { wholesalerId: wsId }],
      })
        .sort({ createdAt: -1 })
        .lean(),
      B2BPromotionalBanner.find({
        isActive: true,
        targetPortal: { $in: ['wholesaler', 'both'] },
        startsAt: { $lte: now },
        endsAt: { $gt: now },
      })
        .sort({ displayPriority: 1 })
        .lean(),
      B2BPromotionUsage.find({ wholesalerId: wsId, status: 'applied' }).sort({ createdAt: -1 }).limit(50).lean(),
      Order.find({
        sellerType: 'wholesaler',
        sellerId: wsId,
        orderType: 'b2b',
        $or: [{ discountPaise: { $gt: 0 } }, { couponCode: { $exists: true, $ne: null } }],
      })
        .populate('buyerId', 'fullName')
        .select('orderNumber status subtotalPaise discountPaise totalPaise couponCode b2bPromotions createdAt')
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
    ]);

    const fsIds = flashSales.map((f) => f._id);
    const fsProds = fsIds.length
      ? await B2BFlashSaleProduct.find({ flashSaleId: { $in: fsIds }, wholesalerId: wsId })
          .populate('productId', 'name sku unit')
          .lean()
      : [];

    return ok(res, {
      coupons,
      bulkDiscounts,
      retailerOffers,
      productPromotions: productPromos,
      categoryOffers,
      flashSales: flashSales.map((f) => ({
        ...f,
        products: fsProds.filter((fp) => String(fp.flashSaleId) === String(f._id)),
      })),
      banners,
      usages,
      promoOrders,
      readOnlyNotice: 'Admin-managed B2B campaigns apply automatically on eligible purchase orders and cannot be edited by wholesalers.',
    });
  })
);

// ─── 7. REPORTS & EXPORTS (11 REAL REPORTS + MULTI-FILTER) ──────────────────────

async function buildWholesalerReport(wholesalerId: Types.ObjectId, query: Record<string, unknown>) {
  const reportType = String(query.reportType || 'sales');
  const from = query.from ? new Date(String(query.from)) : new Date(Date.now() - 30 * 86400000);
  const to = query.to ? new Date(String(query.to)) : new Date();
  to.setHours(23, 59, 59, 999);

  const buyerId = query.buyerId ? String(query.buyerId) : '';
  const pincode = query.pincode ? String(query.pincode).trim() : '';
  const orderStatus = query.orderStatus ? String(query.orderStatus) : '';
  const paymentStatus = query.paymentStatus ? String(query.paymentStatus) : '';

  const orderFilter: Record<string, unknown> = {
    sellerType: 'wholesaler',
    sellerId: wholesalerId,
    createdAt: { $gte: from, $lte: to },
  };
  if (buyerId && Types.ObjectId.isValid(buyerId)) orderFilter.buyerId = new Types.ObjectId(buyerId);
  if (pincode) orderFilter['deliveryAddress.pincode'] = pincode;
  if (orderStatus) orderFilter.status = orderStatus;
  if (paymentStatus) orderFilter.paymentStatus = paymentStatus;

  if (reportType === 'inventory') {
    const invs = await Inventory.find({ sellerType: 'wholesaler', sellerId: wholesalerId })
      .populate('productId', 'name sku brand moq sellingPricePaise expiryDate')
      .lean();
    return {
      reportType,
      columns: ['SKU', 'Product', 'Brand', 'Total Stock', 'Reserved', 'Available', 'Damaged', 'Status'],
      rows: invs.map((i) => {
        const p = i.productId as unknown as { name?: string; sku?: string; brand?: string };
        return {
          SKU: p?.sku || '',
          Product: p?.name || '',
          Brand: p?.brand || '',
          'Total Stock': i.totalStock,
          Reserved: i.reservedStock,
          Available: i.availableStock,
          Damaged: i.damagedStock || 0,
          Status: i.availableStock <= 0 ? 'Out of Stock' : i.availableStock <= i.lowStockThreshold ? 'Low Stock' : 'Healthy',
        };
      }),
    };
  }

  if (reportType === 'purchase_orders') {
    const pos = await PurchaseOrder.find({ wholesalerId, createdAt: { $gte: from, $lte: to } })
      .populate('buyerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .lean();
    return {
      reportType,
      columns: ['PO Number', 'Date', 'Buyer', 'Items', 'Total (INR)', 'Terms', 'Status'],
      rows: pos.map((p) => ({
        'PO Number': p.poNumber,
        Date: new Date((p as { createdAt?: Date }).createdAt || Date.now()).toISOString().slice(0, 10),
        Buyer: (p.buyerId as unknown as { fullName?: string })?.fullName || 'Buyer',
        Items: p.items.length,
        'Total (INR)': (p.totalPaise / 100).toFixed(2),
        Terms: p.paymentTerms || '',
        Status: p.status,
      })),
    };
  }

  if (reportType === 'credit' || reportType === 'outstanding') {
    const accts = await SupplierCreditAccount.find({ wholesalerId }).populate('buyerId', 'fullName mobile').lean();
    return {
      reportType,
      columns: ['Retailer', 'Mobile', 'Credit Limit (INR)', 'Outstanding (INR)', 'Available (INR)', 'Tenure (Days)', 'Status'],
      rows: accts
        .filter((a) => (reportType === 'outstanding' ? a.outstandingPaise > 0 : true))
        .map((a) => ({
          Retailer: (a.buyerId as unknown as { fullName?: string })?.fullName || 'Retailer',
          Mobile: (a.buyerId as unknown as { mobile?: string })?.mobile || '',
          'Credit Limit (INR)': (a.creditLimitPaise / 100).toFixed(2),
          'Outstanding (INR)': (a.outstandingPaise / 100).toFixed(2),
          'Available (INR)': (Math.max(0, a.creditLimitPaise - a.outstandingPaise) / 100).toFixed(2),
          'Tenure (Days)': a.durationDays,
          Status: a.status,
        })),
    };
  }

  if (reportType === 'collection') {
    const txns = await SupplierCreditTransaction.find({
      wholesalerId,
      type: 'repayment',
      createdAt: { $gte: from, $lte: to },
    })
      .populate('buyerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .lean();
    return {
      reportType,
      columns: ['Ref', 'Date', 'Retailer', 'Amount Collected (INR)', 'Method', 'UTR / Ref'],
      rows: txns.map((t) => ({
        Ref: t.transactionRef,
        Date: new Date((t as { createdAt?: Date }).createdAt || Date.now()).toISOString().slice(0, 10),
        Retailer: (t.buyerId as unknown as { fullName?: string })?.fullName || 'Retailer',
        'Amount Collected (INR)': (t.amountPaise / 100).toFixed(2),
        Method: t.paymentMethod || 'upi',
        'UTR / Ref': t.paymentReference || '',
      })),
    };
  }

  if (reportType === 'settlement') {
    const settlements = await Settlement.find({ sellerType: 'wholesaler', sellerId: wholesalerId })
      .sort({ createdAt: -1 })
      .lean();
    return {
      reportType,
      columns: ['Settlement Ref', 'Gross (INR)', 'Platform Fee (INR)', 'Net Payable (INR)', 'UTR', 'Status'],
      rows: settlements.map((s) => ({
        'Settlement Ref': s.settlementRef,
        'Gross (INR)': (s.grossPaise / 100).toFixed(2),
        'Platform Fee (INR)': (s.platformFeePaise / 100).toFixed(2),
        'Net Payable (INR)': (s.netPayablePaise / 100).toFixed(2),
        UTR: s.utrNumber || 'Pending',
        Status: s.status,
      })),
    };
  }

  const orders = await Order.find(orderFilter).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).lean();

  if (reportType === 'retailer_sales') {
    const byBuyer = new Map<string, { retailer: string; mobile: string; orders: number; subtotal: number; tax: number; total: number }>();
    for (const o of orders) {
      if (['cancelled', 'rejected'].includes(o.status)) continue;
      const b = o.buyerId as unknown as { _id?: unknown; fullName?: string; mobile?: string };
      const k = String(b?._id || o.buyerId);
      const cur = byBuyer.get(k) || { retailer: b?.fullName || 'Retailer', mobile: b?.mobile || '', orders: 0, subtotal: 0, tax: 0, total: 0 };
      cur.orders += 1;
      cur.subtotal += o.subtotalPaise;
      cur.tax += o.taxPaise;
      cur.total += o.totalPaise;
      byBuyer.set(k, cur);
    }
    return {
      reportType,
      columns: ['Retailer', 'Mobile', 'Orders', 'Taxable (INR)', 'GST (INR)', 'Total Sales (INR)'],
      rows: Array.from(byBuyer.values()).map((r) => ({
        Retailer: r.retailer,
        Mobile: r.mobile,
        Orders: r.orders,
        'Taxable (INR)': (r.subtotal / 100).toFixed(2),
        'GST (INR)': (r.tax / 100).toFixed(2),
        'Total Sales (INR)': (r.total / 100).toFixed(2),
      })),
    };
  }

  if (reportType === 'product_sales') {
    const byProd = new Map<string, { sku: string; name: string; qty: number; tax: number; total: number }>();
    for (const o of orders) {
      if (['cancelled', 'rejected'].includes(o.status)) continue;
      for (const item of o.items) {
        const k = String(item.productId);
        const cur = byProd.get(k) || { sku: item.sku || '', name: item.name, qty: 0, tax: 0, total: 0 };
        cur.qty += item.quantity;
        cur.tax += item.taxPaise || 0;
        cur.total += item.lineTotalPaise;
        byProd.set(k, cur);
      }
    }
    return {
      reportType,
      columns: ['SKU', 'Product Name', 'Units Sold', 'GST (INR)', 'Revenue (INR)'],
      rows: Array.from(byProd.values()).map((r) => ({
        SKU: r.sku,
        'Product Name': r.name,
        'Units Sold': r.qty,
        'GST (INR)': (r.tax / 100).toFixed(2),
        'Revenue (INR)': (r.total / 100).toFixed(2),
      })),
    };
  }

  // sales | commission | gst
  return {
    reportType,
    columns: ['Order Number', 'Date', 'Retailer', 'Pincode', 'Subtotal (INR)', 'GST (INR)', 'Commission (INR)', 'Net Payable (INR)', 'Total (INR)', 'Status', 'Payment'],
    rows: orders.map((o) => {
      const b = o.buyerId as unknown as { fullName?: string };
      return {
        'Order Number': o.orderNumber,
        Date: new Date((o as { createdAt?: Date }).createdAt || Date.now()).toISOString().slice(0, 10),
        Retailer: b?.fullName || 'Retailer',
        Pincode: o.deliveryAddress?.pincode || '',
        'Subtotal (INR)': (o.subtotalPaise / 100).toFixed(2),
        'GST (INR)': (o.taxPaise / 100).toFixed(2),
        'Commission (INR)': (o.platformFeePaise / 100).toFixed(2),
        'Net Payable (INR)': (o.sellerPayablePaise / 100).toFixed(2),
        'Total (INR)': (o.totalPaise / 100).toFixed(2),
        Status: o.status,
        Payment: o.paymentStatus,
      };
    }),
  };
}

router.get(
  '/erp/reports',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const report = await buildWholesalerReport(actor.wholesaler._id, req.query as Record<string, unknown>);
    return ok(res, report);
  })
);

router.get(
  '/erp/reports/export',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    const format = String(req.query.format || 'csv').toLowerCase();
    const sep = format === 'excel' ? '\t' : ',';
    const report = await buildWholesalerReport(actor.wholesaler._id, req.query as Record<string, unknown>);

    if (format === 'pdf') {
      const buf = buildPdfBuffer({
        title: `Wholesaler ${report.reportType.toUpperCase()} Report`,
        category: 'WHOLESALER_ERP',
        dateRangeLabel: 'Filtered Range',
        appliedFiltersLabel: `Type=${report.reportType}`,
        generatedAt: new Date().toISOString(),
        summaryItems: [['Total Rows', report.rows.length]],
        headers: report.columns,
        rows: report.rows.map((r: Record<string, unknown>) => report.columns.map((c) => String(r[c] ?? ''))),
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="wholesaler-${report.reportType}.pdf"`);
      return res.status(200).send(buf);
    }

    if (format === 'xlsx') {
      const buf = buildXlsxBuffer({
        title: `Wholesaler ${report.reportType.toUpperCase()} Report`,
        summaryRows: [['Total Rows', report.rows.length]],
        headers: report.columns,
        rows: report.rows.map((r: Record<string, unknown>) => report.columns.map((c) => String(r[c] ?? ''))),
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="wholesaler-${report.reportType}.xlsx"`);
      return res.status(200).send(buf);
    }

    const lines = [
      report.columns.map(csvCell).join(sep),
      ...report.rows.map((r: Record<string, unknown>) =>
        report.columns.map((c) => csvCell(r[c])).join(sep)
      ),
    ];
    const body = (format === 'excel' ? '\uFEFF' : '') + lines.join('\r\n');
    res.setHeader('Content-Type', format === 'excel' ? 'application/vnd.ms-excel; charset=utf-8' : 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="wholesaler-${report.reportType}.${format === 'excel' ? 'xls' : 'csv'}"`);
    return res.status(200).send(body);
  })
);

// ─── 8. STAFF MANAGEMENT & GRANULAR PERMISSIONS ────────────────────────────────

router.get(
  '/erp/staff',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const staff = await WholesalerStaffMember.find({ wholesalerId: w._id }).sort({ createdAt: -1 }).lean();
    const userIds = [w.ownerId, ...staff.map((s) => s.userId)];

    const [activityLogs, sessions] = await Promise.all([
      AuditLog.find({ actorId: { $in: userIds } })
        .populate('actorId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .limit(40)
        .lean(),
      Session.find({ userId: { $in: userIds } })
        .populate('userId', 'fullName mobile')
        .sort({ createdAt: -1 })
        .limit(25)
        .lean(),
    ]);

    return ok(res, {
      staff,
      availablePermissions: [...WHOLESALER_STAFF_PERMISSIONS],
      activityLogs,
      sessions,
      actorPermissions: actor.permissions,
      isOwner: actor.isOwner,
    });
  })
);

router.post(
  '/erp/staff',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      fullName: z.string().min(2),
      mobile: z.string().regex(/^[6-9]\d{9}$/),
      email: z.string().email().optional().or(z.literal('')),
      password: z.string().min(6).optional(),
      roleName: z.string().min(2).default('Manager'),
      permissions: z.array(z.enum(WHOLESALER_STAFF_PERMISSIONS)).min(1),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req);
    if (!actor.isOwner) {
      throw new AppError(403, 'Only the Wholesaler business owner can add staff members', 'OWNER_ONLY');
    }
    const w = actor.wholesaler;

    let staffUser = await User.findOne({ mobile: req.body.mobile });
    if (!staffUser) {
      const pwd = req.body.password || 'Staff@1234';
      const passwordHash = await bcrypt.hash(pwd, 12);
      staffUser = await User.create({
        fullName: req.body.fullName.trim(),
        mobile: req.body.mobile,
        email: req.body.email ? req.body.email.trim().toLowerCase() : undefined,
        passwordHash,
        roles: ['wholesaler'],
        activeRole: 'wholesaler',
        status: 'active',
      });
    } else if (!staffUser.roles.includes('wholesaler')) {
      staffUser.roles.push('wholesaler');
      await staffUser.save();
    }

    await UserRole.findOneAndUpdate(
      { userId: staffUser._id, role: 'wholesaler' },
      { userId: staffUser._id, role: 'wholesaler', approvalStatus: 'approved' },
      { upsert: true }
    );

    if (!w.staffIds.some((id) => String(id) === String(staffUser!._id))) {
      w.staffIds.push(staffUser._id);
      await w.save();
    }

    const member = await WholesalerStaffMember.findOneAndUpdate(
      { wholesalerId: w._id, userId: staffUser._id },
      {
        wholesalerId: w._id,
        userId: staffUser._id,
        fullName: req.body.fullName.trim(),
        mobile: req.body.mobile,
        email: req.body.email ? req.body.email.trim().toLowerCase() : staffUser.email,
        roleName: req.body.roleName.trim(),
        permissions: req.body.permissions,
        isActive: true,
        addedBy: actor.actorId,
      },
      { upsert: true, new: true }
    );

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_STAFF_ADDED',
      resourceType: 'WholesalerStaffMember',
      resourceId: String(member._id),
      req,
      details: { mobile: member.mobile, roleName: member.roleName, permissions: member.permissions },
    });

    return ok(res, member, 'Wholesaler staff member saved', 201);
  })
);

router.patch(
  '/erp/staff/:id',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      roleName: z.string().min(2).optional(),
      permissions: z.array(z.enum(WHOLESALER_STAFF_PERMISSIONS)).optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req);
    if (!actor.isOwner) {
      throw new AppError(403, 'Only the Wholesaler business owner can update staff access', 'OWNER_ONLY');
    }

    const member = await WholesalerStaffMember.findOneAndUpdate(
      { _id: req.params.id, wholesalerId: actor.wholesaler._id },
      req.body,
      { new: true }
    );
    if (!member) throw new AppError(404, 'Staff member not found', 'NOT_FOUND');

    if (typeof req.body.isActive === 'boolean') {
      const w = actor.wholesaler;
      if (!req.body.isActive) {
        w.staffIds = w.staffIds.filter((id) => String(id) !== String(member.userId));
      } else if (!w.staffIds.some((id) => String(id) === String(member.userId))) {
        w.staffIds.push(member.userId);
      }
      await w.save();
    }

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: 'WHOLESALER_STAFF_UPDATED',
      resourceType: 'WholesalerStaffMember',
      resourceId: String(member._id),
      req,
      details: req.body,
    });

    return ok(res, member, 'Staff permissions updated');
  })
);

// ─── 9. B2B ORDER WORKFLOW TRANSITIONS, CREDIT DECISIONS, PDF INVOICES, COMMISSIONS, DISPUTES & GROWTH ───

const ALLOWED_WS_ORDER_FLOW: Record<string, Set<string>> = {
  pending: new Set(['accepted', 'rejected']),
  accepted: new Set(['processing', 'packed', 'cancelled']),
  confirmed: new Set(['processing', 'packed', 'cancelled']),
  processing: new Set(['packed', 'ready_for_pickup', 'dispatched', 'cancelled']),
  packed: new Set(['ready_for_pickup', 'dispatched']),
  ready_for_pickup: new Set(['dispatched', 'out_for_delivery', 'delivered']),
  dispatched: new Set(['out_for_delivery', 'delivered']),
  out_for_delivery: new Set(['delivered']),
};

router.patch(
  '/erp/orders/:id/status',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      status: z.enum(['accepted', 'rejected', 'processing', 'packed', 'ready_for_pickup', 'dispatched', 'out_for_delivery', 'delivered']),
      note: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_orders');
    const w = actor.wholesaler;
    const order = await Order.findOne({ _id: req.params.id, sellerType: 'wholesaler', sellerId: w._id });
    if (!order) throw new AppError(404, 'B2B order not found', 'NOT_FOUND');

    const prevStatus = order.status;
    const nextStatus = req.body.status;
    const allowed = ALLOWED_WS_ORDER_FLOW[prevStatus];
    if (!allowed || !allowed.has(nextStatus)) {
      throw new AppError(400, `Cannot transition B2B order from "${prevStatus}" to "${nextStatus}"`, 'INVALID_ORDER_TRANSITION');
    }

    if (nextStatus === 'rejected' || nextStatus === 'cancelled') {
      // Release any reserved stock atomically with auditable ledger entry
      for (const item of order.items) {
        await releaseInventoryAtomic({
          sellerId: w._id,
          productId: item.productId,
          qty: item.quantity,
          actorId: actor.actorId,
          referenceType: nextStatus === 'cancelled' ? 'B2BOrderCancelled' : 'B2BOrderRejected',
          referenceId: order.orderNumber,
        });
      }
    }

    order.status = nextStatus;
    if (nextStatus === 'accepted') {
      order.set('b2bFulfillment.acceptedAt', new Date());
      order.set('b2bFulfillment.acceptedBy', actor.actorId);
    }
    if (nextStatus === 'delivered' && prevStatus !== 'delivered') {
      for (const item of order.items) {
        await commitReservedStockAtomic({
          sellerId: w._id,
          productId: item.productId,
          qty: item.quantity,
          actorId: actor.actorId,
          referenceType: 'B2BOrderDelivered',
          referenceId: order.orderNumber,
        });
      }
      order.set('b2bFulfillment.deliveryConfirmation.deliveredAt', new Date());
      if (order.paymentMode === 'cash') order.paymentStatus = 'paid';
      await publishDomainEvent({
        eventType: 'inventory_stock_out',
        aggregateType: 'Order',
        aggregateId: String(order._id),
        targetRoles: ['wholesaler', 'super_admin'],
        payload: { wholesalerId: String(w._id), orderNumber: order.orderNumber },
      }).catch(() => {});
    }
    order.statusHistory = order.statusHistory || [];
    order.statusHistory.push({
      previousStatus: prevStatus,
      status: nextStatus,
      timestamp: new Date(),
      updatedBy: actor.actorId,
      actorRole: req.user?.roles?.[0] || 'wholesaler',
      note: req.body.note || `Updated to ${nextStatus} by ${actor.actorName}`,
    });
    await order.save();

    await notificationService.dispatch({
      userId: order.buyerId,
      event: 'ORDER_STATUS_UPDATED',
      title: `B2B Order ${order.orderNumber}: ${nextStatus.replace(/_/g, ' ').toUpperCase()}`,
      message: `Your wholesale order ${order.orderNumber} is now ${nextStatus}.`,
    });

    await publishDomainEvent({
      eventType: 'B2B_ORDER_UPDATED',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      payload: { orderNumber: order.orderNumber, status: nextStatus, wholesalerId: String(w._id) },
      targetRoles: ['super_admin'],
      targetUserIds: [String(w.ownerId), String(order.buyerId)],
    });

    return ok(res, order, `B2B order updated to ${nextStatus}`);
  })
);

router.post(
  '/erp/credit/requests/:accountId/decide',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      decision: z.enum(['active', 'rejected']),
      creditLimitRupees: z.number().min(0).optional(),
      durationDays: z.number().int().min(1).max(180).optional(),
      reason: z.string().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const acct = await SupplierCreditAccount.findOne({ _id: req.params.accountId, wholesalerId: w._id });
    if (!acct) throw new AppError(404, 'Credit request account not found', 'NOT_FOUND');

    acct.status = req.body.decision;
    if (req.body.decision === 'active') {
      if (req.body.creditLimitRupees !== undefined) acct.creditLimitPaise = Math.round(req.body.creditLimitRupees * 100);
      if (req.body.durationDays !== undefined) acct.durationDays = req.body.durationDays;
      acct.approvedBy = actor.actorId;
      acct.approvedAt = new Date();
    }
    await acct.save();

    await recordAudit({
      actorId: actor.actorId,
      actorRole: 'wholesaler',
      action: req.body.decision === 'active' ? 'WHOLESALER_CREDIT_APPROVED' : 'WHOLESALER_CREDIT_REJECTED',
      resourceType: 'SupplierCreditAccount',
      resourceId: String(acct._id),
      req,
      details: {
        creditLimitPaise: acct.creditLimitPaise,
        durationDays: acct.durationDays,
        reason: req.body.reason || `Credit request ${req.body.decision} by ${actor.actorName}`,
      },
    });

    await notificationService.dispatch({
      userId: acct.buyerId,
      event: req.body.decision === 'active' ? 'CREDIT_APPROVED' : 'CREDIT_REJECTED',
      title: `Wholesale Credit ${req.body.decision === 'active' ? 'Approved' : 'Rejected'}`,
      message:
        req.body.decision === 'active'
          ? `Supplier credit limit ₹${(acct.creditLimitPaise / 100).toFixed(2)} activated by ${w.companyName}.`
          : `Supplier credit request was rejected: ${req.body.reason || 'Policy review'}`,
    });

    await publishDomainEvent({
      eventType: req.body.decision === 'active' ? 'CREDIT_GRANTED' : 'CREDIT_REQUEST_UPDATED',
      aggregateType: 'SupplierCreditAccount',
      aggregateId: String(acct._id),
      payload: { wholesalerId: String(w._id), decision: req.body.decision, creditLimitPaise: acct.creditLimitPaise },
      targetRoles: ['super_admin'],
      targetUserIds: [String(w.ownerId), String(acct.buyerId)],
    });

    return ok(res, acct, `Credit account ${req.body.decision}`);
  })
);

router.get(
  '/erp/invoices/:id/pdf',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const inv = await WholesaleInvoice.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id }).lean();
    if (!inv) throw new AppError(404, 'Invoice not found', 'NOT_FOUND');

    const pdfBuf = buildPdfBuffer({
      title: `${inv.documentType.replace(/_/g, ' ').toUpperCase()} — ${inv.invoiceNumber}`,
      category: 'GST_WHOLESALE_INVOICE',
      dateRangeLabel: inv.orderNumber || '-',
      appliedFiltersLabel: `Seller=${inv.sellerTaxInfo?.companyName || ''} | Buyer=${inv.buyerTaxInfo?.name || ''}`,
      generatedAt: new Date().toISOString(),
      summaryItems: [
        ['Invoice Number', inv.invoiceNumber],
        ['Seller GSTIN', inv.sellerTaxInfo?.gstin || 'Unregistered'],
        ['Buyer Name', inv.buyerTaxInfo?.name || '-'],
        ['Buyer GSTIN', inv.buyerTaxInfo?.gstin || 'Unregistered'],
        ['Taxable Subtotal', `INR ${(inv.subtotalPaise / 100).toFixed(2)}`],
        ['Total GST', `INR ${(inv.taxPaise / 100).toFixed(2)}`],
        ['Grand Total', `INR ${(inv.totalPaise / 100).toFixed(2)}`],
      ],
      headers: ['Item', 'HSN', 'Qty', 'Rate (INR)', 'Tax (INR)', 'Total (INR)'],
      rows: (inv.items || []).map((i) => [
        i.name,
        i.hsnCode || '-',
        `${i.quantity} ${i.unit || ''}`,
        (i.unitPricePaise / 100).toFixed(2),
        ((i.cgstPaise + i.sgstPaise + i.igstPaise) / 100).toFixed(2),
        (i.lineTotalPaise / 100).toFixed(2),
      ]),
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${inv.invoiceNumber}.pdf"`);
    return res.status(200).send(pdfBuf);
  })
);

router.get(
  '/erp/commissions',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const [orders, entries] = await Promise.all([
      Order.find({ sellerType: 'wholesaler', sellerId: w._id })
        .select('orderNumber totalPaise platformFeePaise sellerPayablePaise status createdAt')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      CommissionTransaction.find({ sellerId: w._id }).sort({ createdAt: -1 }).limit(100).lean(),
    ]);

    const totalCommissionPaise = orders
      .filter((o) => !['cancelled', 'rejected', 'refunded'].includes(o.status))
      .reduce((s, o) => s + (o.platformFeePaise || 0), 0);
    const reversedPaise = entries
      .filter((e) => e.status === 'reversed')
      .reduce((s, e) => s + (e.netCommissionPaise || 0), 0);

    return ok(res, {
      summary: { totalCommissionPaise, reversedPaise, ledgerCount: entries.length },
      entries,
      orders,
    });
  })
);

router.get(
  '/erp/finance/payouts/export',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'export');
    const settlements = await Settlement.find({ sellerType: 'wholesaler', sellerId: actor.wholesaler._id })
      .sort({ createdAt: -1 })
      .lean();
    const format = String(req.query.format || 'csv').toLowerCase();
    const headers = ['Settlement Ref', 'Gross (INR)', 'Fee (INR)', 'Net Payable (INR)', 'Status', 'UTR / Reference', 'Date'];
    const rows = settlements.map((s: any) => [
      s.settlementRef || String(s._id).slice(-8),
      (((s.grossPaise ?? s.grossAmountPaise) || 0) / 100).toFixed(2),
      ((s.platformFeePaise || 0) / 100).toFixed(2),
      ((s.netPayablePaise || 0) / 100).toFixed(2),
      s.status,
      s.utrNumber || s.payoutRef || '-',
      s.createdAt ? new Date(s.createdAt).toISOString().slice(0, 10) : '-',
    ]);

    if (format === 'pdf') {
      const buf = buildPdfBuffer({
        title: `Wholesaler Payout Statement — ${actor.wholesaler.companyName}`,
        category: 'PAYOUT_STATEMENT',
        dateRangeLabel: 'All Recorded Settlements',
        appliedFiltersLabel: `Wholesaler=${actor.wholesaler.wholesalerCode || actor.wholesaler._id}`,
        generatedAt: new Date().toISOString(),
        summaryItems: [['Total Settlements', settlements.length]],
        headers,
        rows,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-payout-statement.pdf"');
      return res.status(200).send(buf);
    }
    const buf = buildCsvBuffer(headers, rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-payout-statement.csv"');
    return res.status(200).send(buf);
  })
);

router.get(
  '/erp/returns-disputes',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const orders = await Order.find({ sellerType: 'wholesaler', sellerId: w._id }).select('_id orderNumber').lean();
    const orderIds = orders.map((o) => o._id);

    const [returns, b2bDisputes, supportDisputes] = await Promise.all([
      B2BReturn.find({ wholesalerId: w._id }).populate('buyerId', 'fullName mobile').sort({ createdAt: -1 }).lean(),
      B2BDispute.find({ wholesalerId: w._id }).sort({ createdAt: -1 }).lean(),
      SupportDispute.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).lean(),
    ]);

    return ok(res, { returns, b2bDisputes, supportDisputes });
  })
);

router.post(
  '/erp/disputes/:id/respond',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ note: z.string().min(3).max(1000) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_orders');
    const d = await B2BDispute.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!d) throw new AppError(404, 'Dispute not found for wholesaler tenant', 'NOT_FOUND');

    d.history.push({
      status: d.status,
      actorId: actor.actorId,
      actorName: actor.actorName,
      notes: req.body.note,
      timestamp: new Date(),
    });
    await d.save();
    return ok(res, d, 'Response added to dispute');
  })
);

router.patch(
  '/erp/deliveries/:orderId/tracking',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      status: z.enum(['assigned', 'picked_up', 'in_transit', 'delivered', 'exception']),
      trackingCode: z.string().optional(),
      proofUrl: z.string().optional(),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_orders');
    const order = await Order.findOne({ _id: req.params.orderId, sellerType: 'wholesaler', sellerId: actor.wholesaler._id });
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');

    const delivery = await Delivery.findOne({ orderId: order._id });
    if (!delivery) throw new AppError(404, 'No delivery record assigned to this order yet', 'DELIVERY_NOT_FOUND');

    const mappedStatus = (req.body.status === 'exception' ? 'failed' : req.body.status) as 'assigned' | 'picked_up' | 'in_transit' | 'delivered' | 'failed';
    delivery.status = mappedStatus;
    if (req.body.trackingCode) (delivery as any).trackingCode = req.body.trackingCode;
    if (req.body.proofUrl) delivery.proofUrl = req.body.proofUrl;
    delivery.timeline = delivery.timeline || [];
    delivery.timeline.push({
      status: mappedStatus,
      timestamp: new Date(),
      note: req.body.notes || (req.body.trackingCode ? `Tracking: ${req.body.trackingCode}` : `Updated to ${mappedStatus}`),
    });
    await delivery.save();

    if (req.body.status === 'delivered' && order.status !== 'delivered') {
      order.status = 'delivered';
      order.set('b2bFulfillment.deliveryConfirmation.deliveredAt', new Date());
      if (req.body.proofUrl) order.set('b2bFulfillment.deliveryConfirmation.proofUrl', req.body.proofUrl);
      await order.save();
    }

    return ok(res, delivery, 'Shipment tracking updated cleanly');
  })
);

router.get(
  '/erp/growth',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const cutoff30 = new Date(Date.now() - 30 * 86400000);

    const [orders, products, inventories] = await Promise.all([
      Order.find({ sellerType: 'wholesaler', sellerId: w._id, status: { $nin: ['cancelled', 'rejected', 'refunded'] } })
        .select('buyerId totalPaise sellerPayablePaise items createdAt')
        .lean(),
      Product.find({ sellerType: 'wholesaler', sellerId: w._id }).populate('categoryId', 'name').lean(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: w._id }).lean(),
    ]);

    const buyerOrders = new Map<string, number>();
    const recentBuyers = new Set<string>();
    const productSalesQty = new Map<string, number>();
    const catRevenue = new Map<string, number>();
    const prodCatMap = new Map(products.map((p) => [String(p._id), (p.categoryId as unknown as { name?: string })?.name || 'Wholesale']));

    for (const o of orders) {
      const b = String(o.buyerId);
      buyerOrders.set(b, (buyerOrders.get(b) || 0) + 1);
      if (new Date((o as { createdAt?: Date }).createdAt || 0) >= cutoff30) recentBuyers.add(b);
      for (const it of o.items || []) {
        const pid = String(it.productId);
        productSalesQty.set(pid, (productSalesQty.get(pid) || 0) + (it.quantity || 0));
        const c = prodCatMap.get(pid) || 'Wholesale';
        catRevenue.set(c, (catRevenue.get(c) || 0) + (it.lineTotalPaise || 0));
      }
    }

    const totalBuyers = buyerOrders.size;
    const repeatBuyers = Array.from(buyerOrders.values()).filter((c) => c >= 2).length;
    const repeatPurchaseRatePct = totalBuyers ? Math.round((repeatBuyers / totalBuyers) * 100) : 0;
    const totalSalesPaise = orders.reduce((s, o) => s + (o.totalPaise || 0), 0);
    const averageOrderValuePaise = orders.length ? Math.round(totalSalesPaise / orders.length) : 0;

    const invMap = new Map(inventories.map((i) => [String(i.productId), i.availableStock]));
    const slowMovingSkus = products
      .filter((p) => (invMap.get(String(p._id)) || 0) > 0 && (productSalesQty.get(String(p._id)) || 0) <= 1)
      .slice(0, 15)
      .map((p) => ({
        _id: p._id,
        name: p.name,
        sku: p.sku,
        availableStock: invMap.get(String(p._id)) || 0,
        soldQty: productSalesQty.get(String(p._id)) || 0,
      }));

    return ok(res, {
      metrics: {
        totalBuyers,
        repeatBuyers,
        repeatPurchaseRatePct,
        recentActiveBuyers30d: recentBuyers.size,
        averageOrderValuePaise,
        totalValidOrders: orders.length,
        totalSalesPaise,
      },
      bestCategories: Array.from(catRevenue.entries())
        .map(([category, revenuePaise]) => ({ category, revenuePaise }))
        .sort((a, b) => b.revenuePaise - a.revenuePaise),
      slowMovingSkus,
    });
  })
);

export default router;
