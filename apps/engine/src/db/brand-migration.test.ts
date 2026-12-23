import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// 0029 moves what stores set on their carta into the shared brand. It runs once
// against real shops, so replay it over data shaped like the old version's.
let schema: string;
let db: typeof import('./index.js');
beforeAll(async () => { schema = await useTempSchema(); db = await import('./index.js'); await db.initDb(); });
afterAll(async () => { await db.pool.end(); await dropTempSchema(schema); });

describe('0029_brand', () => {
  it('copies the carta look without overwriting what the nota de venta already says', async () => {
    const add = async (name: string) => (await db.one<{ id: number }>('INSERT INTO businesses (name) VALUES ($1) RETURNING id', [name]))!.id;
    const [a, b] = [await add('A'), await add('B')];
    const carta = (id: number) => db.none(
      `INSERT INTO cartas (business_id, slug, preview_token, title, address, tagline, color, theme, font, instagram)
       VALUES ($1, $2, 'x', 'Título carta', 'Dirección carta', 'Frase', '#00796B', 'dark', 'elegante', 'ig')`, [id, `s-${id}`]);
    await carta(a); await carta(b);
    await db.none("INSERT INTO document_profiles (business_id, trade_name, address, ruc) VALUES ($1, 'Nombre nota', 'Dirección nota', '20131312955')", [a]);
    await db.pool.query(fs.readFileSync(new URL('./migrations/0029_brand.sql', import.meta.url), 'utf8'));
    const row = (id: number) => db.one('SELECT trade_name, address, ruc, tagline, color, theme, font, instagram FROM document_profiles WHERE business_id = $1', [id]);
    const look = { tagline: 'Frase', color: '#00796B', theme: 'dark', font: 'elegante', instagram: 'ig' };
    expect(await row(a)).toEqual({ trade_name: 'Nombre nota', address: 'Dirección nota', ruc: '20131312955', ...look });
    expect(await row(b)).toEqual({ trade_name: 'Título carta', address: 'Dirección carta', ruc: '', ...look });
  });
});
