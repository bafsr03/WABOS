import { one, many } from '../db/index.js';
import { currentBusinessId } from '../context.js';
import { getSalesSettings } from './sales.js';
import { addDays, todayIn } from './sales-history.js';
import { getLowStockThreshold } from './inventory.js';

// Kardex (tarjeta de existencias valorizada) and restock insight.
//
// The kardex is not a second ledger: it is read from stock_movements, the one
// history adjustStock() writes, and valued with weighted average cost (costo
// promedio ponderado — what a Peruvian bodega's accountant expects, and what
// SUNAT's formato 13.1 accepts). Entries come in at what they cost; everything
// that goes out leaves at the running average; the balance is always
// "units × average".
//
// The shelf is the truth for quantity: when a movement's recorded stock_after
// disagrees with the running sum (stock is clamped at 0, so selling 3 of 2
// leaves 0, not −1), the balance follows stock_after and the row carries the
// drift, so a kardex never pretends to a quantity that isn't there.

const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

export interface KMovement {
  id: number;
  kind: 'entry' | 'sale' | 'void' | 'adjustment' | 'count' | 'import';
  origin: string;
  qty_delta: number;
  stock_after: number | null;
  unit_cost: number | null;
  ref_type: string;
  ref_id: number | null;
  note: string;
  moved_at: number;
  day: string;
  time: string;
}

export interface KLine { qty: number; unitCost: number; total: number }

export interface KardexRow {
  id: number | null;           // null for the synthetic pre-history row
  moved_at: number;
  day: string;
  time: string;
  kind: KMovement['kind'] | 'opening';
  origin: string;
  ref_type: string;
  ref_id: number | null;
  detail: string;
  note: string;
  in: KLine | null;
  out: KLine | null;
  balance: KLine;
  drift: number;               // units the shelf disagreed by (0 = none)
}

export interface KardexResult {
  opening: KLine;
  rows: KardexRow[];
  totals: { inQty: number; inTotal: number; outQty: number; outTotal: number };
  closing: KLine;
}

export function describeMovement(m: Pick<KMovement, 'kind' | 'origin' | 'ref_type' | 'ref_id' | 'note' | 'qty_delta'>): string {
  const ref = m.ref_id != null ? ` #${m.ref_id}` : '';
  // The quantity a product was created with, whatever kind recorded it.
  if (m.ref_type === 'product' && m.qty_delta > 0) return 'Stock inicial';
  switch (m.kind) {
    case 'entry': return m.note && m.note !== 'Recepción' ? m.note.replace(/^Recepción · /, `Compra${ref} · `) : `Compra${ref}`;
    case 'sale': return `Venta${ref}${m.origin === 'ai' ? ' · WhatsApp' : ''}`;
    case 'void': return `Devolución · venta anulada${ref}`;
    case 'count': return m.note ? `Conteo físico · ${m.note}` : 'Conteo físico';
    case 'import': return m.ref_type === 'product' ? 'Stock inicial' : 'Importación';
    case 'adjustment':
      if (m.ref_type === 'stock_entry') return `Anulación de compra${ref}`;
      if (m.ref_type === 'product') return 'Stock inicial';
      return m.note ? `Ajuste · ${m.note}` : 'Ajuste';
  }
}

const line = (qty: number, unitCost: number): KLine => ({ qty: r4(qty), unitCost: r4(unitCost), total: r2(qty * unitCost) });

