import { many, one } from '../db/index.js';
import { currentBusinessId } from '../context.js';
import { getSalesSettings } from './sales.js';

// Sales history: every sale ever rung up, newest first, with what was in it.
//
// The register's own list only ever showed today, and the Caja page only showed
// a day's amounts — so "¿qué vendí el martes?" had no answer anywhere. This reads
// across days, filtered by period, payment method and a free-text search that
// looks inside the sale (product names, customer, note, #id), and pages with a
// keyset cursor so a store with years of sales scrolls as fast as one with a week.
//
// Days are the shopkeeper's days (business timezone), resolved here on the
// server: the phone's clock is not the shop's clock.

export type HistoryRange = 'today' | 'yesterday' | '7d' | '30d' | 'all';
export const HISTORY_RANGES: HistoryRange[] = ['today', 'yesterday', '7d', '30d', 'all'];

export interface HistoryFilter {
  range?: HistoryRange;
  day?: string;                         // YYYY-MM-DD — overrides range
  q?: string;
  method?: string;
  channel?: 'pos' | 'whatsapp' | 'ai';
}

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
  day: string;   // YYYY-MM-DD in the business timezone
  time: string;  // HH:MM in the business timezone
  items: HistorySaleItem[];
}

export interface HistorySummary {
  from: string | null;
  to: string | null;
  today: string;
  count: number;           // completed sales
  gross: number;
  net: number;
  fees: number;
  discount: number;
  voidCount: number;
  linelessCount: number;   // completed sales with no products (WhatsApp charges)
  byDay: { day: string; count: number; gross: number }[];
  byMethod: { method: string; count: number; total: number }[];
  products: { product_id: number | null; name: string; qty: number; total: number; sales: number; image_path: string | null }[];
}

/* ------------------------------------------------------------- pure helpers */

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// A period → an inclusive [from, to] pair of business-local days. null = unbounded.
export function resolveRange(f: Pick<HistoryFilter, 'range' | 'day'>, today: string): { from: string | null; to: string | null } {
  if (f.day && DAY_RE.test(f.day)) return { from: f.day, to: f.day };
  switch (f.range ?? '7d') {
    case 'today': return { from: today, to: today };
    case 'yesterday': { const y = addDays(today, -1); return { from: y, to: y }; }
    case '30d': return { from: addDays(today, -29), to: today };
    case 'all': return { from: null, to: null };
    case '7d':
    default: return { from: addDays(today, -6), to: today };
  }
}

// Lowercase, accents off — "cafe" finds "Café", "pina" finds "Piña". The SQL side
// folds the column the same way with translate() (see FOLD).
export function foldText(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}
const FOLD = (col: string) =>
  `translate(lower(${col}), 'áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc')`;

