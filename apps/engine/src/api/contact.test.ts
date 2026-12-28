import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// The public contact endpoint is unauthenticated, so the things worth pinning
// down are: it does not weaken auth elsewhere, it validates, it rate-limits, and
// every accepted message is saved for the owner before the visitor sees "sent".

let schema: string;
let db: typeof import('../db/index.js');
let app: FastifyInstance;

const valid = {
  nombre: 'Brian Sanchez',
  email: 'cliente@ejemplo.com',
  mensaje: 'Quisiera una demo para mi minimarket en Surco.',
};

/** Distinct IP per test so the per-IP limiter doesn't bleed across cases. */
const from = (ip: string) => ({ 'x-forwarded-for': ip });

const saved = () => db.many<{ text: string }>('SELECT text FROM owner_notices');

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  const { buildApi } = await import('./server.js');
  app = await buildApi();
});

afterAll(async () => {
  await app.close();
  await db.pool.end();
  await dropTempSchema(schema);
});

describe('POST /api/public/contact', () => {
  it('saves a valid submission for the owner', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/public/contact', headers: from('10.0.0.1'), payload: valid,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    const rows = await saved();
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toContain(valid.email);
    expect(rows[0].text).toContain(valid.mensaje);
  });

  it('never says "sent" when the message could not be saved', async () => {
    await db.none('ALTER TABLE owner_notices RENAME TO owner_notices_off');
    try {
      const res = await app.inject({
        method: 'POST', url: '/api/public/contact', headers: from('10.0.0.2'), payload: valid,
      });
      expect(res.statusCode).toBe(500);
    } finally { await db.none('ALTER TABLE owner_notices_off RENAME TO owner_notices'); }
  });

  it('rejects a body that fails validation', async () => {
    const before = (await saved()).length;
    const res = await app.inject({
      method: 'POST',
      url: '/api/public/contact',
      headers: from('10.0.0.4'),
      payload: { nombre: 'x', email: 'no-es-correo', mensaje: 'corto' },
    });

    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(await saved()).toHaveLength(before);
  });

  it('rate-limits a single IP after 5 submissions in the window', async () => {
    const ip = from('10.0.0.5');
    for (let i = 0; i < 5; i++) {
      const ok = await app.inject({ method: 'POST', url: '/api/public/contact', headers: ip, payload: valid });
      expect(ok.statusCode).toBe(200);
    }
    const blocked = await app.inject({ method: 'POST', url: '/api/public/contact', headers: ip, payload: valid });
    expect(blocked.statusCode).toBe(429);
  });
});

describe('the /api/public/ exemption does not weaken the rest of the API', () => {
  it('still rejects an authenticated route without a token', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/products' });
    expect(res.statusCode).toBe(401);
  });

  it('does not exempt paths that merely start similarly', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/publicidad' });
    expect(res.statusCode).toBe(401);
  });
});
