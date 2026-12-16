import { Router } from 'express';
import { z } from 'zod';
import { ClientSession, Types } from 'mongoose';
import { authenticate, AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { withTransactionOrFallback } from '../../config/db.js';
import { Inventory, Product, StockMovement } from '../../models/Catalog.js';
import { Cart, Delivery, Order } from '../../models/Orders.js';
import { Shop, Wholesaler } from '../../models/Business.js';
import { Address, User } from '../../models/User.js';
import {
  FinancialLedgerEntry,
  LenderApplication,
  Payment,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
} from '../../models/Finance.js';
import { Coupon, FamilyList, MonthlyBudget, Subscription, SystemSetting } from '../../models/Platform.js';
import { AppError, asyncHandler, ok, parsePagination } from '../../utils/errors.js';
import { applyBps, calculateGstPaise } from '../../utils/money.js';
import { generateRef } from '../../utils/crypto.js';
import { notificationAdapter, paymentGatewayAdapter } from '../../integrations/adapters.js';
import { calculateOrderCommission } from '../../services/commissions.js';
import { publishDomainEvent } from '../../services/events.js';

const router = Router();

/**
 * Atomic inventory reservation preventing overselling even under concurrent checkouts.
 */
export async function reserveInventoryAtomic(params: {
  sellerId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  qty: number;
  actorId: Types.ObjectId | string;
  referenceType: string;
  referenceId: string;
  session?: ClientSession | null;
}) {
  const updated = await Inventory.findOneAndUpdate(
    {
      sellerId: params.sellerId,
      productId: params.productId,
      availableStock: { $gte: params.qty },
    },
    {
      $inc: {
        reservedStock: params.qty,
        availableStock: -params.qty,
      },
    },
    { new: true, session: params.session ?? undefined }
  );

  if (!updated) {
    throw new AppError(409, 'Insufficient available stock for one or more items', 'INSUFFICIENT_STOCK');
  }

  await StockMovement.create(
    [
      {
        inventoryId: updated._id,
        sellerId: params.sellerId,
        productId: params.productId,
        type: 'reserve',
        deltaQty: -params.qty,
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        createdBy: params.actorId,
      },
    ],
    { session: params.session ?? undefined }
  );
  return updated;
}

export async function releaseInventoryAtomic(params: {
  sellerId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  qty: number;
  actorId: Types.ObjectId | string;
  referenceType: string;
  referenceId: string;
  session?: ClientSession | null;
}) {
  const updated = await Inventory.findOneAndUpdate(
    {
      sellerId: params.sellerId,
      productId: params.productId,
      reservedStock: { $gte: params.qty },
    },
    {
      $inc: {
        reservedStock: -params.qty,
        availableStock: params.qty,
      },
    },
    { new: true, session: params.session ?? undefined }
  );
  if (updated) {
    await StockMovement.create(
      [
        {
          inventoryId: updated._id,
          sellerId: params.sellerId,
          productId: params.productId,
          type: 'release',
          deltaQty: params.qty,
          referenceType: params.referenceType,
          referenceId: params.referenceId,
          createdBy: params.actorId,
        },
      ],
      { session: params.session ?? undefined }
    );
  }
}

export async function commitReservedStockAtomic(params: {
  sellerId: Types.ObjectId | string;
  productId: Types.ObjectId | string;
  qty: number;
  actorId: Types.ObjectId | string;
  referenceType: string;
  referenceId: string;
}) {
  const updated = await Inventory.findOneAndUpdate(
    {
      sellerId: params.sellerId,
      productId: params.productId,
      reservedStock: { $gte: params.qty },
      totalStock: { $gte: params.qty },
    },
    {
      $inc: {
        reservedStock: -params.qty,
        totalStock: -params.qty,
      },
    },
    { new: true }
  );
  if (updated) {
    await StockMovement.create({
      inventoryId: updated._id,
      sellerId: params.sellerId,
      productId: params.productId,
      type: 'sale',
      deltaQty: -params.qty,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
      createdBy: params.actorId,
    });
  }
}

// ---------- CART ----------
router.get(
  '/carts',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const mode = req.query.mode === 'b2b' ? 'b2b' : 'b2c';
    const requestedPincode = req.query.pincode ? String(req.query.pincode).trim() : '';
    let activePincode = /^\d{6}$/.test(requestedPincode) ? requestedPincode : '';
    if (!activePincode) {
      const [u, defAddr] = await Promise.all([
        User.findById(req.user!._id).select('deliveryLocation').lean(),
        Address.findOne({ userId: req.user!._id }).sort({ isDefault: -1 }).lean(),
      ]);
      activePincode = u?.deliveryLocation?.pincode || defAddr?.pincode || '';
    }

    const cart = await Cart.findOne({ userId: req.user!._id, mode }).populate('items.productId').lean();
    if (!cart) {
      return ok(res, { mode, activePincode: activePincode || null, items: [], shopGroups: [], subtotalPaise: 0, hasUnavailableItems: false });
    }

    const sellerIds = [...new Set(cart.items.map((i) => String(i.sellerId)))];
    const [shops, wholesalers] = await Promise.all([
      Shop.find({ _id: { $in: sellerIds } }).select('name slug minOrderPaise deliveryFeePaise freeDeliveryAbovePaise serviceablePincodes').lean(),
      Wholesaler.find({ _id: { $in: sellerIds } }).select('companyName slug minOrderPaise deliveryChargePaise freeDeliveryAbovePaise serviceablePincodes').lean(),
    ]);
    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const wsMap = new Map(wholesalers.map((w) => [String(w._id), w]));

    let subtotalPaise = 0;
    let hasUnavailableItems = false;
    const groupsMap = new Map<
      string,
      {
        sellerId: string;
        sellerName: string;
        serviceablePincodes: string[];
        isServiceableForPincode: boolean;
        items: unknown[];
        subtotalPaise: number;
      }
    >();

    for (const item of cart.items) {
      const prod = item.productId as unknown as {
        _id: Types.ObjectId;
        name: string;
        brand: string;
        images: string[];
        packSize: string;
        unit: string;
        sellingPricePaise: number;
        wholesalePricePaise?: number;
        mrpPaise: number;
        gstBps: number;
        moq: number;
      };
      if (!prod) continue;
      const unitPrice = mode === 'b2b' ? prod.wholesalePricePaise ?? prod.sellingPricePaise : prod.sellingPricePaise;
      const lineTotal = unitPrice * item.quantity;
      subtotalPaise += lineTotal;
      const sid = String(item.sellerId);
      if (!groupsMap.has(sid)) {
        const s = shopMap.get(sid);
        const w = wsMap.get(sid);
        const pins = s?.serviceablePincodes || w?.serviceablePincodes || [];
        const isServiceableForPincode = !activePincode || pins.includes(activePincode);
        if (!isServiceableForPincode) hasUnavailableItems = true;
        groupsMap.set(sid, {
          sellerId: sid,
          sellerName: s?.name || w?.companyName || 'Seller',
          serviceablePincodes: pins,
          isServiceableForPincode,
          items: [],
          subtotalPaise: 0,
        });
      }
      const grp = groupsMap.get(sid)!;
      grp.items.push({
        productId: prod._id,
        name: prod.name,
        brand: prod.brand,
        image: prod.images?.[0],
        packSize: prod.packSize,
        unit: prod.unit,
        quantity: item.quantity,
        unitPricePaise: unitPrice,
        mrpPaise: prod.mrpPaise,
        lineTotalPaise: lineTotal,
        isAvailableForPincode: grp.isServiceableForPincode,
      });
      grp.subtotalPaise += lineTotal;
    }

    return ok(res, {
      mode,
      activePincode: activePincode || null,
      couponCode: cart.couponCode,
      items: cart.items,
      shopGroups: Array.from(groupsMap.values()),
      subtotalPaise,
      hasUnavailableItems,
      multiSellerSplitCount: groupsMap.size,
    });
  })
);

