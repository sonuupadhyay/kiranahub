import { Types } from 'mongoose';
import { Notification, NotificationCategory } from '../models/Platform.js';
import { NotificationLog, NotificationTemplate } from '../models/Enterprise.js';
import { LenderRepayment, ShopkeeperRepaymentObligation } from '../models/Finance.js';
import { User } from '../models/User.js';
import { publishDomainEvent } from './events.js';

export type NotificationChannel = 'in_app' | 'email' | 'sms' | 'whatsapp';

function renderTemplate(tpl: string, vars?: Record<string, unknown>): string {
  if (!vars) return tpl;
  return tpl.replace(/\{\{(\w+)\}\}/g, (_m, k) => String(vars[k] ?? ''));
}

export function inferNotificationMeta(eventKey: string, metadata?: Record<string, unknown>): {
  category: NotificationCategory;
  entityType?: string;
  entityId?: string;
  actionUrl?: string;
} {
  const e = eventKey.toUpperCase();
  const orderId = metadata?.orderId ? String(metadata.orderId) : undefined;
  const ticketId = metadata?.ticketId ? String(metadata.ticketId) : undefined;

  if (e.startsWith('PROMO_') || e.includes('COUPON') || e.includes('LOYALTY') || e.includes('REFERRAL') || e.includes('FLASH_SALE')) {
    return {
      category: 'promotions',
      entityType: metadata?.promoNotificationId ? 'PromotionalNotification' : 'Coupon',
      entityId: metadata?.promoNotificationId ? String(metadata.promoNotificationId) : undefined,
      actionUrl: typeof metadata?.ctaDestination === 'string' ? metadata.ctaDestination : '/dashboard/customer?tab=coupons',
    };
  }
  if (e.includes('DELIVERY') || e.includes('DISPATCHED') || e.includes('OUT_FOR_DELIVERY')) {
    return {
      category: 'delivery',
      entityType: 'Order',
      entityId: orderId,
      actionUrl: orderId ? `/orders/${orderId}` : '/track-order',
    };
  }
  if (e.includes('REFUND')) {
    return {
      category: 'refunds',
      entityType: orderId ? 'Order' : 'Refund',
      entityId: orderId || (metadata?.refundId ? String(metadata.refundId) : undefined),
      actionUrl: orderId ? `/orders/${orderId}` : '/dashboard/customer?tab=wallet',
    };
  }
  if (e.includes('PAYMENT') || e.includes('COD_')) {
    return {
      category: 'payments',
      entityType: orderId ? 'Order' : 'Payment',
      entityId: orderId || (metadata?.paymentId ? String(metadata.paymentId) : undefined),
      actionUrl: orderId ? `/orders/${orderId}` : '/dashboard/customer?tab=wallet',
    };
  }
  if (e.includes('DUE_REMINDER') || e.includes('OVERDUE') || e.includes('REPAYMENT_REMINDER')) {
    return {
      category: 'repayments',
      entityType: metadata?.facilityId ? 'LenderFacility' : 'ShopkeeperCreditAccount',
      entityId: metadata?.facilityId ? String(metadata.facilityId) : metadata?.accountId ? String(metadata.accountId) : undefined,
      actionUrl: '/dashboard/customer?tab=credit',
    };
  }
  if (e.includes('CREDIT') || e.includes('KHATA') || e.includes('LENDER') || e.includes('KYC_')) {
    return {
      category: 'credit',
      entityType: metadata?.facilityId ? 'LenderFacility' : metadata?.accountId ? 'ShopkeeperCreditAccount' : 'Credit',
      entityId: metadata?.facilityId ? String(metadata.facilityId) : metadata?.accountId ? String(metadata.accountId) : undefined,
      actionUrl: '/dashboard/customer?tab=credit',
    };
  }
  if (e.includes('SUPPORT') || e.includes('TICKET') || e.includes('DISPUTE')) {
    return {
      category: 'support',
      entityType: 'SupportTicket',
      entityId: ticketId,
      actionUrl: '/dashboard/customer?tab=support',
    };
  }
  if (e.includes('SECURITY') || e.includes('CONTACT_UPDATED') || e.includes('PASSWORD')) {
    return {
      category: 'security',
      entityType: 'User',
      actionUrl: '/dashboard/customer?tab=security',
    };
  }
  if (e.includes('ORDER') || orderId) {
    return {
      category: 'orders',
      entityType: 'Order',
      entityId: orderId,
      actionUrl: orderId ? `/orders/${orderId}` : '/dashboard/customer?tab=orders',
    };
  }
  return { category: 'system', actionUrl: '/dashboard/customer?tab=notifications' };
}

