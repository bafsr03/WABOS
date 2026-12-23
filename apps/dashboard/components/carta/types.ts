// GET/PUT /api/carta — see apps/engine/src/modules/carta.ts.
export type Hours = ({ open: string; close: string } | null)[];

/** What the owner edits; exactly the body PUT /api/carta takes. */
export interface CartaForm {
  slug: string; published: boolean; title: string; tagline: string; notice: string;
  color: string; theme: 'light' | 'dark'; font: 'moderna' | 'audaz' | 'elegante';
  phone: string; address: string; instagram: string; facebook: string; tiktok: string;
  delivery: boolean; pickup: boolean; delivery_note: string;
  /** null = confirmed order by order. */
  delivery_fee: number | null; auto_orders: boolean;
  hours: Hours | null; orders_after_hours: boolean; category_order: string[];
}

export interface Carta extends CartaForm {
  url: string; qr: string; preview_token: string; cover_url: string | null; logo: string | null;
  default_title: string; default_phone: string; canUpload: boolean;
}

export const toForm = (c: Carta): CartaForm => ({
  slug: c.slug, published: c.published, title: c.title, tagline: c.tagline, notice: c.notice, color: c.color, theme: c.theme, font: c.font,
  phone: c.phone, address: c.address, instagram: c.instagram, facebook: c.facebook, tiktok: c.tiktok,
  delivery: c.delivery, pickup: c.pickup, delivery_note: c.delivery_note, delivery_fee: c.delivery_fee, auto_orders: c.auto_orders, hours: c.hours, orders_after_hours: c.orders_after_hours,
  category_order: c.category_order,
});

export type Toast = (msg: string, tone?: 'success' | 'info' | 'error') => void;
