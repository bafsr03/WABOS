// GET/PUT /api/carta — see apps/engine/src/modules/carta.ts.
export type Hours = ({ open: string; close: string } | null)[];

/** What the owner edits; exactly the body PUT /api/carta takes. */
export interface CartaForm {
  slug: string; published: boolean; phone: string;
  notice: string; notice_moving: boolean; promo_title: string; promo_text: string;
  delivery: boolean; pickup: boolean; delivery_note: string;
  /** null = confirmed order by order. */
  delivery_fee: number | null; auto_orders: boolean;
  /** Yape/Plin at the end of the order. */
  show_payments: boolean;
  /** Takes "Hecho con WABOS" off. Only paid plans. */
  hide_badge: boolean;
  hours: Hours | null; orders_after_hours: boolean; category_order: string[];
}

export interface Carta extends CartaForm {
  url: string; qr: string; preview_token: string; default_phone: string;
  can_hide_badge: boolean; blocked: boolean;
  /** How many products the plan shows; null = all. */
  products_shown: number | null;
  /** Saves on its own when picked, so it isn't part of the form. */
  promo_photo: string | null; canUpload: boolean;
  /** Edited in Ajustes → Marca; here only to show it. */
  brand: { name: string; tagline: string; logo: string | null; color: string; accent: string | null; address: string };
}

export const toForm = (c: Carta): CartaForm => ({
  slug: c.slug, published: c.published, phone: c.phone,
  notice: c.notice, notice_moving: c.notice_moving, promo_title: c.promo_title, promo_text: c.promo_text,
  delivery: c.delivery, pickup: c.pickup, delivery_note: c.delivery_note, delivery_fee: c.delivery_fee, auto_orders: c.auto_orders, show_payments: c.show_payments, hide_badge: c.hide_badge, hours: c.hours, orders_after_hours: c.orders_after_hours,
  category_order: c.category_order,
});

export type Toast = (msg: string, tone?: 'success' | 'info' | 'error') => void;
