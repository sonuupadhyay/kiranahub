import { Router, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { BusinessProfile, Wholesaler } from '../../models/Business.js';
import { Product } from '../../models/Catalog.js';
import { Payment, SupplierCreditAccount, SupplierCreditTransaction } from '../../models/Finance.js';
import { Delivery, Order } from '../../models/Orders.js';
import {
  InvoiceAuditLog,
  InvoiceNumberSeries,
  InvoicePaymentAllocation,
} from '../../models/WholesaleInvoiceTax.js';
import { RetailerRelationship, WholesaleDocType, WholesaleInvoice } from '../../models/WholesalerErp.js';
import { authenticate, AuthenticatedRequest, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/security.js';
import { publishDomainEvent } from '../../services/events.js';
import { notificationService } from '../../services/notifications.js';
import { creditSupplierCreditAtomic, debitSupplierCreditAtomic } from '../../services/supplierCreditService.js';
import {
  allocateInvoiceNumberAtomic,
  computeGstForInvoiceLines,
  getOrCreateTaxConfig,
  recordInvoiceAudit,
} from '../../services/wholesaleInvoiceTaxService.js';
import { generateRef } from '../../utils/crypto.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { buildPdfBuffer, buildXlsxBuffer } from '../../utils/reportExporters.js';
import { csvCell, resolveApprovedWholesalerActor } from './wholesalerAuthHelper.js';

const router = Router();

async function emitInvoiceEvent(params: {
  eventType:
    | 'invoice.created'
    | 'invoice.issued'
    | 'invoice.updated'
    | 'invoice.sent'
    | 'invoice.payment_updated'
    | 'invoice.overdue'
    | 'invoice.cancelled'
    | 'proforma.created'
    | 'challan.generated'
    | 'credit_note.created'
    | 'credit_note.approved'
    | 'debit_note.created';
  invoice: { _id: Types.ObjectId; invoiceNumber: string; wholesalerId: Types.ObjectId; buyerId: Types.ObjectId; documentType?: string; paymentStatus?: string };
  wholesalerOwnerId?: Types.ObjectId;
}) {
  await publishDomainEvent({
    eventType: params.eventType,
    aggregateType: 'WholesaleInvoice',
    aggregateId: String(params.invoice._id),
    targetUserIds: [String(params.invoice.buyerId), ...(params.wholesalerOwnerId ? [String(params.wholesalerOwnerId)] : [])],
    targetRoles: ['super_admin', 'finance_manager'],
    payload: {
      invoiceId: String(params.invoice._id),
      invoiceNumber: params.invoice.invoiceNumber,
      wholesalerId: String(params.invoice.wholesalerId),
      documentType: params.invoice.documentType,
      paymentStatus: params.invoice.paymentStatus,
    },
  }).catch(() => {});
}

// 1. Live Invoice & Tax Dashboard (KPIs + Multi-Filters + Exports)
router.get(
  '/dashboard',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const w = actor.wholesaler;
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const docType = req.query.documentType ? String(req.query.documentType) : 'all';
    const paymentStatus = req.query.paymentStatus ? String(req.query.paymentStatus) : 'all';
    const status = req.query.status ? String(req.query.status) : 'all';
    const buyerFilter = req.query.buyerId && Types.ObjectId.isValid(String(req.query.buyerId)) ? String(req.query.buyerId) : '';
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const fromDate = req.query.from ? new Date(String(req.query.from)) : null;
    const toDate = req.query.to ? new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) : null;

    const baseFilter: Record<string, unknown> = { wholesalerId: w._id };
    if (buyerFilter) baseFilter.buyerId = new Types.ObjectId(buyerFilter);
    if (fromDate && !Number.isNaN(fromDate.getTime())) {
      baseFilter.createdAt = { $gte: fromDate, ...(toDate && !Number.isNaN(toDate.getTime()) ? { $lte: toDate } : {}) };
    } else if (toDate && !Number.isNaN(toDate.getTime())) {
      baseFilter.createdAt = { $lte: toDate };
    }

    const [allDocs, pendingInvOrdersCount, rels, taxCfg, seriesList] = await Promise.all([
      WholesaleInvoice.find(baseFilter).populate('buyerId', 'fullName mobile email').sort({ createdAt: -1 }).lean(),
      Order.countDocuments({
        sellerType: 'wholesaler',
        sellerId: w._id,
        status: { $nin: ['pending', 'pending_acceptance', 'cancelled', 'rejected'] },
        $or: [{ invoiceNumber: { $exists: false } }, { invoiceNumber: '' }, { invoiceNumber: null }],
      }),
      RetailerRelationship.find({ wholesalerId: w._id }).select('buyerId businessName mobile gstin').lean(),
      getOrCreateTaxConfig(w._id),
      InvoiceNumberSeries.find({ wholesalerId: w._id }).sort({ documentType: 1, isActive: -1 }).lean(),
    ]);

    const taxInvoicesActive = allDocs.filter((d) => d.documentType === 'tax_invoice' && d.status !== 'cancelled');
    const isOverdueDoc = (d: { paymentStatus?: string; dueDate?: Date; totalPaise: number; amountPaidPaise?: number; status: string }) =>
      d.status !== 'cancelled' &&
      d.paymentStatus !== 'paid' &&
      ((d.totalPaise || 0) - (d.amountPaidPaise || 0)) > 0 &&
      d.dueDate &&
      new Date(d.dueDate).getTime() < now.getTime();

    const kpis = {
      totalInvoices: allDocs.filter((d) => d.documentType === 'tax_invoice').length,
      todaysInvoices: allDocs.filter((d) => d.documentType === 'tax_invoice' && new Date((d as { createdAt?: Date }).createdAt || 0) >= todayStart).length,
      totalInvoiceValuePaise: taxInvoicesActive.reduce((s, d) => s + (d.totalPaise || 0), 0),
      taxableAmountPaise: taxInvoicesActive.reduce((s, d) => s + (d.subtotalPaise || 0), 0),
      totalGstPaise: taxInvoicesActive.reduce((s, d) => s + (d.taxPaise || 0), 0),
      paidAmountPaise: taxInvoicesActive.reduce((s, d) => s + (d.amountPaidPaise || 0), 0),
      unpaidAmountPaise: taxInvoicesActive
        .filter((d) => (d.amountPaidPaise || 0) === 0 && (d.paymentStatus || 'unpaid') !== 'paid')
        .reduce((s, d) => s + (d.totalPaise || 0), 0),
      partiallyPaidAmountPaise: taxInvoicesActive
        .filter((d) => d.paymentStatus === 'partially_paid' || ((d.amountPaidPaise || 0) > 0 && (d.amountPaidPaise || 0) < (d.totalPaise || 0)))
        .reduce((s, d) => s + Math.max(0, (d.totalPaise || 0) - (d.amountPaidPaise || 0)), 0),
      overdueAmountPaise: taxInvoicesActive
        .filter((d) => isOverdueDoc(d))
        .reduce((s, d) => s + Math.max(0, (d.totalPaise || 0) - (d.amountPaidPaise || 0)), 0),
      totalCreditNotes: allDocs.filter((d) => d.documentType === 'credit_note').length,
      totalDebitNotes: allDocs.filter((d) => d.documentType === 'debit_note').length,
      totalDeliveryChallans: allDocs.filter((d) => d.documentType === 'delivery_challan').length,
      pendingInvoiceGeneration: pendingInvOrdersCount,
    };

    let filtered = allDocs.map((d) => {
      const rem = Math.max(0, (d.totalPaise || 0) - (d.amountPaidPaise || 0));
      const computedPayStatus =
        d.status === 'cancelled'
          ? 'cancelled'
          : d.documentType !== 'tax_invoice' && d.documentType !== 'debit_note'
            ? d.paymentStatus || 'unpaid'
            : rem === 0 && (d.totalPaise || 0) > 0
              ? 'paid'
              : isOverdueDoc(d)
                ? 'overdue'
                : (d.amountPaidPaise || 0) > 0
                  ? 'partially_paid'
                  : 'unpaid';
      return {
        ...d,
        remainingPaise: rem,
        effectivePaymentStatus: computedPayStatus,
      };
    });

    if (docType !== 'all') filtered = filtered.filter((d) => d.documentType === docType);
    if (status !== 'all') filtered = filtered.filter((d) => d.status === status);
    if (paymentStatus !== 'all') filtered = filtered.filter((d) => d.effectivePaymentStatus === paymentStatus);
    if (search) {
      filtered = filtered.filter(
        (d) =>
          d.invoiceNumber.toLowerCase().includes(search) ||
          (d.orderNumber || '').toLowerCase().includes(search) ||
          (d.buyerTaxInfo?.name || '').toLowerCase().includes(search) ||
          (d.buyerTaxInfo?.gstin || '').toLowerCase().includes(search)
      );
    }

    const exp = req.query.export ? String(req.query.export) : '';
    if (exp === 'csv' || exp === 'xlsx') {
      const headers = ['Doc No', 'Type', 'Order No', 'Buyer', 'Buyer GSTIN', 'Supply Type', 'Taxable (INR)', 'GST (INR)', 'Total (INR)', 'Paid (INR)', 'Status', 'Payment Status'];
      const rows = filtered.map((d) => [
        d.invoiceNumber,
        d.documentType,
        d.orderNumber || '—',
        d.buyerTaxInfo?.name || 'Retailer',
        d.buyerTaxInfo?.gstin || 'Unregistered',
        d.supplyType || 'intra_state',
        ((d.subtotalPaise || 0) / 100).toFixed(2),
        ((d.taxPaise || 0) / 100).toFixed(2),
        ((d.totalPaise || 0) / 100).toFixed(2),
        ((d.amountPaidPaise || 0) / 100).toFixed(2),
        d.status,
        d.effectivePaymentStatus,
      ]);
      if (exp === 'xlsx') {
        const buf = buildXlsxBuffer({ title: 'Wholesale Invoices & Tax Docs', summaryRows: [['Total Tax Inv Value', (kpis.totalInvoiceValuePaise / 100).toFixed(2)]], headers, rows });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-invoices.xlsx"');
        return res.status(200).send(buf);
      }
      const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="wholesaler-invoices.csv"');
      return res.status(200).send(csv);
    }

    return ok(res, {
      kpis,
      invoices: filtered,
      taxConfig: taxCfg,
      seriesList,
      retailersMeta: rels,
    });
  })
);