// The whole kardex for one product. `movements` must be the product's entire
// history, oldest first: everything before `fromTs` folds into the opening
// balance, everything from `toTs` on is ignored.
export function buildKardex(input: {
  movements: KMovement[];
  fallbackCost: number;          // products.cost, for stock that predates any priced entry
  currentStock: number | null;   // for a product whose stock predates the history
  fromTs: number | null;         // inclusive, epoch seconds
  toTs: number | null;           // exclusive
}): KardexResult {
  const { movements, fallbackCost, fromTs, toTs } = input;
  let qty = 0;
  let value = 0;
  let avg = fallbackCost > 0 ? fallbackCost : 0;
  const entryCost = new Map<number, number>();
  const all: KardexRow[] = [];

  // Stock that existed before the first recorded movement: the first row's
  // stock_after minus its own delta. With no history at all, the current stock.
  const first = movements[0];
  const pre = first
    ? (first.stock_after != null ? first.stock_after - first.qty_delta : 0)
    : (input.currentStock ?? 0);
  if (pre > 0) {
    qty = pre;
    value = pre * avg;
    all.push({
      id: null, moved_at: first ? first.moved_at : 0, day: first?.day ?? '', time: first?.time ?? '',
      kind: 'opening', origin: 'system', ref_type: 'manual', ref_id: null,
      detail: 'Saldo anterior al registro', note: '',
      in: line(pre, avg), out: null, balance: line(qty, avg), drift: 0,
    });
  }

  for (const m of movements) {
    let inLine: KLine | null = null;
    let outLine: KLine | null = null;

    if (m.qty_delta > 0) {
      const c = m.kind === 'entry' && m.unit_cost != null ? m.unit_cost
        : m.unit_cost != null && m.unit_cost > 0 && m.kind !== 'void' ? m.unit_cost
        : avg;
      if (m.kind === 'entry' && m.ref_id != null) entryCost.set(m.ref_id, c);
      inLine = line(m.qty_delta, c);
      value += m.qty_delta * c;
      qty += m.qty_delta;
      avg = qty > 0 ? value / qty : c;
    } else {
      const outQty = -m.qty_delta;
      // A cancelled purchase leaves at what it came in at, not at the average.
      const c = m.ref_type === 'stock_entry' && m.ref_id != null && entryCost.has(m.ref_id) ? entryCost.get(m.ref_id)! : avg;
      outLine = line(outQty, c);
      value -= outQty * c;
      qty -= outQty;
      if (qty > 0) avg = value / qty;
      else value = 0;
    }

    let drift = 0;
    if (m.stock_after != null && Math.abs(m.stock_after - qty) > 1e-9) {
      drift = m.stock_after - qty;
      qty = m.stock_after;
      value = qty * avg;
    }
    if (qty <= 0) value = 0;

    all.push({
      id: m.id, moved_at: m.moved_at, day: m.day, time: m.time,
      kind: m.kind, origin: m.origin, ref_type: m.ref_type, ref_id: m.ref_id,
      detail: describeMovement(m), note: m.note,
      in: inLine, out: outLine,
      balance: { qty: r4(qty), unitCost: r4(avg), total: r2(value) },
      drift: r4(drift),
    });
  }

  const inPeriod = (row: KardexRow) => (fromTs == null || row.moved_at >= fromTs) && (toTs == null || row.moved_at < toTs);
  const before = all.filter((row) => fromTs != null && row.moved_at < fromTs);
  const rows = all.filter(inPeriod);
  const lastBefore = before[before.length - 1];
  const opening: KLine = lastBefore ? lastBefore.balance : { qty: 0, unitCost: r4(fallbackCost > 0 ? fallbackCost : 0), total: 0 };
  const closing: KLine = rows.length ? rows[rows.length - 1].balance : opening;

  const totals = rows.reduce((t, row) => ({
    inQty: t.inQty + (row.in?.qty ?? 0),
    inTotal: t.inTotal + (row.in?.total ?? 0),
    outQty: t.outQty + (row.out?.qty ?? 0),
    outTotal: t.outTotal + (row.out?.total ?? 0),
  }), { inQty: 0, inTotal: 0, outQty: 0, outTotal: 0 });

  return {
    opening, rows, closing,
    totals: { inQty: r4(totals.inQty), inTotal: r2(totals.inTotal), outQty: r4(totals.outQty), outTotal: r2(totals.outTotal) },
  };
}

/* ------------------------------------------------------------------ periods */

export type KardexPeriod = 'month' | 'prev' | '30d' | 'all';

const lastDayOfMonth = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

// Kardex periods are calendar months by default — that's how it gets filed.
export function resolveKardexPeriod(
  q: { period?: KardexPeriod; month?: string; from?: string; to?: string },
  today: string,
): { from: string | null; to: string | null } {
  if (q.from || q.to) return { from: q.from ?? null, to: q.to ?? null };
  if (q.month && /^\d{4}-\d{2}$/.test(q.month)) {
    const last = lastDayOfMonth(q.month);
    return { from: `${q.month}-01`, to: last > today ? today : last };
  }
  switch (q.period ?? 'month') {
    case 'prev': {
      const prev = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
      return { from: `${prev}-01`, to: lastDayOfMonth(prev) };
    }
    case '30d': return { from: addDays(today, -29), to: today };
    case 'all': return { from: null, to: null };
    case 'month':
    default: return { from: `${today.slice(0, 7)}-01`, to: today };
  }
}

