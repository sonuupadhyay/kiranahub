import { Types } from 'mongoose';
import { Notification } from '../models/Platform.js';
import { NotificationLog, NotificationTemplate } from '../models/Enterprise.js';
import { User } from '../models/User.js';
import { publishDomainEvent } from './events.js';

export type NotificationChannel = 'in_app' | 'email' | 'sms' | 'whatsapp';

function renderTemplate(tpl: string, vars?: Record<string, unknown>): string {
  if (!vars) return tpl;
  return tpl.replace(/\{\{(\w+)\}\}/g, (_m, k) => String(vars[k] ?? ''));
}

const HI_EVENT_FALLBACKS: Record<string, { title: string; body: string }> = {
  ORDER_CREATED: {
    title: 'नया ऑर्डर प्राप्त हुआ',
    body: 'आपका ऑर्डर {{orderNumber}} सफलतापूर्वक दर्ज हो गया है।',
  },
  ORDER_STATUS_UPDATED: {
    title: 'ऑर्डर स्थिति अपडेट',
    body: 'ऑर्डर {{orderNumber}} की स्थिति अब {{status}} है।',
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
    channels?: NotificationChannel[];
    metadata?: Record<string, unknown>;
    dedupeKey?: string;
  }) {
    const eventKey = params.event.toUpperCase();
    const template = await NotificationTemplate.findOne({ event: eventKey }).lean();
    if (template && !template.isActive) {
      return { skipped: true, reason: 'Template disabled by Admin' };
    }

    const user = await User.findById(params.userId).select('notificationPrefs preferredLanguage').lean();
    const prefs = user?.notificationPrefs || { inApp: true, email: true, sms: true, whatsapp: false };
    const lang = user?.preferredLanguage === 'hi' ? 'hi' : 'en';

    const requestedChannels = template?.enabledChannels?.length
      ? template.enabledChannels
      : params.channels || ['in_app'];

    const activeChannels = requestedChannels.filter((ch) => {
      if (ch === 'in_app') return prefs.inApp !== false;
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

    for (const ch of activeChannels) {
      const dedupeKey = params.dedupeKey ? `${params.dedupeKey}:${ch}` : undefined;
      if (dedupeKey) {
        const exists = await NotificationLog.findOne({ dedupeKey }).lean();
        if (exists) continue;
      }

      let notifId: Types.ObjectId | undefined;
      if (ch === 'in_app') {
        const created = await Notification.create({
          userId: params.userId,
          event: eventKey,
          title,
          message,
          channel: 'in_app',
          isRead: false,
          metadata: params.metadata,
        });
        notifId = created._id;
      }

      // External email/SMS/WhatsApp run in sandbox mode until provider API credentials are configured
      const status = ch === 'in_app' ? 'delivered' : 'sandbox';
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
    }

    await publishDomainEvent({
      eventType: 'NOTIFICATION_DISPATCHED',
      aggregateType: 'Notification',
      aggregateId: String(params.userId),
      payload: { event: eventKey, title },
      targetUserIds: [String(params.userId)],
    });

    return { dispatched: activeChannels.length };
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
