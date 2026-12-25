import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, optionalAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { PincodeServiceArea, Shop, Wholesaler } from '../../models/Business.js';
import { Address, User } from '../../models/User.js';
import { Notification, SupportTicket, Coupon } from '../../models/Platform.js';
import { Inventory, Product } from '../../models/Catalog.js';
import { calculateDiscountPct } from '../../utils/money.js';
import { Refund, WalletTransaction } from '../../models/Finance.js';
import { Cart } from '../../models/Orders.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { generateRef } from '../../utils/crypto.js';
import { checkLocationServiceability } from '../../services/locationService.js';
import { buildCustomerDashboardOverview } from '../../services/customerDashboardService.js';
import { publishDomainEvent } from '../../services/events.js';
import {
  CouponRedemption,
  LoyaltyAccount,
  LoyaltyCampaign,
  LoyaltyTransaction,
  ReferralCampaign,
  ReferralCode,
  ReferralTransaction,
} from '../../models/CustomerPromotions.js';
import { getOrCreateLoyaltyAccount, syncPromotionLifecycles } from '../../services/promotionEngine.js';

const router = Router();

const addressSchema = z.object({
  label: z.string().min(1).max(40).default('Home'),
  recipientName: z.string().min(2).max(100),
  mobile: z.string().regex(/^[6-9]\d{9}$/),
  line1: z.string().min(3),
  line2: z.string().optional(),
  landmark: z.string().optional(),
  pincode: z.string().regex(/^\d{6}$/),
  city: z.string().default('Bhopal'),
  state: z.string().default('Madhya Pradesh'),
  addressType: z.enum(['home', 'office', 'other', 'business', 'warehouse']).default('home'),
  lat: z.number().optional(),
  lng: z.number().optional(),
  isDefault: z.boolean().default(false),
});

router.get(
  '/customer/delivery-location',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    let pincode = req.query.pincode ? String(req.query.pincode).trim() : '';
    let areaName = '';
    let city = '';
    let state = '';
    let source: 'saved' | 'default_address' | 'query' | 'fallback' = 'fallback';

    if (req.user) {
      if (req.user.deliveryLocation?.pincode && /^\d{6}$/.test(req.user.deliveryLocation.pincode)) {
        pincode = req.user.deliveryLocation.pincode;
        areaName = req.user.deliveryLocation.areaName || '';
        city = req.user.deliveryLocation.city || '';
        state = req.user.deliveryLocation.state || '';
        source = 'saved';
      } else {
        const defAddr = await Address.findOne({ userId: req.user._id }).sort({ isDefault: -1, createdAt: -1 }).lean();
        if (defAddr && /^\d{6}$/.test(defAddr.pincode)) {
          pincode = defAddr.pincode;
          areaName = defAddr.line1;
          city = defAddr.city;
          state = defAddr.state;
          source = 'default_address';
        }
      }
    } else if (/^\d{6}$/.test(pincode)) {
      source = 'query';
    }

    if (!/^\d{6}$/.test(pincode)) {
      return ok(res, {
        pincode: '',
        areaName: '',
        city: '',
        state: '',
        source: 'unset',
        shopCount: 0,
        wholesalerCount: 0,
        isServiceable: false,
      });
    }

    const [svc, area] = await Promise.all([
      checkLocationServiceability({ pincode, portal: 'b2c' }),
      PincodeServiceArea.findOne({ pincode }).lean(),
    ]);

    return ok(res, {
      pincode,
      areaName: areaName || area?.areaName || svc.area?.name || `Pincode ${pincode}`,
      city: city || area?.city || svc.city?.name || '',
      state: state || area?.state || svc.state?.name || '',
      source,
      shopCount: svc.retailersCount,
      wholesalerCount: svc.wholesalersCount,
      isServiceable: svc.isServiceable,
      zone: svc.zone,
      estimatedDeliveryMins: svc.estimatedDeliveryMins,
      deliveryChargePaise: svc.deliveryChargePaise,
      freeDeliveryAbovePaise: svc.freeDeliveryAbovePaise,
      b2cEnabled: svc.b2cEnabled,
    });
  })
);

