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
  ORDER_CREATED: ['admin-', 'shopkeeper-', 'wholesaler-', 'customer-', 'business-', 'analytics-'],
  ORDER_ACCEPTED: ['admin-', 'customer-', 'shopkeeper-', 'analytics-'],
  ORDER_REJECTED: ['admin-', 'customer-', 'shopkeeper-', 'analytics-'],
  ORDER_DISPATCHED: ['admin-', 'customer-', 'delivery-', 'shopkeeper-', 'wholesaler-', 'analytics-'],
  ORDER_DELIVERED: ['admin-', 'customer-', 'delivery-', 'shopkeeper-', 'wholesaler-', 'analytics-'],
  ORDER_CANCELLED: ['admin-', 'customer-', 'shopkeeper-', 'analytics-'],
  PAYMENT_VERIFIED: ['admin-', 'customer-', 'business-', 'shopkeeper-', 'wholesaler-', 'analytics-'],
  REFUND_COMPLETED: ['admin-', 'customer-', 'analytics-'],
  SELLER_APPROVED: ['admin-', 'marketplace', 'b2b-', 'verifications'],
  SELLER_REJECTED: ['admin-', 'verifications'],
  SELLER_SUSPENDED: ['admin-', 'marketplace', 'b2b-'],
  CREDIT_GRANTED: ['admin-', 'customer-', 'shopkeeper-', 'khata', 'supplier-credit'],
  CREDIT_REPAID: ['admin-', 'customer-', 'shopkeeper-', 'wholesaler-', 'khata', 'supplier-credit'],
  RFQ_CREATED: ['admin-', 'wholesaler-', 'business-', 'rfqs'],
  QUOTATION_SUBMITTED: ['admin-', 'business-', 'wholesaler-', 'rfqs'],
  QUOTATION_ACCEPTED: ['admin-', 'business-', 'wholesaler-', 'rfqs'],
  STOCK_UPDATED: ['admin-', 'shopkeeper-', 'wholesaler-', 'marketplace'],
  SETTLEMENT_COMPLETED: ['admin-', 'shopkeeper-', 'wholesaler-', 'analytics-'],
  COMMISSION_UPDATED: ['admin-', 'commissions'],
  NOTIFICATION_DISPATCHED: ['notifications', 'admin-notification-logs'],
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
