import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { DeliveryPartner, IShop, Shop } from '../models/Business.js';
import {
  FinancialLedgerEntry,
  LenderApplication,
  LenderConfig,
  LenderFacility,
  RetailerCreditSettings,
  ShopkeeperCreditAccount,
  ShopkeeperRepaymentObligation,
} from '../models/Finance.js';
import { LenderApiConfiguration, LenderCredentialVault } from '../models/LenderManagement.js';
import { DeliverySlotReservation, Order } from '../models/Orders.js';
import { RetailerDeliverySlot } from '../models/RetailerErp.js';
import { AppError } from '../utils/errors.js';
import { checkLocationServiceability } from './locationService.js';
import { computeObligationDueDate, getEffectiveAccountFacilityStatus } from './retailerCreditService.js';
import { evaluateShopEligibility } from './shopDiscoveryService.js';

export interface CheckoutSlotOption {
  slotKey: string;
  date: string; // YYYY-MM-DD
  dateLabel: 'Today' | 'Tomorrow';
  dateLabelHi: 'आज' | 'कल';
  windowLabel: string;
  windowLabelHi: string;
  startTime: string;
  endTime: string;
  isExpress: boolean;
  available: boolean;
  capacity: number;
  bookedCount: number;
  remainingCapacity: number;
  reason?: string;
}

const STANDARD_WINDOWS = [
  { id: '07_09', start: '07:00', end: '09:00', label: '7:00 AM – 9:00 AM', labelHi: 'सुबह 7:00 – 9:00' },
  { id: '09_11', start: '09:00', end: '11:00', label: '9:00 AM – 11:00 AM', labelHi: 'सुबह 9:00 – 11:00' },
  { id: '11_13', start: '11:00', end: '13:00', label: '11:00 AM – 1:00 PM', labelHi: 'सुबह 11:00 – 1:00' },
  { id: '14_16', start: '14:00', end: '16:00', label: '2:00 PM – 4:00 PM', labelHi: 'दोपहर 2:00 – 4:00' },
  { id: '16_18', start: '16:00', end: '18:00', label: '4:00 PM – 6:00 PM', labelHi: 'शाम 4:00 – 6:00' },
  { id: '18_20', start: '18:00', end: '20:00', label: '6:00 PM – 8:00 PM', labelHi: 'शाम 6:00 – 8:00' },
  { id: '20_22', start: '20:00', end: '22:00', label: '8:00 PM – 10:00 PM', labelHi: 'रात 8:00 – 10:00' },
];

function parseHhMm(hhmm?: string, fallbackMinutes = 0): number {
  if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm)) return fallbackMinutes;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function sanitizeDeliveryInstructions(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = String(raw).trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 300) {
    throw new AppError(400, 'Delivery instructions cannot exceed 300 characters', 'INSTRUCTIONS_TOO_LONG');
  }
  const digitsOnlyRuns = trimmed.match(/(?:\d[\s-]?){13,19}/g);
  if (digitsOnlyRuns && digitsOnlyRuns.length > 0) {
    throw new AppError(
      400,
      'Do not enter card numbers or sensitive financial credentials in delivery instructions',
      'SENSITIVE_DATA_REJECTED'
    );
  }
  if (/\bcvv\s*[:#-]?\s*\d{3,4}\b/i.test(trimmed) || /\bpin\s*[:#-]?\s*\d{4,6}\b/i.test(trimmed)) {
    throw new AppError(
      400,
      'Do not include PINs or card security codes in delivery instructions',
      'SENSITIVE_DATA_REJECTED'
    );
  }
  return trimmed;
}

