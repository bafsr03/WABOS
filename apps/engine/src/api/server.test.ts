import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Smoke tests over the real Fastify app via inject() — no port binding, temp schema.

let schema: string;
let db: typeof import('../db/index.js');
let app: FastifyInstance;
let auth: { authorization: string };

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  const { config } = await import('../config.js');
  auth = { authorization: `Bearer ${config.dashboardToken}` };
  const { buildApi } = await import('./server.js');
  app = await buildApi();
});

afterAll(async () => {
  await app.close();
  await db.pool.end();
  await dropTempSchema(schema);
});

describe('auth', () => {
  it('rejects /api requests without a valid bearer token', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/products' });
    expect(res.statusCode).toBe(401);
  });
});

describe('products CRUD', () => {
  it('starts empty, then returns a created product', async () => {
    const empty = await app.inject({ method: 'GET', url: '/api/products', headers: auth });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual([]);

    const created = await app.inject({
      method: 'POST',
      url: '/api/products',
      headers: auth,
      payload: { name: 'Polo azul', price: 59.9, currency: 'PEN' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ name: 'Polo azul', price: 59.9, currency: 'PEN' });

    const list = await app.inject({ method: 'GET', url: '/api/products', headers: auth });
    expect(list.json()).toHaveLength(1);
  });

  it('validates the request body (400 on bad input)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/products',
      headers: auth,
      payload: { name: '' },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('product SKUs', () => {
  const post = (payload: object) => app.inject({ method: 'POST', url: '/api/products', headers: auth, payload: { price: 10, ...payload } });
  const next = (q: string) => app.inject({ method: 'GET', url: `/api/products/next-sku?${q}`, headers: auth });

  it('suggests the next code of the category series', async () => {
    expect((await post({ name: 'Bowl azul', category: 'Bowls', sku: 'BWL011' })).statusCode).toBe(201);
    expect((await post({ name: 'Bowl rojo', category: 'Bowls', sku: 'BWL012' })).statusCode).toBe(201);
    const res = await next('category=bowls');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ sku: 'BWL013', last: 'BWL012', continues: true, usesSkus: true });
  });

  it('starts a new series for a new category', async () => {
    expect((await next('category=Tazas')).json()).toMatchObject({ sku: 'TZS001', last: null, continues: false });
  });

  it('rejects a code another product already uses (409), compared loosely', async () => {
    const res = await post({ name: 'Bowl verde', category: 'Bowls', sku: 'bwl-012' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'SKU_TAKEN' });
    expect(res.json().error).toContain('Bowl rojo');
  });

  it('checks a changed code on edit, but lets a product keep its own', async () => {
    const created = (await post({ name: 'Bowl negro', category: 'Bowls', sku: 'BWL013' })).json();
    const patch = (payload: object) => app.inject({ method: 'PATCH', url: `/api/products/${created.id}`, headers: auth, payload });
    expect((await patch({ sku: 'BWL013', price: 12 })).statusCode).toBe(200);
    expect((await patch({ sku: 'BWL011' })).statusCode).toBe(409);
    expect((await patch({ sku: null })).statusCode).toBe(200);
    // Excluding the product being edited from its own suggestion.
    expect((await next(`category=Bowls&exclude=${created.id}`)).json().sku).toBe('BWL013');
  });
});

describe('settings', () => {
  it('exposes the computed _aiAvailable flag', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/settings', headers: auth });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveProperty('_aiAvailable', false);
  });
});
