import { ENGINE_URL, getToken, getBusinessId } from './api';

export type EngineEvent = {
  type: 'wa.status' | 'message.new' | 'conversation.updated' | 'broadcast.progress'
    | 'charge.updated' | 'receipt.review_needed' | 'payment.notification' | 'style.progress' | 'history.progress'
    | 'account.number_changed' | 'ai.quota_exceeded' | 'register.updated' | 'order.updated';
  [key: string]: any;
};

// Opens the realtime socket to the engine; reconnects automatically until closed.
export function connectWs(onEvent: (event: EngineEvent) => void): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const open = () => {
    // Always absolute: older browsers (iOS < 17.3, Chrome < 125) throw on "/ws".
    const wsUrl = (ENGINE_URL || window.location.origin).replace(/^http/, 'ws');
    const biz = getBusinessId();
    const bizParam = biz ? `&businessId=${encodeURIComponent(biz)}` : '';
    // Realtime is a nicety: failing to open it must never take the page down.
    try {
      ws = new WebSocket(`${wsUrl}/ws?token=${encodeURIComponent(getToken())}${bizParam}`);
    } catch { return; }
    ws.onmessage = (e) => {
      try { onEvent(JSON.parse(e.data)); } catch { /* ignore malformed frames */ }
    };
    ws.onclose = () => {
      if (!closed) retry = setTimeout(open, 2000);
    };
  };

  open();
  return () => {
    closed = true;
    if (retry) clearTimeout(retry);
    ws?.close();
  };
}

/**
 * Calls fn at once, then at most every `ms` while calls keep coming (the last one
 * is never lost). For screens that reload everything on each customer message.
 */
export function throttled(fn: () => void, ms: number): { call: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = 0;
  const run = () => { timer = null; last = Date.now(); fn(); };
  return {
    call: () => {
      if (timer) return;
      const wait = last + ms - Date.now();
      if (wait <= 0) run(); else timer = setTimeout(run, wait);
    },
    cancel: () => { if (timer) clearTimeout(timer); },
  };
}
