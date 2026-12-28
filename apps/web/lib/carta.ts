// Shared by the server page and the client view of a carta digital. The shape
// mirrors PublicCarta in apps/engine/src/modules/carta.ts.

export interface Choice { name: string; price: number }
export interface OptionGroup { name: string; required: boolean; max: number; choices: Choice[] }
export interface Product {
  id: number; name: string; description: string; price: number; currency: string;
  image: string | null; soldOut: boolean; options: OptionGroup[];
}
export type Hours = ({ open: string; close: string } | null)[] | null;
export type Background = 'liso' | 'cuadros' | 'puntos' | 'diagonal' | 'foto';
export interface Carta {
  slug: string; url: string; preview: boolean; version: number;
  title: string; tagline: string; badge: string; color: string; accent: string | null;
  theme: 'light' | 'dark'; font: 'moderna' | 'audaz' | 'elegante';
  background: Background; layout: 'fotos' | 'cuadricula' | 'lista';
  notice: string; noticeMoving: boolean; promoTitle: string; promoText: string;
  hasLogo: boolean; cover: string | null; backgroundPhoto: string | null; phone: string; address: string;
  instagram: string; facebook: string; tiktok: string;
  delivery: boolean; pickup: boolean; deliveryNote: string;
  /** null = the store confirms the cost by WhatsApp. */
  deliveryFee: number | null;
  hours: Hours; ordersAfterHours: boolean;
  /** Where to pay, shown after ordering. Empty unless the store turned it on. */
  payments: { label: 'Yape' | 'Plin'; name: string; phone: string }[];
  /** "Hecho con WABOS" at the end. */
  madeWith: boolean;
  categories: { name: string; products: Product[] }[];
}

export const money = (n: number, currency = 'PEN') =>
  `${currency === 'PEN' ? 'S/' : currency === 'USD' ? '$' : currency} ${n.toFixed(2)}`;

export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ---------------------------------------------------------------------------
// Brand colour. The owner picks any colour; these keep it readable.

type RGB = [number, number, number];
const toRgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
const toHex = (c: RGB) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const luminance = (c: RGB) => {
  const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(toRgb(a)), luminance(toRgb(b))];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** Text on top of the brand colour. White unless it would really be hard to read. */
export const onColor = (brand: string) => (contrast(brand, '#ffffff') >= 3 ? '#ffffff' : '#161616');

/** The brand colour as text on `bg`, moved toward black or white until it passes AA. */
export function readableOn(brand: string, bg: string): string {
  const target: RGB = luminance(toRgb(bg)) > 0.4 ? [0, 0, 0] : [255, 255, 255];
  const base = toRgb(brand);
  for (let t = 0; t < 1; t += 0.05) {
    const c = toHex(base.map((v, i) => v + (target[i] - v) * t) as RGB);
    if (contrast(c, bg) >= 4.5) return c;
  }
  return toHex(target);
}

const mix = (a: string, b: string, t: number) => { const [x, y] = [toRgb(a), toRgb(b)]; return toHex(x.map((v, i) => v + (y[i] - v) * t) as RGB); };

/**
 * Every colour of the page, from the one or two the owner picked. The neutrals
 * lean slightly toward the brand, which is what keeps two stores from looking
 * like the same page with another logo.
 * Ajustes → Marca previews this: keep apps/dashboard/components/brand/look.ts equal.
 */
export function look(c: Pick<Carta, 'color' | 'accent' | 'theme' | 'background'>) {
  const dark = c.theme === 'dark';
  const bg = dark ? mix('#131211', c.color, 0.06) : mix('#fffdfa', c.color, 0.035);
  const surface = dark ? mix('#201e1d', c.color, 0.05) : '#ffffff';
  const accent = c.accent ?? c.color;
  const on = onColor(c.color);
  return {
    bg, surface, accent, on, brand: c.color, onAccent: onColor(accent),
    fg: dark ? '#f6f1ec' : '#1f1a17', muted: dark ? '#b3aaa3' : '#645b55',
    line: mix(dark ? '#38332f' : '#ebe5de', c.color, 0.08),
    brandText: readableOn(c.color, dark ? surface : bg),
    // The banner ends away from its text colour, so the text reads all the way across.
    brandEnd: on === '#ffffff' ? mix(c.color, '#140f0e', 0.72) : mix(c.color, '#ffffff', 0.4),
    pattern: pattern(c.background, c.color),
  };
}

function pattern(kind: Background, color: string): { image: string; size: string } | null {
  if (kind === 'cuadros') return { image: `linear-gradient(90deg, ${color}0c 50%, transparent 50%), linear-gradient(${color}0c 50%, transparent 50%)`, size: '44px 44px' };
  if (kind === 'puntos') return { image: `radial-gradient(${color}38 1.6px, transparent 2px)`, size: '20px 20px' };
  if (kind === 'diagonal') return { image: `repeating-linear-gradient(135deg, ${color}0e 0 14px, transparent 14px 28px)`, size: 'auto' };
  return null;
}

// ---------------------------------------------------------------------------
// Opening hours, always in Peru time whatever the phone says.

export const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