router.post(
  '/carts/items',
  authenticate,
  validate(
    z.object({
      mode: z.enum(['b2c', 'b2b']).default('b2c'),
      productId: z.string(),
      quantity: z.number().int().min(1).max(10000).default(1),
      pincode: z.string().regex(/^\d{6}$/).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { mode, productId, quantity, pincode } = req.body;
    const product = await Product.findById(productId);
    if (!product || !product.isActive) {
      throw new AppError(404, 'Product unavailable', 'PRODUCT_UNAVAILABLE');
    }
    if (pincode) {
      const sellerPins =
        product.sellerType === 'wholesaler'
          ? (await Wholesaler.findById(product.sellerId).select('serviceablePincodes').lean())?.serviceablePincodes || []
          : (await Shop.findById(product.sellerId).select('serviceablePincodes').lean())?.serviceablePincodes || [];
      if (!sellerPins.includes(pincode)) {
        throw new AppError(
          400,
          'Sorry! This product is currently unavailable for delivery to your pincode.',
          'PINCODE_NOT_SERVICEABLE'
        );
      }
    }
    const inv = await Inventory.findOne({ sellerId: product.sellerId, productId: product._id });
    if (!inv || inv.availableStock < quantity) {
      throw new AppError(409, 'Requested quantity exceeds available stock', 'INSUFFICIENT_STOCK');
    }

    let cart = await Cart.findOne({ userId: req.user!._id, mode });
    if (!cart) {
      cart = await Cart.create({
        userId: req.user!._id,
        mode,
        items: [{ productId: product._id, sellerType: product.sellerType, sellerId: product.sellerId, quantity, addedAt: new Date() }],
      });
    } else {
      const idx = cart.items.findIndex((i) => String(i.productId) === String(product._id));
      if (idx >= 0) {
        const nextQty = cart.items[idx].quantity + quantity;
        if (inv.availableStock < nextQty) {
          throw new AppError(409, 'Requested total exceeds available stock', 'INSUFFICIENT_STOCK');
        }
        cart.items[idx].quantity = nextQty;
      } else {
        cart.items.push({ productId: product._id, sellerType: product.sellerType, sellerId: product.sellerId, quantity, addedAt: new Date() });
      }
      await cart.save();
    }
    return ok(res, cart, 'Item added to cart');
  })
);

router.patch(
  '/carts/items/:productId',
  authenticate,
  validate(
    z.object({
      mode: z.enum(['b2c', 'b2b']).default('b2c'),
      quantity: z.number().int().min(0).max(10000),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { mode, quantity } = req.body;
    const cart = await Cart.findOne({ userId: req.user!._id, mode });
    if (!cart) throw new AppError(404, 'Cart not found', 'NOT_FOUND');

    if (quantity === 0) {
      cart.items = cart.items.filter((i) => String(i.productId) !== req.params.productId);
    } else {
      const item = cart.items.find((i) => String(i.productId) === req.params.productId);
      if (!item) throw new AppError(404, 'Item not in cart', 'NOT_FOUND');
      const inv = await Inventory.findOne({ sellerId: item.sellerId, productId: item.productId });
      if (!inv || inv.availableStock < quantity) {
        throw new AppError(409, 'Insufficient stock', 'INSUFFICIENT_STOCK');
      }
      item.quantity = quantity;
    }
    await cart.save();
    return ok(res, cart, 'Cart updated');
  })
);

router.delete(
  '/carts',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const mode = req.query.mode === 'b2b' ? 'b2b' : 'b2c';
    await Cart.deleteOne({ userId: req.user!._id, mode });
    return ok(res, { cleared: true });
  })
);

