import type { PayMethod } from '@/components/pos/types';

// One sale as the history reads it: what was in it, when (in the shop's own
// timezone — the server resolves day and time), and how it was paid.

export interface HistorySaleItem {
  product_id: number | null;
  name: string;
  qty: number;
  unit_price: number;
  line_total: number;
  image_path: string | null;
}

export interface HistorySale {
  id: number;
  status: 'completed' | 'void';
  channel: 'pos' | 'whatsapp' | 'ai';
  subtotal: number;
  discount: number;
  total: number;
  fee_amount: number;
  net: number;
  payment_method: string;
  note: string;
  created_by: string;
  contact_name: string | null;
  document_code?: string | null; // NV01-00000012 once a nota de venta exists, B001-12 once it has a boleta
  sunat_type?: 'boleta' | 'factura' | null;
  sold_at: number;
  day: string;
  time: string;
  items: HistorySaleItem[];
}

export interface HistoryPage { sales: HistorySale[]; nextCursor: string | null }

export interface HistorySummary {
  from: string | null;
  to: string | null;
  today: string;
  count: number;
  gross: number;
  net: number;
  fees: number;
  discount: number;
  voidCount: number;
  linelessCount: number;
  byDay: { day: string; count: number; gross: number }[];
  byMethod: { method: string; count: number; total: number }[];
  products: { product_id: number | null; name: string; qty: number; total: number; sales: number; image_path: string | null }[];
}

export type HistoryRange = 'today' | 'yesterday' | '7d' | '30d' | 'all';

export const methodOf = (methods: PayMethod[], id: string): Pick<PayMethod, 'id' | 'label'> =>
  methods.find((m) => m.id === id) ?? { id, label: id === 'cash' ? 'Efectivo' : id.charAt(0).toUpperCase() + id.slice(1) };

// 2, 1.5, 0.25 — kilos and litres sell in fractions, units never show ".00".
export const fmtQty = (q: number) => (Number.isInteger(q) ? String(q) : q.toLocaleString('es-PE', { maximumFractionDigits: 3 }));

// YYYY-MM-DD strings are calendar days, not instants: format them at noon UTC
// so no device timezone can push them onto the neighbouring day.
const asDate = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
};
const shiftDay = (day: string, n: number) => {
  const d = asDate(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export function dayLabel(day: string, today?: string): string {
  if (today && day === today) return 'Hoy';
  if (today && day === shiftDay(today, -1)) return 'Ayer';
  const sameYear = !today || today.slice(0, 4) === day.slice(0, 4);
  return new Intl.DateTimeFormat('es-PE', {
    weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC',
  }).format(asDate(day)).replace(/\./g, '');
}

export function longDayLabel(day: string): string {
  const s = new Intl.DateTimeFormat('es-PE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(asDate(day));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const weekdayInitial = (day: string) =>
  new Intl.DateTimeFormat('es-PE', { weekday: 'narrow', timeZone: 'UTC' }).format(asDate(day)).toUpperCase();

// Every day in [from, to], oldest first — the bar chart needs the empty days too.
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 62; d = shiftDay(d, 1)) out.push(d);
  return out;
}
