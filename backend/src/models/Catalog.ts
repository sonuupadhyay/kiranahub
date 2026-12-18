import mongoose, { Document, Schema, Types } from 'mongoose';

export interface ICategory extends Document {
  name: string;
  nameI18n?: { en?: string; hi?: string };
  slug: string;
  description?: string;
  descriptionI18n?: { en?: string; hi?: string };
  imageUrl?: string;
  parentCategoryId?: Types.ObjectId;
  displayOrder: number;
  isActive: boolean;
}

const categorySchema = new Schema<ICategory>(
  {
    name: { type: String, required: true, trim: true },
    nameI18n: { en: String, hi: String },
    slug: { type: String, required: true, unique: true, lowercase: true },
    description: String,
    descriptionI18n: { en: String, hi: String },
    imageUrl: String,
    parentCategoryId: { type: Schema.Types.ObjectId, ref: 'Category' },
    displayOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const Category = mongoose.model<ICategory>('Category', categorySchema);

export type ProductUnit = 'piece' | 'kg' | 'g' | 'l' | 'ml' | 'pack' | 'box' | 'carton';

export interface IProduct extends Document {
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  categoryId: Types.ObjectId;
  name: string;
  nameI18n?: { en?: string; hi?: string };
  slug: string;
  description: string;
  descriptionI18n?: { en?: string; hi?: string };
  brand: string;
  sku: string;
  barcode?: string;
  images: string[];
  unit: ProductUnit;
  packSize: string;
  packagingType?: string;
  hsnCode?: string;
  taxClass?: string;
  attributes?: Record<string, string>;
  cartonQuantity?: number;
  mrpPaise: number;
  sellingPricePaise: number;
  wholesalePricePaise?: number;
  bulkPricePaise?: number;
  gstBps: number; // e.g., 500 = 5%
  moq: number;
  maxOrderQty: number;
  dispatchTimeHours?: number;
  returnPolicy?: string;
  expiryDate?: Date;
  isActive: boolean;
  isFeatured: boolean;
  isBestSeller: boolean;
  moderationStatus: 'approved' | 'pending' | 'flagged';
  ratingAvg: number;
  ratingCount: number;
}

const productSchema = new Schema<IProduct>(
  {
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true, index: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', required: true, index: true },
    name: { type: String, required: true, trim: true },
    nameI18n: { en: String, hi: String },
    slug: { type: String, required: true, index: true },
    description: { type: String, default: '' },
    descriptionI18n: { en: String, hi: String },
    brand: { type: String, required: true, trim: true, index: true },
    sku: { type: String, required: true, trim: true },
    barcode: { type: String, trim: true, index: true },
    images: { type: [String], default: [] },
    unit: {
      type: String,
      enum: ['piece', 'kg', 'g', 'l', 'ml', 'pack', 'box', 'carton'],
      default: 'pack',
    },
    packSize: { type: String, required: true, default: '1 Unit' },
    packagingType: { type: String, default: 'Standard Pack' },
    hsnCode: { type: String, trim: true },
    taxClass: { type: String, default: 'GST 5%' },
    attributes: { type: Schema.Types.Mixed, default: {} },
    cartonQuantity: Number,
    mrpPaise: { type: Number, required: true, min: 0 },
    sellingPricePaise: { type: Number, required: true, min: 0 },
    wholesalePricePaise: { type: Number, min: 0 },
    bulkPricePaise: { type: Number, min: 0 },
    gstBps: { type: Number, default: 500, min: 0 },
    moq: { type: Number, default: 1, min: 1 },
    maxOrderQty: { type: Number, default: 500, min: 1 },
    dispatchTimeHours: { type: Number, default: 24 },
    returnPolicy: { type: String, default: 'Returnable within 48 hours if damaged or expired' },
    expiryDate: Date,
    isActive: { type: Boolean, default: true, index: true },
    isFeatured: { type: Boolean, default: false },
    isBestSeller: { type: Boolean, default: false },
    moderationStatus: { type: String, enum: ['approved', 'pending', 'flagged'], default: 'approved' },
    ratingAvg: { type: Number, default: 4.4 },
    ratingCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);
productSchema.index({ name: 'text', brand: 'text', description: 'text', sku: 'text' });
productSchema.index({ sellerType: 1, sellerId: 1, categoryId: 1, isActive: 1 });
productSchema.index({ sellerId: 1, sku: 1 }, { unique: true });

export const Product = mongoose.model<IProduct>('Product', productSchema);

export interface IQuantityPriceSlab extends Document {
  productId: Types.ObjectId;
  wholesalerId: Types.ObjectId;
  minQty: number;
  maxQty?: number;
  pricePaise: number;
}

const quantityPriceSlabSchema = new Schema<IQuantityPriceSlab>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true, index: true },
    minQty: { type: Number, required: true, min: 1 },
    maxQty: { type: Number },
    pricePaise: { type: Number, required: true, min: 1 },
  },
  { timestamps: true }
);
quantityPriceSlabSchema.index({ productId: 1, minQty: 1 });

