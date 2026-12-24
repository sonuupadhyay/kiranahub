import { Types } from 'mongoose';
import { Wholesaler } from '../models/Business.js';
import {
  InvoiceAuditLog,
  InvoiceNumberSeries,
  ITaxConfiguration,
  TaxConfiguration,
} from '../models/WholesaleInvoiceTax.js';
import { WholesaleDocType, WholesaleInvoice } from '../models/WholesalerErp.js';
import { AppError } from '../utils/errors.js';
import { calculateGstPaise } from '../utils/money.js';

export function getCurrentFinancialYear(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1; // 1..12
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export async function getOrCreateTaxConfig(wholesalerId: Types.ObjectId): Promise<ITaxConfiguration> {
  const existing = await TaxConfiguration.findOne({ wholesalerId });
  if (existing) return existing;

  const w = await Wholesaler.findById(wholesalerId).lean();
  try {
    const doc = await TaxConfiguration.findOneAndUpdate(
      { wholesalerId },
      {
        $setOnInsert: {
          wholesalerId,
          supplierGstin: w?.gstin || '',
          legalName: w?.companyName || 'Wholesaler Business',
          registeredAddress: w?.warehouseAddress || w?.address || '',
          state: w?.state || 'Madhya Pradesh',
          stateCode: w?.gstin && w.gstin.length >= 2 ? w.gstin.slice(0, 2) : '23',
          registrationType: w?.gstin ? 'regular' : 'unregistered',
          gstVerified: Boolean(w?.gstin),
          placeOfSupplyDefault: w?.state || 'Madhya Pradesh',
        },
      },
      { upsert: true, new: true }
    );
    if (doc) return doc;
  } catch {
    const retry = await TaxConfiguration.findOne({ wholesalerId });
    if (retry) return retry;
  }
  return TaxConfiguration.create({
    wholesalerId,
    supplierGstin: w?.gstin || '',
    legalName: w?.companyName || 'Wholesaler Business',
    registeredAddress: w?.warehouseAddress || w?.address || '',
    state: w?.state || 'Madhya Pradesh',
    stateCode: w?.gstin && w.gstin.length >= 2 ? w.gstin.slice(0, 2) : '23',
    registrationType: w?.gstin ? 'regular' : 'unregistered',
    gstVerified: Boolean(w?.gstin),
    placeOfSupplyDefault: w?.state || 'Madhya Pradesh',
  });
}

/**
 * Concurrency-safe invoice number allocator using MongoDB atomic $inc on InvoiceNumberSeries
 * with collision guard against existing WholesaleInvoice numbers.
 */
export async function allocateInvoiceNumberAtomic(
  wholesalerId: Types.ObjectId,
  documentType: WholesaleDocType
): Promise<{ invoiceNumber: string; invoiceSeries: string; financialYear: string }> {
  const fy = getCurrentFinancialYear();
  const suffixMap: Record<WholesaleDocType, string> = {
    tax_invoice: 'INV',
    proforma_invoice: 'PI',
    delivery_challan: 'DC',
    credit_note: 'CN',
    debit_note: 'DN',
  };
  const wsCode = String(wholesalerId).slice(-4).toUpperCase();
  const defaultPrefix = `RH-${wsCode}-${suffixMap[documentType]}`;

  // Ensure an active series exists atomically
  let series = await InvoiceNumberSeries.findOneAndUpdate(
    { wholesalerId, documentType, isActive: true },
    { $inc: { currentSeq: 1 } },
    { new: false }
  );

  if (!series) {
    try {
      await InvoiceNumberSeries.create({
        wholesalerId,
        documentType,
        financialYear: fy,
        prefix: defaultPrefix,
        suffix: '',
        startingNumber: 1001,
        currentSeq: 1001,
        padding: 4,
        isActive: true,
      });
    } catch {
      // Ignore concurrent creation race; retry $inc below
    }
    series = await InvoiceNumberSeries.findOneAndUpdate(
      { wholesalerId, documentType, isActive: true },
      { $inc: { currentSeq: 1 } },
      { new: false }
    );
  }

  let seq = series ? series.currentSeq : 1001;
  const prefix = series?.prefix || defaultPrefix;
  const suffix = series?.suffix ? `-${series.suffix}` : '';
  const pad = series?.padding || 4;
  const fyShort = fy.replace('-', '');

  const buildCode = (n: number) => `${prefix}-${fyShort}-${String(n).padStart(pad, '0')}${suffix}`;
  let candidate = buildCode(seq);

  // Guard against any legacy collision while incrementing series counter cleanly
  while (await WholesaleInvoice.exists({ invoiceNumber: candidate })) {
    const bumped = await InvoiceNumberSeries.findOneAndUpdate(
      { wholesalerId, documentType, isActive: true },
      { $inc: { currentSeq: 1 } },
      { new: true }
    );
    seq = bumped ? bumped.currentSeq : seq + 1;
    candidate = buildCode(seq);
  }

  return {
    invoiceNumber: candidate,
    invoiceSeries: prefix,
    financialYear: series?.financialYear || fy,
  };
}

export function computeGstForInvoiceLines(params: {
  taxConfig: ITaxConfiguration;
  sellerState: string;
  recipientState: string;
  lines: Array<{
    productId?: Types.ObjectId;
    name: string;
    sku?: string;
    hsnCode?: string;
    unit?: string;
    quantity: number;
    unitPricePaise: number;
    discountPaise?: number;
    gstBps?: number;
    taxCategory?: 'taxable' | 'exempt' | 'nil_rated' | 'non_gst';
  }>;
  documentType: WholesaleDocType;
}) {
  const sState = (params.sellerState || params.taxConfig.state || 'Madhya Pradesh').trim().toLowerCase();
  const rState = (params.recipientState || sState).trim().toLowerCase();
  const supplyType: 'intra_state' | 'inter_state' = sState === rState ? 'intra_state' : 'inter_state';

  if (
    params.documentType === 'tax_invoice' &&
    params.taxConfig.registrationType === 'regular' &&
    params.taxConfig.settings?.autoValidateGstin &&
    params.taxConfig.supplierGstin &&
    !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(params.taxConfig.supplierGstin)
  ) {
    throw new AppError(400, 'Supplier GSTIN format is invalid in GST Configuration', 'INVALID_SUPPLIER_GSTIN');
  }

  const hsnLookup = new Map(params.taxConfig.hsnMaster.filter((h) => h.isActive !== false).map((h) => [h.code, h]));

  let subtotalPaise = 0;
  let cgstSum = 0;
  let sgstSum = 0;
  let igstSum = 0;
  let cessSum = 0;
  let taxableItems = 0;
  let nonTaxableItems = 0;

  const computedItems = params.lines.map((line) => {
    const hsnRule = line.hsnCode ? hsnLookup.get(line.hsnCode) : undefined;
    if (
      params.documentType === 'tax_invoice' &&
      params.taxConfig.settings?.blockIssueOnMissingHsn &&
      !line.hsnCode
    ) {
      throw new AppError(400, `Missing HSN/SAC code for ${line.name}`, 'MISSING_HSN_CODE');
    }

    const effectiveCategory = line.taxCategory || hsnRule?.taxCategory || 'taxable';
    const isExemptOrNil =
      effectiveCategory === 'exempt' ||
      effectiveCategory === 'nil_rated' ||
      effectiveCategory === 'non_gst' ||
      params.taxConfig.registrationType !== 'regular';

    if (isExemptOrNil) nonTaxableItems += 1;
    else taxableItems += 1;

    const effectiveGstBps = isExemptOrNil ? 0 : line.gstBps ?? hsnRule?.gstBps ?? 0;
    const effectiveCessBps = isExemptOrNil ? 0 : hsnRule?.cessBps ?? 0;

    const grossLine = line.unitPricePaise * line.quantity;
    const taxablePaise = Math.max(0, grossLine - (line.discountPaise || 0));
    const totalGst = calculateGstPaise(taxablePaise, effectiveGstBps);
    const cessPaise = calculateGstPaise(taxablePaise, effectiveCessBps);

    const cgstPaise = supplyType === 'intra_state' ? Math.floor(totalGst / 2) : 0;
    const sgstPaise = supplyType === 'intra_state' ? totalGst - cgstPaise : 0;
    const igstPaise = supplyType === 'inter_state' ? totalGst : 0;

    subtotalPaise += taxablePaise;
    cgstSum += cgstPaise;
    sgstSum += sgstPaise;
    igstSum += igstPaise;
    cessSum += cessPaise;

    return {
      productId: line.productId,
      name: line.name,
      sku: line.sku,
      hsnCode: line.hsnCode || hsnRule?.code || '',
      unit: line.unit || 'unit',
      quantity: line.quantity,
      unitPricePaise: line.unitPricePaise,
      taxablePaise,
      gstBps: effectiveGstBps,
      cgstPaise,
      sgstPaise,
      igstPaise,
      cessPaise,
      lineTotalPaise: taxablePaise + totalGst + cessPaise,
    };
  });

  const taxClassification: 'taxable' | 'exempt' | 'nil_rated' | 'mixed' =
    taxableItems > 0 && nonTaxableItems > 0
      ? 'mixed'
      : nonTaxableItems > 0
        ? 'exempt'
        : 'taxable';

  return {
    supplyType,
    placeOfSupply: params.recipientState || params.sellerState,
    taxClassification,
    items: computedItems,
    subtotalPaise,
    cgstPaise: cgstSum,
    sgstPaise: sgstSum,
    igstPaise: igstSum,
    cessPaise: cessSum,
    taxPaise: cgstSum + sgstSum + igstSum + cessSum,
  };
}

export async function recordInvoiceAudit(params: {
  invoiceId: Types.ObjectId;
  invoiceNumber: string;
  wholesalerId: Types.ObjectId;
  action: string;
  summary: string;
  actorId: Types.ObjectId;
  actorName: string;
  metadata?: Record<string, unknown>;
}) {
  await InvoiceAuditLog.create(params).catch(() => {});
}
