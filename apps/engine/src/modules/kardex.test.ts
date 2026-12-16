import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';
import type { KMovement } from './kardex.js';

// Kardex valorizado: weighted average cost in, average out, the shelf wins on
// quantity, a cancelled purchase leaves at what it cost, and a period folds
// everything before it into the opening balance. Restock: what's out comes
// first and the suggestion covers two weeks at the recent pace.
//
// Engine modules are imported dynamically, after useTempSchema(): a static
// import would bind the pool to the default schema of DATABASE_URL.

let schema: string;
let db: typeof import('../db/index.js');
let k: typeof import('./kardex.js');
let inventory: typeof import('./inventory.js');
let sales: typeof import('./sales.js');
let events: typeof import('../events.js');

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  k = await import('./kardex.js');
  inventory = await import('./inventory.js');
  sales = await import('./sales.js');
  events = await import('../events.js');
});

afterAll(async () => { await db.pool.end(); await dropTempSchema(schema); });

let seq = 0;
const mv = (over: Partial<KMovement>): KMovement => {
  seq += 1;
  return {
    id: seq, kind: 'adjustment', origin: 'dashboard', qty_delta: 1, stock_after: null, unit_cost: null,
    ref_type: 'manual', ref_id: null, note: '', moved_at: 1000 + seq, day: '2026-12-01', time: '10:00', ...over,
  };
};

describe('buildKardex (pure)', () => {
  it('values entries at cost and every exit at the running weighted average', () => {
    const r = k.buildKardex({
      movements: [
        mv({ kind: 'entry', qty_delta: 10, unit_cost: 2, stock_after: 10, ref_type: 'stock_entry', ref_id: 1 }),
        mv({ kind: 'sale', qty_delta: -4, stock_after: 6, ref_type: 'sale', ref_id: 7 }),
        mv({ kind: 'entry', qty_delta: 10, unit_cost: 3, stock_after: 16, ref_type: 'stock_entry', ref_id: 2 }),
        mv({ kind: 'sale', qty_delta: -6, stock_after: 10, ref_type: 'sale', ref_id: 8 }),
      ],
      fallbackCost: 0, currentStock: 10, fromTs: null, toTs: null,
    });
    expect(r.rows.map((x) => x.balance)).toEqual([
      { qty: 10, unitCost: 2, total: 20 },
      { qty: 6, unitCost: 2, total: 12 },
      { qty: 16, unitCost: 2.625, total: 42 },
      { qty: 10, unitCost: 2.625, total: 26.25 },
    ]);
    expect(r.rows[3].out).toEqual({ qty: 6, unitCost: 2.625, total: 15.75 });
    expect(r.totals).toEqual({ inQty: 20, inTotal: 50, outQty: 10, outTotal: 23.75 });
    expect(r.rows[1].detail).toBe('Venta #7');
    expect(k.describeMovement({ kind: 'count', origin: 'dashboard', ref_type: 'product', ref_id: 3, note: 'Stock inicial', qty_delta: 40 })).toBe('Stock inicial');
    expect(k.describeMovement({ kind: 'void', origin: 'dashboard', ref_type: 'sale', ref_id: 9, note: '', qty_delta: 2 })).toBe('Devolución · venta anulada #9');
  });

  it('follows the shelf when a sale took more than there was, and says by how much', () => {
    const r = k.buildKardex({
      movements: [
        mv({ kind: 'entry', qty_delta: 2, unit_cost: 5, stock_after: 2 }),
        mv({ kind: 'sale', qty_delta: -3, stock_after: 0 }),
      ],
      fallbackCost: 0, currentStock: 0, fromTs: null, toTs: null,
    });
    expect(r.rows[1].balance).toEqual({ qty: 0, unitCost: 5, total: 0 });
    expect(r.rows[1].drift).toBe(1);
  });

  it('opens with the stock that predates the history, valued at the catalog cost', () => {
    const r = k.buildKardex({
      movements: [mv({ kind: 'sale', qty_delta: -1, stock_after: 9 })],
      fallbackCost: 1.5, currentStock: 9, fromTs: null, toTs: null,
    });
    expect(r.rows[0]).toEqual(expect.objectContaining({ kind: 'opening', id: null, in: { qty: 10, unitCost: 1.5, total: 15 } }));
    expect(r.closing).toEqual({ qty: 9, unitCost: 1.5, total: 13.5 });
  });

  it('cancels a purchase at what it cost, not at the average', () => {
    const r = k.buildKardex({
      movements: [
        mv({ kind: 'entry', qty_delta: 10, unit_cost: 2, stock_after: 10, ref_type: 'stock_entry', ref_id: 1 }),
        mv({ kind: 'entry', qty_delta: 10, unit_cost: 4, stock_after: 20, ref_type: 'stock_entry', ref_id: 2 }),
        mv({ kind: 'adjustment', qty_delta: -10, stock_after: 10, ref_type: 'stock_entry', ref_id: 2 }),
      ],
      fallbackCost: 0, currentStock: 10, fromTs: null, toTs: null,
    });
    expect(r.rows[2].out).toEqual({ qty: 10, unitCost: 4, total: 40 });
    expect(r.closing).toEqual({ qty: 10, unitCost: 2, total: 20 });
    expect(r.rows[2].detail).toBe('Anulación de compra #2');
  });

  it('folds everything before the period into the opening balance', () => {
    const movements = [
      mv({ kind: 'entry', qty_delta: 10, unit_cost: 2, stock_after: 10, moved_at: 100 }),
      mv({ kind: 'sale', qty_delta: -3, stock_after: 7, moved_at: 200 }),
      mv({ kind: 'sale', qty_delta: -2, stock_after: 5, moved_at: 300 }),
      mv({ kind: 'sale', qty_delta: -1, stock_after: 4, moved_at: 400 }),
    ];
    const r = k.buildKardex({ movements, fallbackCost: 0, currentStock: 4, fromTs: 250, toTs: 350 });
    expect(r.opening).toEqual({ qty: 7, unitCost: 2, total: 14 });
    expect(r.rows).toHaveLength(1);
    expect(r.totals.outQty).toBe(2);
    expect(r.closing).toEqual({ qty: 5, unitCost: 2, total: 10 });
  });
});