// ---------- B2C CHECKOUT (SPLITS BY SHOP AUTOMATICALLY) ----------
const b2cCheckoutSchema = z.object({
  addressId: z.string(),
  paymentMode: z.enum(['upi', 'card', 'netbanking', 'gateway', 'cash', 'shopkeeper_credit', 'lender_financing']),
  fulfillmentType: z.enum(['shop_delivery', 'platform_delivery', 'store_pickup']).default('shop_delivery'),
  substitutionPreference: z.enum(['accept_similar', 'contact_before_replace', 'cancel_item']).default('contact_before_replace'),
  couponCode: z.string().optional(),
  lenderApplicationId: z.string().optional(),
  idempotencyKey: z.string().min(8).max(100),
});

router.post(
  '/orders/b2c/checkout',
  authenticate,
  validate(b2cCheckoutSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = req.body;
    const existingOrders = await Order.find({ idempotencyKey: body.idempotencyKey, buyerId: req.user!._id });
    if (existingOrders.length > 0) {
      return ok(res, { orders: existingOrders, idempotentReplay: true }, 'Order already placed');
    }

    const address = await Address.findOne({ _id: body.addressId, userId: req.user!._id });
    if (!address) throw new AppError(404, 'Delivery address not found', 'ADDRESS_NOT_FOUND');

    const cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2c' });
    if (!cart || cart.items.length === 0) {
      throw new AppError(400, 'Your B2C cart is empty', 'EMPTY_CART');
    }

    // Group items by shopId (one shop per order invariant)
    const itemsByShop = new Map<string, typeof cart.items>();
    for (const item of cart.items) {
      const sid = String(item.sellerId);
      if (!itemsByShop.has(sid)) itemsByShop.set(sid, []);
      itemsByShop.get(sid)!.push(item);
    }

    if (itemsByShop.size > 1 && body.paymentMode === 'shopkeeper_credit') {
      throw new AppError(
        400,
        'Shopkeeper credit applies per individual shop. Please checkout each shop separately when paying with shopkeeper credit.',
        'CREDIT_SINGLE_SHOP_ONLY'
      );
    }

    let coupon: InstanceType<typeof Coupon> | null = null;
    if (body.couponCode) {
      const now = new Date();
      coupon = await Coupon.findOne({
        code: body.couponCode.toUpperCase(),
        isActive: true,
        validFrom: { $lte: now },
        validUntil: { $gte: now },
      });
      if (!coupon) throw new AppError(400, 'Invalid or expired coupon code', 'INVALID_COUPON');
    }

    const createdOrders = [];
    const paymentActions = [];
    const reservedTracker: { sellerId: Types.ObjectId; productId: Types.ObjectId; qty: number; orderNum: string }[] = [];

    try {
      for (const [shopId, shopItems] of itemsByShop.entries()) {
        const shop = await Shop.findById(shopId);
        if (!shop || shop.approvalStatus !== 'approved') {
          throw new AppError(400, 'One of the selected shops is currently unavailable', 'SHOP_UNAVAILABLE');
        }
        if (body.fulfillmentType !== 'store_pickup' && !shop.serviceablePincodes.includes(address.pincode)) {
          throw new AppError(
            400,
            `Shop "${shop.name}" does not deliver to pincode ${address.pincode}`,
            'PINCODE_NOT_SERVICEABLE'
          );
        }

        const orderNumber = generateRef('ORD');
        let subtotalPaise = 0;
        let taxPaise = 0;
        const orderLines = [];

        for (const ci of shopItems) {
          const prod = await Product.findOne({ _id: ci.productId, sellerId: shop._id, isActive: true });
          if (!prod) throw new AppError(404, 'Product no longer available', 'PRODUCT_UNAVAILABLE');

          await reserveInventoryAtomic({
            sellerId: shop._id,
            productId: prod._id,
            qty: ci.quantity,
            actorId: req.user!._id,
            referenceType: 'Order',
            referenceId: orderNumber,
          });
          reservedTracker.push({ sellerId: shop._id, productId: prod._id, qty: ci.quantity, orderNum: orderNumber });

          const lineBase = prod.sellingPricePaise * ci.quantity;
          const lineTax = calculateGstPaise(lineBase, prod.gstBps);
          subtotalPaise += lineBase;
          taxPaise += lineTax;

          orderLines.push({
            productId: prod._id,
            name: prod.name,
            sku: prod.sku,
            unit: prod.unit,
            packSize: prod.packSize,
            quantity: ci.quantity,
            unitPricePaise: prod.sellingPricePaise,
            gstBps: prod.gstBps,
            taxPaise: lineTax,
            lineTotalPaise: lineBase + lineTax,
            appliedPricingTier: 'retail',
          });
        }

        if (subtotalPaise < shop.minOrderPaise) {
          throw new AppError(
            400,
            `Minimum order for ${shop.name} is ₹${(shop.minOrderPaise / 100).toFixed(2)}`,
            'MIN_ORDER_NOT_MET'
          );
        }

        let discountPaise = 0;
        if (coupon && subtotalPaise >= coupon.minOrderPaise) {
          discountPaise =
            coupon.discountType === 'flat'
              ? coupon.discountValue
              : applyBps(subtotalPaise, coupon.discountValue);
          if (coupon.maxDiscountPaise) {
            discountPaise = Math.min(discountPaise, coupon.maxDiscountPaise);
          }
          discountPaise = Math.min(discountPaise, subtotalPaise);
        }

        const deliveryFeePaise =
          body.fulfillmentType === 'store_pickup' || subtotalPaise >= shop.freeDeliveryAbovePaise
            ? 0
            : shop.deliveryFeePaise;
        const comm = await calculateOrderCommission({
          channel: 'b2c',
          sellerId: shop._id,
          orderNumber,
          grossOrderPaise: subtotalPaise,
          discountPaise,
          taxPaise,
          deliveryChargesPaise: deliveryFeePaise,
        });
        const platformFeePaise = comm.platformFeePaise;
        const totalPaise = subtotalPaise - discountPaise + taxPaise + deliveryFeePaise;
        const sellerPayablePaise = comm.sellerPayablePaise;

        let paymentStatus: 'pending' | 'authorized' | 'paid' = 'pending';

        if (body.paymentMode === 'shopkeeper_credit') {
          if (!shop.creditEnabled) {
            throw new AppError(400, `${shop.name} does not allow credit orders`, 'CREDIT_DISABLED');
          }
          const acct = await ShopkeeperCreditAccount.findOne({ shopId: shop._id, customerId: req.user!._id });
          if (!acct || acct.status !== 'active' || !acct.isCustomerVerified) {
            throw new AppError(403, 'You do not have an approved active Khata credit account with this shop', 'CREDIT_NOT_APPROVED');
          }
          if (acct.outstandingPaise + totalPaise > acct.creditLimitPaise) {
            throw new AppError(
              400,
              `Insufficient remaining shopkeeper credit limit. Remaining: ₹${((acct.creditLimitPaise - acct.outstandingPaise) / 100).toFixed(2)}`,
              'CREDIT_LIMIT_EXCEEDED'
            );
          }
          const balanceBefore = acct.outstandingPaise;
          acct.outstandingPaise += totalPaise;
          acct.nextDueDate = new Date(Date.now() + acct.durationDays * 86400000);
          await acct.save();

          const txnRef = generateRef('KHT');
          await ShopkeeperCreditTransaction.create({
            transactionRef: txnRef,
            accountId: acct._id,
            shopId: shop._id,
            customerId: req.user!._id,
            type: 'credit_sale',
            amountPaise: totalPaise,
            balanceBeforePaise: balanceBefore,
            balanceAfterPaise: acct.outstandingPaise,
            dueDate: acct.nextDueDate,
            notes: `Credit purchase for order ${orderNumber}`,
            createdBy: req.user!._id,
          });
          await FinancialLedgerEntry.create({
            entryRef: generateRef('LDG'),
            domain: 'shopkeeper_credit',
            accountId: String(acct._id),
            debitPaise: totalPaise,
            creditPaise: 0,
            referenceType: 'Order',
            referenceId: orderNumber,
            description: `Shopkeeper credit sale ${orderNumber}`,
          });
          paymentStatus = 'authorized';
        } else if (body.paymentMode === 'lender_financing') {
          if (!body.lenderApplicationId) {
            throw new AppError(400, 'Approved lender application ID is required', 'LENDER_APP_REQUIRED');
          }
          const loan = await LenderApplication.findOne({
            _id: body.lenderApplicationId,
            applicantId: req.user!._id,
            status: { $in: ['approved', 'disbursed'] },
          });
          if (!loan || loan.approvedLimitPaise < totalPaise) {
            throw new AppError(400, 'Lender application is not approved or limit insufficient', 'LENDER_NOT_APPROVED');
          }
          paymentStatus = loan.status === 'disbursed' ? 'paid' : 'authorized';
        }

        const orderIdempotencyKey =
          itemsByShop.size === 1 ? body.idempotencyKey : `${body.idempotencyKey}:${shopId}`;

        const order = await Order.create({
          orderNumber,
          orderType: 'b2c',
          buyerId: req.user!._id,
          sellerType: 'shop',
          sellerId: shop._id,
          items: orderLines,
          status: 'pending',
          statusHistory: [{ status: 'pending', timestamp: new Date(), updatedBy: req.user!._id, note: 'Order placed' }],
          paymentMode: body.paymentMode,
          paymentStatus,
          fulfillmentType: body.fulfillmentType,
          deliveryAddress: {
            recipientName: address.recipientName,
            mobile: address.mobile,
            line1: address.line1,
            pincode: address.pincode,
            city: address.city,
            state: address.state,
          },
          substitutionPreference: body.substitutionPreference,
          couponCode: coupon?.code,
          subtotalPaise,
          discountPaise,
          taxPaise,
          deliveryFeePaise,
          platformFeePaise,
          sellerPayablePaise,
          totalPaise,
          idempotencyKey: orderIdempotencyKey,
        });

        await Delivery.create({
          deliveryRef: generateRef('DLV'),
          orderId: order._id,
          orderType: 'b2c',
          sellerId: shop._id,
          buyerId: req.user!._id,
          status: 'unassigned',
          pickupAddress: `${shop.name}, ${shop.address}, ${shop.pincode}`,
          dropAddress: `${address.line1}, ${address.city} - ${address.pincode}`,
          pincode: address.pincode,
          deliveryChargePaise: deliveryFeePaise,
          partnerEarningPaise: Math.max(2000, Math.round(deliveryFeePaise * 0.8)),
          timeline: [{ status: 'unassigned', timestamp: new Date(), note: 'Delivery record created' }],
        });

        if (['upi', 'card', 'netbanking', 'gateway'].includes(body.paymentMode)) {
          const paymentRef = generateRef('PAY');
          const gw = await paymentGatewayAdapter.initiateGatewayOrder({
            paymentRef,
            amountPaise: totalPaise,
            orderNumber,
          });
          const pay = await Payment.create({
            paymentRef,
            idempotencyKey: `pay_${orderIdempotencyKey}`,
            orderId: order._id,
            payerId: req.user!._id,
            mode: body.paymentMode,
            amountPaise: totalPaise,
            status: 'pending',
            gatewayOrderId: gw.gatewayOrderId,
            isSandbox: gw.isSandbox,
          });
          paymentActions.push({ orderId: order._id, orderNumber, paymentRef: pay.paymentRef, gateway: gw });
        }

        await notificationAdapter.notify({
          userId: shop.ownerId,
          event: 'NEW_ORDER',
          title: `New Order ${orderNumber}`,
          message: `You received a new B2C order worth ₹${(totalPaise / 100).toFixed(2)}`,
          metadata: { orderId: order._id },
        });

        await publishDomainEvent({
          eventType: 'ORDER_CREATED',
          aggregateType: 'Order',
          aggregateId: String(order._id),
          payload: { orderNumber, orderType: 'b2c', totalPaise, sellerId: String(shop._id) },
          targetRoles: ['super_admin', 'operations_manager'],
          targetUserIds: [String(req.user!._id), String(shop.ownerId)],
        });

        createdOrders.push(order);
      }
    } catch (err) {
      // Compensate any reserved stock if multi-shop loop failed mid-way
      for (const r of reservedTracker) {
        await releaseInventoryAtomic({
          sellerId: r.sellerId,
          productId: r.productId,
          qty: r.qty,
          actorId: req.user!._id,
          referenceType: 'OrderRollback',
          referenceId: r.orderNum,
        });
      }
      throw err;
    }

    if (coupon) {
      await Coupon.updateOne({ _id: coupon._id }, { $inc: { usedCount: 1 } });
    }
    cart.items = [];
    cart.couponCode = undefined;
    await cart.save();

    await recordAudit({
      actorId: req.user!._id,
      actorRole: req.user!.activeRole,
      action: 'B2C_CHECKOUT_COMPLETED',
      resourceType: 'Order',
      resourceId: createdOrders.map((o) => o.orderNumber).join(','),
      req,
    });

    return ok(
      res,
      {
        orders: createdOrders,
        splitOrderCount: createdOrders.length,
        paymentActions,
      },
      createdOrders.length > 1
        ? `Cart split into ${createdOrders.length} independent shop orders`
        : 'Order placed successfully',
      201
    );
  })
);

