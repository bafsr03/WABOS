import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Sales history: days are the shop's days (America/Lima), the list pages without
// skipping or repeating a sale, the search looks inside the sale, and the summary
// says what left the shelves — counting only sales that still stand.
//
// Every engine module is imported dynamically, after useTempSchema(): a static
// import would build the pool against the default schema and these tests would
// write into (and DELETE FROM) whatever database DATABASE_URL points at.

let schema: string;
let db: typeof import('../db/index.js');
let sales: typeof import('./sales.js');
let history: typeof import('./sales-history.js');
let ctx: typeof import('../context.js');

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  sales = await import('./sales.js');
  history = await import('./sales-history.js');
  ctx = await import('../context.js');
  await db.none("INSERT INTO businesses (id, name) VALUES (2, 'Otra tienda') ON CONFLICT DO NOTHING");
});

afterAll(async () => { await db.pool.end(); await dropTempSchema(schema); });

describe('pure helpers', () => {
  it('adds days across month and year edges', () => {
    expect(history.addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(history.addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(history.addDays('2028-03-01', -1)).toBe('2028-02-29');
  });

  it('resolves periods to inclusive day bounds', () => {
    const today = '2026-12-16';
    expect(history.resolveRange({ range: 'today' }, today)).toEqual({ from: today, to: today });
    expect(history.resolveRange({ range: 'yesterday' }, today)).toEqual({ from: '2026-12-15', to: '2026-12-15' });
    expect(history.resolveRange({ range: '7d' }, today)).toEqual({ from: '2026-12-10', to: today });
    expect(history.resolveRange({ range: '30d' }, today)).toEqual({ from: '2026-11-17', to: today });
    expect(history.resolveRange({ range: 'all' }, today)).toEqual({ from: null, to: null });
    expect(history.resolveRange({}, today)).toEqual({ from: '2026-12-10', to: today });
    // A specific day wins over the period.
    expect(history.resolveRange({ range: 'all', day: '2026-01-05' }, today)).toEqual({ from: '2026-01-05', to: '2026-01-05' });
  });

  it('folds accents and escapes LIKE wildcards', () => {
    expect(history.foldText('Café Piña')).toBe('cafe pina');
    expect(history.likePattern('  ')).toBeNull();
    expect(history.likePattern('Café')).toBe('%cafe%');
    expect(history.likePattern('50%_off')).toBe('%50\\%\\_off%');
  });

  it('reads a sale number from "#123" or "123" only', () => {
    expect(history.saleIdFromQuery('#123')).toBe(123);
    expect(history.saleIdFromQuery(' 45 ')).toBe(45);
    expect(history.saleIdFromQuery('inca 500')).toBeNull();
  });

  it('round-trips the cursor and rejects junk', () => {
    expect(history.decodeCursor(history.encodeCursor({ sold_at: 1765900000, id: 42 }))).toEqual({ soldAt: 1765900000, id: 42 });
    expect(history.decodeCursor('1;DROP')).toBeNull();
    expect(history.decodeCursor(undefined)).toBeNull();
  });
});



beforeEach(async () => {
  await db.none('DELETE FROM sale_items');
  await db.none('DELETE FROM sales');
  await db.none('DELETE FROM stock_movements');
  await db.none('DELETE FROM products');
  await db.none('DELETE FROM contacts');
});

// Lima is UTC−5 all year (no DST).
const limaEpoch = (day: string, hhmm: string) => {
  const [y, m, d] = day.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  return Date.UTC(y, m - 1, d, h + 5, min) / 1000;
};

async function sell(day: string, hhmm: string, items: { name: string; qty: number; price: number; productId?: number | null }[], over: { method?: string; contactId?: number; discount?: number } = {}) {
  const sale = await sales.createSale({
    items: items.map((i) => ({ productId: i.productId ?? null, name: i.name, qty: i.qty, unitPrice: i.price })),
    paymentMethod: over.method ?? 'cash',
    discount: over.discount,
    contactId: over.contactId ?? null,
  });
  await db.none('UPDATE sales SET sold_at = $1 WHERE id = $2', [limaEpoch(day, hhmm), sale.id]);
  return sale;
}

describe('listSalesHistory', () => {
  it('returns each sale with its items, time and local day — a late-night sale stays on its own day', async () => {
    // 23:30 in Lima is already 04:30 UTC the next day.
    await sell('2026-12-10', '23:30', [{ name: 'Inca Kola 500 ml', qty: 2, price: 3.5 }]);
    const { sales: rows } = await history.listSalesHistory({ day: '2026-12-10' });
    expect(rows).toHaveLength(1);
    expect(rows[0].day).toBe('2026-12-10');
    expect(rows[0].time).toBe('23:30');
    expect(rows[0].items).toEqual([
      expect.objectContaining({ name: 'Inca Kola 500 ml', qty: 2, unit_price: 3.5, line_total: 7 }),
    ]);
    expect((await history.listSalesHistory({ day: '2026-12-11' })).sales).toHaveLength(0);
  });

  it('pages newest-first with a cursor, never skipping or repeating a sale', async () => {
    // Three share the same second: the id breaks the tie.
    const ids: number[] = [];
    for (let i = 0; i < 5; i++) ids.push((await sell('2026-12-12', i < 3 ? '10:00' : `1${i}:00`, [{ name: `P${i}`, qty: 1, price: 1 }])).id);
    const seen: number[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof history.listSalesHistory>> = await history.listSalesHistory({ range: 'all' }, { cursor, limit: 2 });
      seen.push(...page.sales.map((s) => s.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect(seen.slice(0, 2)).toEqual([ids[4], ids[3]]);
  });

  it('searches inside the sale: product names (accent-blind), customer, and #id', async () => {
    const c = (await db.one<{ id: number }>("INSERT INTO contacts (jid, phone, name) VALUES ('51999@s', '51999', 'María Pérez') RETURNING id"))!;
    const a = await sell('2026-12-13', '09:00', [{ name: 'Café pasado', qty: 1, price: 4 }]);
    const b = await sell('2026-12-13', '10:00', [{ name: 'Pan', qty: 6, price: 0.3 }], { contactId: c.id });
    await sell('2026-12-13', '11:00', [{ name: 'Galleta', qty: 1, price: 1 }]);
    const ids = async (q: string) => (await history.listSalesHistory({ range: 'all', q })).sales.map((s) => s.id);
    expect(await ids('cafe')).toEqual([a.id]);
    expect(await ids('maria')).toEqual([b.id]);
    expect(await ids(`#${b.id}`)).toEqual([b.id]);
    expect(await ids('100%')).toEqual([]);
  });

  it('filters by payment method and never shows another business', async () => {
    await sell('2026-12-14', '09:00', [{ name: 'A', qty: 1, price: 5 }], { method: 'yape' });
    await sell('2026-12-14', '10:00', [{ name: 'B', qty: 1, price: 5 }], { method: 'cash' });
    await ctx.runWithBusiness(2, () => sell('2026-12-14', '11:00', [{ name: 'Ajeno', qty: 1, price: 99 }]));
    const yape = await history.listSalesHistory({ range: 'all', method: 'yape' });
    expect(yape.sales.map((s) => s.items[0].name)).toEqual(['A']);
    const all = await history.listSalesHistory({ range: 'all' });
    expect(all.sales.map((s) => s.items[0].name)).toEqual(['B', 'A']);
  });
});

describe('getSalesHistorySummary', () => {
  it('totals the period, per day and per product — voided sales listed but not counted', async () => {
    const p = (await db.one<{ id: number }>(
      "INSERT INTO products (business_id, name, price, cost, stock, track_stock) VALUES (1,'Inca Kola',3.5,2,50,1) RETURNING id",
    ))!;
    await sell('2026-12-10', '09:00', [{ name: 'Inca Kola', qty: 2, price: 3.5, productId: p.id }, { name: 'Bolsa', qty: 1, price: 0.5 }]);
    await sell('2026-12-11', '09:00', [{ name: 'Inca Kola', qty: 1, price: 3.5, productId: p.id }], { discount: 0.5, method: 'yape' });
    const voided = await sell('2026-12-11', '10:00', [{ name: 'Inca Kola', qty: 10, price: 3.5, productId: p.id }]);
    await sales.voidSale(voided.id);
    // A product renamed after the sale still groups as one row, under its current name.
    await db.none("UPDATE products SET name = 'Inca Kola 500 ml' WHERE id = $1", [p.id]);

    const s = await history.getSalesHistorySummary({ range: 'all' });
    expect(s.count).toBe(2);
    expect(s.gross).toBe(10.5);  // 7.5 + (3.5 − 0.5)
    expect(s.discount).toBe(0.5);
    expect(s.voidCount).toBe(1);
    expect(s.byDay).toEqual([
      { day: '2026-12-11', count: 1, gross: 3 },
      { day: '2026-12-10', count: 1, gross: 7.5 },
    ]);
    expect(s.byMethod).toEqual(expect.arrayContaining([
      { method: 'cash', count: 1, total: 7.5 },
      { method: 'yape', count: 1, total: 3 },
    ]));
    expect(s.products[0]).toEqual(expect.objectContaining({ product_id: p.id, name: 'Inca Kola 500 ml', qty: 3, sales: 2 }));
    expect(s.products[1]).toEqual(expect.objectContaining({ product_id: null, name: 'Bolsa', qty: 1 }));

    const oneDay = await history.getSalesHistorySummary({ day: '2026-12-10' });
    expect(oneDay.count).toBe(1);
    expect(oneDay.from).toBe('2026-12-10');
  });

  it('counts paid WhatsApp sales that carry no products', async () => {
    await sell('2026-12-15', '09:00', [{ name: 'X', qty: 1, price: 2 }]);
    const lineless = await sell('2026-12-15', '10:00', [{ name: 'tmp', qty: 1, price: 20 }]);
    await db.none('DELETE FROM sale_items WHERE sale_id = $1', [lineless.id]);
    const s = await history.getSalesHistorySummary({ day: '2026-12-15' });
    expect(s.linelessCount).toBe(1);
    expect(s.count).toBe(2);
  });
});