// 2. Confirmed Orders Awaiting Invoice Generation
router.get(
  '/pending-orders',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const orders = await Order.find({
      sellerType: 'wholesaler',
      sellerId: actor.wholesaler._id,
      status: { $nin: ['cancelled', 'rejected'] },
    })
      .populate('buyerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const existingTaxInvs = await WholesaleInvoice.find({
      wholesalerId: actor.wholesaler._id,
      documentType: 'tax_invoice',
      status: { $ne: 'cancelled' },
    })
      .select('orderId')
      .lean();
    const invoicedIds = new Set(existingTaxInvs.map((i) => String(i.orderId)));
    const pending = orders.filter((o) => !invoicedIds.has(String(o._id)));
    return ok(res, pending);
  })
);

// 3. GST Tax Configuration & HSN Master
router.get(
  '/tax/config',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const cfg = await getOrCreateTaxConfig(actor.wholesaler._id);
    return ok(res, cfg);
  })
);

router.patch(
  '/tax/config',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      supplierGstin: z.string().trim().max(20).optional(),
      legalName: z.string().trim().max(160).optional(),
      registeredAddress: z.string().trim().max(400).optional(),
      state: z.string().trim().max(80).optional(),
      stateCode: z.string().trim().max(4).optional(),
      registrationType: z.enum(['regular', 'composition', 'unregistered']).optional(),
      placeOfSupplyDefault: z.string().trim().max(80).optional(),
      reverseChargeDefault: z.boolean().optional(),
      taxExemptionsEnabled: z.boolean().optional(),
      settings: z
        .object({
          autoValidateGstin: z.boolean().optional(),
          blockIssueOnMissingHsn: z.boolean().optional(),
          allowProformaConversion: z.boolean().optional(),
          defaultDueDays: z.number().int().min(0).max(365).optional(),
          roundingMode: z.enum(['nearest', 'none']).optional(),
          autoSendOnIssue: z.boolean().optional(),
        })
        .optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const cfg = await getOrCreateTaxConfig(actor.wholesaler._id);

    if (typeof req.body.supplierGstin === 'string') {
      const gst = req.body.supplierGstin.toUpperCase().trim();
      if (gst && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gst)) {
        throw new AppError(400, 'Invalid 15-character GSTIN format', 'INVALID_GSTIN');
      }
      cfg.supplierGstin = gst;
      cfg.gstVerified = Boolean(gst);
    }
    if (req.body.legalName) cfg.legalName = req.body.legalName;
    if (req.body.registeredAddress) cfg.registeredAddress = req.body.registeredAddress;
    if (req.body.state) cfg.state = req.body.state;
    if (req.body.stateCode) cfg.stateCode = req.body.stateCode;
    if (req.body.registrationType) cfg.registrationType = req.body.registrationType;
    if (req.body.placeOfSupplyDefault) cfg.placeOfSupplyDefault = req.body.placeOfSupplyDefault;
    if (typeof req.body.reverseChargeDefault === 'boolean') cfg.reverseChargeDefault = req.body.reverseChargeDefault;
    if (typeof req.body.taxExemptionsEnabled === 'boolean') cfg.taxExemptionsEnabled = req.body.taxExemptionsEnabled;
    if (req.body.settings) {
      cfg.settings = {
        ...cfg.settings,
        ...req.body.settings,
      };
    }

    cfg.auditHistory.push({
      action: 'TAX_CONFIG_UPDATED',
      summary: `GST config updated (type=${cfg.registrationType}, state=${cfg.state}, gstin=${cfg.supplierGstin || 'none'})`,
      actorId: actor.actorId,
      actorName: actor.actorName,
      timestamp: new Date(),
    });
    await cfg.save();

    return ok(res, cfg, 'GST configuration updated cleanly');
  })
);

router.post(
  '/tax/hsn',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      code: z.string().trim().min(2).max(12),
      description: z.string().trim().min(2).max(200),
      gstBps: z.number().int().min(0).max(2800),
      cessBps: z.number().int().min(0).default(0),
      taxCategory: z.enum(['taxable', 'exempt', 'nil_rated', 'non_gst']).default('taxable'),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const cfg = await getOrCreateTaxConfig(actor.wholesaler._id);
    const idx = cfg.hsnMaster.findIndex((h) => h.code === req.body.code);
    if (idx >= 0) {
      cfg.hsnMaster[idx] = { ...req.body, isActive: true };
    } else {
      cfg.hsnMaster.push({ ...req.body, isActive: true });
    }
    cfg.auditHistory.push({
      action: 'HSN_RULE_UPSERTED',
      summary: `HSN ${req.body.code} (${req.body.taxCategory}, ${req.body.gstBps / 100}% GST)`,
      actorId: actor.actorId,
      actorName: actor.actorName,
      timestamp: new Date(),
    });
    await cfg.save();
    return ok(res, cfg, `HSN/SAC ${req.body.code} saved`);
  })
);

// 4. Invoice Number Series (Concurrency-Safe Management)
router.get(
  '/series',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const list = await InvoiceNumberSeries.find({ wholesalerId: actor.wholesaler._id }).sort({ documentType: 1, createdAt: -1 }).lean();
    return ok(res, list);
  })
);