router.get(
  '/orders/my',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const filter: Record<string, unknown> = { buyerId: req.user!._id };
    if (req.query.orderType) filter.orderType = req.query.orderType;
    if (req.query.status) filter.status = req.query.status;

    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);
    return ok(res, { items: orders, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  })
);

router.get(
  '/orders/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findById(req.params.id).lean();
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    const isBuyer = String(order.buyerId) === String(req.user!._id);
    const isAdmin = req.user!.roles.includes('super_admin');
    if (!isBuyer && !isAdmin) {
      // Check seller ownership
      const shop = await Shop.findOne({ _id: order.sellerId, ownerId: req.user!._id });
      if (!shop) throw new AppError(403, 'Access denied to this order', 'FORBIDDEN');
    }
    const delivery = await Delivery.findOne({ orderId: order._id }).lean();
    const payments = await Payment.find({ orderId: order._id }).lean();
    return ok(res, { order, delivery, payments });
  })
);

router.post(
  '/orders/:id/cancel',
  authenticate,
  validate(z.object({ reason: z.string().min(3).max(300).default('Cancelled by customer') })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id });
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    if (!['pending', 'accepted', 'confirmed'].includes(order.status)) {
      throw new AppError(400, `Cannot cancel order in status ${order.status}`, 'CANNOT_CANCEL');
    }

    await withTransactionOrFallback(async (session) => {
      for (const item of order.items) {
        await releaseInventoryAtomic({
          sellerId: order.sellerId,
          productId: item.productId,
          qty: item.quantity,
          actorId: req.user!._id,
          referenceType: 'OrderCancellation',
          referenceId: order.orderNumber,
          session,
        });
      }
      order.status = 'cancelled';
      order.cancellationReason = req.body.reason;
      order.statusHistory.push({
        status: 'cancelled',
        timestamp: new Date(),
        updatedBy: req.user!._id,
        note: req.body.reason,
      });
      await order.save({ session: session ?? undefined });
    });

    await publishDomainEvent({
      eventType: 'ORDER_CANCELLED',
      aggregateType: 'Order',
      aggregateId: String(order._id),
      targetRoles: ['super_admin', 'admin', 'operations_manager'],
      payload: {
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        sellerId: String(order.sellerId),
        reason: req.body.reason,
      },
    });

    return ok(res, order, 'Order cancelled and reserved stock released');
  })
);