router.post(
  '/customer/delivery-location',
  optionalAuth,
  validate(
    z.object({
      pincode: z.string().regex(/^\d{6}$/, 'Enter a valid 6-digit Indian pincode'),
      areaName: z.string().max(120).optional(),
      city: z.string().max(80).optional(),
      state: z.string().max(80).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pincode = String(req.body.pincode).trim();
    const [svc, area] = await Promise.all([
      checkLocationServiceability({ pincode, portal: 'b2c' }),
      PincodeServiceArea.findOne({ pincode }).lean(),
    ]);

    const areaName = req.body.areaName?.trim() || area?.areaName || svc.area?.name || `Area ${pincode}`;
    const city = req.body.city?.trim() || area?.city || svc.city?.name || 'India';
    const state = req.body.state?.trim() || area?.state || svc.state?.name || '';

    if (req.user) {
      await User.updateOne(
        { _id: req.user._id },
        {
          $set: {
            deliveryLocation: {
              pincode,
              areaName,
              city,
              state,
              updatedAt: new Date(),
            },
          },
        }
      );
    }

    return ok(res, {
      pincode,
      areaName,
      city,
      state,
      shopCount: svc.retailersCount,
      wholesalerCount: svc.wholesalersCount,
      isServiceable: svc.isServiceable,
      zone: svc.zone,
      estimatedDeliveryMins: svc.estimatedDeliveryMins,
      deliveryChargePaise: svc.deliveryChargePaise,
      freeDeliveryAbovePaise: svc.freeDeliveryAbovePaise,
      persisted: Boolean(req.user),
    }, 'Delivery location updated');
  })
);

router.get(
  '/customer/dashboard/overview',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const data = await buildCustomerDashboardOverview({
      customerId: req.user!._id,
      range: req.query.range ? String(req.query.range) : 'all',
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
    });
    return ok(res, data);
  })
);

router.get(
  '/customer/dashboard/stats',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const data = await buildCustomerDashboardOverview({
      customerId: req.user!._id,
      range: req.query.range ? String(req.query.range) : 'all',
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
    });
    return ok(res, data.stats);
  })
);

router.get(
  '/addresses',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const list = await Address.find({ userId: req.user!._id }).sort({ isDefault: -1, createdAt: -1 });
    return ok(res, list);
  })
);

router.post(
  '/addresses',
  authenticate,
  validate(addressSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (req.body.isDefault) {
      await Address.updateMany({ userId: req.user!._id }, { isDefault: false });
    }
    const addr = await Address.create({
      userId: req.user!._id,
      ...req.body,
      location: {
        type: 'Point',
        coordinates: [req.body.lng ?? 77.4126, req.body.lat ?? 23.2599],
      },
    });
    await publishDomainEvent({
      eventType: 'customer:address_updated',
      aggregateType: 'Address',
      aggregateId: String(addr._id),
      targetUserIds: [String(req.user!._id)],
      payload: { action: 'created', pincode: addr.pincode },
    });
    return ok(res, addr, 'Address added', 201);
  })
);

router.patch(
  '/addresses/:id',
  authenticate,
  validate(addressSchema.partial()),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const addr = await Address.findOne({ _id: req.params.id, userId: req.user!._id });
    if (!addr) throw new AppError(404, 'Address not found', 'NOT_FOUND');
    if (req.body.isDefault) {
      await Address.updateMany({ userId: req.user!._id }, { isDefault: false });
    }
    Object.assign(addr, req.body);
    await addr.save();
    // Revalidate checkout draft if it depended on this address
    await Cart.updateMany(
      { userId: req.user!._id, 'checkoutDraft.addressId': String(addr._id) },
      { $unset: { 'checkoutDraft.slotReservationId': '', 'checkoutDraft.deliverySlot': '' } }
    );
    await publishDomainEvent({
      eventType: 'customer:address_updated',
      aggregateType: 'Address',
      aggregateId: String(addr._id),
      targetUserIds: [String(req.user!._id)],
      payload: { action: 'updated', pincode: addr.pincode },
    });
    return ok(res, addr, 'Address updated');
  })
);