const HI_EVENT_FALLBACKS: Record<string, { title: string; body: string }> = {
  ORDER_CREATED: {
    title: 'नया ऑर्डर प्राप्त हुआ',
    body: 'आपका ऑर्डर {{orderNumber}} सफलतापूर्वक दर्ज हो गया है।',
  },
  ORDER_CONFIRMED: {
    title: 'ऑर्डर की पुष्टि हुई',
    body: 'आपका ऑर्डर {{orderNumber}} सफलतापूर्वक कन्फर्म हो गया है।',
  },
  ORDER_STATUS_UPDATED: {
    title: 'ऑर्डर स्थिति अपडेट',
    body: 'ऑर्डर {{orderNumber}} की स्थिति अब {{status}} है।',
  },
  DELIVERY_ASSIGNED: {
    title: 'डिलीवरी पार्टनर असाइन हुआ',
    body: 'आपके ऑर्डर {{orderNumber}} के लिए डिलीवरी पार्टनर नियुक्त कर दिया गया है।',
  },
  WHOLESALER_REGISTERED: {
    title: 'थोक विक्रेता पंजीकरण सबमिट',
    body: 'आपका थोक विक्रेता KYC आवेदन समीक्षा के लिए प्राप्त हो गया है।',
  },
  WHOLESALER_APPROVED: {
    title: 'थोक विक्रेता खाता स्वीकृत',
    body: 'बधाई हो! आपका थोक विक्रेता खाता सत्यापित और सक्रिय हो गया है।',
  },
  BUSINESS_BUYER_REGISTERED: {
    title: 'बिज़नेस खरीदार आवेदन प्राप्त',
    body: 'आपका बिज़नेस पंजीकरण एडमिन सत्यापन के अधीन है।',
  },
  BUSINESS_BUYER_APPROVED: {
    title: 'बिज़नेस खरीदार खाता स्वीकृत',
    body: 'आपका B2B खरीदार खाता स्वीकृत हो गया है। अब आप थोक ऑर्डर कर सकते हैं।',
  },
  SELLER_APPROVED: {
    title: 'विक्रेता खाता स्वीकृत',
    body: 'आपका रशनहब विक्रेता खाता स्वीकृत हो गया है।',
  },
  SELLER_REJECTED: {
    title: 'विक्रेता सत्यापन अपडेट',
    body: 'आपके खाते के दस्तावेज़ों की पुनः जांच आवश्यक है।',
  },
  PAYMENT_SUCCESS: {
    title: 'भुगतान सफल',
    body: 'आपका भुगतान {{amount}} सफलतापूर्वक पूर्ण हुआ।',
  },
  CREDIT_APPROVED: {
    title: 'क्रेडिट सीमा स्वीकृत',
    body: 'आपकी डिजिटल खाता / सप्लायर क्रेडिट सीमा स्वीकृत हो गई है।',
  },
};