export const QuantityPriceSlab = mongoose.model<IQuantityPriceSlab>('QuantityPriceSlab', quantityPriceSlabSchema);

export interface IContractPrice extends Document {
  wholesalerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  productId: Types.ObjectId;
  contractPricePaise: number;
  validUntil?: Date;
  isActive: boolean;
}

const contractPriceSchema = new Schema<IContractPrice>(
  {
    wholesalerId: { type: Schema.Types.ObjectId, ref: 'Wholesaler', required: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    contractPricePaise: { type: Number, required: true, min: 1 },
    validUntil: Date,
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);
contractPriceSchema.index({ wholesalerId: 1, buyerId: 1, productId: 1 }, { unique: true });

export const ContractPrice = mongoose.model<IContractPrice>('ContractPrice', contractPriceSchema);

export interface IInventory extends Document {
  sellerType: 'shop' | 'wholesaler';
  sellerId: Types.ObjectId;
  productId: Types.ObjectId;
  totalStock: number;
  reservedStock: number;
  availableStock: number;
  damagedStock: number;
  lowStockThreshold: number;
  batches: {
    batchNo: string;
    qty: number;
    expiryDate?: Date;
    purchasePricePaise?: number;
    receivedAt: Date;
  }[];
}

const inventorySchema = new Schema<IInventory>(
  {
    sellerType: { type: String, enum: ['shop', 'wholesaler'], required: true },
    sellerId: { type: Schema.Types.ObjectId, required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    totalStock: { type: Number, required: true, default: 0, min: 0 },
    reservedStock: { type: Number, required: true, default: 0, min: 0 },
    availableStock: { type: Number, required: true, default: 0, min: 0 },
    damagedStock: { type: Number, required: true, default: 0, min: 0 },
    lowStockThreshold: { type: Number, default: 10, min: 0 },
    batches: [
      {
        batchNo: { type: String, required: true },
        qty: { type: Number, required: true, min: 0 },
        expiryDate: Date,
        purchasePricePaise: Number,
        receivedAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
inventorySchema.index({ sellerId: 1, productId: 1 }, { unique: true });

export const Inventory = mongoose.model<IInventory>('Inventory', inventorySchema);

export interface IStockMovement extends Document {
  inventoryId: Types.ObjectId;
  sellerId: Types.ObjectId;
  productId: Types.ObjectId;
  type: 'stock_in' | 'stock_out' | 'reserve' | 'release' | 'sale' | 'return' | 'damaged' | 'adjustment';
  deltaQty: number;
  referenceType?: string;
  referenceId?: string;
  notes?: string;
  createdBy: Types.ObjectId;
}

const stockMovementSchema = new Schema<IStockMovement>(
  {
    inventoryId: { type: Schema.Types.ObjectId, ref: 'Inventory', required: true, index: true },
    sellerId: { type: Schema.Types.ObjectId, required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    type: {
      type: String,
      enum: ['stock_in', 'stock_out', 'reserve', 'release', 'sale', 'return', 'damaged', 'adjustment'],
      required: true,
    },
    deltaQty: { type: Number, required: true },
    referenceType: String,
    referenceId: String,
    notes: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

export const StockMovement = mongoose.model<IStockMovement>('StockMovement', stockMovementSchema);