router.delete(
  '/addresses/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const deleted = await Address.findOneAndDelete({ _id: req.params.id, userId: req.user!._id });
    if (!deleted) throw new AppError(404, 'Address not found', 'NOT_FOUND');
    await Cart.updateMany(
      { userId: req.user!._id, 'checkoutDraft.addressId': String(deleted._id) },
      { $unset: { 'checkoutDraft.addressId': '', 'checkoutDraft.slotReservationId': '' } }
    );
    await publishDomainEvent({
      eventType: 'customer:address_updated',
      aggregateType: 'Address',
      aggregateId: String(deleted._id),
      targetUserIds: [String(req.user!._id)],
      payload: { action: 'deleted', pincode: deleted.pincode },
    });
    return ok(res, { deleted: true });
  })
);

router.get(
  '/wishlist',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const products = await Product.find({ _id: { $in: req.user!.wishlistProductIds }, isActive: true }).lean();
    if (products.length === 0) return ok(res, []);
    const invRows = await Inventory.find({ productId: { $in: products.map((p) => p._id) } }).lean();
    const shopIds = [...new Set(products.filter((p) => p.sellerType === 'shop').map((p) => String(p.sellerId)))];
    const shops = shopIds.length > 0 ? await Shop.find({ _id: { $in: shopIds } }).select('name slug estimatedDeliveryMins serviceablePincodes isOpen approvalStatus accountStatus').lean() : [];
    const invMap = new Map(invRows.map((i) => [`${i.sellerId}:${i.productId}`, i.availableStock]));
    const shopMap = new Map(shops.map((s) => [String(s._id), s]));
    const enriched = products.map((p) => ({
      ...p,
      availableStock: invMap.get(`${p.sellerId}:${p._id}`) ?? 0,
      discountPct: calculateDiscountPct(p.mrpPaise, p.sellingPricePaise),
      sellerInfo: shopMap.get(String(p.sellerId)) || null,
    }));
    return ok(res, enriched);
  })
);

router.post(
  '/wishlist/:productId',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = await User.findById(req.user!._id);
    if (!user) throw new AppError(404, 'User not found');
    const pid = String(req.params.productId);
    const exists = user.wishlistProductIds.some((id) => String(id) === pid);
    if (exists) {
      user.wishlistProductIds = user.wishlistProductIds.filter((id) => String(id) !== pid);
    } else {
      user.wishlistProductIds.push(pid as unknown as typeof user.wishlistProductIds[number]);
    }
    await user.save();
    await publishDomainEvent({
      eventType: 'wishlist:updated',
      aggregateType: 'User',
      aggregateId: String(user._id),
      targetUserIds: [String(user._id)],
      payload: { productId: pid, added: !exists },
    });
    return ok(res, { wishlistProductIds: user.wishlistProductIds, added: !exists });
  })
);

