import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest, optionalAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { PincodeServiceArea, Shop, Wholesaler } from '../../models/Business.js';
import { Address, User } from '../../models/User.js';
import { Notification, SupportTicket } from '../../models/Platform.js';
import { Product } from '../../models/Catalog.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { generateRef } from '../../utils/crypto.js';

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
  addressType: z.enum(['home', 'business', 'warehouse']).default('home'),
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

    const [area, shopCount, wholesalerCount] = await Promise.all([
      PincodeServiceArea.findOne({ pincode }).lean(),
      Shop.countDocuments({ approvalStatus: 'approved', serviceablePincodes: pincode }),
      Wholesaler.countDocuments({ approvalStatus: 'approved', serviceablePincodes: pincode }),
    ]);

    return ok(res, {
      pincode,
      areaName: areaName || area?.areaName || `Pincode ${pincode}`,
      city: city || area?.city || '',
      state: state || area?.state || '',
      source,
      shopCount,
      wholesalerCount,
      isServiceable: shopCount > 0 || wholesalerCount > 0 || Boolean(area?.isServiceable),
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
    const [area, shopCount, wholesalerCount] = await Promise.all([
      PincodeServiceArea.findOne({ pincode }).lean(),
      Shop.countDocuments({ approvalStatus: 'approved', serviceablePincodes: pincode }),
      Wholesaler.countDocuments({ approvalStatus: 'approved', serviceablePincodes: pincode }),
    ]);

    const areaName = req.body.areaName?.trim() || area?.areaName || `Area ${pincode}`;
    const city = req.body.city?.trim() || area?.city || 'India';
    const state = req.body.state?.trim() || area?.state || '';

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
      shopCount,
      wholesalerCount,
      isServiceable: shopCount > 0 || wholesalerCount > 0 || Boolean(area?.isServiceable),
      persisted: Boolean(req.user),
    }, 'Delivery location updated');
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
    return ok(res, addr, 'Address updated');
  })
);

router.delete(
  '/addresses/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const deleted = await Address.findOneAndDelete({ _id: req.params.id, userId: req.user!._id });
    if (!deleted) throw new AppError(404, 'Address not found', 'NOT_FOUND');
    return ok(res, { deleted: true });
  })
);

router.get(
  '/wishlist',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const products = await Product.find({ _id: { $in: req.user!.wishlistProductIds }, isActive: true });
    return ok(res, products);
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
    return ok(res, { wishlistProductIds: user.wishlistProductIds, added: !exists });
  })
);

router.get(
  '/notifications',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const list = await Notification.find({ userId: req.user!._id }).sort({ createdAt: -1 }).limit(50);
    const unreadCount = await Notification.countDocuments({ userId: req.user!._id, isRead: false });
    return ok(res, { items: list, unreadCount });
  })
);

router.patch(
  '/notifications/:id/read',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await Notification.updateOne({ _id: req.params.id, userId: req.user!._id }, { isRead: true });
    return ok(res, { read: true });
  })
);

router.post(
  '/notifications/read-all',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await Notification.updateMany({ userId: req.user!._id, isRead: false }, { isRead: true });
    return ok(res, { readAll: true });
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
      category: z.enum(['order', 'payment', 'credit', 'lending', 'seller', 'other']).default('other'),
      subject: z.string().min(3).max(200),
      description: z.string().min(5).max(2000),
      orderId: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ticket = await SupportTicket.create({
      ticketNumber: generateRef('TKT'),
      userId: req.user!._id,
      ...req.body,
    });
    return ok(res, ticket, 'Support ticket created', 201);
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