router.post(
  '/orders/:id/reorder',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user!._id });
    if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
    const mode = order.orderType;
    let cart = await Cart.findOne({ userId: req.user!._id, mode });
    if (!cart) cart = await Cart.create({ userId: req.user!._id, mode, items: [] });

    for (const item of order.items) {
      const inv = await Inventory.findOne({ sellerId: order.sellerId, productId: item.productId });
      if (!inv || inv.availableStock < 1) continue;
      const qty = Math.min(item.quantity, inv.availableStock);
      const existing = cart.items.find((ci) => String(ci.productId) === String(item.productId));
      if (existing) existing.quantity = Math.min(existing.quantity + qty, inv.availableStock);
      else {
        cart.items.push({
          productId: item.productId,
          sellerType: order.sellerType,
          sellerId: order.sellerId,
          quantity: qty,
          addedAt: new Date(),
        });
      }
    }
    await cart.save();
    return ok(res, cart, 'Previous items added to cart');
  })
);

// ---------- CUSTOMER SPECIAL FEATURES (Family List, Monthly Planner, Subscriptions) ----------
router.get(
  '/customer/family-lists',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const lists = await FamilyList.find({
      $or: [{ ownerId: req.user!._id }, { sharedWithMobiles: req.user!.mobile }],
    }).sort({ updatedAt: -1 });
    return ok(res, lists);
  })
);

