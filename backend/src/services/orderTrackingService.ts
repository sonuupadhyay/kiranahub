import { Types } from 'mongoose';
import { Delivery, IOrder, Order } from '../models/Orders.js';
import { DeliveryPartner, Shop } from '../models/Business.js';
import { Payment } from '../models/Finance.js';
import { User } from '../models/User.js';

export const STANDARD_ORDER_STAGES = [
  {
    key: 'pending',
    labelEn: 'Order Placed',
    labelHi: 'ऑर्डर दर्ज',
    descriptionEn: 'Order received and verified against store stock',
    descriptionHi: 'ऑर्डर प्राप्त हुआ और स्टोर स्टॉक के साथ सत्यापित किया गया',
  },
  {
    key: 'confirmed',
    labelEn: 'Confirmed',
    labelHi: 'पुष्टि हुई',
    descriptionEn: 'Order confirmed by storefront & payment/credit verified',
    descriptionHi: 'स्टोर व भुगतान सत्यापन द्वारा ऑर्डर की पुष्टि हुई',
  },
  {
    key: 'accepted',
    labelEn: 'Accepted',
    labelHi: 'स्वीकृत',
    descriptionEn: 'Retailer accepted order for fulfillment',
    descriptionHi: 'रिटेलर ने ऑर्डर पूरा करने के लिए स्वीकार किया',
  },
  {
    key: 'processing',
    labelEn: 'Processing',
    labelHi: 'प्रोसेसिंग',
    descriptionEn: 'Retailer is picking and preparing your groceries',
    descriptionHi: 'रिटेलर आपके किराना सामान की तैयारी कर रहा है',
  },
  {
    key: 'packed',
    labelEn: 'Packed',
    labelHi: 'पैक किया गया',
    descriptionEn: 'Items packed, sealed and ready for handover',
    descriptionHi: 'सामान पैक और सील होकर तैयार है',
  },
  {
    key: 'dispatched',
    labelEn: 'Dispatched',
    labelHi: 'डिस्पैच',
    descriptionEn: 'Order handed over for delivery',
    descriptionHi: 'ऑर्डर डिलीवरी के लिए सौंप दिया गया है',
  },
  {
    key: 'out_for_delivery',
    labelEn: 'Out for Delivery',
    labelHi: 'डिलीवरी हेतु निकला',
    descriptionEn: 'Order is on the way to your delivery address',
    descriptionHi: 'ऑर्डर आपके डिलीवरी पते के रास्ते में है',
  },
  {
    key: 'delivered',
    labelEn: 'Delivered',
    labelHi: 'डिलीवर हुआ',
    descriptionEn: 'Order successfully delivered to customer',
    descriptionHi: 'ऑर्डर ग्राहक को सफलतापूर्वक डिलीवर किया गया',
  },
] as const;

export const SHOPKEEPER_ORDER_TRANSITIONS: Record<string, string[]> = {
  pending: ['confirmed', 'accepted', 'rejected'],
  confirmed: ['accepted', 'processing', 'packed'],
  accepted: ['processing', 'packed', 'ready_for_pickup', 'dispatched'],
  processing: ['packed', 'ready_for_pickup', 'dispatched'],
  packed: ['ready_for_pickup', 'dispatched', 'out_for_delivery', 'delivered'],
  ready_for_pickup: ['dispatched', 'out_for_delivery', 'delivered'],
  dispatched: ['out_for_delivery', 'delivered'],
  out_for_delivery: ['delivered'],
  delivered: [],
  cancelled: [],
  rejected: [],
  refund_requested: [],
  refunded: [],
};

const EXCEPTIONAL_STATUSES = ['cancelled', 'rejected', 'refund_requested', 'refunded'];

