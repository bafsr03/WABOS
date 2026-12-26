import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// 0030 corrects the 0.35% card commission in real shops: their saved payment
// methods and the sales already recorded. Replay it over data shaped like theirs.
let schema: string;
let db: typeof import('./index.js');
beforeAll(async () => { schema = await useTempSchema(); db = await import('./index.js'); await db.initDb(); });
afterAll(async () => { await db.pool.end(); await dropTempSchema(schema); });

const migrate = () => db.pool.query(fs.readFileSync(new URL('./migrations/0030_card_fee.sql', import.meta.url), 'utf8'));
const addBusiness = async (name: string) =>
  (await db.one<{ id: number }>('INSERT INTO businesses (name) VALUES ($1) RETURNING id', [name]))!.id;

describe('0030_card_fee', () => {
  it('corrects a saved 0.35% card rate and leaves every other rate alone', async () => {
    const save = async (value: string) => {
      const id = await addBusiness('Tienda');
      await db.none("INSERT INTO settings (business_id, key, value) VALUES ($1, 'sales_payment_methods', $2)", [id, value]);
      return id;
    };
    const methods = (card: number, label = 'Tarjeta') => JSON.stringify([
      { id: 'cash', label: 'Efectivo', fee_pct: 0 },
      { id: 'card', label, fee_pct: card },
      { id: 'agora', label: 'Agora', fee_pct: 0.35 }, // the shop's own method: not ours to change
    ]);
    const bad = await save(methods(0.35));
    const renamed = await save(methods(0.35, 'POS "Izipay" \\ Visa'));
    const own = await save(methods(3.44));
    const close = await save(methods(0.355));
    const broken = await save('{not json');

    await migrate();

    const value = async (id: number) =>
      (await db.one<{ value: string }>("SELECT value FROM settings WHERE business_id = $1 AND key = 'sales_payment_methods'", [id]))!.value;
    expect(await value(bad)).toBe(methods(3.5));
    expect(await value(renamed)).toBe(methods(3.5, 'POS "Izipay" \\ Visa'));
    expect(await value(own)).toBe(methods(3.44));
    expect(await value(close)).toBe(methods(0.355));
    expect(await value(broken)).toBe('{not json');
  });

  it('redoes the fee and net of card sales recorded at 0.35%, once', async () => {
    const biz = await addBusiness('Ventas');
    const add = async (method: string, total: number, pct: number, fee: number) => (await db.one<{ id: number }>(
      `INSERT INTO sales (business_id, subtotal, total, payment_method, fee_pct, fee_amount, net)
       VALUES ($1, $2, $2, $3, $4, $5, $6) RETURNING id`, [biz, total, method, pct, fee, total - fee]))!.id;
    const bad = await add('card', 246.5, 0.35, 0.86);
    const own = await add('card', 100, 3.44, 3.44);
    const cash = await add('cash', 50, 0, 0);

    await migrate();
    await migrate();

    const row = (id: number) => db.one('SELECT total, fee_pct, fee_amount, net FROM sales WHERE id = $1', [id]);
    expect(await row(bad)).toEqual({ total: 246.5, fee_pct: 3.5, fee_amount: 8.63, net: 237.87 });
    expect(await row(own)).toEqual({ total: 100, fee_pct: 3.44, fee_amount: 3.44, net: 96.56 });
    expect(await row(cash)).toEqual({ total: 50, fee_pct: 0, fee_amount: 0, net: 50 });
  });
});