const safeTz = (tz: string) => tz.replace(/[^A-Za-z0-9_/+-]/g, '');

export interface KardexProduct {
  id: number; name: string; sku: string | null; category: string; image_path: string | null;
  price: number; cost: number | null; stock: number | null; track_stock: number; min_stock: number | null;
}

export async function getKardex(productId: number, q: { period?: KardexPeriod; month?: string; from?: string; to?: string }) {
  const biz = currentBusinessId();
  const product = await one<KardexProduct>(
    `SELECT id, name, sku, category, image_path, price, cost, stock, track_stock, min_stock
       FROM products WHERE id = $1 AND business_id = $2`,
    [productId, biz],
  );
  if (!product) return null;

  const { timezone } = await getSalesSettings();
  const tz = `'${safeTz(timezone)}'`;
  const today = todayIn(timezone);
  const { from, to } = resolveKardexPeriod(q, today);
  const bounds = await one<{ f: number | null; t: number | null }>(
    `SELECT CASE WHEN $1::text IS NULL THEN NULL ELSE extract(epoch from ($1::date::timestamp AT TIME ZONE ${tz}))::bigint END AS f,
            CASE WHEN $2::text IS NULL THEN NULL ELSE extract(epoch from (($2::date + 1)::timestamp AT TIME ZONE ${tz}))::bigint END AS t`,
    [from, to],
  );
  const movements = await many<KMovement>(
    `SELECT m.id, m.kind, m.origin, m.qty_delta, m.stock_after, m.unit_cost, m.ref_type, m.ref_id, m.note, m.moved_at,
            to_char(to_timestamp(m.moved_at) AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day,
            to_char(to_timestamp(m.moved_at) AT TIME ZONE ${tz}, 'HH24:MI') AS time
       FROM stock_movements m
      WHERE m.business_id = $1 AND m.product_id = $2
      ORDER BY m.moved_at, m.id`,
    [biz, productId],
  );

  const k = buildKardex({
    movements,
    fallbackCost: product.cost ?? 0,
    currentStock: product.track_stock === 1 ? product.stock : null,
    fromTs: bounds?.f ?? null,
    toTs: bounds?.t ?? null,
  });

  // A period that reaches today must end on what the shelf says. If it doesn't,
  // stock moved outside the history (before it existed, or by a direct edit) and
  // a physical count is the honest fix.
  const reachesToday = to == null || to >= today;
  const shelf = product.track_stock === 1 ? (product.stock ?? 0) : null;
  const mismatch = reachesToday && shelf != null && Math.abs(k.closing.qty - shelf) > 1e-9 ? shelf - k.closing.qty : 0;

  return { product, method: 'promedio' as const, from, to, today, ...k, shelfStock: shelf, mismatch };
}

/* ------------------------------------------------------------------ restock */

export const COVER_DAYS = 14;  // a restock should last about two weeks
export const SOON_DAYS = 7;    // "se acaba esta semana"

export interface RestockInput {
  id: number; name: string; sku: string | null; category: string; image_path: string | null;
  price: number; cost: number | null; stock: number; min_stock: number | null;
  sold_window: number;            // units sold (completed sales) in the window
  window_days: number;            // how many days that window really covers
  last_supplier: string | null; last_cost: number | null; last_qty: number | null; last_received_at: number | null;
  out_since: number | null;       // when the shelf last hit zero
}

export type RestockStatus = 'out' | 'low' | 'soon' | 'ok';

export interface RestockInsight extends RestockInput {
  min: number;                    // effective minimum (own or the business threshold)
  perDay: number;                 // average units sold per day
  daysLeft: number | null;        // at that pace; null when it isn't selling
  status: RestockStatus;
  suggestedQty: number;
}