export const notificationService = {
  async dispatch(params: {
    userId: Types.ObjectId | string;
    event: string;
    title: string;
    message: string;
    titleHi?: string;
    messageHi?: string;
    category?: NotificationCategory;
    entityType?: string;
    entityId?: string;
    actionUrl?: string;
    channels?: NotificationChannel[];
    metadata?: Record<string, unknown>;
    dedupeKey?: string;
  }) {
    const eventKey = params.event.toUpperCase();
    const inferred = inferNotificationMeta(eventKey, params.metadata);
    const category: NotificationCategory = params.category || inferred.category;
    const entityType = params.entityType || inferred.entityType;
    const entityId = params.entityId || inferred.entityId;
    const actionUrl = params.actionUrl || inferred.actionUrl;

    const template = await NotificationTemplate.findOne({ event: eventKey }).lean();
    if (template && !template.isActive) {
      return { skipped: true, reason: 'Template disabled by Admin' };
    }

    const user = await User.findById(params.userId).select('notificationPrefs preferredLanguage').lean();
    const prefs = user?.notificationPrefs || { inApp: true, email: true, sms: true, whatsapp: false, promotionalConsent: true };
    const lang = user?.preferredLanguage === 'hi' ? 'hi' : 'en';

    // Respect promotional consent while enforcing mandatory transactional categories
    if (
      category === 'promotions' &&
      (prefs.promotionalConsent === false || prefs.categories?.promotions === false)
    ) {
      return { skipped: true, reason: 'Customer opted out of promotional notifications' };
    }

    const isMandatoryTransactional = ['orders', 'delivery', 'payments', 'credit', 'repayments', 'refunds', 'security'].includes(category);
    const requestedChannels = template?.enabledChannels?.length
      ? template.enabledChannels
      : params.channels || ['in_app'];

    const activeChannels = requestedChannels.filter((ch) => {
      if (ch === 'in_app') return isMandatoryTransactional ? true : prefs.inApp !== false;
      if (ch === 'email') return prefs.email !== false;
      if (ch === 'sms') return prefs.sms !== false;
      if (ch === 'whatsapp') return prefs.whatsapp === true;
      return true;
    });

    const fallbackHi = HI_EVENT_FALLBACKS[eventKey];
    const title =
      lang === 'hi'
        ? (template?.titleTemplateHi ? renderTemplate(template.titleTemplateHi, params.metadata) : '') ||
          params.titleHi ||
          (fallbackHi ? renderTemplate(fallbackHi.title, params.metadata) : '') ||
          (template ? renderTemplate(template.titleTemplate, params.metadata) : '') ||
          params.title
        : (template ? renderTemplate(template.titleTemplate, params.metadata) : '') || params.title;

    const message =
      lang === 'hi'
        ? (template?.bodyTemplateHi ? renderTemplate(template.bodyTemplateHi, params.metadata) : '') ||
          params.messageHi ||
          (fallbackHi ? renderTemplate(fallbackHi.body, params.metadata) : '') ||
          (template ? renderTemplate(template.bodyTemplate, params.metadata) : '') ||
          params.message
        : (template ? renderTemplate(template.bodyTemplate, params.metadata) : '') || params.message;

    let createdCount = 0;
    let latestNotif: Record<string, unknown> | null = null;

    for (const ch of activeChannels) {
      const dedupeKey = params.dedupeKey ? `${params.dedupeKey}:${ch}` : undefined;
      if (dedupeKey) {
        const exists = await NotificationLog.findOne({ dedupeKey }).lean();
        if (exists) continue;
      }

      let notifId: Types.ObjectId | undefined;
      if (ch === 'in_app') {
        try {
          const created = await Notification.create({
            userId: params.userId,
            event: eventKey,
            category,
            title,
            message,
            channel: 'in_app',
            isRead: false,
            entityType,
            entityId,
            actionUrl,
            deliveryStatus: 'delivered',
            ...(dedupeKey ? { dedupeKey } : {}),
            metadata: params.metadata,
          });
          notifId = created._id;
          latestNotif = created.toObject() as unknown as Record<string, unknown>;
          createdCount += 1;
        } catch (err: any) {
          if (err?.code === 11000) continue; // Idempotent guard against duplicate concurrent writes
          throw err;
        }
      }

      // External email/SMS/WhatsApp run in sandbox mode until provider API credentials are configured
      const status = ch === 'in_app' ? 'delivered' : 'sandbox';
      try {
        await NotificationLog.create({
          notificationId: notifId,
          userId: params.userId,
          event: eventKey,
          channel: ch,
          status,
          attempts: 1,
          lastError: ch === 'in_app' ? undefined : 'Sandbox adapter: live provider credentials not configured',
          dedupeKey,
        });
      } catch (err: any) {
        if (err?.code !== 11000) throw err;
      }
    }

    if (createdCount > 0 || activeChannels.length > 0) {
      await Promise.all([
        publishDomainEvent({
          eventType: 'NOTIFICATION_DISPATCHED',
          aggregateType: 'Notification',
          aggregateId: String(params.userId),
          payload: { event: eventKey, category, title, actionUrl, entityType, entityId, notification: latestNotif },
          targetUserIds: [String(params.userId)],
        }),
        publishDomainEvent({
          eventType: 'notification:created',
          aggregateType: 'Notification',
          aggregateId: String(params.userId),
          payload: { event: eventKey, category, title, actionUrl, entityType, entityId },
          targetUserIds: [String(params.userId)],
        }),
      ]);
    }

    return { dispatched: activeChannels.length, createdCount };
  },

  async retryLog(logId: string) {
    const log = await NotificationLog.findById(logId);
    if (!log) return null;
    log.attempts += 1;
    log.status = log.channel === 'in_app' ? 'delivered' : 'sandbox';
    await log.save();
    return log;
  },
};