router.post(
  '/wishlist/:productId/move-to-cart',
  authenticate,
  validate(
    z.object({
      pincode: z.string().regex(/^\d{6}$/).optional(),
      quantity: z.number().int().min(1).max(100).default(1),
      removeAfterMove: z.boolean().default(true),
    }).optional()
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pid = String(req.params.productId);
    const product = await Product.findById(pid).lean();
    if (!product || !product.isActive || product.moderationStatus !== 'approved') {
      throw new AppError(400, 'This product is currently unavailable or inactive', 'PRODUCT_UNAVAILABLE');
    }
    if (product.sellerType === 'shop') {
      const shop = await Shop.findById(product.sellerId).lean();
      if (
        !shop ||
        shop.approvalStatus !== 'approved' ||
        (shop.accountStatus && shop.accountStatus !== 'active') ||
        !shop.isOpen
      ) {
        throw new AppError(400, `${shop?.name || 'Retailer'} is currently unavailable or closed`, 'RETAILER_UNAVAILABLE');
      }
      const reqPin = req.body?.pincode || req.user!.deliveryLocation?.pincode;
      if (reqPin && !shop.serviceablePincodes.includes(reqPin)) {
        throw new AppError(400, `${shop.name} does not deliver to pincode ${reqPin}`, 'PINCODE_NOT_SERVICEABLE');
      }
    }
    const inv = await Inventory.findOne({ productId: product._id, sellerId: product.sellerId }).lean();
    const qty = req.body?.quantity || 1;
    if (!inv || inv.availableStock < qty) {
      throw new AppError(409, 'Product is currently out of stock', 'OUT_OF_STOCK');
    }

    let cart = await Cart.findOne({ userId: req.user!._id, mode: 'b2c' });
    if (!cart) {
      cart = await Cart.create({
        userId: req.user!._id,
        mode: 'b2c',
        selectedShopId: product.sellerType === 'shop' ? product.sellerId : undefined,
        items: [{
          productId: product._id,
          sellerType: product.sellerType,
          sellerId: product.sellerId,
          selectedUnit: product.packSize || product.unit || 'unit',
          priceSnapshotPaise: product.sellingPricePaise,
          quantity: qty,
          addedAt: new Date(),
        }],
      });
    } else {
      const existing = cart.items.find((ci) => String(ci.productId) === pid);
      if (existing) {
        existing.quantity = Math.min(inv.availableStock, existing.quantity + qty);
        existing.priceSnapshotPaise = product.sellingPricePaise;
      } else {
        cart.items.push({
          productId: product._id,
          sellerType: product.sellerType,
          sellerId: product.sellerId,
          selectedUnit: product.packSize || product.unit || 'unit',
          priceSnapshotPaise: product.sellingPricePaise,
          quantity: qty,
          addedAt: new Date(),
        });
      }
      await cart.save();
    }

    if (req.body?.removeAfterMove !== false) {
      await User.updateOne({ _id: req.user!._id }, { $pull: { wishlistProductIds: product._id } });
    }
    await publishDomainEvent({
      eventType: 'wishlist:updated',
      aggregateType: 'Cart',
      aggregateId: String(cart._id),
      targetUserIds: [String(req.user!._id)],
      payload: { productId: pid, movedToCart: true },
    });
    return ok(res, { cart, moved: true }, 'Item verified and moved to cart');
  })
);

router.get(
  '/notifications/preferences',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = await User.findById(req.user!._id).select('notificationPrefs').lean();
    const p = user?.notificationPrefs || { inApp: true, email: true, sms: true, whatsapp: false, promotionalConsent: true };
    return ok(res, {
      inApp: true,
      email: p.email !== false,
      sms: p.sms !== false,
      whatsapp: p.whatsapp === true,
      promotionalConsent: p.promotionalConsent !== false,
      categories: {
        orders: true,
        delivery: true,
        payments: true,
        credit: true,
        repayments: true,
        refunds: true,
        promotions: p.promotionalConsent !== false && p.categories?.promotions !== false,
      },
    });
  })
);

router.patch(
  '/notifications/preferences',
  authenticate,
  validate(
    z.object({
      inApp: z.boolean().optional(),
      email: z.boolean().optional(),
      sms: z.boolean().optional(),
      whatsapp: z.boolean().optional(),
      promotionalConsent: z.boolean().optional(),
      categories: z
        .object({
          orders: z.boolean().optional(),
          delivery: z.boolean().optional(),
          payments: z.boolean().optional(),
          credit: z.boolean().optional(),
          repayments: z.boolean().optional(),
          refunds: z.boolean().optional(),
          promotions: z.boolean().optional(),
        })
        .optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const cur = req.user!.notificationPrefs || { inApp: true, email: true, sms: true, whatsapp: false, promotionalConsent: true };
    // Transactional mandatory alerts remain protected for in-app; promotions consent is independently controllable
    const promoOpt =
      req.body.promotionalConsent !== undefined
        ? req.body.promotionalConsent
        : req.body.categories?.promotions !== undefined
          ? req.body.categories.promotions
          : cur.promotionalConsent !== false;

    const nextPrefs = {
      inApp: true,
      email: req.body.email !== undefined ? req.body.email : cur.email !== false,
      sms: req.body.sms !== undefined ? req.body.sms : cur.sms !== false,
      whatsapp: req.body.whatsapp !== undefined ? req.body.whatsapp : cur.whatsapp === true,
      promotionalConsent: promoOpt,
      categories: {
        orders: true,
        delivery: true,
        payments: true,
        credit: true,
        repayments: true,
        refunds: true,
        promotions: promoOpt,
      },
    };
    req.user!.notificationPrefs = nextPrefs;
    await req.user!.save();
    return ok(res, nextPrefs, 'Notification preferences saved');
  })
);

router.get(
  '/notifications/unread-count',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const unreadCount = await Notification.countDocuments({
      userId: req.user!._id,
      isRead: false,
      isArchived: { $ne: true },
    });
    return ok(res, { unreadCount });
  })
);