router.post(
  '/series',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      documentType: z.enum(['tax_invoice', 'proforma_invoice', 'delivery_challan', 'credit_note', 'debit_note']),
      financialYear: z.string().trim().min(4).max(12).default('2026-27'),
      prefix: z.string().trim().min(2).max(16),
      suffix: z.string().trim().max(12).default(''),
      startingNumber: z.number().int().min(1).default(1),
      padding: z.number().int().min(1).max(10).default(4),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    await InvoiceNumberSeries.updateMany(
      { wholesalerId: actor.wholesaler._id, documentType: req.body.documentType, isActive: true },
      { $set: { isActive: false, isHistorical: true } }
    );
    const created = await InvoiceNumberSeries.create({
      wholesalerId: actor.wholesaler._id,
      documentType: req.body.documentType,
      financialYear: req.body.financialYear,
      prefix: req.body.prefix.toUpperCase(),
      suffix: req.body.suffix.toUpperCase(),
      startingNumber: req.body.startingNumber,
      currentSeq: req.body.startingNumber,
      padding: req.body.padding,
      isActive: true,
      isHistorical: false,
    });
    return ok(res, created, 'Invoice numbering series activated', 201);
  })
);

// 5. GST & Tax Reports
router.get(
  '/reports/gst',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'view');
    const docs = await WholesaleInvoice.find({
      wholesalerId: actor.wholesaler._id,
      status: { $ne: 'cancelled' },
      documentType: { $in: ['tax_invoice', 'credit_note', 'debit_note'] },
    }).lean();

    const taxInvs = docs.filter((d) => d.documentType === 'tax_invoice');
    const cns = docs.filter((d) => d.documentType === 'credit_note' && d.approvalStatus !== 'rejected');
    const dns = docs.filter((d) => d.documentType === 'debit_note' && d.approvalStatus !== 'rejected');

    const hsnSummaryMap = new Map<string, { hsnCode: string; quantity: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; cessPaise: number }>();
    for (const inv of taxInvs) {
      for (const it of inv.items || []) {
        const code = it.hsnCode || 'UNCLASSIFIED';
        const cur = hsnSummaryMap.get(code) || { hsnCode: code, quantity: 0, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, cessPaise: 0 };
        cur.quantity += it.quantity || 0;
        cur.taxablePaise += it.taxablePaise || 0;
        cur.cgstPaise += it.cgstPaise || 0;
        cur.sgstPaise += it.sgstPaise || 0;
        cur.igstPaise += it.igstPaise || 0;
        cur.cessPaise += it.cessPaise || 0;
        hsnSummaryMap.set(code, cur);
      }
    }

    return ok(res, {
      grossOutwardSupplyTaxablePaise: taxInvs.reduce((s, d) => s + (d.subtotalPaise || 0), 0),
      grossOutwardCgstPaise: taxInvs.reduce((s, d) => s + (d.cgstPaise || 0), 0),
      grossOutwardSgstPaise: taxInvs.reduce((s, d) => s + (d.sgstPaise || 0), 0),
      grossOutwardIgstPaise: taxInvs.reduce((s, d) => s + (d.igstPaise || 0), 0),
      creditNoteTaxReductionPaise: cns.reduce((s, d) => s + (d.taxPaise || 0), 0),
      debitNoteTaxAdditionPaise: dns.reduce((s, d) => s + (d.taxPaise || 0), 0),
      hsnSummary: Array.from(hsnSummaryMap.values()),
    });
  })
);

