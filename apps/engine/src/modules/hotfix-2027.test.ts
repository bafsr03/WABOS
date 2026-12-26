import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

let schema: string;
let db: typeof import('../db/index.js');
let sales: typeof import('./sales.js');
let reset: typeof import('./reset.js');
let ctx: typeof import('../context.js');
let config: typeof import('../config.js')['config'];

beforeAll(async () => {
  process.env.WABOS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wabos-hotfix-'));
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  sales = await import('./sales.js');
  reset = await import('./reset.js');
  ctx = await import('../context.js');
  ({ config } = await import('../config.js'));
});
afterAll(async () => { await db.pool.end(); await dropTempSchema(schema); });

async function shopWithMedia(name: string, files: string[]): Promise<number> {
  const b = (await db.one<{ id: number }>('INSERT INTO businesses (name) VALUES ($1) RETURNING id', [name]))!;
  const c = (await db.one<{ id: number }>("INSERT INTO contacts (business_id, jid, phone) VALUES ($1,$2,'1') RETURNING id", [b.id, `${name}@s`]))!;
  const v = (await db.one<{ id: number }>('INSERT INTO conversations (business_id, contact_id) VALUES ($1,$2) RETURNING id', [b.id, c.id]))!;
  for (const f of files) {
    const m = (await db.one<{ id: number }>("INSERT INTO messages (conversation_id, direction, type) VALUES ($1,'in','image') RETURNING id", [v.id]))!;
    await db.none("INSERT INTO media (message_id, path, mime, size_bytes, sha256) VALUES ($1,$2,'image/jpeg',1,$2)", [m.id, f]);
    fs.mkdirSync(config.mediaDir, { recursive: true });
    fs.writeFileSync(path.join(config.mediaDir, f), f);
  }
  return b.id;
}
const exists = (f: string) => fs.existsSync(path.join(config.mediaDir, f));

describe('hotfix 2027', () => {
  it('purging one shop keeps every file another shop still uses', async () => {
    const a = await shopWithMedia('a', ['a.jpg', 'shared.jpg']);
    await shopWithMedia('b', ['b.jpg', 'shared.jpg']);
    await ctx.runWithBusiness(a, () => reset.purgeBusiness());
    expect([exists('a.jpg'), exists('b.jpg'), exists('shared.jpg')]).toEqual([false, true, true]);
  });

  it('60 simultaneous sales all finish', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 60; i++) {
      ids.push((await db.one<{ id: number }>("INSERT INTO products (business_id, name, price, stock, track_stock) VALUES (1,$1,10,20,1) RETURNING id", [`P${i}`]))!.id);
    }
    await Promise.all(ids.map((productId) => sales.createSale({
      items: [{ productId, name: 'P', qty: 1, unitPrice: 10 }], paymentMethod: 'cash',
    })));
    const row = await db.one<{ n: number }>('SELECT count(*) AS n FROM products WHERE stock = 19');
    expect(row!.n).toBe(60);
  }, 15_000);
});