export async function buildAuthoritativeOrderTracking(params: {
  order: IOrder | (Record<string, any> & { _id: Types.ObjectId });
  includeDriverContact?: boolean;
}) {
  const { order } = params;
  const orderId = order._id;

  const [shop, delivery, payments] = await Promise.all([
    order.sellerType === 'shop'
      ? Shop.findById(order.sellerId).select('name shopPhotoUrl address mobile pincode city estimatedDeliveryMins').lean()
      : Promise.resolve(null),
    Delivery.findOne({ orderId }).lean(),
    Payment.find({ orderId }).select('paymentRef mode status amountPaise gatewayPaymentId createdAt').sort({ createdAt: -1 }).lean(),
  ]);

  let deliveryPartner: {
    partnerId: string;
    name: string;
    profilePhotoUrl?: string;
    vehicleType?: string;
    vehicleNumber?: string;
    contactPhone?: string;
    assignmentStatus: string;
    dispatchedAt?: Date;
    hasLiveGps: boolean;
    liveCoordinates: null;
    gpsStatusMessageEn: string;
    gpsStatusMessageHi: string;
  } | null = null;

  if (delivery?.deliveryPartnerId) {
    const partner = await DeliveryPartner.findById(delivery.deliveryPartnerId).select('userId vehicleType vehicleNumber').lean();
    if (partner) {
      const driverUser = await User.findById(partner.userId).select('fullName mobile profilePhotoUrl').lean();
      const isActiveTransit = ['picked_up', 'in_transit'].includes(delivery.status) || ['dispatched', 'out_for_delivery'].includes(order.status);
      const pickedEntry = (delivery.timeline || []).find((t) => t.status === 'picked_up');
      deliveryPartner = {
        partnerId: String(partner._id),
        name: driverUser?.fullName || 'Assigned Delivery Partner',
        profilePhotoUrl: driverUser?.profilePhotoUrl || undefined,
        vehicleType: partner.vehicleType,
        vehicleNumber: partner.vehicleNumber,
        contactPhone: params.includeDriverContact && isActiveTransit && driverUser?.mobile ? driverUser.mobile : undefined,
        assignmentStatus: delivery.status,
        dispatchedAt: pickedEntry?.timestamp || undefined,
        hasLiveGps: false,
        liveCoordinates: null,
        gpsStatusMessageEn: isActiveTransit
          ? 'Live GPS telemetry is unavailable; showing verified delivery partner milestones.'
          : 'Partner location is shared only during active delivery.',
        gpsStatusMessageHi: isActiveTransit
          ? 'लाइव GPS लोकेशन उपलब्ध नहीं है; सत्यापित डिलीवरी स्थिति दिखाई जा रही है।'
          : 'डिलीवरी पार्टनर की लोकेशन केवल सक्रिय डिलीवरी के दौरान साझा की जाती है।',
      };
    }
  }

  const historyList = Array.isArray(order.statusHistory) ? order.statusHistory : [];
  // Deduplicate milestone lookup keeping earliest server timestamp per stage cleanly
  const firstStageEvent = new Map<string, Record<string, any>>();
  for (const h of historyList) {
    const st = String(h.status || '');
    if (st === 'ready_for_pickup' && !firstStageEvent.has('packed')) {
      firstStageEvent.set('packed', h);
    }
    if (!firstStageEvent.has(st)) {
      firstStageEvent.set(st, h);
    }
  }

  const effectiveStatus = order.status === 'ready_for_pickup' ? 'packed' : order.status;
  const currentStageIdx = STANDARD_ORDER_STAGES.findIndex((s) => s.key === effectiveStatus);
  const isExceptionalState = EXCEPTIONAL_STATUSES.includes(order.status);

  // Determine the furthest standard stage legitimately reached before any exceptional state
  let maxStandardReachedIdx = currentStageIdx;
  if (maxStandardReachedIdx < 0) {
    for (let i = STANDARD_ORDER_STAGES.length - 1; i >= 0; i--) {
      if (firstStageEvent.has(STANDARD_ORDER_STAGES[i].key)) {
        maxStandardReachedIdx = i;
        break;
      }
    }
    if (maxStandardReachedIdx < 0) maxStandardReachedIdx = 0; // At minimum Order Placed
  }

  const milestones = STANDARD_ORDER_STAGES.map((stage, idx) => {
    const rec = firstStageEvent.get(stage.key);
    const completed = isExceptionalState
      ? Boolean(rec) || idx <= maxStandardReachedIdx && Boolean(rec || idx === 0)
      : idx < currentStageIdx || order.status === 'delivered' && idx <= currentStageIdx || Boolean(rec) && idx <= currentStageIdx;
    const isCurrent = !isExceptionalState && idx === currentStageIdx && order.status !== 'delivered';

    return {
      key: stage.key,
      labelEn: stage.labelEn,
      labelHi: stage.labelHi,
      description: rec?.note || stage.descriptionEn,
      descriptionHi: rec?.note || stage.descriptionHi,
      completed,
      isCurrent,
      timestamp: rec?.timestamp || (stage.key === 'pending' ? order.createdAt : undefined),
      actorName: rec?.actorName || undefined,
      actorRole: rec?.actorRole || undefined,
    };
  });

  // Authoritative delivery estimate calculation — never fabricate promises
  const deliveredEntry = firstStageEvent.get('delivered');
  const actualDeliveredAt = deliveredEntry?.timestamp || undefined;
  let estimatedDelivery: {
    available: boolean;
    source: 'delivery_slot' | 'shop_sla' | 'unavailable';
    expectedAt?: Date;
    windowLabel?: string;
    estimatedMins?: number;
    actualDeliveredAt?: Date;
    noteEn: string;
    noteHi: string;
  };

  if (actualDeliveredAt) {
    estimatedDelivery = {
      available: true,
      source: order.deliverySlotWindow ? 'delivery_slot' : 'shop_sla',
      expectedAt: order.expectedDeliveryAt || undefined,
      windowLabel: order.deliverySlotWindow || order.deliverySlot || undefined,
      actualDeliveredAt,
      noteEn: 'Order has been delivered.',
      noteHi: 'ऑर्डर सफलतापूर्वक डिलीवर हो चुका है।',
    };
  } else if (isExceptionalState) {
    estimatedDelivery = {
      available: false,
      source: 'unavailable',
      noteEn: `Order is currently ${order.status.replace(/_/g, ' ')}; standard delivery estimate is no longer applicable.`,
      noteHi: 'ऑर्डर सामान्य डिलीवरी प्रक्रिया में नहीं है।',
    };
  } else if (order.expectedDeliveryAt || order.deliverySlotWindow || order.deliverySlot) {
    estimatedDelivery = {
      available: true,
      source: 'delivery_slot',
      expectedAt: order.expectedDeliveryAt || undefined,
      windowLabel: order.deliverySlotWindow || order.deliverySlot || undefined,
      estimatedMins: shop?.estimatedDeliveryMins || undefined,
      noteEn: 'Estimated arrival derived from confirmed delivery slot and store fulfillment SLA.',
      noteHi: 'अनुमानित डिलीवरी समय चुने गए डिलीवरी स्लॉट और स्टोर SLA पर आधारित है।',
    };
  } else if (shop?.estimatedDeliveryMins) {
    const baseTime = order.createdAt ? new Date(order.createdAt).getTime() : Date.now();
    estimatedDelivery = {
      available: true,
      source: 'shop_sla',
      expectedAt: new Date(baseTime + shop.estimatedDeliveryMins * 60000),
      estimatedMins: shop.estimatedDeliveryMins,
      noteEn: `Estimated ~${shop.estimatedDeliveryMins} mins based on store dispatch SLA (subject to store acceptance).`,
      noteHi: `स्टोर डिस्पैच SLA के आधार पर अनुमानित ~${shop.estimatedDeliveryMins} मिनट।`,
    };
  } else {
    estimatedDelivery = {
      available: false,
      source: 'unavailable',
      noteEn: 'Verified delivery time estimate will appear once store confirms dispatch.',
      noteHi: 'स्टोर द्वारा डिस्पैच की पुष्टि होने पर अनुमानित डिलीवरी समय दिखेगा।',
    };
  }

  return {
    orderId: String(order._id),
    orderNumber: order.orderNumber,
    currentStatus: order.status,
    isExceptionalState,
    exceptionReason: order.cancellationReason || order.rejectionReason || undefined,
    milestones,
    statusHistory: historyList,
    delivery,
    deliveryPartner,
    shop,
    payments,
    estimatedDelivery,
  };
}

export function isUserAuthorizedForOrder(order: IOrder | Record<string, any>, userId: string, roles: string[]): boolean {
  if (roles.includes('super_admin') || roles.includes('admin') || roles.includes('operations_manager')) return true;
  if (String(order.buyerId) === userId) return true;
  return false;
}

export async function canViewOrderTracking(orderId: string, userId: string, roles: string[]) {
  if (!Types.ObjectId.isValid(orderId)) return null;
  const order = await Order.findById(orderId).lean();
  if (!order) return null;
  if (isUserAuthorizedForOrder(order, userId, roles)) return order;
  const shop = await Shop.findOne({ _id: order.sellerId, ownerId: userId }).select('_id').lean();
  if (shop) return order;
  const dp = await DeliveryPartner.findOne({ userId }).select('_id').lean();
  if (dp) {
    const dlv = await Delivery.findOne({ orderId: order._id, deliveryPartnerId: dp._id }).select('_id').lean();
    if (dlv) return order;
  }
  return false;
}
