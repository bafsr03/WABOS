import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';
import { RateLimiter } from '../security/rate-limit.js';

// Abuse limits on the unauthenticated entry points, over the real app.

let schema: string;
let db: typeof import('../db/index.js');
let app: FastifyInstance;

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  const { buildApi } = await import('./server.js');
  app = await buildApi();
  const res = await app.inject({
    method: 'POST', url: '/api/auth/register',
    payload: { email: 'victima@example.com', password: 'clave-correcta-1', business_name: 'Tienda' },
  });
  expect(res.statusCode).toBe(201);
});

afterAll(async () => {
  await app.close();
  await db.pool.end();
  await dropTempSchema(schema);
});

describe('RateLimiter', () => {
  it('allows `limit` hits per window, then refuses until the window slides', () => {
    const rl = new RateLimiter(2, 1000);
    expect(rl.hit('k', 0)).toBe(false);
    expect(rl.hit('k', 10)).toBe(false);
    expect(rl.hit('k', 20)).toBe(true);
    expect(rl.isLimited('k', 500)).toBe(true);
    expect(rl.retryAfter('k', 500)).toBe(1);
    expect(rl.isLimited('k', 1001)).toBe(false);
  });

  it('stays bounded under a flood of distinct keys', () => {
    const rl = new RateLimiter(5, 60_000, 100);
    for (let i = 0; i < 1000; i++) rl.hit(`ip-${i}`, 0);
    expect((rl as any).hits.size).toBeLessThanOrEqual(100);
  });
});

describe('login brute force', () => {
  it('locks an account after 10 wrong passwords, even from rotating IPs', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await app.inject({
        method: 'POST', url: '/api/auth/login',
        headers: { 'x-forwarded-for': `10.0.0.${i}` },
        payload: { email: 'victima@example.com', password: `intento-${i}` },
      });
      expect(res.statusCode).toBe(401);
    }
    const blocked = await app.inject({
      method: 'POST', url: '/api/auth/login',
      headers: { 'x-forwarded-for': '10.0.0.99' },
      payload: { email: 'victima@example.com', password: 'clave-correcta-1' },
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
  });
});

describe('forgot-password flood', () => {
  it('answers 200 but mints at most 3 reset links per address per hour', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({
        method: 'POST', url: '/api/auth/forgot',
        headers: { 'x-forwarded-for': `10.1.0.${i}` },
        payload: { email: 'victima@example.com' },
      });
      expect(res.statusCode).toBe(200);
    }
    const n = await db.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM password_resets');
    expect(n?.n).toBe(3);
  });
});

describe('payment webhook secret guessing', () => {
  it('throttles an IP after 20 wrong secrets', async () => {
    const send = (secret: string) => app.inject({
      method: 'POST', url: '/api/webhooks/payment',
      headers: { 'x-wabos-secret': secret, 'x-forwarded-for': '203.0.113.7' },
      payload: { external_id: 'x', amount: 10 },
    });
    for (let i = 0; i < 20; i++) expect((await send(`guess-${i}`)).statusCode).toBe(401);
    expect((await send('guess-final')).statusCode).toBe(429);
  });
});

describe('payment webhook secret strength', () => {
  it('refuses to save a short secret, accepts a generated one', async () => {
    const login = await app.inject({
      method: 'POST', url: '/api/auth/register',
      payload: { email: 'otro@example.com', password: 'clave-correcta-2', business_name: 'Otra' },
    });
    const auth = { authorization: `Bearer ${login.json().token}` };
    const weak = await app.inject({ method: 'PUT', url: '/api/settings', headers: auth, payload: { payments_webhook_secret: '1234' } });
    expect(weak.statusCode).toBe(400);
    const strong = await app.inject({
      method: 'PUT', url: '/api/settings', headers: auth, payload: { payments_webhook_secret: 'a1b2c3d4e5f60718293a4b5c6d7e8f90' },
    });
    expect(strong.statusCode).toBe(200);
  });
});

describe('session revocation', () => {
  it('signs out other sessions on password change, keeps the changing device in', async () => {
    const reg = await app.inject({
      method: 'POST', url: '/api/auth/register',
      payload: { email: 'sesiones@example.com', password: 'clave-original-1', business_name: 'Sesiones' },
    });
    const stolen = reg.json().token as string;
    const me = (t: string) => app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${t}` } });
    expect((await me(stolen)).statusCode).toBe(200);

    await new Promise((r) => setTimeout(r, 1100)); // iat has 1 s resolution
    const change = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: { authorization: `Bearer ${stolen}` },
      payload: { current_password: 'clave-original-1', new_password: 'clave-nueva-2' },
    });
    expect(change.statusCode).toBe(200);
    const fresh = change.json().token as string;
    expect(fresh).toBeTruthy();
    expect((await me(stolen)).statusCode).toBe(401);
    expect((await me(fresh)).statusCode).toBe(200);
  });

  it('refuses the token of a deleted user', async () => {
    const reg = await app.inject({
      method: 'POST', url: '/api/auth/register',
      payload: { email: 'borrado@example.com', password: 'clave-borrado-1', business_name: 'Borrado' },
    });
    const token = reg.json().token as string;
    await db.none("DELETE FROM users WHERE email = 'borrado@example.com'");
    const res = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(401);
  });
});