router.get(
  '/notifications',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = { userId: req.user!._id };
    if (String(req.query.archived || '') === 'true') {
      filter.isArchived = true;
    } else {
      filter.isArchived = { $ne: true };
    }
    if (req.query.category && req.query.category !== 'all') {
      filter.category = String(req.query.category);
    }
    if (req.query.readStatus === 'unread') {
      filter.isRead = false;
    } else if (req.query.readStatus === 'read') {
      filter.isRead = true;
    }
    if (req.query.search && String(req.query.search).trim()) {
      const safe = String(req.query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [{ title: { $regex: safe, $options: 'i' } }, { message: { $regex: safe, $options: 'i' } }];
    }

    const [list, total, unreadCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments({ userId: req.user!._id, isRead: false, isArchived: { $ne: true } }),
    ]);

    return ok(res, {
      items: list,
      unreadCount,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

router.patch(
  '/notifications/:id/read',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await Notification.updateOne({ _id: req.params.id, userId: req.user!._id }, { $set: { isRead: true, readAt: new Date() } });
    await publishDomainEvent({
      eventType: 'notification:created',
      aggregateType: 'Notification',
      aggregateId: String(req.params.id),
      targetUserIds: [String(req.user!._id)],
      payload: { syncRead: true },
    });
    return ok(res, { read: true });
  })
);

router.patch(
  '/notifications/:id/archive',
  authenticate,
  validate(z.object({ archived: z.boolean().default(true) }).optional()),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const archived = req.body?.archived !== false;
    const updated = await Notification.findOneAndUpdate(
      { _id: req.params.id, userId: req.user!._id },
      { $set: { isArchived: archived } },
      { new: true }
    );
    if (!updated) throw new AppError(404, 'Notification not found', 'NOT_FOUND');
    return ok(res, updated);
  })
);

router.post(
  '/notifications/read-all',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await Notification.updateMany({ userId: req.user!._id, isRead: false }, { $set: { isRead: true, readAt: new Date() } });
    await publishDomainEvent({
      eventType: 'notification:created',
      aggregateType: 'Notification',
      aggregateId: String(req.user!._id),
      targetUserIds: [String(req.user!._id)],
      payload: { syncReadAll: true },
    });
    return ok(res, { readAll: true });
  })
);

router.patch(
  '/notifications/read-all',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await Notification.updateMany({ userId: req.user!._id, isRead: false }, { $set: { isRead: true, readAt: new Date() } });
    return ok(res, { readAll: true });
  })
);

router.delete(
  '/notifications/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const deleted = await Notification.findOneAndDelete({ _id: req.params.id, userId: req.user!._id });
    if (!deleted) throw new AppError(404, 'Notification not found', 'NOT_FOUND');
    return ok(res, { deleted: true });
  })
);

router.get(
  '/wallet/my',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const [walletTxns, settledRefunds] = await Promise.all([
      WalletTransaction.find({ userId: req.user!._id }).sort({ createdAt: -1 }).limit(100).lean(),
      Refund.find({ requesterId: req.user!._id }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);

    const creditTotal = walletTxns
      .filter((t) => ['credit', 'refund', 'cashback', 'referral'].includes(t.type))
      .reduce((s, t) => s + t.amountPaise, 0);
    const debitTotal = walletTxns
      .filter((t) => t.type === 'debit')
      .reduce((s, t) => s + t.amountPaise, 0);

    const totalCashbackPaise = walletTxns
      .filter((t) => t.type === 'cashback' || t.type === 'referral')
      .reduce((s, t) => s + t.amountPaise, 0);
    const totalRefundsPaise = settledRefunds
      .filter((r) => r.status === 'processed')
      .reduce((s, r) => s + r.amountPaise, 0);
    const pendingBalancePaise = settledRefunds
      .filter((r) => ['requested', 'approved', 'processing'].includes(r.status))
      .reduce((s, r) => s + r.amountPaise, 0);
    const balancePaise = Math.max(0, creditTotal - debitTotal);

    return ok(res, {
      balancePaise,
      availableBalancePaise: balancePaise,
      pendingBalancePaise,
      cashbackBalancePaise: totalCashbackPaise,
      refundBalancePaise: totalRefundsPaise,
      totalCreditsPaise: creditTotal,
      totalDebitsPaise: debitTotal,
      totalCashbackPaise,
      totalRefundsPaise,
      transactions: walletTxns,
      refunds: settledRefunds,
    });
  })
);