export function limaNow(at: number): { day: number; minute: number } {
  // Peru is UTC-5 all year.
  const d = new Date(at - 5 * 3600_000);
  return { day: d.getUTCDay(), minute: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

export function isOpen(hours: Hours, at: number): boolean {
  if (!hours) return true;
  const { day, minute } = limaNow(at);
  const today = hours[day];
  if (today) {
    const [o, c] = [minutes(today.open), minutes(today.close)];
    if (c > o ? minute >= o && minute < c : minute >= o) return true;
  }
  // Open past midnight: yesterday's shift may still be running.
  const prev = hours[(day + 6) % 7];
  return !!prev && minutes(prev.close) < minutes(prev.open) && minute < minutes(prev.close);
}

export function hour12(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`;
}

/** "hoy a las 5:30 p. m.", "mañana a las…", "el martes a las…"; null if it never opens. */
export function nextOpening(hours: Hours, at: number): string | null {
  if (!hours) return null;
  const { day, minute } = limaNow(at);
  for (let i = 0; i <= 7; i++) {
    const d = hours[(day + i) % 7];
    if (!d || (i === 0 && minutes(d.open) <= minute)) continue;
    const when = i === 0 ? 'hoy' : i === 1 ? 'mañana' : `el ${DAYS[(day + i) % 7].toLowerCase()}`;
    return `${when} a las ${hour12(d.open)}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Cart. Lines hold only what the customer chose; names and prices are always
// read from the current catalog, so a saved cart can't order at an old price.

export interface Line { key: string; productId: number; picks: string[][]; note: string; qty: number }
export interface PricedLine extends Line { product: Product; unit: number; total: number }

const round = (n: number) => Math.round(n * 100) / 100;

export function picksValid(product: Product, picks: string[][]): boolean {
  return product.options.every((g, i) => {
    const chosen = picks[i] ?? [];
    return (!g.required || chosen.length > 0) && (g.max === 0 || chosen.length <= g.max)
      && chosen.every((n) => g.choices.some((c) => c.name === n));
  }) && picks.length <= product.options.length;
}

export const unitPrice = (p: Product, picks: string[][]) => round(p.price + p.options.reduce((sum, g, i) =>
  sum + g.choices.filter((c) => (picks[i] ?? []).includes(c.name)).reduce((s, c) => s + c.price, 0), 0));

/** Drops lines whose product is gone, sold out or whose options changed. */
export function priceLines(lines: Line[], carta: Carta): PricedLine[] {
  const byId = new Map(carta.categories.flatMap((c) => c.products).map((p) => [p.id, p]));
  return lines.flatMap((l) => {
    const product = byId.get(l.productId);
    if (!product || product.soldOut || !picksValid(product, l.picks)) return [];
    const unit = unitPrice(product, l.picks);
    return [{ ...l, product, unit, total: round(unit * l.qty) }];
  });
}

export function totalText(lines: PricedLine[], fee = 0): string {
  const sums = new Map<string, number>();
  if (fee && lines.length) sums.set(lines[0].product.currency, fee);
  for (const l of lines) sums.set(l.product.currency, (sums.get(l.product.currency) ?? 0) + l.total);
  return sums.size === 0 ? money(0) : [...sums].map(([c, n]) => money(n, c)).join(' + ');
}

export interface Customer { name: string; mode: 'delivery' | 'pickup'; address: string; reference: string }

export const feeFor = (carta: Carta, who: Customer) => (who.mode === 'delivery' ? carta.deliveryFee : 0);

/** The body of POST /carta/[slug]/order. */
export interface OrderRequest {
  code: string; lines: Line[]; customer: Customer;
  /** The order this one corrects, if they came back to change it. */
  replaces?: string;
}

/** Ties the WhatsApp message to the registered order. No 0/O or 1/I/L: people read it aloud. */
export function newOrderCode(): string {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return [...crypto.getRandomValues(new Uint8Array(6))].map((b) => letters[b % letters.length]).join('');
}

/** The engine reads "Pedido #CODE" back (modules/carta-orders.ts). */
export function orderMessage(carta: Carta, lines: PricedLine[], who: Customer, code: string): string {
  const fee = feeFor(carta, who);
  const out = [`*Nuevo pedido · ${carta.title}*`, `Pedido #${code}`, ''];
  for (const l of lines) {
    out.push(`*${l.qty} x ${l.product.name}* — ${money(l.total, l.product.currency)}`);
    l.product.options.forEach((g, i) => {
      const chosen = g.choices.filter((c) => (l.picks[i] ?? []).includes(c.name));
      if (chosen.length) out.push(`   ${g.name}: ${chosen.map((c) => (c.price ? `${c.name} (+${money(c.price, l.product.currency)})` : c.name)).join(', ')}`);
    });
    if (l.note) out.push(`   Nota: ${l.note}`);
  }
  out.push('');
  if (fee === null) out.push('Delivery: por confirmar');
  else if (who.mode === 'delivery') out.push(`Delivery: ${fee ? money(fee, lines[0]?.product.currency) : 'gratis'}`);
  out.push(`*${fee === null ? 'Subtotal' : 'Total'}: ${totalText(lines, fee ?? 0)}*`, '', `Nombre: ${who.name}`);
  if (who.mode === 'delivery') {
    out.push('Entrega: Delivery', `Dirección: ${who.address}`);
    if (who.reference) out.push(`Referencia: ${who.reference}`);
  } else out.push('Entrega: Recojo en tienda');
  return out.join('\n');
}
