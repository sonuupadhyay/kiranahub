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

export const notificationService = {
  async dispatch(params: {
    userId: Types.ObjectId | string;
    event: string;
    title: string;
    message: string;
    channels?: NotificationChannel[];
    metadata?: Record<string, unknown>;
    dedupeKey?: string;
  }) {
    const eventKey = params.event.toUpperCase();
    const template = await NotificationTemplate.findOne({ event: eventKey }).lean();
    if (template && !template.isActive) {
      return { skipped: true, reason: 'Template disabled by Admin' };
    }

    const user = await User.findById(params.userId).select('notificationPrefs').lean();
    const prefs = user?.notificationPrefs || { inApp: true, email: true, sms: true, whatsapp: false };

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

    const title = template ? renderTemplate(template.titleTemplate, params.metadata) || params.title : params.title;
    const message = template ? renderTemplate(template.bodyTemplate, params.metadata) || params.message : params.message;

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