export async function getDynamicDeliverySlots(params: {
  shopId: string | Types.ObjectId;
  pincode: string;
  fulfillmentType?: 'shop_delivery' | 'platform_delivery' | 'store_pickup';
  now?: Date;
}): Promise<{
  shopId: string;
  pincode: string;
  fulfillmentType: 'shop_delivery' | 'platform_delivery' | 'store_pickup';
  slots: CheckoutSlotOption[];
  expressAvailable: boolean;
  estimatedDeliveryMins: number;
}> {
  const now = params.now || new Date();
  const fulfillmentType = params.fulfillmentType || 'shop_delivery';

  // Expire stale reservations first so live capacity is accurate
  await DeliverySlotReservation.updateMany(
    { status: 'reserved', expiresAt: { $lte: now } },
    { $set: { status: 'expired' } }
  );

  const [shop, locSvc, platformPartnerCount, customSlots] = await Promise.all([
    Shop.findById(params.shopId).lean(),
    checkLocationServiceability({ pincode: params.pincode, portal: 'b2c', fulfillmentType }),
    fulfillmentType === 'platform_delivery'
      ? DeliveryPartner.countDocuments({
          verificationStatus: 'approved',
          isAvailable: true,
          serviceablePincodes: params.pincode,
        })
      : Promise.resolve(1),
    RetailerDeliverySlot.find({ shopId: params.shopId, isActive: true }).sort({ startTime: 1 }).lean(),
  ]);

  if (!shop) {
    throw new AppError(404, 'Retailer store not found', 'SHOP_NOT_FOUND');
  }

  const shopEval = evaluateShopEligibility(shop, fulfillmentType === 'store_pickup' ? undefined : params.pincode);
  const openMins = parseHhMm(shop.operatingHours?.open, 7 * 60);
  const closeMins = parseHhMm(shop.operatingHours?.close, 22 * 60);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const slotCapacity = Math.max(1, shop.slotCapacityPerWindow ?? 15);
  const estimatedDeliveryMins = shopEval.effectiveEstimatedMins || shop.estimatedDeliveryMins || locSvc.estimatedDeliveryMins || 20;

  const todayDate = toYmd(now);
  const tomorrowObj = new Date(now.getTime() + 86400000);
  const tomorrowDate = toYmd(tomorrowObj);

  // Aggregate active reservations & existing scheduled orders per slotKey
  const [activeReservations, activeOrders] = await Promise.all([
    DeliverySlotReservation.find({
      shopId: shop._id,
      date: { $in: [todayDate, tomorrowDate] },
      status: { $in: ['reserved', 'confirmed'] },
    })
      .select('slotKey status expiresAt')
      .lean(),
    Order.find({
      sellerId: shop._id,
      deliverySlotDate: { $in: [todayDate, tomorrowDate] },
      status: { $nin: ['cancelled', 'rejected', 'delivered'] },
    })
      .select('deliverySlot')
      .lean(),
  ]);

  const bookedCountMap = new Map<string, number>();
  for (const r of activeReservations) {
    if (r.status === 'reserved' && new Date(r.expiresAt) <= now) continue;
    bookedCountMap.set(r.slotKey, (bookedCountMap.get(r.slotKey) || 0) + 1);
  }
  for (const o of activeOrders) {
    if (o.deliverySlot) {
      bookedCountMap.set(o.deliverySlot, (bookedCountMap.get(o.deliverySlot) || 0) + 1);
    }
  }

  const baseOperationalOk =
    shopEval.isApprovedAndActive &&
    (fulfillmentType === 'store_pickup'
      ? shopEval.pickupEnabled
      : shopEval.isServiceableForPincode && locSvc.isServiceable && shop.deliveryAvailable !== false);

  const partnerOk = fulfillmentType !== 'platform_delivery' || platformPartnerCount > 0;

  const slots: CheckoutSlotOption[] = [];

  // Express delivery option for Today when shop is open now
  const expressKey = 'express_18m';
  const expressBooked = bookedCountMap.get(expressKey) || 0;
  const withinHoursNow = nowMins >= openMins && nowMins < closeMins;
  const expressAvailable =
    baseOperationalOk &&
    partnerOk &&
    shopEval.canOrder &&
    !shopEval.schedule.holidayClosedToday &&
    !shopEval.schedule.isWeeklyOffToday &&
    !shop.temporarilyClosed &&
    shop.isOpen !== false &&
    expressBooked < slotCapacity;

  let expressReason: string | undefined;
  if (!baseOperationalOk) expressReason = shopEval.unavailableReason || 'Service unavailable for this address';
  else if (!partnerOk) expressReason = 'No delivery partners currently available in this PIN code';
  else if (
    !shopEval.canOrder ||
    shopEval.schedule.holidayClosedToday ||
    shopEval.schedule.isWeeklyOffToday ||
    shop.temporarilyClosed ||
    shop.isOpen === false
  ) {
    expressReason = shopEval.unavailableReason || 'Store is currently closed';
  } else if (!shopEval.schedule.openNow && !withinHoursNow && env.NODE_ENV === 'production') {
    expressReason = 'Outside current operating hours';
  } else if (expressBooked >= slotCapacity) {
    expressReason = 'Express capacity is full right now';
  }

  slots.push({
    slotKey: expressKey,
    date: todayDate,
    dateLabel: 'Today',
    dateLabelHi: 'आज',
    windowLabel: `Express (${estimatedDeliveryMins}–${estimatedDeliveryMins + 7} mins)`,
    windowLabelHi: `एक्सप्रेस (${estimatedDeliveryMins}–${estimatedDeliveryMins + 7} मिनट)`,
    startTime: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
    endTime: 'Express',
    isExpress: true,
    available: expressAvailable,
    capacity: slotCapacity,
    bookedCount: expressBooked,
    remainingCapacity: Math.max(0, slotCapacity - expressBooked),
    reason: expressAvailable ? undefined : expressReason,
  });

  const DAY_SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

  const buildDaySlots = (dateStr: string, isToday: boolean) => {
    const dayObj = new Date(`${dateStr}T00:00:00`);
    const dayKey = DAY_SHORT[dayObj.getDay()];

    if (customSlots.length > 0) {
      for (const cs of customSlots) {
        if (cs.slotType !== 'both') {
          if (fulfillmentType === 'store_pickup' && cs.slotType !== 'pickup') continue;
          if (fulfillmentType !== 'store_pickup' && cs.slotType !== 'delivery') continue;
        }
        if (Array.isArray(cs.applicableDays) && cs.applicableDays.length > 0 && !cs.applicableDays.includes(dayKey)) {
          continue;
        }
        if (Array.isArray(cs.applicablePincodes) && cs.applicablePincodes.length > 0 && !cs.applicablePincodes.includes(params.pincode)) {
          continue;
        }
        const winStart = parseHhMm(cs.startTime);
        const winEnd = parseHhMm(cs.endTime);
        const cap = Math.max(1, cs.maxCapacity || cs.maxOrders || slotCapacity);
        const slotKey = `${dateStr}|${cs.startTime}-${cs.endTime}`;
        const bookedCount = bookedCountMap.get(slotKey) || 0;
        const remainingCapacity = Math.max(0, cap - bookedCount);
        const cutoff = cs.cutoffMinsBeforeStart ?? 30;

        let available = baseOperationalOk && partnerOk && !shop.temporarilyClosed && remainingCapacity > 0;
        let reason: string | undefined;
        if (!baseOperationalOk) {
          available = false;
          reason = shopEval.unavailableReason || 'Not serviceable';
        } else if (!partnerOk) {
          available = false;
          reason = 'No platform delivery partners available';
        } else if (shop.temporarilyClosed) {
          available = false;
          reason = shop.closureReason || 'Store temporarily closed';
        } else if (isToday && nowMins >= Math.max(winStart - cutoff, winEnd - cutoff)) {
          available = false;
          reason = 'Slot booking cutoff passed';
        } else if (remainingCapacity <= 0) {
          available = false;
          reason = 'Slot capacity full';
        }

        slots.push({
          slotKey,
          date: dateStr,
          dateLabel: isToday ? 'Today' : 'Tomorrow',
          dateLabelHi: isToday ? 'आज' : 'कल',
          windowLabel: `${cs.slotName} (${cs.startTime} – ${cs.endTime})`,
          windowLabelHi: `${cs.slotName} (${cs.startTime} – ${cs.endTime})`,
          startTime: cs.startTime,
          endTime: cs.endTime,
          isExpress: false,
          available,
          capacity: cap,
          bookedCount,
          remainingCapacity,
          reason,
        });
      }
      return;
    }

    for (const win of STANDARD_WINDOWS) {
      const winStart = parseHhMm(win.start);
      const winEnd = parseHhMm(win.end);
      // Include windows intersecting shop operating hours
      if (winEnd <= openMins || winStart >= closeMins) continue;

      const slotKey = `${dateStr}|${win.start}-${win.end}`;
      const bookedCount = bookedCountMap.get(slotKey) || 0;
      const remainingCapacity = Math.max(0, slotCapacity - bookedCount);

      let available = baseOperationalOk && partnerOk && !shop.temporarilyClosed && remainingCapacity > 0;
      let reason: string | undefined;

      if (!baseOperationalOk) {
        available = false;
        reason = shopEval.unavailableReason || 'Not serviceable';
      } else if (!partnerOk) {
        available = false;
        reason = 'No platform delivery partners available';
      } else if (shop.temporarilyClosed) {
        available = false;
        reason = shop.closureReason || 'Store temporarily closed';
      } else if (isToday && nowMins >= winEnd - 30) {
        available = false;
        reason = 'Slot booking cutoff passed';
      } else if (remainingCapacity <= 0) {
        available = false;
        reason = 'Slot capacity full';
      }

      slots.push({
        slotKey,
        date: dateStr,
        dateLabel: isToday ? 'Today' : 'Tomorrow',
        dateLabelHi: isToday ? 'आज' : 'कल',
        windowLabel: win.label,
        windowLabelHi: win.labelHi,
        startTime: win.start,
        endTime: win.end,
        isExpress: false,
        available,
        capacity: slotCapacity,
        bookedCount,
        remainingCapacity,
        reason,
      });
    }
  };

  buildDaySlots(todayDate, true);
  buildDaySlots(tomorrowDate, false);

  return {
    shopId: String(shop._id),
    pincode: params.pincode,
    fulfillmentType,
    slots,
    expressAvailable,
    estimatedDeliveryMins,
  };
}