// 6. Generate Tax Invoice from Confirmed Order
router.post(
  '/tax-invoice',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      orderId: z.string(),
      otherChargesPaise: z.number().int().min(0).default(0),
      discountPaise: z.number().int().min(0).default(0),
      paymentTerms: z.string().max(200).optional(),
      dueDays: z.number().int().min(0).max(365).optional(),
      reverseCharge: z.boolean().optional(),
      templateCode: z.string().optional(),
      notes: z.string().max(500).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const w = actor.wholesaler;
    const order = await Order.findOne({ _id: req.body.orderId, sellerType: 'wholesaler', sellerId: w._id }).populate('buyerId', 'fullName mobile email');
    if (!order) throw new AppError(404, 'B2B order not found', 'ORDER_NOT_FOUND');
    if (['pending', 'pending_acceptance', 'cancelled', 'rejected'].includes(order.status)) {
      throw new AppError(400, `Cannot issue final Tax Invoice when order is "${order.status}"`, 'ORDER_NOT_CONFIRMED');
    }

    const existing = await WholesaleInvoice.findOne({
      wholesalerId: w._id,
      orderId: order._id,
      documentType: 'tax_invoice',
      status: { $ne: 'cancelled' },
    }).lean();
    if (existing) return ok(res, existing, 'Tax invoice already exists for this order');

    const taxCfg = await getOrCreateTaxConfig(w._id);
    const buyerDoc = order.buyerId as unknown as { _id: Types.ObjectId; fullName: string; mobile: string; email?: string };
    const [buyerProfile, prods, num] = await Promise.all([
      BusinessProfile.findOne({ userId: buyerDoc._id }).lean(),
      Product.find({ _id: { $in: order.items.map((i) => i.productId) } }).select('hsnCode gstBps').lean(),
      allocateInvoiceNumberAtomic(w._id, 'tax_invoice'),
    ]);
    const prodMap = new Map(prods.map((p) => [String(p._id), p]));

    const gstCalc = computeGstForInvoiceLines({
      taxConfig: taxCfg,
      sellerState: taxCfg.state || w.state,
      recipientState: order.deliveryAddress?.state || w.state,
      documentType: 'tax_invoice',
      lines: order.items.map((i) => {
        const p = prodMap.get(String(i.productId));
        return {
          productId: i.productId,
          name: i.name,
          sku: i.sku,
          hsnCode: p?.hsnCode || '',
          unit: i.unit,
          quantity: i.acceptedQty || i.quantity,
          unitPricePaise: i.unitPricePaise,
          gstBps: i.gstBps ?? p?.gstBps ?? 0,
        };
      }),
    });

    const discount = req.body.discountPaise || order.discountPaise || 0;
    const delivery = order.deliveryFeePaise || 0;
    const otherCharges = req.body.otherChargesPaise || 0;
    const rawTotal = Math.max(0, gstCalc.subtotalPaise - discount) + gstCalc.taxPaise + delivery + otherCharges;
    const roundedTotal = taxCfg.settings?.roundingMode === 'nearest' ? Math.round(rawTotal / 100) * 100 : rawTotal;
    const roundingAdjustmentPaise = roundedTotal - rawTotal;

    const existingPaidPayments = await Payment.find({ orderId: order._id, status: 'verified' }).lean();
    const initialPaidPaise = existingPaidPayments.reduce((s, p) => s + (p.amountPaise || 0), 0);
    const creditAppliedPaise = order.paymentMode === 'supplier_credit' ? Math.min(roundedTotal, order.totalPaise) : 0;
    const paidClamped = Math.min(roundedTotal, initialPaidPaise);
    const outstandingPaise = Math.max(0, roundedTotal - paidClamped);

    const dueDays = req.body.dueDays ?? taxCfg.settings?.defaultDueDays ?? 30;
    const dueDate = new Date(Date.now() + dueDays * 86400000);

    const inv = await WholesaleInvoice.create({
      invoiceNumber: num.invoiceNumber,
      invoiceSeries: num.invoiceSeries,
      documentType: 'tax_invoice',
      wholesalerId: w._id,
      buyerId: buyerDoc._id,
      orderId: order._id,
      orderNumber: order.orderNumber,
      sellerTaxInfo: {
        companyName: taxCfg.legalName || w.companyName,
        gstin: taxCfg.supplierGstin || w.gstin,
        panNumber: w.panNumber,
        address: taxCfg.registeredAddress || w.warehouseAddress || w.address,
        state: taxCfg.state || w.state,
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
      shippingAddress: `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.city || ''}, ${order.deliveryAddress?.state || ''} - ${order.deliveryAddress?.pincode || ''}`,
      items: gstCalc.items,
      subtotalPaise: gstCalc.subtotalPaise,
      discountPaise: discount,
      cgstPaise: gstCalc.cgstPaise,
      sgstPaise: gstCalc.sgstPaise,
      igstPaise: gstCalc.igstPaise,
      cessPaise: gstCalc.cessPaise,
      taxPaise: gstCalc.taxPaise,
      deliveryPaise: delivery,
      otherChargesPaise: otherCharges,
      roundingAdjustmentPaise,
      totalPaise: roundedTotal,
      amountPaidPaise: paidClamped,
      outstandingPaise,
      creditAppliedPaise,
      paymentStatus: paidClamped >= roundedTotal && roundedTotal > 0 ? 'paid' : paidClamped > 0 ? 'partially_paid' : 'unpaid',
      paymentTerms: req.body.paymentTerms || `Net ${dueDays} Days`,
      dueDate,
      supplyType: gstCalc.supplyType,
      placeOfSupply: gstCalc.placeOfSupply,
      reverseCharge: req.body.reverseCharge ?? taxCfg.reverseChargeDefault,
      taxClassification: gstCalc.taxClassification,
      templateCode: req.body.templateCode || 'TPL-CLASSIC-GST',
      notes: req.body.notes,
      status: 'issued',
      createdBy: actor.actorId,
    });

    for (const p of existingPaidPayments) {
      await InvoicePaymentAllocation.create({
        invoiceId: inv._id,
        invoiceNumber: inv.invoiceNumber,
        wholesalerId: w._id,
        buyerId: buyerDoc._id,
        sourceType: 'payment',
        sourceRef: p.paymentRef,
        allocatedPaise: p.amountPaise,
        idempotencyKey: `INV_INIT_${inv._id}_${p._id}`,
        allocatedBy: actor.actorId,
      }).catch(() => {});
    }

    order.invoiceNumber = inv.invoiceNumber;
    order.invoiceGeneratedAt = new Date();
    await order.save();

    await recordInvoiceAudit({
      invoiceId: inv._id,
      invoiceNumber: inv.invoiceNumber,
      wholesalerId: w._id,
      action: 'TAX_INVOICE_ISSUED',
      summary: `Issued Tax Invoice ${inv.invoiceNumber} for ${order.orderNumber} (${gstCalc.supplyType}, Total ₹${(roundedTotal / 100).toFixed(2)})`,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    await emitInvoiceEvent({ eventType: 'invoice.issued', invoice: inv, wholesalerOwnerId: w.ownerId });
    return ok(res, inv, `Tax Invoice ${inv.invoiceNumber} issued`, 201);
  })
);

// 7. Proforma Invoice + Conversion to Tax Invoice (No Financial Ledger Impact!)
router.post(
  '/proforma',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      orderId: z.string(),
      validityDays: z.number().int().min(1).max(90).default(15),
      paymentTerms: z.string().max(200).optional(),
      notes: z.string().max(500).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const w = actor.wholesaler;
    const order = await Order.findOne({ _id: req.body.orderId, sellerType: 'wholesaler', sellerId: w._id }).populate('buyerId', 'fullName mobile email');
    if (!order) throw new AppError(404, 'B2B order not found', 'ORDER_NOT_FOUND');

    const taxCfg = await getOrCreateTaxConfig(w._id);
    const buyerDoc = order.buyerId as unknown as { _id: Types.ObjectId; fullName: string; mobile: string; email?: string };
    const [buyerProfile, prods, num] = await Promise.all([
      BusinessProfile.findOne({ userId: buyerDoc._id }).lean(),
      Product.find({ _id: { $in: order.items.map((i) => i.productId) } }).select('hsnCode gstBps').lean(),
      allocateInvoiceNumberAtomic(w._id, 'proforma_invoice'),
    ]);
    const prodMap = new Map(prods.map((p) => [String(p._id), p]));

    const gstCalc = computeGstForInvoiceLines({
      taxConfig: taxCfg,
      sellerState: taxCfg.state || w.state,
      recipientState: order.deliveryAddress?.state || w.state,
      documentType: 'proforma_invoice',
      lines: order.items.map((i) => ({
        productId: i.productId,
        name: i.name,
        sku: i.sku,
        hsnCode: prodMap.get(String(i.productId))?.hsnCode || '',
        unit: i.unit,
        quantity: i.quantity,
        unitPricePaise: i.unitPricePaise,
        gstBps: i.gstBps ?? prodMap.get(String(i.productId))?.gstBps ?? 0,
      })),
    });

    const total = Math.max(0, gstCalc.subtotalPaise - (order.discountPaise || 0)) + gstCalc.taxPaise + (order.deliveryFeePaise || 0);
    const pi = await WholesaleInvoice.create({
      invoiceNumber: num.invoiceNumber,
      invoiceSeries: num.invoiceSeries,
      documentType: 'proforma_invoice',
      wholesalerId: w._id,
      buyerId: buyerDoc._id,
      orderId: order._id,
      orderNumber: order.orderNumber,
      sellerTaxInfo: {
        companyName: taxCfg.legalName || w.companyName,
        gstin: taxCfg.supplierGstin || w.gstin,
        address: taxCfg.registeredAddress || w.address,
        state: taxCfg.state || w.state,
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
      items: gstCalc.items,
      subtotalPaise: gstCalc.subtotalPaise,
      discountPaise: order.discountPaise || 0,
      cgstPaise: gstCalc.cgstPaise,
      sgstPaise: gstCalc.sgstPaise,
      igstPaise: gstCalc.igstPaise,
      cessPaise: gstCalc.cessPaise,
      taxPaise: gstCalc.taxPaise,
      deliveryPaise: order.deliveryFeePaise || 0,
      totalPaise: total,
      outstandingPaise: 0, // Proforma creates no financial ledger obligation!
      paymentStatus: 'unpaid',
      validityDate: new Date(Date.now() + req.body.validityDays * 86400000),
      paymentTerms: req.body.paymentTerms || `Valid for ${req.body.validityDays} days`,
      supplyType: gstCalc.supplyType,
      placeOfSupply: gstCalc.placeOfSupply,
      notes: req.body.notes || 'PROFORMA INVOICE — NOT A TAX INVOICE',
      status: 'issued',
      createdBy: actor.actorId,
    });

    await recordInvoiceAudit({
      invoiceId: pi._id,
      invoiceNumber: pi.invoiceNumber,
      wholesalerId: w._id,
      action: 'PROFORMA_CREATED',
      summary: `Generated Proforma Invoice ${pi.invoiceNumber} (Estimate ₹${(total / 100).toFixed(2)})`,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    await emitInvoiceEvent({ eventType: 'proforma.created', invoice: pi, wholesalerOwnerId: w.ownerId });
    return ok(res, pi, `Proforma Invoice ${pi.invoiceNumber} generated`, 201);
  })
);

router.post(
  '/proforma/:id/convert',
  authenticate,
  requireRole('wholesaler'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const pi = await WholesaleInvoice.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id, documentType: 'proforma_invoice' });
    if (!pi) throw new AppError(404, 'Proforma invoice not found', 'NOT_FOUND');
    if (pi.convertedToTaxInvoiceId) throw new AppError(400, 'Proforma invoice already converted to Tax Invoice', 'ALREADY_CONVERTED');
    if (!pi.orderId) throw new AppError(400, 'Proforma must reference an order to convert', 'ORDER_REQUIRED');

    const order = await Order.findOne({ _id: pi.orderId, sellerId: actor.wholesaler._id });
    if (!order || ['pending', 'pending_acceptance', 'cancelled', 'rejected'].includes(order.status)) {
      throw new AppError(400, 'Linked order must be accepted/confirmed before converting Proforma to Tax Invoice', 'ORDER_NOT_CONFIRMED');
    }

    const num = await allocateInvoiceNumberAtomic(actor.wholesaler._id, 'tax_invoice');
    const taxInv = await WholesaleInvoice.create({
      invoiceNumber: num.invoiceNumber,
      invoiceSeries: num.invoiceSeries,
      documentType: 'tax_invoice',
      wholesalerId: actor.wholesaler._id,
      buyerId: pi.buyerId,
      orderId: order._id,
      orderNumber: order.orderNumber,
      sellerTaxInfo: pi.sellerTaxInfo,
      buyerTaxInfo: pi.buyerTaxInfo,
      shippingAddress: pi.shippingAddress,
      items: pi.items,
      subtotalPaise: pi.subtotalPaise,
      discountPaise: pi.discountPaise || 0,
      cgstPaise: pi.cgstPaise,
      sgstPaise: pi.sgstPaise,
      igstPaise: pi.igstPaise,
      cessPaise: pi.cessPaise || 0,
      taxPaise: pi.taxPaise,
      deliveryPaise: pi.deliveryPaise,
      totalPaise: pi.totalPaise,
      outstandingPaise: pi.totalPaise,
      paymentStatus: 'unpaid',
      dueDate: new Date(Date.now() + 30 * 86400000),
      supplyType: pi.supplyType,
      placeOfSupply: pi.placeOfSupply,
      convertedFromProformaId: pi._id,
      status: 'issued',
      createdBy: actor.actorId,
    });
    pi.convertedToTaxInvoiceId = taxInv._id;
    await pi.save();
    order.invoiceNumber = taxInv.invoiceNumber;
    order.invoiceGeneratedAt = new Date();
    await order.save();

    await recordInvoiceAudit({
      invoiceId: taxInv._id,
      invoiceNumber: taxInv.invoiceNumber,
      wholesalerId: actor.wholesaler._id,
      action: 'PROFORMA_CONVERTED_TO_TAX_INVOICE',
      summary: `Converted Proforma ${pi.invoiceNumber} to Tax Invoice ${taxInv.invoiceNumber}`,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    await emitInvoiceEvent({ eventType: 'invoice.issued', invoice: taxInv, wholesalerOwnerId: actor.wholesaler.ownerId });
    return ok(res, taxInv, `Converted to Tax Invoice ${taxInv.invoiceNumber}`, 201);
  })
);

// 8. Delivery Challan Generation (Synced with Dispatch ID; Duplicate Guard)
router.post(
  '/challan',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      orderId: z.string(),
      dispatchId: z.string().optional(),
      items: z.array(z.object({ productId: z.string(), quantity: z.number().int().min(1) })).optional(),
      notes: z.string().max(400).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'create');
    const w = actor.wholesaler;
    const order = await Order.findOne({ _id: req.body.orderId, sellerType: 'wholesaler', sellerId: w._id }).populate('buyerId', 'fullName mobile email');
    if (!order) throw new AppError(404, 'B2B order not found', 'ORDER_NOT_FOUND');

    const dispId = req.body.dispatchId || order.b2bFulfillment?.dispatch?.dispatchId;
    if (dispId) {
      const dup = await WholesaleInvoice.findOne({
        wholesalerId: w._id,
        orderId: order._id,
        documentType: 'delivery_challan',
        dispatchId: dispId,
        status: { $ne: 'cancelled' },
      }).lean();
      if (dup) throw new AppError(409, `Delivery challan ${dup.invoiceNumber} already exists for dispatch ${dispId}`, 'DUPLICATE_CHALLAN');
    }

    const taxCfg = await getOrCreateTaxConfig(w._id);
    const buyerDoc = order.buyerId as unknown as { _id: Types.ObjectId; fullName: string; mobile: string; email?: string };
    const [buyerProfile, prods, num] = await Promise.all([
      BusinessProfile.findOne({ userId: buyerDoc._id }).lean(),
      Product.find({ _id: { $in: order.items.map((i) => i.productId) } }).select('hsnCode').lean(),
      allocateInvoiceNumberAtomic(w._id, 'delivery_challan'),
    ]);
    const hsnMap = new Map(prods.map((p) => [String(p._id), p.hsnCode || '']));

    const qtyOverride = new Map<string, number>((req.body.items || []).map((x: { productId: string; quantity: number }) => [x.productId, x.quantity]));
    const chLines = order.items
      .map((i) => ({
        productId: i.productId,
        name: `${i.name}${i.batchNo ? ` [Batch ${i.batchNo}]` : ''}`,
        sku: i.sku,
        hsnCode: hsnMap.get(String(i.productId)) || '',
        unit: i.unit,
        quantity: qtyOverride.get(String(i.productId)) ?? (i.dispatchedQty || i.packedQty || i.acceptedQty || i.quantity),
        unitPricePaise: i.unitPricePaise,
        gstBps: 0,
      }))
      .filter((x) => x.quantity > 0);

    const gstCalc = computeGstForInvoiceLines({
      taxConfig: taxCfg,
      sellerState: taxCfg.state || w.state,
      recipientState: order.deliveryAddress?.state || w.state,
      documentType: 'delivery_challan',
      lines: chLines,
    });

    const challan = await WholesaleInvoice.create({
      invoiceNumber: num.invoiceNumber,
      invoiceSeries: num.invoiceSeries,
      documentType: 'delivery_challan',
      wholesalerId: w._id,
      buyerId: buyerDoc._id,
      orderId: order._id,
      orderNumber: order.orderNumber,
      dispatchId: dispId || undefined,
      sellerTaxInfo: {
        companyName: taxCfg.legalName || w.companyName,
        gstin: taxCfg.supplierGstin || w.gstin,
        address: taxCfg.registeredAddress || w.address,
        state: taxCfg.state || w.state,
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
      shippingAddress: `${order.deliveryAddress?.line1 || ''}, ${order.deliveryAddress?.city || ''} - ${order.deliveryAddress?.pincode || ''}`,
      items: gstCalc.items,
      subtotalPaise: gstCalc.subtotalPaise,
      totalPaise: gstCalc.subtotalPaise,
      notes: req.body.notes || `Transport: ${order.b2bFulfillment?.dispatch?.transportName || order.fulfillmentType} | Tracking: ${order.b2bFulfillment?.dispatch?.trackingNumber || '-'}`,
      status: 'issued',
      createdBy: actor.actorId,
    });

    await recordInvoiceAudit({
      invoiceId: challan._id,
      invoiceNumber: challan.invoiceNumber,
      wholesalerId: w._id,
      action: 'DELIVERY_CHALLAN_GENERATED',
      summary: `Generated Delivery Challan ${challan.invoiceNumber}${dispId ? ` for dispatch ${dispId}` : ''}`,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    await emitInvoiceEvent({ eventType: 'challan.generated', invoice: challan, wholesalerOwnerId: w.ownerId });
    return ok(res, challan, `Delivery Challan ${challan.invoiceNumber} generated`, 201);
  })
);

// 9. Credit Notes & Debit Notes (Never Modify Original Invoice; Auditable Links)
router.post(
  '/credit-notes',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      originalInvoiceId: z.string(),
      reason: z.string().trim().min(4).max(400),
      taxableAdjustmentPaise: z.number().int().positive(),
      gstRateBps: z.number().int().min(0).max(2800).default(500),
      approveImmediately: z.boolean().default(true),
      applyToCreditLedger: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const orig = await WholesaleInvoice.findOne({ _id: req.body.originalInvoiceId, wholesalerId: w._id, documentType: 'tax_invoice' });
    if (!orig) throw new AppError(404, 'Original tax invoice not found', 'INVOICE_NOT_FOUND');
    if (orig.status === 'cancelled') throw new AppError(400, 'Cannot issue Credit Note on a cancelled invoice', 'INVOICE_CANCELLED');

    const taxCfg = await getOrCreateTaxConfig(w._id);
    const gstCalc = computeGstForInvoiceLines({
      taxConfig: taxCfg,
      sellerState: orig.sellerTaxInfo?.state || w.state,
      recipientState: orig.buyerTaxInfo?.state || w.state,
      documentType: 'credit_note',
      lines: [
        {
          name: `Credit Note Adjustment (${req.body.reason})`,
          quantity: 1,
          unitPricePaise: req.body.taxableAdjustmentPaise,
          gstBps: req.body.gstRateBps,
        },
      ],
    });
    const cnTotal = gstCalc.subtotalPaise + gstCalc.taxPaise;
    if (cnTotal > orig.totalPaise) {
      throw new AppError(400, 'Credit Note total cannot exceed original Tax Invoice total', 'EXCEEDS_ORIGINAL_INVOICE');
    }

    const num = await allocateInvoiceNumberAtomic(w._id, 'credit_note');
    const cn = await WholesaleInvoice.create({
      invoiceNumber: num.invoiceNumber,
      invoiceSeries: num.invoiceSeries,
      documentType: 'credit_note',
      wholesalerId: w._id,
      buyerId: orig.buyerId,
      orderId: orig.orderId,
      orderNumber: orig.orderNumber,
      originalInvoiceId: orig._id,
      originalInvoiceNumber: orig.invoiceNumber,
      reason: req.body.reason,
      sellerTaxInfo: orig.sellerTaxInfo,
      buyerTaxInfo: orig.buyerTaxInfo,
      items: gstCalc.items,
      subtotalPaise: gstCalc.subtotalPaise,
      cgstPaise: gstCalc.cgstPaise,
      sgstPaise: gstCalc.sgstPaise,
      igstPaise: gstCalc.igstPaise,
      taxPaise: gstCalc.taxPaise,
      totalPaise: cnTotal,
      supplyType: gstCalc.supplyType,
      placeOfSupply: orig.placeOfSupply,
      approvalStatus: req.body.approveImmediately ? 'approved' : 'pending',
      ...(req.body.approveImmediately ? { approvedBy: actor.actorId, approvedAt: new Date() } : {}),
      notes: req.body.reason,
      status: 'issued',
      createdBy: actor.actorId,
    });

    if (req.body.approveImmediately) {
      const allocPaise = Math.min(cnTotal, Math.max(0, orig.totalPaise - (orig.amountPaidPaise || 0)));
      if (allocPaise > 0) {
        await InvoicePaymentAllocation.create({
          invoiceId: orig._id,
          invoiceNumber: orig.invoiceNumber,
          wholesalerId: w._id,
          buyerId: orig.buyerId,
          sourceType: 'credit_note',
          sourceRef: cn.invoiceNumber,
          allocatedPaise: allocPaise,
          idempotencyKey: `CN_ALLOC_${cn._id}`,
          allocatedBy: actor.actorId,
        }).catch(() => {});
        orig.amountPaidPaise = (orig.amountPaidPaise || 0) + allocPaise;
        orig.outstandingPaise = Math.max(0, orig.totalPaise - orig.amountPaidPaise);
        orig.paymentStatus = orig.outstandingPaise === 0 ? 'paid' : 'partially_paid';
        await orig.save();
      }
      if (req.body.applyToCreditLedger) {
        const acct = await SupplierCreditAccount.findOne({ wholesalerId: w._id, buyerId: orig.buyerId }).lean();
        if (acct && acct.outstandingPaise > 0) {
          await creditSupplierCreditAtomic({
            accountId: acct._id,
            amountPaise: cnTotal,
            type: 'credit_note',
            orderId: orig.orderId,
            invoiceNumber: cn.invoiceNumber,
            idempotencyKey: `CN_LEDGER_${cn._id}`,
            notes: `Credit Note ${cn.invoiceNumber} against ${orig.invoiceNumber}`,
            actorId: actor.actorId,
            actorName: actor.actorName,
            allowOverBalanceCap: true,
          }).catch(() => {});
        }
      }
    }

    await recordInvoiceAudit({
      invoiceId: cn._id,
      invoiceNumber: cn.invoiceNumber,
      wholesalerId: w._id,
      action: req.body.approveImmediately ? 'CREDIT_NOTE_APPROVED' : 'CREDIT_NOTE_CREATED',
      summary: `Credit Note ${cn.invoiceNumber} (₹${(cnTotal / 100).toFixed(2)}) linked to ${orig.invoiceNumber}`,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    await emitInvoiceEvent({ eventType: req.body.approveImmediately ? 'credit_note.approved' : 'credit_note.created', invoice: cn, wholesalerOwnerId: w.ownerId });
    return ok(res, cn, `Credit Note ${cn.invoiceNumber} created`, 201);
  })
);

router.post(
  '/credit-notes/:id/decide',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ decision: z.enum(['approved', 'rejected']) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const cn = await WholesaleInvoice.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id, documentType: 'credit_note' });
    if (!cn) throw new AppError(404, 'Credit Note not found', 'NOT_FOUND');
    if (cn.approvalStatus !== 'pending') throw new AppError(400, `Credit Note already ${cn.approvalStatus}`, 'ALREADY_DECIDED');

    cn.approvalStatus = req.body.decision;
    cn.approvedBy = actor.actorId;
    cn.approvedAt = new Date();
    await cn.save();

    if (req.body.decision === 'approved' && cn.originalInvoiceId) {
      const orig = await WholesaleInvoice.findById(cn.originalInvoiceId);
      if (orig) {
        const alloc = Math.min(cn.totalPaise, Math.max(0, orig.totalPaise - (orig.amountPaidPaise || 0)));
        if (alloc > 0) {
          await InvoicePaymentAllocation.create({
            invoiceId: orig._id,
            invoiceNumber: orig.invoiceNumber,
            wholesalerId: actor.wholesaler._id,
            buyerId: orig.buyerId,
            sourceType: 'credit_note',
            sourceRef: cn.invoiceNumber,
            allocatedPaise: alloc,
            idempotencyKey: `CN_ALLOC_${cn._id}`,
            allocatedBy: actor.actorId,
          }).catch(() => {});
          orig.amountPaidPaise = (orig.amountPaidPaise || 0) + alloc;
          orig.outstandingPaise = Math.max(0, orig.totalPaise - orig.amountPaidPaise);
          orig.paymentStatus = orig.outstandingPaise === 0 ? 'paid' : 'partially_paid';
          await orig.save();
        }
      }
    }

    await emitInvoiceEvent({ eventType: 'credit_note.approved', invoice: cn, wholesalerOwnerId: actor.wholesaler.ownerId });
    return ok(res, cn, `Credit Note ${req.body.decision}`);
  })
);

