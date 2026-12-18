import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAppStore } from '../store/useAppStore';

export interface RealtimeDomainEvent {
  eventId?: string;
  eventType: string;
  aggregateType?: string;
  aggregateId?: string;
  payload?: Record<string, unknown>;
  createdAt?: string;
}

const EVENT_QUERY_PREFIXES: Record<string, string[]> = {
  ORDER_CREATED: ['admin-', 'shopkeeper-', 'wholesaler-', 'ws-', 'customer-', 'business-', 'buyer-', 'delivery-', 'analytics-'],
  ORDER_ACCEPTED: ['admin-', 'customer-', 'shopkeeper-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-'],
  ORDER_REJECTED: ['admin-', 'customer-', 'shopkeeper-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-'],
  ORDER_DISPATCHED: ['admin-', 'customer-', 'delivery-', 'shopkeeper-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-'],
  ORDER_DELIVERED: ['admin-', 'customer-', 'delivery-', 'shopkeeper-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-'],
  ORDER_CANCELLED: ['admin-', 'customer-', 'shopkeeper-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'analytics-'],
  PAYMENT_VERIFIED: ['admin-', 'customer-', 'business-', 'buyer-', 'shopkeeper-', 'wholesaler-', 'ws-', 'analytics-'],
  REFUND_COMPLETED: ['admin-', 'customer-', 'business-', 'buyer-', 'analytics-'],
  SELLER_APPROVED: ['admin-', 'marketplace', 'home-', 'shops', 'b2b-', 'verifications', 'ws-'],
  SELLER_REJECTED: ['admin-', 'verifications', 'ws-'],
  SELLER_SUSPENDED: ['admin-', 'marketplace', 'home-', 'shops', 'b2b-', 'ws-'],
  CREDIT_GRANTED: ['admin-', 'customer-', 'shopkeeper-', 'khata', 'supplier-credit', 'buyer-', 'ws-'],
  CREDIT_REPAID: ['admin-', 'customer-', 'shopkeeper-', 'wholesaler-', 'ws-', 'khata', 'supplier-credit', 'buyer-'],
  RFQ_CREATED: ['admin-', 'wholesaler-', 'ws-', 'business-', 'buyer-', 'rfqs'],
  QUOTATION_SUBMITTED: ['admin-', 'business-', 'buyer-', 'wholesaler-', 'ws-', 'rfqs'],
  QUOTATION_ACCEPTED: ['admin-', 'business-', 'buyer-', 'wholesaler-', 'ws-', 'rfqs'],
  STOCK_UPDATED: ['admin-', 'shopkeeper-', 'wholesaler-', 'ws-', 'marketplace', 'home-', 'products', 'b2b-', 'cart'],
  SETTLEMENT_COMPLETED: ['admin-', 'shopkeeper-', 'wholesaler-', 'ws-', 'analytics-'],
  COMMISSION_UPDATED: ['admin-', 'commissions', 'analytics-'],
  NOTIFICATION_DISPATCHED: ['notifications', 'admin-notif'],
};

export function useRealtimeEvents() {
  const accessToken = useAppStore((s) => s.accessToken);
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<'connected' | 'reconnecting' | 'disconnected'>('disconnected');
  const [recentEvents, setRecentEvents] = useState<RealtimeDomainEvent[]>([]);

  useEffect(() => {
    if (!accessToken) {
      setStatus('disconnected');
      return;
    }

    let ws: WebSocket | null = null;
    let closedByUser = false;
    let attempt = 0;
    let retryTimer: number | undefined;

    const connect = () => {
      if (closedByUser) return;
      const apiBase =
        import.meta.env.VITE_API_BASE_URL?.trim() ||
        (import.meta.env.DEV ? '' : 'https://kiranahub.onrender.com/api');
      let wsBase: string;
      if (apiBase && /^https?:\/\//i.test(apiBase)) {
        wsBase = apiBase.replace(/\/api\/?$/i, '').replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
      } else {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        wsBase = `${proto}//${window.location.host}`;
      }
      const url = `${wsBase}/ws?token=${encodeURIComponent(accessToken)}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        attempt = 0;
        setStatus('connected');
      };

      ws.onmessage = (msg) => {
        try {
          const evt = JSON.parse(msg.data) as RealtimeDomainEvent;
          if (!evt?.eventType || evt.eventType === 'CONNECTED') return;
          setRecentEvents((prev) => [evt, ...prev].slice(0, 20));
          const prefixes = EVENT_QUERY_PREFIXES[evt.eventType] || ['admin-', 'analytics-'];
          queryClient.invalidateQueries({
            predicate: (q) => {
              const first = String(q.queryKey[0] ?? '');
              return prefixes.some((p) => first.startsWith(p));
            },
          });
        } catch {
          // ignore non-JSON frames
        }
      };

      ws.onclose = () => {
        if (closedByUser) return;
        setStatus('reconnecting');
        const delay = Math.min(15000, 1500 * Math.pow(1.6, attempt++));
        retryTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closedByUser = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      ws?.close();
    };
  }, [accessToken, queryClient]);

  return { status, recentEvents };
}
