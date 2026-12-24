import mongoose, { Document, Schema, Types } from 'mongoose';
import { WholesaleDocType } from './WholesalerErp.js';

export interface ITaxConfiguration extends Document {
  wholesalerId: Types.ObjectId;
  supplierGstin: string;
  legalName: string;
  registeredAddress: string;
  state: string;
  stateCode: string;
  registrationType: 'regular' | 'composition' | 'unregistered';
  gstVerified: boolean;
  placeOfSupplyDefault: string;
  reverseChargeDefault: boolean;
  taxExemptionsEnabled: boolean;
  hsnMaster: Array<{
    code: string;
    description: string;
    gstBps: number;
    cessBps: number;
    taxCategory: 'taxable' | 'exempt' | 'nil_rated' | 'non_gst';
    isActive: boolean;
  }>;
  invoiceTemplates: Array<{
    templateCode: string;
    name: string;
    accentColor: string;
    showLogo: boolean;
    showHsn: boolean;
    declarationText: string;
    isDefault: boolean;
  }>;
  settings: {
    autoValidateGstin: boolean;
    blockIssueOnMissingHsn: boolean;
    allowProformaConversion: boolean;
    defaultDueDays: number;
    roundingMode: 'nearest' | 'none';
    autoSendOnIssue: boolean;
  };
  auditHistory: Array<{
    action: string;
    summary: string;
    actorId?: Types.ObjectId;
    actorName?: string;
    timestamp: Date;
  }>;
}

const taxConfigurationSchema = new Schema<ITaxConfiguration>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, unique: true },
    supplierGstin: { type: String, uppercase: true, trim: true, default: '' },
    legalName: { type: String, trim: true, default: '' },
    registeredAddress: { type: String, trim: true, default: '' },
    state: { type: String, trim: true, default: 'Madhya Pradesh' },
    stateCode: { type: String, trim: true, default: '23' },
    registrationType: { type: String, enum: ['regular', 'composition', 'unregistered'], default: 'regular' },
    gstVerified: { type: Boolean, default: true },
    placeOfSupplyDefault: { type: String, trim: true, default: 'Madhya Pradesh' },
    reverseChargeDefault: { type: Boolean, default: false },
    taxExemptionsEnabled: { type: Boolean, default: true },
    hsnMaster: {
      type: [
        {
          code: { type: String, required: true, trim: true },
          description: { type: String, required: true, trim: true },
          gstBps: { type: Number, required: true, min: 0, max: 2800 },
          cessBps: { type: Number, default: 0, min: 0 },
          taxCategory: { type: String, enum: ['taxable', 'exempt', 'nil_rated', 'non_gst'], default: 'taxable' },
          isActive: { type: Boolean, default: true },
        },
      ],
      default: [
        { code: '1001', description: 'Wheat, Meslin & Atta Flour', gstBps: 500, cessBps: 0, taxCategory: 'taxable', isActive: true },
        { code: '1006', description: 'Rice & Food Grains', gstBps: 500, cessBps: 0, taxCategory: 'taxable', isActive: true },
        { code: '1507', description: 'Edible Vegetable Oils', gstBps: 500, cessBps: 0, taxCategory: 'taxable', isActive: true },
        { code: '1701', description: 'Cane / Beet Sugar & Jaggery', gstBps: 500, cessBps: 0, taxCategory: 'taxable', isActive: true },
        { code: '0902', description: 'Tea, Spices & Condiments', gstBps: 500, cessBps: 0, taxCategory: 'taxable', isActive: true },
        { code: '2106', description: 'Packaged Food Preparations & Beverages', gstBps: 1800, cessBps: 0, taxCategory: 'taxable', isActive: true },
        { code: '3401', description: 'Soaps, Detergents & Personal Care', gstBps: 1800, cessBps: 0, taxCategory: 'taxable', isActive: true },
        { code: '0701', description: 'Fresh Unbranded Agricultural Produce', gstBps: 0, cessBps: 0, taxCategory: 'exempt', isActive: true },
      ],
    },
    invoiceTemplates: {
      type: [
        {
          templateCode: String,
          name: String,
          accentColor: String,
          showLogo: Boolean,
          showHsn: Boolean,
          declarationText: String,
          isDefault: Boolean,
        },
      ],
      default: [
        {
          templateCode: 'TPL-CLASSIC-GST',
          name: 'Classic Enterprise GST Format',
          accentColor: '#1d4ed8',
          showLogo: true,
          showHsn: true,
          declarationText: 'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.',
          isDefault: true,
        },
        {
          templateCode: 'TPL-COMPACT-B2B',
          name: 'Compact Wholesale Thermal/A4',
          accentColor: '#0f766e',
          showLogo: true,
          showHsn: true,
          declarationText: 'Goods once sold will not be taken back unless verified under RashanHub B2B return policy.',
          isDefault: false,
        },
      ],
    },
    settings: {
      autoValidateGstin: { type: Boolean, default: true },
      blockIssueOnMissingHsn: { type: Boolean, default: false },
      allowProformaConversion: { type: Boolean, default: true },
      defaultDueDays: { type: Number, default: 30, min: 0, max: 365 },
      roundingMode: { type: String, enum: ['nearest', 'none'], default: 'nearest' },
      autoSendOnIssue: { type: Boolean, default: false },
    },
    auditHistory: {
      type: [
        {
          action: String,
          summary: String,
          actorId: { type: Schema.Types.ObjectId, ref: 'User' },
          actorName: String,
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);

export const TaxConfiguration = mongoose.model<ITaxConfiguration>('TaxConfiguration', taxConfigurationSchema);

export interface IInvoiceNumberSeries extends Document {
  wholesalerId: Types.ObjectId;
  documentType: WholesaleDocType;
  financialYear: string;
  prefix: string;
  suffix: string;
  startingNumber: number;
  currentSeq: number;
  padding: number;
  isActive: boolean;
  isHistorical: boolean;
}

const invoiceNumberSeriesSchema = new Schema<IInvoiceNumberSeries>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    documentType: {
      type: String,
      enum: ['tax_invoice', 'proforma_invoice', 'delivery_challan', 'credit_note', 'debit_note'],
      required: true,
    },
    financialYear: { type: String, required: true, default: '2026-27' },
    prefix: { type: String, required: true, uppercase: true, trim: true },
    suffix: { type: String, uppercase: true, trim: true, default: '' },
    startingNumber: { type: Number, default: 1001, min: 1 },
    currentSeq: { type: Number, default: 1001, min: 1 },
    padding: { type: Number, default: 4, min: 1, max: 10 },
    isActive: { type: Boolean, default: true, index: true },
    isHistorical: { type: Boolean, default: false },
  },
  { timestamps: true }
);
invoiceNumberSeriesSchema.index({ wholesalerId: 1, documentType: 1, financialYear: 1, isActive: 1 });