router.post(
  '/debit-notes',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      originalInvoiceId: z.string(),
      reason: z.string().trim().min(4).max(400),
      taxableAdjustmentPaise: z.number().int().positive(),
      gstRateBps: z.number().int().min(0).max(2800).default(500),
      applyToCreditLedger: z.boolean().default(false),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const w = actor.wholesaler;
    const orig = await WholesaleInvoice.findOne({ _id: req.body.originalInvoiceId, wholesalerId: w._id, documentType: 'tax_invoice' });
    if (!orig) throw new AppError(404, 'Original tax invoice not found', 'INVOICE_NOT_FOUND');

    const taxCfg = await getOrCreateTaxConfig(w._id);
    const gstCalc = computeGstForInvoiceLines({
      taxConfig: taxCfg,
      sellerState: orig.sellerTaxInfo?.state || w.state,
      recipientState: orig.buyerTaxInfo?.state || w.state,
      documentType: 'debit_note',
      lines: [
        {
          name: `Debit Note Charge (${req.body.reason})`,
          quantity: 1,
          unitPricePaise: req.body.taxableAdjustmentPaise,
          gstBps: req.body.gstRateBps,
        },
      ],
    });
    const dnTotal = gstCalc.subtotalPaise + gstCalc.taxPaise;
    const num = await allocateInvoiceNumberAtomic(w._id, 'debit_note');
    const dn = await WholesaleInvoice.create({
      invoiceNumber: num.invoiceNumber,
      invoiceSeries: num.invoiceSeries,
      documentType: 'debit_note',
      wholesalerId: w._id,
      buyerId: orig.buyerId,
      orderId: orig.orderId,
      orderNumber: orig.orderNumber,
      originalInvoiceId: orig._id,
      originalInvoiceNumber: orig.invoiceNumber,
      reason: req.body.reason,
      sellerTaxInfo: orig.sellerTaxInfo,
      buyerTaxInfo: orig.buyerTaxInfo,
      items: gstCalc.items,
      subtotalPaise: gstCalc.subtotalPaise,
      cgstPaise: gstCalc.cgstPaise,
      sgstPaise: gstCalc.sgstPaise,
      igstPaise: gstCalc.igstPaise,
      taxPaise: gstCalc.taxPaise,
      totalPaise: dnTotal,
      outstandingPaise: dnTotal,
      paymentStatus: 'unpaid',
      dueDate: new Date(Date.now() + 15 * 86400000),
      supplyType: gstCalc.supplyType,
      placeOfSupply: orig.placeOfSupply,
      approvalStatus: 'approved',
      approvedBy: actor.actorId,
      approvedAt: new Date(),
      notes: req.body.reason,
      status: 'issued',
      createdBy: actor.actorId,
    });

    if (req.body.applyToCreditLedger) {
      await debitSupplierCreditAtomic({
        wholesalerId: w._id,
        buyerId: orig.buyerId,
        amountPaise: dnTotal,
        orderId: orig.orderId,
        invoiceNumber: dn.invoiceNumber,
        type: 'debit_adjustment',
        idempotencyKey: `DN_LEDGER_${dn._id}`,
        notes: `Debit Note ${dn.invoiceNumber} (${req.body.reason})`,
        actorId: actor.actorId,
        actorName: actor.actorName,
      }).catch(() => {});
    }

    await recordInvoiceAudit({
      invoiceId: dn._id,
      invoiceNumber: dn.invoiceNumber,
      wholesalerId: w._id,
      action: 'DEBIT_NOTE_ISSUED',
      summary: `Issued Debit Note ${dn.invoiceNumber} (₹${(dnTotal / 100).toFixed(2)}) for ${orig.invoiceNumber}`,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    await emitInvoiceEvent({ eventType: 'debit_note.created', invoice: dn, wholesalerOwnerId: w.ownerId });
    return ok(res, dn, `Debit Note ${dn.invoiceNumber} issued`, 201);
  })
);