router.get(
  '/rewards/my',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await syncPromotionLifecycles();
    const now = new Date();
    const user = await User.findById(req.user!._id).select('mobile referralCode deliveryLocation').lean();
    let referralCode = user?.referralCode;
    if (!referralCode && user) {
      referralCode = `RH${user.mobile.slice(-4)}${String(user._id).slice(-3).toUpperCase()}`;
      await User.updateOne({ _id: user._id }, { $set: { referralCode } });
    }
    const custPin = user?.deliveryLocation?.pincode;
    const pinFilter = custPin ? { $or: [{ targetPincodes: { $size: 0 } }, { targetPincodes: custPin }] } : {};

    const [
      loyaltyAcct,
      loyaltyTransactions,
      activeLoyaltyCampaigns,
      activeReferralCampaigns,
      referralTransactions,
      referralCount,
      activeCoupons,
      appliedCoupons,
      cashbackWalletTxns,
    ] = await Promise.all([
      getOrCreateLoyaltyAccount(req.user!._id),
      LoyaltyTransaction.find({ customerId: req.user!._id }).sort({ createdAt: -1 }).limit(30).lean(),
      LoyaltyCampaign.find({ isActive: true, startsAt: { $lte: now }, endsAt: { $gt: now }, ...pinFilter }).sort({ createdAt: -1 }).lean(),
      ReferralCampaign.find({ isActive: true, startsAt: { $lte: now }, endsAt: { $gt: now }, ...pinFilter }).sort({ createdAt: -1 }).lean(),
      ReferralTransaction.find({ $or: [{ referrerId: req.user!._id }, { referredCustomerId: req.user!._id }] })
        .populate('referredCustomerId', 'fullName')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      User.countDocuments({ referredBy: req.user!._id }),
      Coupon.find({
        isActive: true,
        targetChannel: { $in: ['b2c', 'both'] },
        validFrom: { $lte: now },
        validUntil: { $gte: now },
        $expr: { $lt: ['$usedCount', '$usageLimit'] },
        ...pinFilter,
      })
        .sort({ priority: 1, createdAt: -1 })
        .limit(20)
        .lean(),
      CouponRedemption.find({ customerId: req.user!._id, status: 'redeemed' })
        .populate('couponId', 'code title description validUntil')
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
      WalletTransaction.find({ userId: req.user!._id, type: { $in: ['cashback', 'referral'] } })
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
    ]);

    if (referralCode) {
      await ReferralCode.updateOne(
        { customerId: req.user!._id, code: referralCode },
        { $setOnInsert: { customerId: req.user!._id, code: referralCode, campaignId: activeReferralCampaigns[0]?._id } },
        { upsert: true }
      );
    }

    const totalReferralRewardPaise = referralTransactions
      .filter((rt) => String(rt.referrerId) === String(req.user!._id) && rt.status === 'rewarded')
      .reduce((s, rt) => s + (rt.referrerRewardPaise || 0), 0);

    const cashbackEarnedPaise = cashbackWalletTxns.reduce((s, t) => s + t.amountPaise, 0);
    const pendingCashbackPaise = referralTransactions
      .filter((rt) => String(rt.referrerId) === String(req.user!._id) && ['registered', 'pending_qualification', 'qualified'].includes(rt.status))
      .reduce((s, rt) => s + (rt.referrerRewardPaise || 0), 0);

    return ok(res, {
      referralCode: referralCode || 'RASHANVIP',
      shareableReferralLink: `/register?ref=${encodeURIComponent(referralCode || 'RASHANVIP')}`,
      referralCount,
      referralRewardPaise: totalReferralRewardPaise,
      loyaltyPoints: loyaltyAcct.availablePoints,
      loyaltyAccount: loyaltyAcct,
      loyaltyTransactions,
      activeLoyaltyCampaigns,
      activeReferralCampaigns,
      referralTransactions,
      activeCoupons,
      appliedCoupons,
      cashbackSummary: {
        totalEarnedPaise: cashbackEarnedPaise,
        availablePaise: cashbackEarnedPaise,
        pendingPaise: pendingCashbackPaise,
        entries: cashbackWalletTxns,
      },
    });
  })
);

