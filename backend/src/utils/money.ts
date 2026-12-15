/**
 * Integer Paise Monetary Utilities
 * 1 INR = 100 Paise. Never perform floating-point arithmetic on currency.
 */

export function toPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) {
    throw new Error('Invalid monetary amount');
  }
  return Math.round(rupees * 100);
}

export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

export function assertNonNegativeInt(value: number, label = 'amountPaise'): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer`);
  }
  return value;
}

export function assertPositiveInt(value: number, label = 'amountPaise'): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive integer`);
  }
  return value;
}

/**
 * Calculate percentage in basis points (100 bps = 1%, 500 bps = 5%, 1800 bps = 18%)
 */
export function applyBps(amountPaise: number, bps: number): number {
  assertNonNegativeInt(amountPaise, 'amountPaise');
  assertNonNegativeInt(bps, 'bps');
  return Math.round((amountPaise * bps) / 10000);
}

/**
 * Calculate inclusive or exclusive GST in paise using basis points.
 */
export function calculateGstPaise(taxablePaise: number, gstBps: number): number {
  return applyBps(taxablePaise, gstBps);
}

export function calculateDiscountPct(mrpPaise: number, sellingPaise: number): number {
  if (mrpPaise <= 0 || sellingPaise >= mrpPaise) return 0;
  return Math.round(((mrpPaise - sellingPaise) * 100) / mrpPaise);
}