// 10. Invoice Details (14 Sections), Payment Reconciliation, Send, Cancel & Secure PDF
router.get(
  '/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid invoice ID', 'INVALID_ID');
    const inv = await WholesaleInvoice.findById(id).lean();
    if (!inv) throw new AppError(404, 'Invoice document not found', 'INVOICE_NOT_FOUND');

    let authorized = false;
    if (req.user?.roles.includes('wholesaler')) {
      const actor = await resolveApprovedWholesalerActor(req, 'view');
      if (String(actor.wholesaler._id) === String(inv.wholesalerId)) authorized = true;
    } else if (String(inv.buyerId) === String(req.user?._id)) {
      authorized = true;
    } else if (req.user?.roles.some((r) => ['super_admin', 'admin', 'finance_manager'].includes(r))) {
      authorized = true;
    }
    if (!authorized) throw new AppError(403, 'Unauthorized access to invoice document', 'FORBIDDEN_INVOICE_ACCESS');

    const [order, delivery, allocations, auditLogs, linkedNotes, creditAccount] = await Promise.all([
      inv.orderId ? Order.findById(inv.orderId).lean() : Promise.resolve(null),
      inv.orderId ? Delivery.findOne({ orderId: inv.orderId }).lean() : Promise.resolve(null),
      InvoicePaymentAllocation.find({ invoiceId: inv._id }).sort({ allocatedAt: -1 }).lean(),
      InvoiceAuditLog.find({ invoiceId: inv._id }).sort({ createdAt: -1 }).lean(),
      WholesaleInvoice.find({ originalInvoiceId: inv._id }).sort({ createdAt: -1 }).lean(),
      SupplierCreditAccount.findOne({ wholesalerId: inv.wholesalerId, buyerId: inv.buyerId }).lean(),
    ]);

    return ok(res, {
      invoice: inv,
      order,
      delivery,
      allocations,
      auditLogs,
      creditNotes: linkedNotes.filter((n) => n.documentType === 'credit_note'),
      debitNotes: linkedNotes.filter((n) => n.documentType === 'debit_note'),
      creditAccount,
    });
  })
);