// Pure: what to restock and how much. The target is the minimum plus two weeks
// of sales at the recent pace (never less than twice the minimum), so a slow
// product isn't over-bought and a fast one isn't bought for three days.
export function computeRestock(rows: RestockInput[], threshold: number): RestockInsight[] {
  const order: Record<RestockStatus, number> = { out: 0, low: 1, soon: 2, ok: 3 };
  return rows.map((p) => {
    const min = p.min_stock ?? threshold;
    const perDay = p.window_days > 0 ? p.sold_window / p.window_days : 0;
    const daysLeft = perDay > 0 ? p.stock / perDay : null;
    const status: RestockStatus = p.stock <= 0 ? 'out'
      : p.stock <= min ? 'low'
      : daysLeft != null && daysLeft <= SOON_DAYS ? 'soon'
      : 'ok';
    const target = Math.max(min + Math.ceil(perDay * COVER_DAYS), min * 2, 1);
    const suggestedQty = Math.max(0, Math.ceil(target - p.stock));
    return { ...p, min, perDay: r2(perDay), daysLeft: daysLeft == null ? null : Math.round(daysLeft * 10) / 10, status, suggestedQty };
  }).sort((a, b) => order[a.status] - order[b.status]
    || (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity)
    || b.perDay - a.perDay
    || a.name.localeCompare(b.name, 'es'));
}

export async function getRestockInsights(): Promise<{ threshold: number; coverDays: number; items: RestockInsight[] }> {
  const biz = currentBusinessId();
  const threshold = await getLowStockThreshold();
  const rows = await many<RestockInput>(
    `WITH first_move AS (
       SELECT product_id, MIN(moved_at) AS at FROM stock_movements WHERE business_id = $1 GROUP BY product_id
     ), sold AS (
       SELECT si.product_id, SUM(si.qty)::float8 AS qty
         FROM sale_items si JOIN sales s ON s.id = si.sale_id
        WHERE s.business_id = $1 AND s.status = 'completed' AND si.product_id IS NOT NULL
          AND s.sold_at >= extract(epoch from now())::bigint - 30 * 86400
        GROUP BY si.product_id
     ), last_entry AS (
       SELECT DISTINCT ON (i.product_id) i.product_id, e.supplier, i.unit_cost, i.qty, e.received_at
         FROM stock_entry_items i JOIN stock_entries e ON e.id = i.entry_id
        WHERE e.business_id = $1 AND e.status = 'applied' AND i.product_id IS NOT NULL
        ORDER BY i.product_id, e.received_at DESC, e.id DESC
     ), out_since AS (
       SELECT product_id, MAX(moved_at) AS at FROM stock_movements
        WHERE business_id = $1 AND stock_after = 0 GROUP BY product_id
     )
     SELECT p.id, p.name, p.sku, p.category, p.image_path, p.price, p.cost,
            COALESCE(p.stock, 0)::float8 AS stock, p.min_stock,
            COALESCE(sold.qty, 0)::float8 AS sold_window,
            -- A product tracked for a week has a week of pace, not a month.
            GREATEST(7, LEAST(30, ceil((extract(epoch from now()) - COALESCE(fm.at, extract(epoch from now()) - 30 * 86400)) / 86400.0)))::float8 AS window_days,
            NULLIF(le.supplier, '') AS last_supplier, le.unit_cost AS last_cost, le.qty AS last_qty, le.received_at AS last_received_at,
            CASE WHEN COALESCE(p.stock, 0) <= 0 THEN os.at END AS out_since
       FROM products p
       LEFT JOIN first_move fm ON fm.product_id = p.id
       LEFT JOIN sold ON sold.product_id = p.id
       LEFT JOIN last_entry le ON le.product_id = p.id
       LEFT JOIN out_since os ON os.product_id = p.id
      WHERE p.business_id = $1 AND p.active = 1 AND p.track_stock = 1`,
    [biz],
  );
  return { threshold, coverDays: COVER_DAYS, items: computeRestock(rows, threshold) };
}

export async function setMinStock(productId: number, minStock: number | null): Promise<boolean> {
  const row = await one<{ id: number }>(
    'UPDATE products SET min_stock = $1 WHERE id = $2 AND business_id = $3 RETURNING id',
    [minStock, productId, currentBusinessId()],
  );
  return !!row;
}