export const InvoiceNumberSeries = mongoose.model<IInvoiceNumberSeries>('InvoiceNumberSeries', invoiceNumberSeriesSchema);

export interface IInvoicePaymentAllocation extends Document {
  invoiceId: Types.ObjectId;
  invoiceNumber: string;
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  sourceType: 'payment' | 'supplier_credit' | 'credit_note' | 'manual_verified';
  sourceRef: string;
  allocatedPaise: number;
  idempotencyKey?: string;
  notes?: string;
  allocatedBy: Types.ObjectId;
  allocatedAt: Date;
}

const invoicePaymentAllocationSchema = new Schema<IInvoicePaymentAllocation>(
  {
    invoiceId: { type: Schema.Types.ObjectId, ref: 'WholesaleInvoice', required: true, index: true },
    invoiceNumber: { type: String, required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sourceType: {
      type: String,
      enum: ['payment', 'supplier_credit', 'credit_note', 'manual_verified'],
      required: true,
    },
    sourceRef: { type: String, required: true, trim: true },
    allocatedPaise: { type: Number, required: true, min: 1 },
    idempotencyKey: { type: String, unique: true, sparse: true },
    notes: String,
    allocatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    allocatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const InvoicePaymentAllocation = mongoose.model<IInvoicePaymentAllocation>(
  'InvoicePaymentAllocation',
  invoicePaymentAllocationSchema
);

export interface IInvoiceAuditLog extends Document {
  invoiceId: Types.ObjectId;
  invoiceNumber: string;
  wholesalerId: Types.ObjectId;
  action: string;
  summary: string;
  actorId: Types.ObjectId;
  actorName: string;
  metadata?: Record<string, unknown>;
}

const invoiceAuditLogSchema = new Schema<IInvoiceAuditLog>(
  {
    invoiceId: { type: Schema.Types.ObjectId, ref: 'WholesaleInvoice', required: true, index: true },
    invoiceNumber: { type: String, required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    action: { type: String, required: true },
    summary: { type: String, required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    actorName: { type: String, default: 'User' },
    metadata: Schema.Types.Mixed,
  },
  { timestamps: true }
);

export const InvoiceAuditLog = mongoose.model<IInvoiceAuditLog>('InvoiceAuditLog', invoiceAuditLogSchema);