export async function reserveDeliverySlotAtomic(params: {
  userId: Types.ObjectId | string;
  shopId: Types.ObjectId | string;
  pincode: string;
  slotKey: string;
  fulfillmentType?: 'shop_delivery' | 'platform_delivery' | 'store_pickup';
}) {
  const now = new Date();
  const fulfillmentType = params.fulfillmentType || 'shop_delivery';

  // Release customer's previous unconfirmed reservation for this shop
  await DeliverySlotReservation.updateMany(
    { userId: params.userId, shopId: params.shopId, status: 'reserved' },
    { $set: { status: 'released' } }
  );

  const slotsRes = await getDynamicDeliverySlots({
    shopId: params.shopId,
    pincode: params.pincode,
    fulfillmentType,
    now,
  });

  const targetSlot = slotsRes.slots.find((s) => s.slotKey === params.slotKey);
  if (!targetSlot) {
    throw new AppError(400, 'Selected delivery slot does not exist for this retailer', 'SLOT_NOT_FOUND');
  }
  if (!targetSlot.available || targetSlot.remainingCapacity <= 0) {
    throw new AppError(409, targetSlot.reason || 'Selected delivery slot is no longer available', 'SLOT_UNAVAILABLE');
  }

  const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);
  const reservation = await DeliverySlotReservation.create({
    userId: params.userId,
    shopId: params.shopId,
    pincode: params.pincode,
    date: targetSlot.date,
    slotKey: targetSlot.slotKey,
    windowLabel: targetSlot.windowLabel,
    startTime: targetSlot.startTime,
    endTime: targetSlot.endTime,
    fulfillmentType,
    status: 'reserved',
    expiresAt,
  });

  // Post-write deterministic rank check against concurrent overbooking race
  const activeReservations = await DeliverySlotReservation.find({
    shopId: params.shopId,
    date: targetSlot.date,
    slotKey: targetSlot.slotKey,
    $or: [{ status: 'confirmed' }, { status: 'reserved', expiresAt: { $gt: now } }],
  })
    .select('_id')
    .sort({ _id: 1 })
    .lean();
  const rankIdx = activeReservations.findIndex((r) => String(r._id) === String(reservation._id));
  if (rankIdx === -1 || rankIdx >= targetSlot.capacity) {
    await DeliverySlotReservation.updateOne({ _id: reservation._id }, { $set: { status: 'released' } });
    throw new AppError(409, 'Slot was just filled by another order. Please choose another slot.', 'SLOT_UNAVAILABLE');
  }

  return { reservation, slot: targetSlot, expiresInSeconds: 15 * 60 };
}

