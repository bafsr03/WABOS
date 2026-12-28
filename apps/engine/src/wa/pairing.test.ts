import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Linking with a code instead of the QR. WhatsApp itself is faked: a socket that
// shows a QR when nobody is linked, and what it was asked is what gets checked.
const sockets: any[] = [];
let shows: 'qr' | 'open' | 'nothing' = 'qr';
vi.mock('@whiskeysockets/baileys', async (original) => ({
  ...(await original<object>()),
  fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 1] }),
  default: (opts: any) => {
    const sock = { ev: new EventEmitter(), opts, meAtStart: opts.auth.creds.me, user: { id: '51900000000:1@s.whatsapp.net' }, ended: false,
      end() { this.ended = true; },
      requestPairingCode: vi.fn(async (phone: string) => {
        opts.auth.creds.me = { id: `${phone}@s.whatsapp.net`, name: '~' };
        sock.ev.emit('creds.update', {});
        return 'ABCD1234';
      }) };
    sockets.push(sock);
    setTimeout(() => { if (shows === 'qr') sock.ev.emit('connection.update', { qr: 'x' }); if (shows === 'open') sock.ev.emit('connection.update', { connection: 'open' }); }, 20);
    return sock;
  },
}));

let schema: string, db: typeof import('../db/index.js'), conn: typeof import('./connection.js'), app: any, token: string, biz: number, root: string;
const ask = (phone: string) => app.inject({ method: 'POST', url: '/api/session/pair', headers: { authorization: `Bearer ${token}` }, payload: { phone } });

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js'); await db.initDb();
  const { config } = await import('../config.js');
  root = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'wabos-pair-')); (config as any).rootDir = root;
  conn = await import('./connection.js');
  app = await (await import('../api/server.js')).buildApi();
  const reg = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email: 'p@x.pe', password: 'clave-larga-1', business_name: 'P' } });
  token = reg.json().token; biz = reg.json().business.id;
});
beforeEach(() => { shows = 'qr'; });
afterAll(async () => { conn.closeAllConnections(); await app.close(); await db.pool.end(); await dropTempSchema(schema); fs.rmSync(root, { recursive: true, force: true }); });

describe('linking with a phone code', () => {
  it('gives a code for a Peruvian number, on a fresh connection', async () => {
    const res = await ask('987 654 321');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ code: 'ABCD1234', expiresIn: 150 });
    expect(sockets.at(-1).requestPairingCode).toHaveBeenCalledWith('51987654321');
  });

  it('a code nobody used does not leave the shop looking linked', async () => {
    await expect.poll(() => fs.existsSync(path.join(root, 'auth', `business_${biz}`, 'creds.json'))).toBe(true);
    const before = sockets.length;
    expect((await ask('+51 987654321')).statusCode).toBe(200);
    expect(sockets[before - 1].ended).toBe(true);
    expect(sockets.at(-1).meAtStart).toBeUndefined(); // starts as a new link, not as a login
  });

  it('refuses numbers that are not a mobile, before bothering WhatsApp', async () => {
    const before = sockets.length;
    for (const bad of ['', '12345', '51123456789', '012345678901']) expect((await ask(bad)).statusCode).toBe(400);
    expect(sockets.length).toBe(before);
  });

  it('does not touch a shop that is already connected', async () => {
    shows = 'open';
    const { runWithBusiness } = await import('../context.js');
    await runWithBusiness(biz, () => conn.startWhatsApp(biz));
    await expect.poll(() => conn.getWaState(biz).status).toBe('connected');
    const before = sockets.length;
    const res = await ask('987654321');
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toContain('ya está conectado');
    expect(sockets.length).toBe(before);
  });

  it('nobody can flood a phone with codes', async () => {
    let last = 200;
    for (let i = 0; i < 10; i++) last = (await ask('987654321')).statusCode;
    expect(last).toBe(429);
  });
});