describe('resolveKardexPeriod', () => {
  it('defaults to the current month and knows where months end', () => {
    expect(k.resolveKardexPeriod({}, '2026-12-16')).toEqual({ from: '2026-12-01', to: '2026-12-16' });
    expect(k.resolveKardexPeriod({ period: 'prev' }, '2027-01-05')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(k.resolveKardexPeriod({ period: 'prev' }, '2028-03-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(k.resolveKardexPeriod({ period: '30d' }, '2026-12-16')).toEqual({ from: '2026-11-17', to: '2026-12-16' });
    expect(k.resolveKardexPeriod({ period: 'all' }, '2026-12-16')).toEqual({ from: null, to: null });
    expect(k.resolveKardexPeriod({ month: '2026-11' }, '2026-12-16')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(k.resolveKardexPeriod({ month: '2026-12' }, '2026-12-16')).toEqual({ from: '2026-12-01', to: '2026-12-16' });
  });
});

describe('computeRestock (pure)', () => {
  const base = {
    sku: null, category: '', image_path: null, price: 5, cost: 3, min_stock: null,
    last_supplier: null, last_cost: null, last_qty: null, last_received_at: null, out_since: null,
  };
  it('puts what ran out first and sizes the order to two weeks of sales', () => {
    const r = k.computeRestock([
      { ...base, id: 1, name: 'Lento', stock: 50, sold_window: 3, window_days: 30 },
      { ...base, id: 2, name: 'Agotado', stock: 0, sold_window: 60, window_days: 30 },
      { ...base, id: 3, name: 'Bajo', stock: 2, sold_window: 0, window_days: 30 },
      { ...base, id: 4, name: 'Se acaba', stock: 10, sold_window: 60, window_days: 30, min_stock: 4 },
    ], 3);
    expect(r.map((x) => [x.name, x.status])).toEqual([['Agotado', 'out'], ['Bajo', 'low'], ['Se acaba', 'soon'], ['Lento', 'ok']]);
    const out = r[0];
    expect(out.perDay).toBe(2);
    expect(out.suggestedQty).toBe(3 + 28);         // minimum + 14 days × 2/day
    expect(r[1].suggestedQty).toBe(4);             // not selling: up to twice the minimum (6) − 2
    expect(r[1].daysLeft).toBeNull();
    expect(r[2].daysLeft).toBe(5);
    expect(r[2].min).toBe(4);                      // its own minimum wins over the threshold
  });
});

describe('kardex against the database', () => {
  beforeEach(async () => {
    for (const t of ['sale_items', 'sales', 'stock_movements', 'stock_entry_items', 'stock_entries', 'cash_movements', 'products']) {
      await db.none(`DELETE FROM ${t}`);
    }
  });

  const newProduct = async () => (await db.one<{ id: number }>(
    `INSERT INTO products (business_id, name, price, cost, stock, track_stock) VALUES (1,'Inca Kola',3.5,NULL,0,1) RETURNING id`,
  ))!.id;

  it('reads compras and ventas back as a valued card that matches the shelf', async () => {
    const id = await newProduct();
    await inventory.createStockEntry({ supplier: 'Distribuidora Lima', items: [{ productId: id, qty: 10, unitCost: 2 }] });
    await sales.createSale({ items: [{ productId: id, name: 'Inca Kola', qty: 4, unitPrice: 3.5, unitCost: 2 }], paymentMethod: 'cash' });
    await inventory.createStockEntry({ items: [{ productId: id, qty: 10, unitCost: 3 }] });

    const card = (await k.getKardex(id, { period: 'all' }))!;
    expect(card.method).toBe('promedio');
    expect(card.rows.map((r) => r.kind)).toEqual(['entry', 'sale', 'entry']);
    expect(card.rows[0].detail).toMatch(/^Compra #\d+ · Distribuidora Lima$/);
    expect(card.closing).toEqual({ qty: 16, unitCost: 2.625, total: 42 });
    expect(card.mismatch).toBe(0);
    expect(await k.getKardex(999999, {})).toBeNull();
  });

  it('flags a card that no longer matches the shelf', async () => {
    const id = await newProduct();
    await inventory.createStockEntry({ items: [{ productId: id, qty: 5, unitCost: 1 }] });
    await db.none('UPDATE products SET stock = 8 WHERE id = $1', [id]); // a write that skipped adjustStock
    expect((await k.getKardex(id, { period: 'all' }))!.mismatch).toBe(3);
  });

  it('suggests a restock from real sales, last supplier and last cost', async () => {
    const id = await newProduct();
    await inventory.createStockEntry({ supplier: 'Backus', items: [{ productId: id, qty: 6, unitCost: 2.1 }] });
    await sales.createSale({ items: [{ productId: id, name: 'Inca Kola', qty: 5, unitPrice: 3.5 }], paymentMethod: 'cash' });
    const { items } = await k.getRestockInsights();
    const it0 = items.find((i) => i.id === id)!;
    expect(it0.status).toBe('low');
    expect(it0.stock).toBe(1);
    expect(it0.last_supplier).toBe('Backus');
    expect(it0.last_cost).toBe(2.1);
    expect(it0.perDay).toBeCloseTo(5 / 7, 2);      // a product tracked for days has days of pace, floor 7
    expect(it0.suggestedQty).toBe(3 + Math.ceil((5 / 7) * 14) - 1);
  });

  it('uses each product\'s own minimum for stock bajo, and alerts once on the crossing', async () => {
    const id = await newProduct();
    await inventory.createStockEntry({ items: [{ productId: id, qty: 12, unitCost: 2 }] });
    expect(await inventory.listLowStock()).toHaveLength(0);
    expect(await k.setMinStock(id, 12)).toBe(true);
    expect(await inventory.listLowStock()).toEqual([expect.objectContaining({ id, stock: 12, min: 12 })]);

    await k.setMinStock(id, 10);
    const alerts: any[] = [];
    const on = (e: any) => { if (e.type === 'stock.alert') alerts.push(e); };
    events.bus.on('event', on);
    try {
      await sales.createSale({ items: [{ productId: id, name: 'Inca Kola', qty: 2, unitPrice: 3.5 }], paymentMethod: 'cash' }); // 12 → 10: low
      await sales.createSale({ items: [{ productId: id, name: 'Inca Kola', qty: 1, unitPrice: 3.5 }], paymentMethod: 'cash' }); // already low: quiet
      await sales.createSale({ items: [{ productId: id, name: 'Inca Kola', qty: 9, unitPrice: 3.5 }], paymentMethod: 'cash' }); // → 0: out
    } finally { events.bus.off('event', on); }
    expect(alerts.map((a) => [a.level, a.product.stock])).toEqual([['low', 10], ['out', 0]]);
  });
});
