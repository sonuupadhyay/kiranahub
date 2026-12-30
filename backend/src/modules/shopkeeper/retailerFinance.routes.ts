import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AuthenticatedRequest, recordAudit } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { CommissionReversal, CommissionTransaction } from '../../models/CommissionManagement.js';
import { FinancialLedgerEntry, Refund, Settlement } from '../../models/Finance.js';
import { TaxRecord } from '../../models/FinanceAccounting.js';
import { Order, PosBill } from '../../models/Orders.js';
import {
  RetailerBankAccount,
  RetailerFinancialStatement,
  RetailerPayout,
  RetailerSettlementSettings,
} from '../../models/RetailerErp.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { evaluateAndRecognizeOrderCommission, reverseOrderCommissionForEvent } from '../../services/commissions.js';
import { recordRefundJournalAndTax } from '../../services/financeAccounting.js';
import { notificationService } from '../../services/notifications.js';
import {
  computeRetailerReconciliation,
  emitRetailerFinanceEvent,
  generateRetailerStatementExport,
  getCategorizedRetailerPayments,
  getOrCreateRetailerSettlementSettings,
  getRetailerFinanceSnapshot,
  requestRetailerPayout,
  sanitizeBankAccountView,
  syncLegacyShopBankAccount,
} from '../../services/retailerFinanceService.js';
import { buildVerifiedBankPayload, resolveRetailerShopAccess } from './shopkeeperErp.routes.js';

