import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Authentication-gate regressions over the real Fastify app (inject, temp schema).
//
// The gate is decided on the MATCHED ROUTE, not on the raw URL: the router
// percent-decodes paths, so `/%61pi/products` runs the /api/products handler.
// A raw-URL prefix check let that through with no token at all.

let schema: string;
let db: typeof import('../db/index.js');
let app: FastifyInstance;
let bizB = 0;

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  const { buildApi } = await import('./server.js');
  app = await buildApi();
  const res = await app.inject({
    method: 'POST', url: '/api/auth/register',
    payload: { email: 'dueno-b@example.com', password: 'clave-segura-123', business_name: 'Tienda B' },
  });
  bizB = res.json().business.id;
});

afterAll(async () => {
  await app.close();
  await db.pool.end();
  await dropTempSchema(schema);
});

describe('authentication gate', () => {
  it('rejects a percent-encoded /api path without a token', async () => {
    for (const url of ['/%61pi/products', '/api/%70roducts', '/%61pi/charges', '/api/%63onversations']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(401);
    }
  });

  it('rejects a public-looking prefix that is not a public route', async () => {
    // Used to be a startsWith() check on the raw URL.
    const res = await app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(res.statusCode).toBe(401);
  });

  it('keeps the public routes public', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/forgot', payload: { email: 'nadie@example.com' } });
    expect(res.statusCode).toBe(200);
  });

  it('does not expose the internal WhatsApp surface in ROLE=all', async () => {
    for (const url of ['/internal/send-owner', '/%69nternal/send-owner']) {
      const res = await app.inject({
        method: 'POST', url,
        payload: { businessId: bizB, phone: '51999999999', text: 'spam' },
      });
      expect(res.statusCode, url).toBe(404);
    }
  });

  it('gates the split whatsapp role\'s internal routes on the matched route, with the key', async () => {
    const Fastify = (await import('fastify')).default;
    const { registerInternalRoutes } = await import('../wa/internal-routes.js');
    const { config } = await import('../config.js');
    const internal = Fastify();
    registerInternalRoutes(internal);
    try {
      for (const url of ['/internal/wa/status', '/%69nternal/wa/status', '/internal/%77a/status']) {
        const res = await internal.inject({ method: 'POST', url, payload: { businessId: bizB } });
        expect(res.statusCode, url).toBe(401);
      }
      const saved = config.storeInternalKey;
      config.storeInternalKey = '';
      try {
        const empty = await internal.inject({
          method: 'POST', url: '/internal/wa/status', headers: { 'x-internal-key': '' }, payload: { businessId: bizB },
        });
        expect(empty.statusCode).toBe(401); // an unset key refuses everyone
      } finally {
        config.storeInternalKey = saved;
      }
    } finally {
      await internal.close();
    }
  });

  it('refuses an empty bearer token even when DASHBOARD_TOKEN is unset', async () => {
    const { config } = await import('../config.js');
    const saved = config.dashboardToken;
    config.dashboardToken = '';
    try {
      const res = await app.inject({ method: 'GET', url: '/api/products', headers: { authorization: 'Bearer ' } });
      expect(res.statusCode).toBe(401);
    } finally {
      config.dashboardToken = saved;
    }
  });
});

describe('CORS allow-list', () => {
  it('falls back to the dashboard origin in production instead of any origin', async () => {
    const { corsOrigin } = await import('./server.js');
    const { config } = await import('../config.js');
    const saved = { allowedOrigin: config.allowedOrigin, dashboardUrl: config.dashboardUrl };
    try {
      config.allowedOrigin = '';
      config.dashboardUrl = 'https://app.example.com/inbox';
      expect(corsOrigin({ NODE_ENV: 'production' })).toBe('https://app.example.com');
      expect(corsOrigin({ NODE_ENV: 'development' })).toBe(true);
      config.allowedOrigin = 'https://app.example.com, https://otra.example.com';
      expect(corsOrigin({ NODE_ENV: 'production' })).toEqual(['https://app.example.com', 'https://otra.example.com']);
    } finally {
      Object.assign(config, saved);
    }
  });
});

describe('output hardening helpers', () => {
  it('neutralises spreadsheet formulas in CSV cells but keeps numbers', async () => {
    const { csvCell, csvUnescape } = await import('../security/index.js');
    expect(csvCell('=HYPERLINK("http://evil","x")')).toBe(`"'=HYPERLINK(""http://evil"",""x"")"`);
    expect(csvCell('+51 999')).toBe("'+51 999");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('-5')).toBe('-5');
    expect(csvCell(12.5)).toBe('12.5');
    expect(csvCell('Polo, rojo')).toBe('"Polo, rojo"');
    expect(csvUnescape("'=1+1")).toBe('=1+1');
    expect(csvUnescape("'normal")).toBe("'normal");
  });

  it('serves only media types that cannot run as a page', async () => {
    const { safeMediaType } = await import('../security/index.js');
    expect(safeMediaType('image/jpeg')).toEqual({ type: 'image/jpeg', inline: true });
    expect(safeMediaType('audio/ogg; codecs=opus')).toEqual({ type: 'audio/ogg; codecs=opus', inline: true });
    expect(safeMediaType('text/html')).toEqual({ type: 'application/octet-stream', inline: false });
    expect(safeMediaType('image/svg+xml')).toEqual({ type: 'application/octet-stream', inline: false });
    expect(safeMediaType(null).inline).toBe(false);
  });
});

describe('anonymous body size', () => {
  it('refuses a multi-megabyte body on a public route', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(2 * 1024 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
  });
});

describe('500 responses', () => {
  it('hide database, system and library errors but keep our own messages', async () => {
    const { publicErrorMessage } = await import('./server.js');
    const pg = Object.assign(new Error('duplicate key value violates unique constraint "users_email_key"'), { severity: 'ERROR', routine: '_bt_check_unique' });
    expect(publicErrorMessage(pg)).toBe('Error interno');
    const sys = Object.assign(new Error("ENOENT: no such file or directory, open '/data/media/ab/cd.jpg'"), { syscall: 'open', errno: -2 });
    expect(publicErrorMessage(sys)).toBe('Error interno');
    expect(publicErrorMessage(new Error('connect ECONNREFUSED 172.18.0.3:4001'))).toBe('Error interno');
    expect(publicErrorMessage(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe('Error interno');
    expect(publicErrorMessage(new Error('La IA no está configurada'))).toBe('La IA no está configurada');
  });
});