export function likePattern(q: string): string | null {
  const t = foldText(q.trim());
  if (!t) return null;
  return `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// "#123" or a bare "123" can also mean the sale number printed on the receipt.
export function saleIdFromQuery(q: string): number | null {
  const m = q.trim().match(/^#?(\d{1,12})$/);
  return m ? Number(m[1]) : null;
}

// The cursor is the last row's (sold_at, id): stable under inserts, unlike OFFSET.
export function encodeCursor(s: { sold_at: number; id: number }): string {
  return `${s.sold_at}.${s.id}`;
}
export function decodeCursor(c: string | undefined | null): { soldAt: number; id: number } | null {
  const m = c?.match(/^(\d+)\.(\d+)$/);
  return m ? { soldAt: Number(m[1]), id: Number(m[2]) } : null;
}

const safeTz = (tz: string) => tz.replace(/[^A-Za-z0-9_/+-]/g, '');

export function todayIn(tz: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// WHERE for every history query. Callers alias sales as `s` and LEFT JOIN
// contacts as `c`. The bounds compare raw sold_at against the day's edges in the
// business timezone, so the (business_id, sold_at) index does the work.
export function buildHistoryWhere(f: HistoryFilter, tz: string, businessId: number, today: string) {
  const params: unknown[] = [businessId];
  const add = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const zone = `'${safeTz(tz)}'`;
  const parts = ['s.business_id = $1'];

  const { from, to } = resolveRange(f, today);
  if (from) parts.push(`s.sold_at >= extract(epoch from (${add(from)}::date::timestamp AT TIME ZONE ${zone}))::bigint`);
  if (to) parts.push(`s.sold_at < extract(epoch from ((${add(to)}::date + 1)::timestamp AT TIME ZONE ${zone}))::bigint`);
  if (f.method) parts.push(`s.payment_method = ${add(f.method)}`);
  if (f.channel) parts.push(`s.channel = ${add(f.channel)}`);

  const pattern = f.q ? likePattern(f.q) : null;
  if (pattern) {
    const p = add(pattern);
    const id = saleIdFromQuery(f.q!);
    parts.push(`(EXISTS (SELECT 1 FROM sale_items qi WHERE qi.sale_id = s.id AND ${FOLD('qi.name')} LIKE ${p})
      OR ${FOLD("coalesce(c.name, '')")} LIKE ${p}
      OR ${FOLD('s.note')} LIKE ${p}${id != null ? ` OR s.id = ${add(id)}` : ''})`);
  }
  return { sql: parts.join(' AND '), params, from, to, zone };
}

/* ------------------------------------------------------------------ queries */

export async function listSalesHistory(
  f: HistoryFilter,
  opts: { cursor?: string | null; limit?: number } = {},
): Promise<{ sales: HistorySale[]; nextCursor: string | null }> {
  const { timezone } = await getSalesSettings();
  const today = todayIn(timezone);
  const limit = Math.min(Math.max(opts.limit ?? 40, 1), 100);
  const w = buildHistoryWhere(f, timezone, currentBusinessId(), today);
  const params = [...w.params];
  let where = w.sql;
  const cursor = decodeCursor(opts.cursor);
  if (cursor) {
    params.push(cursor.soldAt, cursor.id);
    where += ` AND (s.sold_at, s.id) < ($${params.length - 1}::bigint, $${params.length}::bigint)`;
  }
  params.push(limit + 1);

  const rows = await many<HistorySale>(
    `SELECT s.id, s.status, s.channel, s.subtotal, s.discount, s.total, s.fee_amount, s.net,
            s.payment_method, s.note, s.created_by, s.sold_at, c.name AS contact_name,
            COALESCE((SELECT d.series || '-' || d.number FROM sunat_documents d WHERE d.sale_id = s.id AND d.status IN ('issued', 'voiding')),
                     (SELECT d.series || '-' || lpad(d.number::text, 8, '0') FROM sale_documents d WHERE d.sale_id = s.id)) AS document_code,
            (SELECT d.doc_type FROM sunat_documents d WHERE d.sale_id = s.id AND d.status IN ('issued', 'voiding')) AS sunat_type,
            to_char(to_timestamp(s.sold_at) AT TIME ZONE ${w.zone}, 'YYYY-MM-DD') AS day,
            to_char(to_timestamp(s.sold_at) AT TIME ZONE ${w.zone}, 'HH24:MI') AS time,
            COALESCE((
              SELECT json_agg(json_build_object(
                       'product_id', si.product_id, 'name', si.name, 'qty', si.qty,
                       'unit_price', si.unit_price, 'line_total', si.line_total,
                       'image_path', p.image_path) ORDER BY si.id)
                FROM sale_items si LEFT JOIN products p ON p.id = si.product_id
               WHERE si.sale_id = s.id
            ), '[]'::json) AS items
       FROM sales s
       LEFT JOIN contacts c ON c.id = s.contact_id
      WHERE ${where}
      ORDER BY s.sold_at DESC, s.id DESC
      LIMIT $${params.length}`,
    params,
  );
  const more = rows.length > limit;
  const sales = more ? rows.slice(0, limit) : rows;
  return { sales, nextCursor: more ? encodeCursor(sales[sales.length - 1]) : null };
}

export async function getSalesHistorySummary(f: HistoryFilter): Promise<HistorySummary> {
  const { timezone } = await getSalesSettings();
  const today = todayIn(timezone);
  const w = buildHistoryWhere(f, timezone, currentBusinessId(), today);
  const from = `FROM sales s LEFT JOIN contacts c ON c.id = s.contact_id WHERE ${w.sql}`;
  const done = `s.status = 'completed'`;

  const [totals, byDay, byMethod, products] = await Promise.all([
    one<{ count: number; gross: number; net: number; fees: number; discount: number; void_count: number; lineless: number }>(
      `SELECT COUNT(*) FILTER (WHERE ${done})::int AS count,
              round(COALESCE(SUM(s.total) FILTER (WHERE ${done}), 0)::numeric, 2)::float8 AS gross,
              round(COALESCE(SUM(s.net) FILTER (WHERE ${done}), 0)::numeric, 2)::float8 AS net,
              round(COALESCE(SUM(s.fee_amount) FILTER (WHERE ${done}), 0)::numeric, 2)::float8 AS fees,
              round(COALESCE(SUM(s.discount) FILTER (WHERE ${done}), 0)::numeric, 2)::float8 AS discount,
              COUNT(*) FILTER (WHERE s.status = 'void')::int AS void_count,
              COUNT(*) FILTER (WHERE ${done} AND NOT EXISTS (SELECT 1 FROM sale_items li WHERE li.sale_id = s.id))::int AS lineless
         ${from}`,
      w.params,
    ),
    many<{ day: string; count: number; gross: number }>(
      `SELECT to_char(to_timestamp(s.sold_at) AT TIME ZONE ${w.zone}, 'YYYY-MM-DD') AS day,
              COUNT(*) FILTER (WHERE ${done})::int AS count,
              round(COALESCE(SUM(s.total) FILTER (WHERE ${done}), 0)::numeric, 2)::float8 AS gross
         ${from}
        GROUP BY 1 ORDER BY 1 DESC LIMIT 400`,
      w.params,
    ),
    many<{ method: string; count: number; total: number }>(
      `SELECT s.payment_method AS method, COUNT(*)::int AS count, round(COALESCE(SUM(s.total), 0)::numeric, 2)::float8 AS total
         ${from} AND ${done}
        GROUP BY s.payment_method ORDER BY total DESC`,
      w.params,
    ),
    // What left the shelves. Catalog lines group by product (one row even if it
    // was renamed); free-text lines group by their name.
    many<HistorySummary['products'][number]>(
      `SELECT MIN(si.product_id) AS product_id,
              COALESCE(MAX(p.name), MAX(si.name)) AS name,
              round(SUM(si.qty)::numeric, 3)::float8 AS qty,
              round(SUM(si.line_total)::numeric, 2)::float8 AS total,
              COUNT(DISTINCT s.id)::int AS sales,
              MAX(p.image_path) AS image_path
         FROM sale_items si
         JOIN sales s ON s.id = si.sale_id
         LEFT JOIN contacts c ON c.id = s.contact_id
         LEFT JOIN products p ON p.id = si.product_id
        WHERE ${w.sql} AND ${done}
        GROUP BY CASE WHEN si.product_id IS NOT NULL THEN 'p' || si.product_id ELSE 'n:' || lower(si.name) END
        ORDER BY qty DESC, total DESC
        LIMIT 200`,
      w.params,
    ),
  ]);

  const t = totals ?? { count: 0, gross: 0, net: 0, fees: 0, discount: 0, void_count: 0, lineless: 0 };
  return {
    from: w.from, to: w.to, today,
    count: t.count, gross: t.gross, net: t.net, fees: t.fees, discount: t.discount,
    voidCount: t.void_count, linelessCount: t.lineless,
    byDay, byMethod, products,
  };
}