export function createRetailerFinanceRouter() {
  const router = Router();

  // 1. Finance Dashboard (14 KPIs + 9 Charts + 8 Date Presets)
  router.get(
    '/dashboard',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.view');
      const snapshot = await getRetailerFinanceSnapshot({
        shop,
        preset: String(req.query.preset || 'this_month'),
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
        paymentMethod: req.query.paymentMethod ? String(req.query.paymentMethod) : undefined,
        orderStatus: req.query.orderStatus ? String(req.query.orderStatus) : undefined,
      });
      return ok(res, snapshot);
    })
  );

  // 2. Gross Sales (Strict B2C Store Sales: Online + Counter POS; excludes B2B supplier purchases)
  router.get(
    '/sales',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.view');
      const snapshot = await getRetailerFinanceSnapshot({
        shop,
        preset: String(req.query.preset || 'this_month'),
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
        paymentMethod: req.query.paymentMethod ? String(req.query.paymentMethod) : undefined,
        orderStatus: req.query.orderStatus ? String(req.query.orderStatus) : undefined,
      });

      const from = new Date(snapshot.window.from);
      const to = new Date(snapshot.window.to);
      const [orders, posBills] = await Promise.all([
        Order.find({
          orderType: 'b2c',
          sellerType: 'shop',
          sellerId: shop._id,
          createdAt: { $gte: from, $lte: to },
        })
          .select('orderNumber status paymentStatus paymentMode subtotalPaise discountPaise taxPaise deliveryFeePaise platformFeePaise totalPaise createdAt')
          .sort({ createdAt: -1 })
          .limit(250)
          .lean(),
        snapshot.settings.includePosInGrossSales
          ? PosBill.find({ shopId: shop._id, createdAt: { $gte: from, $lte: to } })
              .select('billNumber paymentMode subtotalPaise discountPaise taxPaise totalPaise createdAt')
              .sort({ createdAt: -1 })
              .limit(250)
              .lean()
          : Promise.resolve([]),
      ]);

      return ok(res, {
        window: snapshot.window,
        summary: {
          grossSalesPaise: snapshot.kpis.grossSalesPaise,
          onlineGrossSalesPaise: snapshot.kpis.onlineGrossSalesPaise,
          posGrossSalesPaise: snapshot.kpis.posGrossSalesPaise,
          totalOrders: snapshot.kpis.totalOrders,
          retailerDiscountsPaise: snapshot.kpis.retailerDiscountsPaise,
          applicableGstTaxPaise: snapshot.kpis.applicableGstTaxPaise,
          platformCommissionPaise: snapshot.kpis.platformCommissionPaise,
        },
        charts: {
          dailySales: snapshot.charts.dailySales,
          weeklySales: snapshot.charts.weeklySales,
          monthlySales: snapshot.charts.monthlySales,
          yearlySales: snapshot.charts.yearlySales,
        },
        onlineOrders: orders,
        posBills,
      });
    })
  );

  // 3. Platform Commission & Reversals
  router.get(
    '/commission',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'commission.view');
      const snapshot = await getRetailerFinanceSnapshot({
        shop,
        preset: String(req.query.preset || 'this_month'),
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      });
      return ok(res, {
        window: snapshot.window,
        summary: {
          calculatedCommissionPaise: snapshot.kpis.calculatedCommissionPaise,
          reversedCommissionPaise: snapshot.kpis.reversedCommissionPaise,
          netCommissionPaise: snapshot.kpis.platformCommissionPaise,
          commissionTaxPaise: snapshot.kpis.commissionTaxPaise,
        },
        breakdown: snapshot.charts.commissionBreakdown,
        rows: snapshot.records.orderCommissionRows,
        reversals: snapshot.records.commissionReversals,
      });
    })
  );

  // 4. Tax & GST Management
  router.get(
    '/tax-gst',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.view');
      const snapshot = await getRetailerFinanceSnapshot({
        shop,
        preset: String(req.query.preset || 'this_month'),
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      });
      return ok(res, {
        window: snapshot.window,
        gstin: snapshot.settings.gstin || shop.gstin || '',
        pan: snapshot.settings.pan || shop.panNumber || '',
        filingFrequency: snapshot.settings.gstFilingFrequency,
        summary: {
          applicableGstTaxPaise: snapshot.kpis.applicableGstTaxPaise,
          cgstPaise: snapshot.kpis.cgstPaise,
          sgstPaise: snapshot.kpis.sgstPaise,
          igstPaise: snapshot.kpis.igstPaise,
          commissionTaxPaise: snapshot.kpis.commissionTaxPaise,
          refundAdjustedTaxPaise: snapshot.kpis.refundAdjustedTaxPaise,
          taxDeductionsPaise: snapshot.kpis.taxDeductionsPaise,
        },
        taxRecords: snapshot.records.taxRecords,
      });
    })
  );

  // 5. Net Earnings Formula & Breakdown
  router.get(
    '/earnings',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.view');
      const snapshot = await getRetailerFinanceSnapshot({
        shop,
        preset: String(req.query.preset || 'this_month'),
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      });
      return ok(res, {
        window: snapshot.window,
        formula: {
          grossSalesPaise: snapshot.kpis.grossSalesPaise,
          minusPlatformCommissionPaise: snapshot.kpis.platformCommissionPaise,
          minusCommissionTaxPaise: snapshot.kpis.commissionTaxPaise,
          minusTaxDeductionsPaise: snapshot.kpis.taxDeductionsPaise,
          minusCompletedRefundsPaise: snapshot.kpis.totalRefundsPaise,
          plusPriorAdjustmentsPaise: snapshot.kpis.priorAdjustmentsPaise,
          netEarningsPaise: snapshot.kpis.netEarningsPaise,
          availableForSettlementPaise: snapshot.kpis.availableForSettlementPaise,
          completedPayoutPaise: snapshot.kpis.completedPayoutPaise,
          pendingPayoutPaise: snapshot.kpis.pendingPayoutPaise,
        },
        charts: {
          grossVsNetEarnings: snapshot.charts.grossVsNetEarnings,
        },
        orderBreakdown: snapshot.records.orderCommissionRows,
      });
    })
  );

  // 6-8. Payouts (Pending, Processing, Completed, Failed, On-Hold & Request)
  router.get(
    '/payouts',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.view');
      const statusFilter = String(req.query.status || 'all');
      const snapshot = await getRetailerFinanceSnapshot({ shop, preset: 'all' });
      const payouts = snapshot.records.payouts.filter((p) =>
        statusFilter === 'all' ? true : p.status === statusFilter
      );
      return ok(res, {
        summary: {
          pendingPayoutPaise: snapshot.kpis.pendingPayoutPaise,
          processingPayoutPaise: snapshot.kpis.processingPayoutPaise,
          completedPayoutPaise: snapshot.kpis.completedPayoutPaise,
          failedPayoutPaise: snapshot.kpis.failedPayoutPaise,
          onHoldPayoutPaise: snapshot.kpis.onHoldPayoutPaise,
          availableForSettlementPaise: snapshot.kpis.availableForSettlementPaise,
          unsettledEligibleOrdersCount: snapshot.kpis.unsettledEligibleOrdersCount,
        },
        payouts,
        settlements: snapshot.records.settlements,
        eligibleUnsettledOrders: snapshot.records.eligibleUnsettledOrders,
        primaryBank: snapshot.records.primaryBank,
      });
    })
  );

  router.post(
    '/payouts/request',
    validate(
      z.object({
        settlementId: z.string().optional(),
        bankAccountId: z.string().optional(),
        payoutMethod: z.enum(['bank_transfer', 'imps', 'neft', 'rtgs', 'upi']).optional(),
        idempotencyKey: z.string().max(120).optional(),
        notes: z.string().max(300).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, ['finance.payout.manage', 'finance.manage']);
      const result = await requestRetailerPayout({
        shop,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        ...req.body,
      });
      return ok(
        res,
        result.payout,
        result.idempotent ? 'Duplicate payout request returned safely' : 'Payout request submitted',
        result.idempotent ? 200 : 201
      );
    })
  );

  // Explicit guard: Retailers can NEVER self-mark payouts as Paid
  router.post(
    '/payouts/:payoutId/mark-paid',
    asyncHandler(async () => {
      throw new AppError(
        403,
        'Retailers are not authorized to mark payouts as paid. Platform Finance / Admin settlement verification is required.',
        'SELF_PAYOUT_FORBIDDEN'
      );
    })
  );

  // 9. Categorized Payment History
  router.get(
    '/payments',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.view');
      const data = await getCategorizedRetailerPayments({
        shop,
        category: req.query.category ? String(req.query.category) : 'all',
        preset: String(req.query.preset || 'this_month'),
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
        status: req.query.status ? String(req.query.status) : undefined,
        method: req.query.method ? String(req.query.method) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
      });
      return ok(res, data);
    })
  );

  // 10. Refunds Management & Commission/Tax/Earnings Impact
  router.get(
    '/refunds',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.view');
      const snapshot = await getRetailerFinanceSnapshot({
        shop,
        preset: String(req.query.preset || 'this_month'),
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      });
      const statusFilter = String(req.query.status || 'all');
      const refunds = snapshot.records.refunds.filter((r) =>
        statusFilter === 'all' ? true : r.status === statusFilter
      );
      return ok(res, {
        window: snapshot.window,
        summary: {
          totalRefundsPaise: snapshot.kpis.totalRefundsPaise,
          pendingRefundsPaise: snapshot.kpis.pendingRefundsPaise,
          completedRefundCount: snapshot.kpis.completedRefundCount,
          reversedCommissionPaise: snapshot.kpis.reversedCommissionPaise,
          refundAdjustedTaxPaise: snapshot.kpis.refundAdjustedTaxPaise,
        },
        trends: snapshot.charts.refundTrends,
        refunds,
      });
    })
  );

  router.post(
    '/refunds/:refundId/action',
    validate(
      z.object({
        action: z.enum(['under_review', 'approved', 'process', 'rejected']),
        reason: z.string().max(300).optional(),
        gatewayRefundId: z.string().max(120).optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'refunds.manage');
      const refund = await Refund.findById(req.params.refundId);
      if (!refund) throw new AppError(404, 'Refund record not found', 'REFUND_NOT_FOUND');

      const order = await Order.findOne({
        _id: refund.orderId,
        orderType: 'b2c',
        sellerType: 'shop',
        sellerId: shop._id,
      });
      if (!order) throw new AppError(403, 'Refund does not belong to this retailer store', 'FORBIDDEN');

      const { action, reason, gatewayRefundId } = req.body;
      if (action === 'rejected' && (!reason || reason.trim().length < 3)) {
        throw new AppError(400, 'Rejection reason is required');
      }

      if (action === 'process' && !['approved', 'processing'].includes(refund.status)) {
        throw new AppError(400, `Refund must be approved before processing (current: ${refund.status})`);
      }

      let nextStatus = refund.status;
      if (action === 'under_review') nextStatus = 'under_review';
      else if (action === 'approved') nextStatus = 'approved';
      else if (action === 'rejected') {
        nextStatus = 'rejected';
        refund.rejectionReason = reason!.trim();
      } else if (action === 'process') {
        // Without external Razorpay credentials/ref, only mark processed in explicit manual sandbox mode
        const gatewayConfigured = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
        if (gatewayConfigured && !gatewayRefundId) {
          throw new AppError(400, 'Verified gatewayRefundId is required when payment gateway is live');
        }
        nextStatus = 'processed';
        refund.isManualMode = !gatewayConfigured;
        refund.gatewayRefundId = gatewayRefundId || generateRef('RFND_MAN');
        refund.gatewayStatus = gatewayConfigured ? 'processed' : 'manual_settlement_refund';
        refund.gatewayConfirmedAt = new Date();
        refund.processedAt = new Date();
        refund.processedBy = req.user!._id;
      }

      refund.status = nextStatus;
      refund.history = refund.history || [];
      refund.history.push({
        status: nextStatus,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        notes: reason || `Refund action: ${action}`,
        timestamp: new Date(),
      });
      await refund.save();

      if (nextStatus === 'processed') {
        await reverseOrderCommissionForEvent({
          orderId: order._id,
          triggerEvent: refund.amountPaise >= order.totalPaise ? 'full_refund' : 'partial_refund',
          affectedOrderAmountPaise: refund.amountPaise,
          reason: `Retailer refund ${refund.refundRef}: ${refund.reason}`,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
          idempotencyKey: `rev_ret_ref_${refund.refundRef}`,
        });
        await recordRefundJournalAndTax({
          refundId: refund._id,
          actorId: req.user!._id,
          actorName: req.user!.fullName,
        });
      }

      await emitRetailerFinanceEvent('finance:refund-updated', shop._id, {
        refundRef: refund.refundRef,
        status: refund.status,
        amountPaise: refund.amountPaise,
      });
      await emitRetailerFinanceEvent('finance:earnings-updated', shop._id, { refundRef: refund.refundRef });
      await emitRetailerFinanceEvent('finance:commission-updated', shop._id, { refundRef: refund.refundRef });
      await emitRetailerFinanceEvent('finance:tax-updated', shop._id, { refundRef: refund.refundRef });

      return ok(res, refund, `Refund updated to ${nextStatus}`);
    })
  );

  // 11. Bank Details Management (Encrypted storage, masked display, never self-verified)
  router.get(
    '/bank-details',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.view');
      const accounts = await syncLegacyShopBankAccount(shop);
      return ok(res, {
        accounts,
        primaryBank: accounts.find((a) => (a as { isPrimary?: boolean }).isPrimary) || accounts[0] || null,
        bankDetailsHistory: shop.bankDetailsHistory || [],
      });
    })
  );

  router.put(
    '/bank-details',
    validate(
      z.object({
        accountId: z.string().optional(),
        accountHolderName: z.string().min(2).max(120),
        accountNumber: z.string().min(9).max(20),
        confirmAccountNumber: z.string().min(9).max(20),
        ifscCode: z.string().length(11),
        bankName: z.string().min(2).max(120),
        bankCode: z.string().max(20).optional(),
        upiId: z.string().max(80).optional(),
        accountType: z.enum(['current', 'savings', 'overdraft']).default('current'),
        setPrimary: z.boolean().default(true),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, ['finance.bank.manage', 'finance.manage']);
      if (req.body.accountNumber.trim() !== req.body.confirmAccountNumber.trim()) {
        throw new AppError(400, 'Account number and confirm account number do not match', 'ACCOUNT_MISMATCH');
      }

      const verifiedPayload = await buildVerifiedBankPayload({
        accountHolderName: req.body.accountHolderName,
        accountNumber: req.body.accountNumber,
        ifscCode: req.body.ifscCode,
        bankName: req.body.bankName,
        bankCode: req.body.bankCode,
        upiId: req.body.upiId,
      });

      const settings = await getOrCreateRetailerSettlementSettings(shop);
      await syncLegacyShopBankAccount(shop);

      let savedAccount;
      const existingVerifiedPrimary = await RetailerBankAccount.findOne({
        shopId: shop._id,
        isPrimary: true,
        isActive: true,
        verificationStatus: 'verified',
      }).lean();
      if (req.body.accountId && Types.ObjectId.isValid(req.body.accountId)) {
        savedAccount = await RetailerBankAccount.findOne({ _id: req.body.accountId, shopId: shop._id });
        if (!savedAccount) throw new AppError(404, 'Bank account not found');
        // Never preserve active verified primary payout status on unverified edits if a verified primary already exists
        const keepAsPendingSecondary =
          Boolean(existingVerifiedPrimary) && String(existingVerifiedPrimary?._id) !== String(savedAccount._id);
        Object.assign(savedAccount, {
          ...verifiedPayload,
          accountType: req.body.accountType,
          isPrimary: keepAsPendingSecondary ? false : savedAccount.isPrimary,
          verificationStatus: 'pending_verification',
          verificationNotes: 'Updated bank details awaiting verification',
          updatedBy: req.user!._id,
        });
        await savedAccount.save();
      } else {
        const existingPrimary = await RetailerBankAccount.countDocuments({ shopId: shop._id, isPrimary: true, isActive: true });
        // Do not overwrite an already-verified primary payout destination until Admin verifies the new account
        const allowImmediatePrimary = !existingVerifiedPrimary && (existingPrimary === 0 || Boolean(req.body.setPrimary));
        if (allowImmediatePrimary && existingPrimary > 0) {
          await RetailerBankAccount.updateMany({ shopId: shop._id }, { $set: { isPrimary: false } });
        }
        savedAccount = await RetailerBankAccount.create({
          shopId: shop._id,
          ...verifiedPayload,
          accountType: req.body.accountType,
          isPrimary: allowImmediatePrimary,
          verificationStatus: 'pending_verification',
          verificationNotes: existingVerifiedPrimary
            ? 'Submitted for verification (existing verified payout destination preserved until approved)'
            : 'Submitted for verification',
          updatedBy: req.user!._id,
        });
      }

      if (savedAccount.isPrimary && !existingVerifiedPrimary) {
        if (shop.bankDetails?.accountNumberMasked) {
          shop.bankDetailsHistory = shop.bankDetailsHistory || [];
          shop.bankDetailsHistory.push({
            action: 'updated',
            accountHolderName: shop.bankDetails.accountHolderName,
            accountNumberMasked: shop.bankDetails.accountNumberMasked,
            ifscCode: shop.bankDetails.ifscCode,
            bankName: shop.bankDetails.bankName,
            branchName: shop.bankDetails.branchName,
            verificationStatus: shop.bankDetails.verificationStatus,
            timestamp: new Date(),
            actorId: req.user!._id,
            actorName: req.user!.fullName,
          });
        }
        shop.bankDetails = { ...verifiedPayload };
        await shop.save();
      }

      // Security safeguard: place pending payouts on hold when bank details change
      let heldCount = 0;
      if (settings.autoHoldOnBankChange && savedAccount.isPrimary) {
        const holdRes = await RetailerPayout.updateMany(
          { shopId: shop._id, status: 'pending' },
          {
            $set: {
              status: 'on_hold',
              holdReason: 'Bank account updated — pending admin verification before payout release',
            },
            $push: {
              history: {
                status: 'on_hold',
                actorId: req.user!._id,
                actorName: req.user!.fullName,
                notes: 'Auto-held due to bank details change',
                timestamp: new Date(),
              },
            },
          }
        );
        heldCount = holdRes.modifiedCount || 0;
      }

      await emitRetailerFinanceEvent('finance:bank-details-updated', shop._id, {
        accountId: String(savedAccount._id),
        verificationStatus: 'pending_verification',
        heldPayoutsCount: heldCount,
      });

      const safe = sanitizeBankAccountView(savedAccount.toObject() as unknown as Record<string, unknown>);
      return ok(res, { account: safe, heldPayoutsCount: heldCount }, 'Bank details saved and queued for verification');
    })
  );

  router.post(
    '/bank-details/:accountId/primary',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, ['finance.bank.manage', 'finance.manage']);
      const acct = await RetailerBankAccount.findOne({ _id: req.params.accountId, shopId: shop._id, isActive: true });
      if (!acct) throw new AppError(404, 'Bank account not found');
      const existingVerifiedPrimary = await RetailerBankAccount.findOne({
        shopId: shop._id,
        isPrimary: true,
        isActive: true,
        verificationStatus: 'verified',
      }).lean();
      if (existingVerifiedPrimary && acct.verificationStatus !== 'verified') {
        throw new AppError(
          400,
          'Cannot switch primary payout account to an unverified bank account while a verified primary account is active.',
          'BANK_VERIFICATION_REQUIRED'
        );
      }
      await RetailerBankAccount.updateMany({ shopId: shop._id }, { $set: { isPrimary: false } });
      acct.isPrimary = true;
      acct.updatedBy = req.user!._id;
      await acct.save();

      shop.bankDetails = {
        accountHolderName: acct.accountHolderName,
        accountNumberEncrypted: acct.accountNumberEncrypted,
        accountNumberMasked: acct.accountNumberMasked,
        ifscCode: acct.ifscCode,
        bankName: acct.bankName,
        bankCode: acct.bankCode,
        branchName: acct.branchName,
        branchAddress: acct.branchAddress,
        bankCity: acct.bankCity,
        bankDistrict: acct.bankDistrict,
        bankState: acct.bankState,
        micrCode: acct.micrCode,
        bankContact: acct.bankContact,
        ifscLookupStatus: 'verified',
        ifscVerifiedAt: new Date(),
        upiId: acct.upiId,
        verificationStatus: acct.verificationStatus,
        verificationNotes: acct.verificationNotes,
        verifiedBy: acct.verifiedBy,
        verifiedAt: acct.verifiedAt,
      };
      await shop.save();

      await emitRetailerFinanceEvent('finance:bank-details-updated', shop._id, {
        primaryAccountId: String(acct._id),
      });
      return ok(res, sanitizeBankAccountView(acct.toObject() as unknown as Record<string, unknown>), 'Primary bank account updated');
    })
  );

  router.post(
    '/bank-details/:accountId/deactivate',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, ['finance.bank.manage', 'finance.manage']);
      const acct = await RetailerBankAccount.findOne({ _id: req.params.accountId, shopId: shop._id, isActive: true });
      if (!acct) throw new AppError(404, 'Bank account not found');
      if (acct.isPrimary) {
        throw new AppError(400, 'Cannot remove the active primary payout account. Set another verified account as primary first.', 'PRIMARY_ACCOUNT_LOCKED');
      }
      acct.isActive = false;
      acct.updatedBy = req.user!._id;
      await acct.save();
      await emitRetailerFinanceEvent('finance:bank-details-updated', shop._id, {
        deactivatedAccountId: String(acct._id),
      });
      return ok(res, { deactivated: true, accountId: String(acct._id) }, 'Bank account deactivated');
    })
  );

  // Explicit guard against self-verification
  router.post(
    '/bank-details/verify',
    asyncHandler(async () => {
      throw new AppError(
        403,
        'Retailers cannot self-verify bank accounts. Platform Finance / Admin verification is required.',
        'SELF_VERIFY_FORBIDDEN'
      );
    })
  );

  // 12 & 13. Financial Statements & Reports (PDF / XLSX / CSV)
  router.get(
    '/statements',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'reports.view');
      const statements = await RetailerFinancialStatement.find({ shopId: shop._id })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();
      return ok(res, statements);
    })
  );

  router.get(
    '/statements/download',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'reports.view');
      const statementType = String(req.query.statementType || 'monthly_summary') as
        | 'sales'
        | 'commission'
        | 'tax_gst'
        | 'payout'
        | 'refund'
        | 'reconciliation'
        | 'monthly_summary'
        | 'annual_financial'
        | 'full_ledger';
      const format = String(req.query.format || 'pdf') as 'pdf' | 'xlsx' | 'csv';
      if (!['pdf', 'xlsx', 'csv'].includes(format)) {
        throw new AppError(400, 'Format must be pdf, xlsx, or csv');
      }
      const exportResult = await generateRetailerStatementExport({
        shop,
        actorId: req.user!._id,
        actorName: req.user!.fullName,
        statementType,
        format,
        preset: String(req.query.preset || 'this_month'),
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      });

      res.setHeader('Content-Type', exportResult.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${exportResult.filename}"`);
      return res.status(200).send(exportResult.buffer);
    })
  );

  // Reconciliation Engine (Mismatch detection without overwriting balances)
  router.get(
    '/reconciliation',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.view');
      const recon = await computeRetailerReconciliation(
        shop,
        req.query.preset ? String(req.query.preset) : 'all',
        req.query.startDate ? String(req.query.startDate) : undefined,
        req.query.endDate ? String(req.query.endDate) : undefined
      );
      return ok(res, recon);
    })
  );

  router.post(
    '/reconciliation/refresh',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.manage');
      const recon = await computeRetailerReconciliation(shop, 'all');
      await emitRetailerFinanceEvent('finance:reconciliation-updated', shop._id, {
        reconciliationStatus: recon.reconciliationStatus,
      });
      return ok(res, recon, 'Reconciliation refreshed');
    })
  );

  // 14. Settlement Settings
  router.get(
    '/settings',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'finance.view');
      const settings = await getOrCreateRetailerSettlementSettings(shop);
      return ok(res, settings);
    })
  );

  router.put(
    '/settings',
    validate(
      z.object({
        payoutFrequency: z.enum(['daily', 'weekly', 'biweekly', 'monthly', 'manual']).optional(),
        preferredPayoutMethod: z.enum(['bank_transfer', 'imps', 'neft', 'rtgs', 'upi']).optional(),
        autoSettlementEnabled: z.boolean().optional(),
        minimumPayoutThresholdPaise: z.number().int().min(100).max(50000000).optional(),
        autoHoldOnBankChange: z.boolean().optional(),
        requireBankVerificationBeforePayout: z.boolean().optional(),
        includePosInGrossSales: z.boolean().optional(),
        gstFilingFrequency: z.enum(['monthly', 'quarterly']).optional(),
        gstin: z.string().max(20).optional(),
        pan: z.string().max(15).optional(),
        invoiceTaxDisplayMode: z.enum(['exclusive', 'inclusive']).optional(),
        statementEmailNotifications: z.boolean().optional(),
        notifyOnPayoutCreated: z.boolean().optional(),
        notifyOnPayoutPaid: z.boolean().optional(),
        notifyOnPayoutFailed: z.boolean().optional(),
        notifyOnPayoutHold: z.boolean().optional(),
        notifyOnRefundProcessed: z.boolean().optional(),
        notifyOnBankVerified: z.boolean().optional(),
      })
    ),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { shop } = await resolveRetailerShopAccess(req.user!._id, 'settings.manage');
      const settings = await getOrCreateRetailerSettlementSettings(shop);
      Object.assign(settings, req.body, { updatedBy: req.user!._id });
      await settings.save();
      await recordAudit({
        actorId: req.user!._id,
        actorRole: 'retailer',
        action: 'RETAILER_FINANCE_SETTINGS_UPDATED',
        resourceType: 'RetailerSettlementSettings',
        resourceId: String(settings._id),
        details: req.body,
        req,
      });
      await emitRetailerFinanceEvent('finance:earnings-updated', shop._id, { settingsUpdated: true });
      return ok(res, settings, 'Settlement settings updated');
    })
  );

  return router;
}