router.post(
  '/:id/payments',
  authenticate,
  requireRole('wholesaler'),
  validate(
    z.object({
      amountPaise: z.number().int().positive(),
      sourceType: z.enum(['payment', 'supplier_credit', 'credit_note', 'manual_verified']).default('manual_verified'),
      sourceRef: z.string().trim().min(3).max(80),
      idempotencyKey: z.string().optional(),
      notes: z.string().max(300).optional(),
    })
  ),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const inv = await WholesaleInvoice.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!inv) throw new AppError(404, 'Invoice not found', 'INVOICE_NOT_FOUND');
    if (inv.status === 'cancelled') throw new AppError(400, 'Cannot record payment on a cancelled invoice', 'INVOICE_CANCELLED');
    if (inv.documentType === 'proforma_invoice') {
      throw new AppError(400, 'Convert Proforma Invoice to Tax Invoice before recording payment reconciliation', 'PROFORMA_NON_POSTING');
    }

    const idem = req.body.idempotencyKey || `INV_PAY_${inv._id}_${req.body.sourceRef}`;
    const existingAlloc = await InvoicePaymentAllocation.findOne({ idempotencyKey: idem }).lean();
    if (existingAlloc) return ok(res, { invoice: inv, allocation: existingAlloc, deduplicated: true }, 'Payment already reconciled');

    const remaining = Math.max(0, inv.totalPaise - (inv.amountPaidPaise || 0));
    if (req.body.amountPaise > remaining) {
      throw new AppError(400, `Payment exceeds remaining invoice balance (₹${(remaining / 100).toFixed(2)})`, 'OVERPAYMENT');
    }

    const alloc = await InvoicePaymentAllocation.create({
      invoiceId: inv._id,
      invoiceNumber: inv.invoiceNumber,
      wholesalerId: actor.wholesaler._id,
      buyerId: inv.buyerId,
      sourceType: req.body.sourceType,
      sourceRef: req.body.sourceRef,
      allocatedPaise: req.body.amountPaise,
      idempotencyKey: idem,
      notes: req.body.notes,
      allocatedBy: actor.actorId,
    });

    const nextPaid = (inv.amountPaidPaise ?? 0) + req.body.amountPaise;
    inv.amountPaidPaise = nextPaid;
    inv.outstandingPaise = Math.max(0, inv.totalPaise - nextPaid);
    inv.paymentStatus = inv.outstandingPaise === 0 ? 'paid' : 'partially_paid';
    await inv.save();

    if (inv.orderId) {
      await Order.updateOne(
        { _id: inv.orderId },
        { $set: { paymentStatus: inv.outstandingPaise === 0 ? 'paid' : 'partial' } }
      );
    }

    await recordInvoiceAudit({
      invoiceId: inv._id,
      invoiceNumber: inv.invoiceNumber,
      wholesalerId: actor.wholesaler._id,
      action: 'INVOICE_PAYMENT_RECONCILED',
      summary: `Reconciled ₹${(req.body.amountPaise / 100).toFixed(2)} (${req.body.sourceRef}). Remaining ₹${(inv.outstandingPaise / 100).toFixed(2)}`,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });

    await emitInvoiceEvent({ eventType: 'invoice.payment_updated', invoice: inv, wholesalerOwnerId: actor.wholesaler.ownerId });
    return ok(res, { invoice: inv, allocation: alloc }, 'Payment reconciled against invoice', 201);
  })
);