router.post(
  '/customer/family-lists',
  authenticate,
  validate(
    z.object({
      name: z.string().min(2).max(80),
      sharedWithMobiles: z.array(z.string().regex(/^[6-9]\d{9}$/)).default([]),
      items: z
        .array(
          z.object({
            productId: z.string().optional(),
            name: z.string().min(1),
            quantity: z.number().min(1).default(1),
            unit: z.string().default('pack'),
          })
        )
        .default([]),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const list = await FamilyList.create({
      ownerId: req.user!._id,
      name: req.body.name,
      sharedWithMobiles: req.body.sharedWithMobiles,
      items: req.body.items.map((i: { productId?: string; name: string; quantity: number; unit: string }) => ({
        ...i,
        addedByName: req.user!.fullName,
        isChecked: false,
      })),
    });
    return ok(res, list, 'Family grocery list created', 201);
  })
);

router.post(
  '/customer/family-lists/:id/items',
  authenticate,
  validate(
    z.object({
      productId: z.string().optional(),
      name: z.string().min(1),
      quantity: z.number().min(1).default(1),
      unit: z.string().default('pack'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const list = await FamilyList.findOne({
      _id: req.params.id,
      $or: [{ ownerId: req.user!._id }, { sharedWithMobiles: req.user!.mobile }],
    });
    if (!list) throw new AppError(404, 'Family list not found', 'NOT_FOUND');
    list.items.push({ ...req.body, addedByName: req.user!.fullName, isChecked: false });
    await list.save();
    return ok(res, list, 'Item added to family list');
  })
);

router.get(
  '/customer/monthly-planner',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const monthKey = String(req.query.month || new Date().toISOString().slice(0, 7));
    const [year, month] = monthKey.split('-').map(Number);
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 1));

    const [budgetDoc, orders] = await Promise.all([
      MonthlyBudget.findOne({ userId: req.user!._id, monthKey }),
      Order.find({
        buyerId: req.user!._id,
        orderType: 'b2c',
        status: { $nin: ['cancelled', 'rejected', 'refunded'] },
        createdAt: { $gte: start, $lt: end },
      }).lean(),
    ]);

    const spentPaise = orders.reduce((acc, o) => acc + o.totalPaise, 0);
    const budgetPaise = budgetDoc?.budgetPaise ?? 800000; // Default ₹8,000
    const remainingPaise = Math.max(0, budgetPaise - spentPaise);

    const byDay: Record<string, number> = {};
    for (const o of orders) {
      const day = new Date((o as unknown as { createdAt: Date }).createdAt).toISOString().slice(0, 10);
      byDay[day] = (byDay[day] || 0) + o.totalPaise;
    }

    return ok(res, {
      monthKey,
      budgetPaise,
      spentPaise,
      remainingPaise,
      orderCount: orders.length,
      dailyExpenditure: Object.entries(byDay).map(([date, amountPaise]) => ({ date, amountPaise })),
    });
  })
);