export interface PaymentMethodEligibilityItem {
  mode: 'upi' | 'card' | 'netbanking' | 'cash' | 'shopkeeper_credit' | 'lender_financing';
  label: string;
  labelHi: string;
  available: boolean;
  isSandbox: boolean;
  feePaise: number;
  disabledReason?: string;
  details: Record<string, unknown>;
}

export async function evaluateCheckoutPaymentMethods(params: {
  userId: Types.ObjectId | string;
  userStatus: string;
  shop: IShop | null;
  pincode: string;
  fulfillmentType: 'shop_delivery' | 'platform_delivery' | 'store_pickup';
  subtotalPaise: number;
  grandTotalPaise: number;
  isMultiShopSplit: boolean;
}): Promise<{
  methods: PaymentMethodEligibilityItem[];
  paymentGatewayMode: 'sandbox' | 'live';
  lenderMode: 'mock' | 'live';
}> {
  const { userId, userStatus, shop, pincode, fulfillmentType, subtotalPaise, grandTotalPaise, isMultiShopSplit } = params;
  const locSvc = await checkLocationServiceability({ pincode, portal: 'b2c', fulfillmentType });
  const accepted = shop?.acceptedPaymentModes || ['upi', 'card', 'netbanking', 'cash', 'shopkeeper_credit', 'lender_financing'];
  const isGatewaySandbox = env.PAYMENT_MODE === 'sandbox';
  const onlinePinOk = locSvc.onlinePaymentAvailable && userStatus === 'active';

  const creditAcct =
    shop && !isMultiShopSplit
      ? await ShopkeeperCreditAccount.findOne({ shopId: shop._id, customerId: userId }).lean()
      : null;

  const [lenderConfigs, myLoans, myFacilities, liveApiConfigs, liveCreds] = await Promise.all([
    LenderConfig.find({ isActive: true }).select('code name rbiRegulatedEntityName isMock environment aprRangeBps minAmountPaise maxAmountPaise').lean(),
    LenderApplication.find({
      applicantId: userId,
      lendingType: 'b2c_personal',
    })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean(),
    LenderFacility.find({
      customerId: userId,
      facilityStatus: 'active',
    })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean(),
    LenderApiConfiguration.find({ status: 'active' }).select('lenderCode environment').lean(),
    LenderCredentialVault.find({ status: 'active' }).select('lenderCode environment').lean(),
  ]);

  // 1. UPI
  const upiOk = onlinePinOk && (!shop || accepted.includes('upi') || accepted.includes('gateway'));
  // 2. Debit / Credit Card
  const cardOk = onlinePinOk && (!shop || accepted.includes('card') || accepted.includes('gateway'));
  // 3. Net Banking
  const netbankingOk = onlinePinOk && (!shop || accepted.includes('netbanking') || accepted.includes('gateway'));

  // 4. Cash on Delivery (COD)
  const codMax = shop?.codMaxOrderPaise ?? 1000000;
  const codFee = shop?.codFeePaise ?? 0;
  let codOk = true;
  let codReason: string | undefined;
  if (userStatus !== 'active') {
    codOk = false;
    codReason = 'Account is restricted from placing COD orders';
  } else if (shop && shop.codEnabled === false) {
    codOk = false;
    codReason = `${shop.name} does not accept Cash on Delivery`;
  } else if (shop && !accepted.includes('cash')) {
    codOk = false;
    codReason = `${shop.name} has disabled Cash on Delivery`;
  } else if (!locSvc.codAvailable) {
    codOk = false;
    codReason = `Cash on Delivery is unavailable for pincode ${pincode}`;
  } else if (subtotalPaise > codMax) {
    codOk = false;
    codReason = `COD is limited to orders up to ₹${(codMax / 100).toFixed(0)}`;
  }

  // 5. Retailer Credit / Digital Khata
  let creditOk = true;
  let creditReason: string | undefined;
  const creditLimitPaise = creditAcct?.creditLimitPaise || 0;
  const outstandingPaise = creditAcct?.outstandingPaise || 0;
  const availableCreditPaise = Math.max(0, creditLimitPaise - outstandingPaise);
  const now = new Date();
  const effFacilityStatus = creditAcct ? await getEffectiveAccountFacilityStatus(creditAcct) : 'not_requested';
  const overdueObligationCount = creditAcct
    ? await ShopkeeperRepaymentObligation.countDocuments({
        accountId: creditAcct._id,
        $or: [{ status: 'overdue' }, { status: { $in: ['open', 'partial', 'partially_paid'] }, dueDate: { $lt: now } }],
        remainingPaise: { $gt: 0 },
      })
    : 0;
  const isOverdue =
    overdueObligationCount > 0 ||
    Boolean(creditAcct?.nextDueDate && new Date(creditAcct.nextDueDate) < now && outstandingPaise > 0);

  const credSettings = shop ? await RetailerCreditSettings.findOne({ shopId: shop._id }).lean() : null;
  const requiresTerms = Boolean(creditAcct?.requiresExplicitTermsAcceptance || credSettings?.requireTermsAcceptance);
  const termsAccepted = Boolean(creditAcct?.termsAcceptedAt);

  if (isMultiShopSplit) {
    creditOk = false;
    creditReason = 'Retailer Digital Khata can only be used on single-store orders';
  } else if (!shop) {
    creditOk = false;
    creditReason = 'Select a single retailer store to check Digital Khata eligibility';
  } else if (!shop.creditEnabled || (credSettings && (!credSettings.enabled || !credSettings.allowNewTransactions)) || !accepted.includes('shopkeeper_credit')) {
    creditOk = false;
    creditReason = `${shop.name} does not allow new Digital Khata credit orders`;
  } else if (!creditAcct) {
    creditOk = false;
    creditReason = `You do not have an active Digital Khata account with ${shop.name}`;
  } else if (creditAcct.status !== 'active' || !creditAcct.isCustomerVerified || creditAcct.creditEnabled === false || !['active', 'approved'].includes(effFacilityStatus)) {
    creditOk = false;
    creditReason = `Your Digital Khata facility is currently ${effFacilityStatus.replace('_', ' ')}`;
  } else if (requiresTerms && !termsAccepted) {
    creditOk = false;
    creditReason = `Accept ${shop.name}'s credit terms & conditions before placing a Pay Later / Udhaar order`;
  } else if ((creditAcct.maxOutstandingPaise ?? credSettings?.maximumCustomerOutstandingPaise) && outstandingPaise + grandTotalPaise > (creditAcct.maxOutstandingPaise ?? credSettings!.maximumCustomerOutstandingPaise)) {
    creditOk = false;
    creditReason = `Order would exceed maximum allowed outstanding limit`;
  } else if (shop.creditMinOrderPaise && grandTotalPaise < shop.creditMinOrderPaise) {
    creditOk = false;
    creditReason = `Minimum order for Khata credit is ₹${(shop.creditMinOrderPaise / 100).toFixed(0)}`;
  } else if (shop.creditMaxOrderPaise && grandTotalPaise > shop.creditMaxOrderPaise) {
    creditOk = false;
    creditReason = `Maximum order for Khata credit is ₹${(shop.creditMaxOrderPaise / 100).toFixed(0)}`;
  } else if ((shop.creditBlockWhenOverdue !== false) && isOverdue) {
    creditOk = false;
    creditReason = 'Overdue Digital Khata repayment must be cleared before new credit purchases';
  } else if (availableCreditPaise < grandTotalPaise) {
    creditOk = false;
    creditReason = `Insufficient Digital Khata limit (Available: ₹${(availableCreditPaise / 100).toFixed(2)})`;
  }

  // 6. Third-Party Lender Credit
  const hasHttpProviderReady = lenderConfigs.some((lc) =>
    liveApiConfigs.some((a) => a.lenderCode === lc.code.toUpperCase()) &&
    liveCreds.some((v) => v.lenderCode === lc.code.toUpperCase())
  );
  const hasLiveLenderReady =
    env.LENDER_MODE === 'mock'
      ? lenderConfigs.length > 0
      : hasHttpProviderReady;
  const nowCheck = new Date();
  const approvedFacilities = myFacilities
    .filter((f) => (!f.expiresAt || new Date(f.expiresAt) >= nowCheck) && f.availableCreditPaise >= grandTotalPaise)
    .map((f) => ({
      _id: String(f._id),
      facilityRef: f.facilityRef,
      applicationId: String(f.applicationId),
      applicationNumber: f.applicationNumber,
      lenderCode: f.lenderCode,
      lenderName: f.lenderName,
      productName: f.productName,
      approvedLimitPaise: f.approvedLimitPaise,
      availableCreditPaise: f.availableCreditPaise,
      usedCreditPaise: f.usedCreditPaise,
      outstandingPaise: f.outstandingPaise,
      aprBps: f.aprBps,
      processingFeePaise: f.processingFeePaise,
      tenureDays: f.tenureDays,
      status: f.facilityStatus,
      isTestData: f.isTestData,
      expiresAt: f.expiresAt || null,
    }));
  const facilityAppIds = new Set(myFacilities.map((f) => String(f.applicationId)));
  const approvedLoans = myLoans
    .filter((l) => ['approved', 'disbursed'].includes(l.status) && l.approvedLimitPaise >= grandTotalPaise && !facilityAppIds.has(String(l._id)))
    .map((l) => ({
      _id: String(l._id),
      applicationNumber: l.applicationNumber,
      lenderCode: l.lenderCode,
      approvedLimitPaise: l.approvedLimitPaise,
      aprBps: l.aprBps,
      tenureDays: l.tenureDays,
      status: l.status,
      isTestData: l.isTestData,
      kfsDocument: l.kfsDocument || null,
      repaymentSchedule: l.repaymentSchedule || [],
    }));

  let lenderOk = hasLiveLenderReady && (!shop || accepted.includes('lender_financing')) && (approvedFacilities.length > 0 || approvedLoans.length > 0);
  let lenderReason: string | undefined;
  if (shop && !accepted.includes('lender_financing')) {
    lenderOk = false;
    lenderReason = `${shop.name} does not accept third-party lender financing`;
  } else if (!hasLiveLenderReady) {
    lenderOk = false;
    lenderReason = 'Third-party lender integration API credentials are not configured yet';
  } else if (approvedFacilities.length === 0 && approvedLoans.length === 0) {
    lenderOk = false;
    const hasLowerFacility = myFacilities.some((f) => f.availableCreditPaise < grandTotalPaise);
    const anyPending = myLoans.some((l) => ['draft', 'initiated', 'consent_pending', 'kyc_pending', 'kyc_in_progress', 'eligibility_pending', 'under_review', 'additional_info_required', 'agreement_pending'].includes(l.status));
    const anyRejected = myLoans.some((l) => l.status === 'rejected');
    lenderReason = hasLowerFacility
      ? `Insufficient available lender credit for order total (${(grandTotalPaise / 100).toFixed(2)} INR)`
      : anyPending
        ? 'Your lender credit application is pending verification, consent, KYC, or agreement acceptance'
        : anyRejected
          ? 'No approved lender credit line available (previous application was declined or limit insufficient)'
          : 'Apply and obtain verified NBFC partner approval to pay with Lender Credit';
  }

  const methods: PaymentMethodEligibilityItem[] = [
    {
      mode: 'upi',
      label: isGatewaySandbox ? 'UPI (Sandbox Gateway)' : 'UPI (Verified Gateway)',
      labelHi: isGatewaySandbox ? 'UPI (सैंडबॉक्स गेटवे)' : 'UPI (सत्यापित गेटवे)',
      available: upiOk,
      isSandbox: isGatewaySandbox,
      feePaise: 0,
      disabledReason: upiOk ? undefined : 'UPI payment is currently unavailable for this location or store',
      details: {
        supportedApps: ['GPay', 'PhonePe', 'Paytm', 'BHIM UPI'],
        supportsIntent: true,
        supportsQr: true,
        verificationRequired: 'server_webhook_and_hmac',
      },
    },
    {
      mode: 'card',
      label: 'Debit / Credit Card',
      labelHi: 'डेबिट / क्रेडिट कार्ड',
      available: cardOk,
      isSandbox: isGatewaySandbox,
      feePaise: 0,
      disabledReason: cardOk ? undefined : 'Card payments are currently unavailable',
      details: {
        networks: ['RuPay', 'Visa', 'Mastercard'],
        supports3ds: true,
        tokenizationOnly: true,
      },
    },
    {
      mode: 'netbanking',
      label: 'Net Banking',
      labelHi: 'नेट बैंकिंग',
      available: netbankingOk,
      isSandbox: isGatewaySandbox,
      feePaise: 0,
      disabledReason: netbankingOk ? undefined : 'Net banking is currently unavailable',
      details: {
        supportedBanks: ['SBI', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Kotak Mahindra'],
        providerHostedFlow: true,
      },
    },
    {
      mode: 'cash',
      label: 'Cash on Delivery (COD)',
      labelHi: 'कैश ऑन डिलीवरी (COD)',
      available: codOk,
      isSandbox: false,
      feePaise: codFee,
      disabledReason: codReason,
      details: {
        maxOrderPaise: codMax,
        codFeePaise: codFee,
        remainsUnpaidUntilCollection: true,
      },
    },
    {
      mode: 'shopkeeper_credit',
      label: 'Retailer Digital Khata',
      labelHi: 'दुकानदार डिजिटल खाता',
      available: creditOk,
      isSandbox: false,
      feePaise: 0,
      disabledReason: creditReason,
      details: {
        accountId: creditAcct ? String(creditAcct._id) : null,
        hasAccount: Boolean(creditAcct),
        facilityStatus: effFacilityStatus,
        creditLimitPaise,
        outstandingPaise,
        availableCreditPaise,
        durationDays: creditAcct?.durationDays || credSettings?.defaultTenureDays || null,
        dueDateRule: creditAcct?.dueDateRule || shop?.creditDueDateRule || 'days_after_purchase',
        repaymentTerms: creditAcct?.repaymentTerms || `${creditAcct?.durationDays || 15}-day interest-free Khata credit`,
        creditPolicyText: credSettings?.creditPolicyText || shop?.creditPolicyText,
        requiresTermsAcceptance: requiresTerms,
        termsAccepted,
        termsVersion: creditAcct?.termsVersion || 'v1.0',
        expectedDueDate: creditAcct
          ? computeObligationDueDate({
              durationDays: creditAcct.durationDays || 15,
              dueDateRule: creditAcct.dueDateRule || shop?.creditDueDateRule || 'days_after_purchase',
              fixedCalendarDay: creditAcct.fixedCalendarDay,
              gracePeriodDays: creditAcct.gracePeriodDays || credSettings?.gracePeriodDays || 0,
            })
          : null,
        nextDueDate: creditAcct?.nextDueDate || null,
        isOverdue,
      },
    },
    {
      mode: 'lender_financing',
      label: env.LENDER_MODE === 'mock' ? 'Partner Lender Credit (Mock NBFC Sandbox)' : 'Partner Lender Credit (NBFC)',
      labelHi: env.LENDER_MODE === 'mock' ? 'पार्टनर ऋणदाता क्रेडिट (सैंडबॉक्स)' : 'पार्टनर ऋणदाता क्रेडिट',
      available: lenderOk,
      isSandbox: env.LENDER_MODE === 'mock',
      feePaise: 0,
      disabledReason: lenderReason,
      details: {
        hasLiveLenderReady,
        lenderMode: env.LENDER_MODE,
        availableLenders: lenderConfigs,
        approvedFacilities,
        approvedLoans,
        allApplicationsCount: myLoans.length,
      },
    },
  ];

  return {
    methods,
    paymentGatewayMode: env.PAYMENT_MODE,
    lenderMode: env.LENDER_MODE,
  };
}

export async function recordCheckoutCreditLedger(params: {
  acctId: Types.ObjectId;
  shopId: Types.ObjectId;
  customerId: Types.ObjectId;
  totalPaise: number;
  orderNumber: string;
  orderId: Types.ObjectId;
  txnRef: string;
}) {
  await FinancialLedgerEntry.create({
    entryRef: params.txnRef,
    domain: 'shopkeeper_credit',
    accountId: String(params.acctId),
    debitPaise: params.totalPaise,
    creditPaise: 0,
    referenceType: 'Order',
    referenceId: params.orderNumber,
    description: `Shopkeeper credit sale ${params.orderNumber}`,
  });
}
