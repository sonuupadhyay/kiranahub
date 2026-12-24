import { Router, Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { Wholesaler } from '../../models/Business.js';
import { Inventory, Product } from '../../models/Catalog.js';
import { authenticate, AuthenticatedRequest, optionalAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { assertRetailerEligibleForWholesaler } from '../../services/retailerCrmService.js';
import { resolveAuthoritativeWholesaleQuote } from '../../services/wholesalePricingEngine.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';

const router = Router();

// Retailer-facing Authoritative Price Quote (single product / variant / quantity)
router.post(
  '/quote',
  optionalAuth,
  validate(
    z.object({
      productId: z.string().min(1),
      variantId: z.string().optional(),
      quantity: z.number().int().min(1).max(1000000).default(1),
      pincode: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    if (!Types.ObjectId.isValid(req.body.productId)) {
      throw new AppError(400, 'Invalid productId', 'INVALID_ID');
    }
    const product = await Product.findOne({
      _id: req.body.productId,
      sellerType: 'wholesaler',
      isActive: true,
      moderationStatus: 'approved',
    }).lean();
    if (!product) {
      throw new AppError(404, 'Approved wholesale product not found', 'PRODUCT_NOT_FOUND');
    }

    const ws = await Wholesaler.findOne({
      _id: product.sellerId,
      approvalStatus: 'approved',
      accountStatus: { $nin: ['blocked', 'suspended', 'inactive'] },
    })
      .select('_id companyName requireRetailerApproval serviceablePincodes')
      .lean();
    if (!ws) {
      throw new AppError(403, 'Wholesaler is currently unavailable', 'WHOLESALER_UNAVAILABLE');
    }
    await assertRetailerEligibleForWholesaler({
      wholesalerId: ws._id,
      buyerId: req.user?._id,
      companyName: ws.companyName,
      requireRetailerApproval: ws.requireRetailerApproval,
    });

    const [quote, inv] = await Promise.all([
      resolveAuthoritativeWholesaleQuote({
        product,
        buyerId: req.user?._id,
        variantId: req.body.variantId,
        quantity: req.body.quantity,
        pincode: req.body.pincode,
        includePromoAndBulkRules: true,
      }),
      Inventory.findOne({ sellerId: product.sellerId, productId: product._id }).select('availableStock').lean(),
    ]);
    const availableStock = inv?.availableStock ?? 0;

    // Redact internal references for public/untrusted callers
    return ok(res, {
      productId: quote.productId,
      variantId: quote.variantId,
      wholesalerId: quote.wholesalerId,
      applicableRuleId: quote.applicableRuleId,
      pricingType: quote.pricingType,
      requestedQuantity: quote.requestedQuantity,
      availableStock,
      inStock: availableStock > 0,
      eligibleForRequestedQty: availableStock >= req.body.quantity,
      applicableSlab: quote.currentSlab,
      nextSlab: quote.nextSlab,
      slabs: quote.slabs,
      baseUnitPricePaise: quote.baseUnitPricePaise,
      discountDetails: quote.discountDetails,
      finalUnitPricePaise: quote.finalUnitPricePaise,
      subtotalPaise: quote.subtotalPaise,
      taxBps: quote.taxBps,
      taxPaise: quote.taxPaise,
      totalPaise: quote.totalPaise,
      effectivePeriod: quote.effectivePeriod,
      currency: quote.currency,
    });
  })
);

// Authoritative Multi-Item Cart / Checkout Price Validation (detects price drift)
router.post(
  '/validate',
  authenticate,
  validate(
    z.object({
      items: z
        .array(
          z.object({
            productId: z.string().min(1),
            variantId: z.string().optional(),
            quantity: z.number().int().min(1).max(1000000),
            expectedUnitPricePaise: z.number().int().positive().optional(),
          })
        )
        .min(1)
        .max(100),
      pincode: z.string().optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const validatedItems = [];
    let subtotalPaise = 0;
    let taxPaise = 0;
    let totalPaise = 0;
    let priceChanged = false;
    let hasStockIssue = false;

    for (const row of req.body.items as Array<{
      productId: string;
      variantId?: string;
      quantity: number;
      expectedUnitPricePaise?: number;
    }>) {
      if (!Types.ObjectId.isValid(row.productId)) {
        throw new AppError(400, `Invalid productId: ${row.productId}`, 'INVALID_ID');
      }
      const product = await Product.findOne({
        _id: row.productId,
        sellerType: 'wholesaler',
        isActive: true,
        moderationStatus: 'approved',
      }).lean();
      if (!product) {
        throw new AppError(404, `Approved wholesale product ${row.productId} not found`, 'PRODUCT_NOT_FOUND');
      }
      const wsDoc = await Wholesaler.findById(product.sellerId).select('_id companyName requireRetailerApproval').lean();
      if (wsDoc) {
        await assertRetailerEligibleForWholesaler({
          wholesalerId: wsDoc._id,
          buyerId: req.user!._id,
          companyName: wsDoc.companyName,
          requireRetailerApproval: wsDoc.requireRetailerApproval,
        });
      }
      const moq = product.moq || 1;
      const maxQty = product.maxOrderQty || 500000;
      if (row.quantity < moq) {
        throw new AppError(400, `${product.name}: minimum order quantity is ${moq}`, 'MOQ_NOT_MET');
      }
      if (row.quantity > maxQty) {
        throw new AppError(400, `${product.name}: maximum order quantity is ${maxQty}`, 'MAX_ORDER_QTY_EXCEEDED');
      }

      const [quote, inv] = await Promise.all([
        resolveAuthoritativeWholesaleQuote({
          product,
          buyerId: req.user!._id,
          variantId: row.variantId,
          quantity: row.quantity,
          pincode: req.body.pincode,
          includePromoAndBulkRules: true,
        }),
        Inventory.findOne({ sellerId: product.sellerId, productId: product._id }).select('availableStock').lean(),
      ]);
      const availableStock = inv?.availableStock ?? 0;
      const insufficientStock = availableStock < row.quantity;
      if (insufficientStock) hasStockIssue = true;

      const changed =
        typeof row.expectedUnitPricePaise === 'number' && row.expectedUnitPricePaise !== quote.finalUnitPricePaise;
      if (changed) priceChanged = true;

      subtotalPaise += quote.subtotalPaise;
      taxPaise += quote.taxPaise;
      totalPaise += quote.totalPaise;

      validatedItems.push({
        productId: quote.productId,
        name: product.name,
        variantId: quote.variantId,
        wholesalerId: quote.wholesalerId,
        pricingType: quote.pricingType,
        applicableRuleId: quote.applicableRuleId,
        requestedQuantity: quote.requestedQuantity,
        availableStock,
        insufficientStock,
        applicableSlab: quote.currentSlab,
        baseUnitPricePaise: quote.baseUnitPricePaise,
        finalUnitPricePaise: quote.finalUnitPricePaise,
        discountDetails: quote.discountDetails,
        subtotalPaise: quote.subtotalPaise,
        taxBps: quote.taxBps,
        taxPaise: quote.taxPaise,
        totalPaise: quote.totalPaise,
        priceChanged: changed,
        expectedUnitPricePaise: row.expectedUnitPricePaise,
        currency: 'INR',
      });
    }

    return ok(
      res,
      {
        priceChanged,
        hasStockIssue,
        requiresConfirmation: priceChanged,
        items: validatedItems,
        subtotalPaise,
        taxPaise,
        totalPaise,
        currency: 'INR',
      },
      hasStockIssue
        ? 'Insufficient stock available for one or more items.'
        : priceChanged
          ? 'One or more item prices changed since cart view; confirm updated pricing.'
          : 'Prices verified'
    );
  })
);

export default router;