router.put(
  '/customer/monthly-planner',
  authenticate,
  validate(z.object({ monthKey: z.string().regex(/^\d{4}-\d{2}$/), budgetPaise: z.number().int().min(0) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doc = await MonthlyBudget.findOneAndUpdate(
      { userId: req.user!._id, monthKey: req.body.monthKey },
      { budgetPaise: req.body.budgetPaise },
      { new: true, upsert: true }
    );
    return ok(res, doc, 'Monthly budget updated');
  })
);

router.get(
  '/customer/subscriptions',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const subs = await Subscription.find({ userId: req.user!._id })
      .populate('productId', 'name packSize sellingPricePaise images')
      .populate('shopId', 'name')
      .sort({ createdAt: -1 });
    return ok(res, subs);
  })
);

router.post(
  '/customer/subscriptions',
  authenticate,
  validate(
    z.object({
      shopId: z.string(),
      productId: z.string(),
      quantity: z.number().int().min(1).default(1),
      frequency: z.enum(['daily', 'alternate_days', 'weekly', 'monthly']).default('daily'),
      deliveryAddressId: z.string(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const sub = await Subscription.create({
      userId: req.user!._id,
      ...req.body,
      nextDeliveryDate: new Date(Date.now() + 86400000),
    });
    return ok(res, sub, 'Subscription created', 201);
  })
);

router.patch(
  '/customer/subscriptions/:id',
  authenticate,
  validate(z.object({ status: z.enum(['active', 'paused', 'cancelled']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const sub = await Subscription.findOneAndUpdate(
      { _id: req.params.id, userId: req.user!._id },
      { status: req.body.status },
      { new: true }
    );
    if (!sub) throw new AppError(404, 'Subscription not found', 'NOT_FOUND');
    return ok(res, sub, 'Subscription status updated');
  })
);

// ---------- CUSTOMER DIGITAL KHATA VIEW & REPAYMENT ----------
router.get(
  '/khata/my',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const accounts = await ShopkeeperCreditAccount.find({ customerId: req.user!._id })
      .populate('shopId', 'name slug mobile pincode')
      .lean();
    const txns = await ShopkeeperCreditTransaction.find({ customerId: req.user!._id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const totalOutstandingPaise = accounts.reduce((sum, a) => sum + a.outstandingPaise, 0);
    return ok(res, { accounts, transactions: txns, totalOutstandingPaise });
  })
);

router.post(
  '/khata/my/:accountId/repay',
  authenticate,
  validate(
    z.object({
      amountPaise: z.number().int().positive(),
      paymentMethod: z.enum(['upi', 'card', 'netbanking', 'cash']).default('upi'),
      paymentReference: z.string().min(3).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const acct = await ShopkeeperCreditAccount.findOne({ _id: req.params.accountId, customerId: req.user!._id });
    if (!acct) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');
    if (req.body.amountPaise > acct.outstandingPaise) {
      throw new AppError(400, 'Repayment exceeds outstanding balance', 'OVERPAYMENT');
    }

    const before = acct.outstandingPaise;
    acct.outstandingPaise -= req.body.amountPaise;
    await acct.save();

    const txnRef = generateRef('KHT-RPY');
    const txn = await ShopkeeperCreditTransaction.create({
      transactionRef: txnRef,
      accountId: acct._id,
      shopId: acct.shopId,
      customerId: acct.customerId,
      type: 'repayment',
      amountPaise: req.body.amountPaise,
      balanceBeforePaise: before,
      balanceAfterPaise: acct.outstandingPaise,
      paymentMethod: req.body.paymentMethod,
      paymentReference: req.body.paymentReference || generateRef('UPI'),
      notes: 'Customer Khata repayment',
      createdBy: req.user!._id,
    });

    await FinancialLedgerEntry.create({
      entryRef: generateRef('LDG'),
      domain: 'shopkeeper_credit',
      accountId: String(acct._id),
      debitPaise: 0,
      creditPaise: req.body.amountPaise,
      referenceType: 'ShopkeeperCreditTransaction',
      referenceId: txnRef,
      description: `Customer repayment ${txnRef}`,
    });

    await publishDomainEvent({
      eventType: 'CREDIT_REPAID',
      aggregateType: 'ShopkeeperCreditAccount',
      aggregateId: String(acct._id),
      targetUserIds: [String(acct.customerId)],
      targetRoles: ['super_admin', 'admin', 'finance_manager', 'retail_shopkeeper'],
      payload: {
        accountId: String(acct._id),
        txnRef,
        amountPaise: req.body.amountPaise,
        outstandingPaise: acct.outstandingPaise,
      },
    });

    return ok(res, { account: acct, transaction: txn }, 'Repayment recorded');
  })
);

export default router;