router.get(
  '/support',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tickets = await SupportTicket.find({ userId: req.user!._id }).sort({ createdAt: -1 });
    return ok(res, tickets);
  })
);

router.post(
  '/support',
  authenticate,
  validate(
    z.object({
      category: z
        .enum([
          'order',
          'payment',
          'credit',
          'lending',
          'seller',
          'other',
          'order_issue',
          'payment_issue',
          'refund_issue',
          'delivery_issue',
          'product_quality',
          'missing_products',
          'damaged_products',
          'account_issue',
          'wallet_issue',
          'credit_issue',
        ])
        .default('other'),
      subject: z.string().min(3).max(200),
      description: z.string().min(5).max(2000),
      orderId: z.string().optional(),
      priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
      attachments: z.array(z.string()).max(5).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ticket = await SupportTicket.create({
      ticketNumber: generateRef('TKT'),
      userId: req.user!._id,
      ticketType: req.user!.activeRole === 'retail_shopkeeper' ? 'retailer' : req.user!.activeRole === 'wholesaler' ? 'wholesaler' : 'customer',
      ...req.body,
      conversationHistory: [
        {
          senderId: req.user!._id,
          senderName: req.user!.fullName,
          senderRole: req.user!.activeRole,
          message: req.body.description,
          isInternal: false,
          createdAt: new Date(),
        },
      ],
      statusHistory: [
        {
          newStatus: 'open',
          actorId: req.user!._id,
          actorName: req.user!.fullName,
          notes: 'Submitted by user',
          timestamp: new Date(),
        },
      ],
    });
    return ok(res, ticket, 'Support ticket created', 201);
  })
);

router.post(
  '/support/:id/reply',
  authenticate,
  validate(z.object({ message: z.string().min(2).max(1500) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ticket = await SupportTicket.findOne({ _id: req.params.id, userId: req.user!._id });
    if (!ticket) throw new AppError(404, 'Support ticket not found', 'NOT_FOUND');
    const prevStatus = ticket.status;
    ticket.description = `${ticket.description}\n\n[Customer Follow-up]: ${req.body.message}`;
    ticket.conversationHistory = ticket.conversationHistory || [];
    ticket.conversationHistory.push({
      senderId: req.user!._id,
      senderName: req.user!.fullName,
      senderRole: req.user!.activeRole,
      message: req.body.message,
      isInternal: false,
      createdAt: new Date(),
    });
    if (ticket.status === 'closed' || ticket.status === 'resolved') {
      ticket.status = 'open';
      ticket.statusHistory = ticket.statusHistory || [];
      ticket.statusHistory.push({
        previousStatus: prevStatus,
        newStatus: 'open',
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        notes: 'Reopened by customer follow-up',
        timestamp: new Date(),
      });
    }
    await ticket.save();
    return ok(res, ticket, 'Follow-up added to ticket');
  })
);

router.get(
  '/language',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = await User.findById(req.user!._id).select('preferredLanguage').lean();
    return ok(res, { language: user?.preferredLanguage === 'hi' ? 'hi' : 'en' });
  })
);

router.patch(
  '/language',
  authenticate,
  validate(z.object({ language: z.enum(['en', 'hi']) })),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const lang = req.body.language as 'en' | 'hi';
    await User.updateOne({ _id: req.user!._id }, { $set: { preferredLanguage: lang } });
    return ok(res, { language: lang }, lang === 'hi' ? 'भाषा वरीयता सहेजी गई' : 'Language preference updated');
  })
);

export default router;