export async function dispatchDueCreditReminders(params?: { customerId?: string }) {
  const now = new Date();
  const soon = new Date(now.getTime() + 3 * 86400000);
  const dateStamp = now.toISOString().slice(0, 10);

  const custFilter = params?.customerId && Types.ObjectId.isValid(params.customerId)
    ? { customerId: new Types.ObjectId(params.customerId) }
    : {};

  const [retailerObs, lenderReps] = await Promise.all([
    ShopkeeperRepaymentObligation.find({
      ...custFilter,
      status: { $in: ['open', 'partial', 'partially_paid', 'overdue'] },
      remainingPaise: { $gt: 0 },
      dueDate: { $lte: soon },
    })
      .populate('shopId', 'name')
      .limit(200)
      .lean(),
    LenderRepayment.find({
      ...custFilter,
      paymentStatus: { $in: ['upcoming', 'due', 'partially_paid', 'overdue'] },
      remainingPaise: { $gt: 0 },
      dueDate: { $lte: soon },
    })
      .limit(200)
      .lean(),
  ]);

  let retailerRemindersSent = 0;
  for (const ob of retailerObs) {
    const dueMs = new Date(ob.dueDate).getTime();
    const isOverdue = dueMs < now.getTime() || ob.status === 'overdue';
    const shopName = (ob.shopId as unknown as { name?: string })?.name || 'Retail Store';
    const res = await notificationService.dispatch({
      userId: ob.customerId,
      event: isOverdue ? 'RETAILER_CREDIT_OVERDUE_REMINDER' : 'RETAILER_CREDIT_DUE_REMINDER',
      category: 'repayments',
      entityType: 'ShopkeeperCreditAccount',
      entityId: String(ob.accountId),
      actionUrl: '/dashboard/customer?tab=credit&subtab=retailer',
      // Privacy-safe notification preview without exposing full financial account numbers
      title: isOverdue
        ? `Overdue Reminder: Retailer Khata (${shopName})`
        : `Upcoming Repayment Due: Retailer Khata (${shopName})`,
      titleHi: isOverdue
        ? `बकाया अनुस्मारक: रिटेलर खाता (${shopName})`
        : `आगामी भुगतान अनुस्मारक: रिटेलर खाता (${shopName})`,
      message: isOverdue
        ? `A Retailer Credit obligation (${ob.obligationNumber}) is overdue. Please review and repay in My Credit.`
        : `A Retailer Credit obligation (${ob.obligationNumber}) is due by ${new Date(ob.dueDate).toLocaleDateString('en-IN')}.`,
      dedupeKey: `due_kht_${String(ob._id)}_${dateStamp}`,
      metadata: { accountId: String(ob.accountId), creditType: 'retailer', obligationNumber: ob.obligationNumber },
    });
    if ((res as { createdCount?: number }).createdCount) retailerRemindersSent += 1;
  }

  let lenderRemindersSent = 0;
  for (const rep of lenderReps) {
    const dueMs = new Date(rep.dueDate).getTime();
    const isOverdue = dueMs < now.getTime() || rep.paymentStatus === 'overdue';
    const res = await notificationService.dispatch({
      userId: rep.customerId,
      event: isOverdue ? 'LENDER_CREDIT_OVERDUE_REMINDER' : 'LENDER_CREDIT_DUE_REMINDER',
      category: 'repayments',
      entityType: 'LenderFacility',
      entityId: String(rep.facilityId),
      actionUrl: '/dashboard/customer?tab=credit&subtab=lender',
      title: isOverdue
        ? `Overdue Reminder: Lender Credit (${rep.lenderCode})`
        : `Upcoming Repayment Due: Lender Credit (${rep.lenderCode})`,
      titleHi: isOverdue
        ? `बकाया अनुस्मारक: ऋणदाता क्रेडिट (${rep.lenderCode})`
        : `आगामी भुगतान अनुस्मारक: ऋणदाता क्रेडिट (${rep.lenderCode})`,
      message: isOverdue
        ? `Your lender repayment installment (${rep.repaymentRef}) is overdue. Open My Credit to settle securely.`
        : `Your lender installment (${rep.repaymentRef}) is due by ${new Date(rep.dueDate).toLocaleDateString('en-IN')}.`,
      dedupeKey: `due_lnd_${String(rep._id)}_${dateStamp}`,
      metadata: { facilityId: String(rep.facilityId), creditType: 'lender', repaymentRef: rep.repaymentRef },
    });
    if ((res as { createdCount?: number }).createdCount) lenderRemindersSent += 1;
  }

  return { retailerRemindersSent, lenderRemindersSent };
}