router.post(
  '/:id/send',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ channel: z.enum(['in_app', 'email', 'whatsapp']).default('in_app') })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'edit');
    const inv = await WholesaleInvoice.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!inv) throw new AppError(404, 'Invoice not found', 'INVOICE_NOT_FOUND');

    const recipient = req.body.channel === 'email' ? inv.buyerTaxInfo?.email || inv.buyerTaxInfo?.mobile || 'retailer' : inv.buyerTaxInfo?.mobile || 'in_app';
    inv.status = 'sent';
    inv.sentAt = new Date();
    inv.sentToEmail = recipient;
    inv.sendHistory = inv.sendHistory || [];
    inv.sendHistory.push({
      channel: req.body.channel,
      recipient,
      status: 'dispatched_in_app',
      sentAt: new Date(),
    });
    await inv.save();

    await notificationService.dispatch({
      userId: String(inv.buyerId),
      event: 'WHOLESALE_INVOICE_SENT',
      title: `${inv.documentType.replace(/_/g, ' ').toUpperCase()}: ${inv.invoiceNumber}`,
      message: `${actor.wholesaler.companyName} sent ${inv.invoiceNumber} (₹${(inv.totalPaise / 100).toFixed(2)}). Download securely inside your B2B Portal.`,
      metadata: { invoiceId: String(inv._id), invoiceNumber: inv.invoiceNumber },
    }).catch(() => {});

    await recordInvoiceAudit({
      invoiceId: inv._id,
      invoiceNumber: inv.invoiceNumber,
      wholesalerId: actor.wholesaler._id,
      action: 'INVOICE_SENT',
      summary: `Sent ${inv.invoiceNumber} via ${req.body.channel} to ${recipient}`,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    await emitInvoiceEvent({ eventType: 'invoice.sent', invoice: inv, wholesalerOwnerId: actor.wholesaler.ownerId });
    return ok(res, inv, `Invoice ${inv.invoiceNumber} sent via ${req.body.channel}`);
  })
);

router.post(
  '/:id/cancel',
  authenticate,
  requireRole('wholesaler'),
  validate(z.object({ reason: z.string().trim().min(4).max(300) })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const actor = await resolveApprovedWholesalerActor(req, 'manage_finance');
    const inv = await WholesaleInvoice.findOne({ _id: req.params.id, wholesalerId: actor.wholesaler._id });
    if (!inv) throw new AppError(404, 'Invoice not found', 'INVOICE_NOT_FOUND');
    if (inv.status === 'cancelled') throw new AppError(400, 'Invoice already cancelled', 'ALREADY_CANCELLED');
    if ((inv.amountPaidPaise || 0) > 0) {
      throw new AppError(400, 'Invoices with reconciled payments must be adjusted via Credit Note rather than cancelled', 'PAID_INVOICE_CANNOT_CANCEL');
    }

    inv.status = 'cancelled';
    inv.paymentStatus = 'cancelled';
    inv.cancelledAt = new Date();
    inv.cancelledBy = actor.actorId;
    inv.cancellationReason = req.body.reason;
    await inv.save();

    await recordInvoiceAudit({
      invoiceId: inv._id,
      invoiceNumber: inv.invoiceNumber,
      wholesalerId: actor.wholesaler._id,
      action: 'INVOICE_CANCELLED',
      summary: `Cancelled ${inv.invoiceNumber}: ${req.body.reason}`,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    await emitInvoiceEvent({ eventType: 'invoice.cancelled', invoice: inv, wholesalerOwnerId: actor.wholesaler.ownerId });
    return ok(res, inv, `Invoice ${inv.invoiceNumber} cancelled cleanly`);
  })
);

router.get(
  '/:id/pdf',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid invoice ID', 'INVALID_ID');
    const inv = await WholesaleInvoice.findById(id).lean();
    if (!inv) throw new AppError(404, 'Document not found', 'NOT_FOUND');

    let authorized = false;
    if (req.user?.roles.includes('wholesaler')) {
      const actor = await resolveApprovedWholesalerActor(req, 'view');
      if (String(actor.wholesaler._id) === String(inv.wholesalerId)) authorized = true;
    } else if (String(inv.buyerId) === String(req.user?._id)) {
      authorized = true;
    } else if (req.user?.roles.some((r) => ['super_admin', 'admin', 'finance_manager'].includes(r))) {
      authorized = true;
    }
    if (!authorized) throw new AppError(403, 'Unauthorized PDF download', 'FORBIDDEN');

    const titleMap: Record<WholesaleDocType, string> = {
      tax_invoice: `TAX INVOICE — ${inv.invoiceNumber}`,
      proforma_invoice: `PROFORMA INVOICE — NOT A TAX INVOICE — ${inv.invoiceNumber}`,
      delivery_challan: `DELIVERY CHALLAN — ${inv.invoiceNumber}`,
      credit_note: `GST CREDIT NOTE — ${inv.invoiceNumber}`,
      debit_note: `GST DEBIT NOTE — ${inv.invoiceNumber}`,
    };

    const buf = buildPdfBuffer({
      title: titleMap[inv.documentType] || inv.invoiceNumber,
      category: inv.documentType.toUpperCase(),
      dateRangeLabel: inv.orderNumber || inv.invoiceNumber,
      appliedFiltersLabel: `Seller=${inv.sellerTaxInfo?.companyName || ''} (${inv.sellerTaxInfo?.gstin || 'Unreg'}) | Buyer=${inv.buyerTaxInfo?.name || ''}`,
      generatedAt: new Date().toISOString(),
      summaryItems: [
        ['Document No', inv.invoiceNumber],
        ['Supply Type', `${inv.supplyType || 'intra_state'} (${inv.placeOfSupply || '-'})`],
        ['Seller GSTIN', inv.sellerTaxInfo?.gstin || 'Unregistered'],
        ['Buyer GSTIN', inv.buyerTaxInfo?.gstin || 'Unregistered'],
        ['Taxable Subtotal', `INR ${(inv.subtotalPaise / 100).toFixed(2)}`],
        ['CGST / SGST / IGST', `INR ${(inv.cgstPaise / 100).toFixed(2)} / ${(inv.sgstPaise / 100).toFixed(2)} / ${(inv.igstPaise / 100).toFixed(2)}`],
        ['Grand Total', `INR ${(inv.totalPaise / 100).toFixed(2)}`],
        ['Paid / Balance', `INR ${((inv.amountPaidPaise || 0) / 100).toFixed(2)} / INR ${((inv.outstandingPaise ?? inv.totalPaise) / 100).toFixed(2)}`],
      ],
      headers: ['Product', 'HSN', 'Qty', 'Rate', 'Taxable', 'GST', 'Total (INR)'],
      rows: (inv.items || []).map((i) => [
        i.name,
        i.hsnCode || '-',
        `${i.quantity} ${i.unit || ''}`,
        (i.unitPricePaise / 100).toFixed(2),
        (i.taxablePaise / 100).toFixed(2),
        (((i.cgstPaise || 0) + (i.sgstPaise || 0) + (i.igstPaise || 0)) / 100).toFixed(2),
        (i.lineTotalPaise / 100).toFixed(2),
      ]),
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${inv.invoiceNumber}.pdf"`);
    return res.status(200).send(buf);
  })
);

export default router;
