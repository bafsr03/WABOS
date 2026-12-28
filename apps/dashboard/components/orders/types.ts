// GET /api/orders — see apps/engine/src/modules/carta-orders.ts.
export interface OrderItem { productId: number | null; name: string; qty: number; unitPrice: number; detail?: string }
export interface Order {
  id: number; code: string; status: 'new' | 'accepted' | 'done' | 'cancelled' | 'expired';
  customer_name: string; mode: 'delivery' | 'pickup'; address: string; reference: string;
  currency: string; subtotal: number;
  /** null = we still have to say what the delivery costs. */
  fee: number | null;
  items: OrderItem[]; created_at: number; updated_at: number;
  /** WhatsApp is linked and the customer's message hasn't come: they may not send it. */
  unsent: boolean; message_arrived: boolean;
  contact_id: number | null; contact_phone: string | null;
  needs_confirm: 'delivery' | 'edited' | null; receipt_in_review: boolean | null;
  paid: boolean; payment_method: string | null; sale_id: number | null;
  /** The message with the total and where to pay, once accepted. */
  reply: string | null;
}

export const total = (o: Order) => o.subtotal + (o.fee ?? 0);
export const money = (n: number, currency = 'PEN') =>
  `${currency === 'PEN' ? 'S/' : currency} ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const firstName = (o: Order) => o.customer_name.trim().split(/\s+/)[0];

/** Opens their chat, or the list of chats when the number isn't known. */
export function waLink(o: Order, text: string): string {
  const phone = o.contact_phone && /^\d{10,15}$/.test(o.contact_phone) ? o.contact_phone : '';
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

export function ago(at: number, now: number): string {
  const min = Math.max(0, Math.floor((now / 1000 - at) / 60));
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${min} min`;
  if (min < 24 * 60) return `hace ${Math.floor(min / 60)} h`;
  return new Date(at * 1000).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
