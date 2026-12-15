import { Types } from 'mongoose';
import { CommissionCalculationLog, CommissionRule } from '../models/Enterprise.js';
import { SystemSetting } from '../models/Platform.js';
import { applyBps } from '../utils/money.js';

export async function calculateOrderCommission(params: {
  channel: 'b2c' | 'b2b';
  sellerId: Types.ObjectId;
  orderNumber: string;
  orderId?: Types.ObjectId;
  grossOrderPaise: number;
  discountPaise: number;
  taxPaise: number;
  deliveryChargesPaise: number;
  commissionDiscountBps?: number;
}) {
  const now = new Date();
  const taxableNet = Math.max(0, params.grossOrderPaise - params.discountPaise);

  // 1. Check seller-specific active rule first, then global channel rule
  const baseFilter = {
    channel: params.channel,
    revenueType: 'order_commission',
    isActive: true,
    effectiveFrom: { $lte: now },
    $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gte: now } }],
  };

  let rule = await CommissionRule.findOne({ ...baseFilter, sellerId: params.sellerId })
    .sort({ version: -1 })
    .lean();

  if (!rule) {
    rule = await CommissionRule.findOne({ ...baseFilter, sellerId: { $exists: false } })
      .sort({ version: -1 })
      .lean();
  }

  let platformFeePaise = 0;
  let ruleCode = params.channel === 'b2b' ? 'DEFAULT_B2B' : 'DEFAULT_B2C';
  let ruleVersion = 1;
  let ruleId: Types.ObjectId | undefined;

  if (rule) {
    ruleId = rule._id;
    ruleCode = rule.code;
    ruleVersion = rule.version;
    if (rule.feeMode === 'fixed') {
      platformFeePaise = rule.fixedPaise;
    } else {
      const effectiveBps = Math.max(0, rule.rateBps - (params.commissionDiscountBps || 0));
      platformFeePaise = applyBps(taxableNet, effectiveBps);
    }
    if (rule.minFeePaise && platformFeePaise < rule.minFeePaise) {
      platformFeePaise = rule.minFeePaise;
    }
    if (rule.maxFeePaise && platformFeePaise > rule.maxFeePaise) {
      platformFeePaise = rule.maxFeePaise;
    }
  } else {
    const settingKey = params.channel === 'b2b' ? 'b2b_commission_bps' : 'b2c_commission_bps';
    const fallbackSetting = await SystemSetting.findOne({ key: settingKey }).lean();
    const defaultBps =
      typeof fallbackSetting?.value === 'number'
        ? fallbackSetting.value
        : params.channel === 'b2b'
        ? 150
        : 300;
    platformFeePaise = applyBps(taxableNet, Math.max(0, defaultBps - (params.commissionDiscountBps || 0)));
  }

  const totalOrderPaise = taxableNet + params.taxPaise + params.deliveryChargesPaise;
  const sellerPayablePaise = Math.max(0, totalOrderPaise - platformFeePaise);

  await CommissionCalculationLog.create({
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    ruleId,
    ruleCode,
    ruleVersion,
    channel: params.channel,
    sellerId: params.sellerId,
    grossOrderPaise: params.grossOrderPaise,
    discountPaise: params.discountPaise,
    taxPaise: params.taxPaise,
    deliveryChargesPaise: params.deliveryChargesPaise,
    platformFeePaise,
    sellerPayablePaise,
    refundPaise: 0,
    netSettlementPaise: sellerPayablePaise,
  });

  return {
    platformFeePaise,
    sellerPayablePaise,
    ruleCode,
    ruleVersion,
  };
}
