import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import argon2 from 'argon2';
import { useTempSchema, dropTempSchema } from './test-helpers/tempSchema.js';

// A WhatsApp that never goes online: the tests drive its events by hand.
const socks: any[] = [];
vi.mock('@whiskeysockets/baileys', async (orig) => ({
  ...(await orig<any>()),
  default: (opts: any) => {
    const s: any = { ev: new EventEmitter(), user: { id: '51900000000:1@s.whatsapp.net' }, opts, ended: false };
    s.end = () => { s.ended = true; };
    s.logout = async () => {};
    socks.push(s);
    return s;
  },
  fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 1], isLatest: true }),
}));

let schema: string;
let db: typeof import('./db/index.js');
let ctx: typeof import('./context.js');
let queue: typeof import('./jobs/queue.js');
let conn: typeof import('./wa/connection.js');
let config: typeof import('./config.js')['config'];
const created: number[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean | Promise<boolean>, ms = 4000) {
  const end = Date.now() + ms;
  while (!(await ok())) { if (Date.now() > end) throw new Error('timed out'); await sleep(15); }
}
async function shop(name: string): Promise<number> {
  const id = (await db.one<{ id: number }>('INSERT INTO businesses (name) VALUES ($1) RETURNING id', [name]))!.id;
  created.push(id);
  return id;
}

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('./db/index.js');
  await db.initDb();
  // Far from any real id: the session folders live inside the checkout.
  await db.none(`SELECT setval(pg_get_serial_sequence('businesses','id'), 910000 + (random()*9000)::int)`);
  ctx = await import('./context.js');
  queue = await import('./jobs/queue.js');
  conn = await import('./wa/connection.js');
  ({ config } = await import('./config.js'));
});
afterAll(async () => {
  conn.closeAllConnections();
  for (const id of created) fs.rmSync(path.join(config.rootDir, 'auth', `business_${id}`), { recursive: true, force: true });
  await db.pool.end();
  await dropTempSchema(schema);
});

describe('job queue', () => {
  it('runs shops side by side, one shop in order, and survives a broken payload', async () => {
    const [a, b, c] = [await shop('a'), await shop('b'), await shop('c')];
    const log: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    await db.none(`INSERT INTO jobs (business_id, type, payload, run_at, max_attempts) VALUES ($1,'t','{broken',0,1)`, [c]);
    for (const [biz, name] of [[a, 'a1'], [a, 'a2'], [b, 'b1'], [c, 'c1']] as const) {
      await ctx.runWithBusiness(biz, () => queue.enqueueJob('t', { name }, 0));
    }
    await ctx.runWithBusiness(a, () => queue.enqueueJob('style.analyze', { name: 'style' }, 0));
    const run = async (p: any) => { log.push(`+${p.name}`); if (p.name === 'a1' || p.name === 'style') await held; log.push(`-${p.name}`); };
    await queue.startJobPoller({ t: run, 'style.analyze': run });
    await until(() => log.includes('-b1') && log.includes('-c1'));
    expect(log).toContain('+style');   // its own lane, beside a1 of the same shop
    expect(log).not.toContain('+a2');  // waits for a1
    expect(queue.jobsIdle()).toBe(false);
    release();
    await until(() => log.includes('-a2') && queue.jobsIdle());
    expect(log.indexOf('+a2')).toBeGreaterThan(log.indexOf('-a1'));
    const rows = await db.many<{ status: string; n: number }>('SELECT status, count(*) n FROM jobs GROUP BY 1');
    expect(Object.fromEntries(rows.map((r) => [r.status, r.n]))).toEqual({ done: 5, dead: 1 });
  });
});

describe('reminders', () => {
  it('books each one once, and gives it back if the message fails', async () => {
    const charges = await import('./modules/charges.js');
    const id = await shop('r');
    const contact = (await db.one<{ id: number }>("INSERT INTO contacts (business_id, jid, phone) VALUES ($1,'r@s','1') RETURNING id", [id]))!;
    await db.none("INSERT INTO charges (business_id, contact_id, concept, amount, status, due_at) VALUES ($1,$2,'x',10,'pending',1)", [id, contact.id]);
    await ctx.runWithBusiness(id, async () => {
      const [charge] = await charges.listDueCharges(id);
      const wins = await Promise.all([1, 2, 3, 4].map(() => charges.claimReminder(charge)));
      expect(wins.filter(Boolean)).toHaveLength(1);
      await charges.unclaimReminder(charge);
      const [back] = await charges.listDueCharges(id);
      expect([back.reminder_count, back.last_reminded_at]).toEqual([0, null]);
    });
  });
  it('a sweep never starts while the last one is running', async () => {
    const { every } = await import('./jobs/schedule.js');
    let now = 0, most = 0, runs = 0;
    every(5, 'test', async () => { most = Math.max(most, ++now); runs++; await sleep(40); now--; });
    await until(() => runs >= 3);
    expect(most).toBe(1);
  });
});

describe('passwords', () => {
  it('old hashes still work and become light ones at login', async () => {
    const auth = await import('./modules/auth.js');
    const old = await argon2.hash('una clave larga');
    await db.none("INSERT INTO users (email, password_hash) VALUES ('viejo@x.pe',$1)", [old]);
    await expect(auth.loginUser('viejo@x.pe', 'otra')).rejects.toThrow('incorrectos');
    await auth.loginUser('viejo@x.pe', 'una clave larga');
    const { password_hash } = (await db.one("SELECT password_hash FROM users WHERE email='viejo@x.pe'"))!;
    expect(password_hash).toContain('m=19456,t=2,p=1');
    await Promise.all(Array.from({ length: 6 }, () => auth.loginUser('viejo@x.pe', 'una clave larga')));
  });
});

describe('day filter', () => {
  it('keeps the shop\'s local day', async () => {
    const { onDay, dayExpr } = await import('./modules/sales.js');
    const q = (at: string) => db.one(`SELECT ${onDay('t', 'America/Lima', '$2')} AS range, ${dayExpr('t', 'America/Lima')} = '2026-12-26' AS old
      FROM (SELECT extract(epoch from $1::timestamptz)::bigint AS t) x`, [at, '2026-12-26']);
    for (const [at, want] of [['2026-12-26T04:59:59Z', false], ['2026-12-26T05:00:00Z', true], ['2026-12-27T04:59:59Z', true], ['2026-12-27T05:00:00Z', false]] as const) {
      expect(await q(at)).toEqual({ range: want, old: want });
    }
  });
});

describe('WhatsApp connection', () => {
  const close = (s: any, code: number) => s.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: code } } } });
  const live = (from: number) => socks.slice(from).filter((s) => !s.ended);

  it('one number never has two sockets, even if Conexión is opened mid-reconnect', async () => {
    const id = await shop('w1'); const from = socks.length;
    await ctx.runWithBusiness(id, () => conn.startWhatsApp(id));
    close(socks[from], 428);                                             // drops: a retry is scheduled
    await Promise.all([1, 2, 3].map(() => ctx.runWithBusiness(id, () => conn.startWhatsApp(id))));
    await sleep(2800);                                                   // past the old retry
    expect(live(from)).toHaveLength(1);
  });
  it('stops asking for codes nobody scans, and starts again on request', async () => {
    const id = await shop('w2'); const from = socks.length;
    await ctx.runWithBusiness(id, () => conn.startWhatsApp(id));
    for (let i = 0; i < 3; i++) { await until(() => live(from).length === 1, 9000); close(live(from)[0], 408); if (i < 2) socks.at(-1).ended = true; }
    const made = socks.length;
    await sleep(300);
    expect(live(from)).toHaveLength(0);
    expect(conn.getWaState(id).status).toBe('disconnected');
    await ctx.runWithBusiness(id, () => conn.reconnectWhatsApp(id));
    expect(socks.length).toBe(made + 1);
  }, 20_000);
  it('saves the session whole and reads it back', async () => {
    const id = await shop('w3'); const from = socks.length;
    await ctx.runWithBusiness(id, () => conn.startWhatsApp(id));
    const creds = socks[from].opts.auth.creds;
    for (let i = 0; i < 20; i++) { creds.accountSyncCounter = i; socks[from].ev.emit('creds.update', {}); }
    const dir = path.join(config.rootDir, 'auth', `business_${id}`);
    await until(() => fs.existsSync(path.join(dir, 'creds.json')) && !fs.existsSync(path.join(dir, 'creds.json.tmp')) && JSON.parse(fs.readFileSync(path.join(dir, 'creds.json'), 'utf8')).accountSyncCounter === 19);
    await ctx.runWithBusiness(id, () => conn.startWhatsApp(id));
    expect(Buffer.compare(socks.at(-1).opts.auth.creds.noiseKey.public, creds.noiseKey.public)).toBe(0);
  });
});

describe('mailbox', () => {
  it('a server that drops the connection does not take the engine down', async () => {
    const net = await import('node:net');
    const { ImapFlow } = await import('imapflow');
    const src = fs.readFileSync(path.join(config.rootDir, 'src/workers/payment-email-poller.ts'), 'utf8');
    expect(src.match(/new ImapFlow\(/g)).toHaveLength(1); // every mailbox goes through openMailbox, which listens
    const { openMailbox } = await import('./workers/payment-email-poller.js');
    const server = net.createServer((s) => { s.on('error', () => {}); s.destroy(); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const client = openMailbox({ host: '127.0.0.1', port: (server.address() as any).port, user: 'u', pass: 'p' });
    expect(client).toBeInstanceOf(ImapFlow);
    await expect(client.connect()).rejects.toThrow();
    client.emit('error', new Error('ECONNRESET')); // throws, and kills the process, without a listener
    server.close();
  });
});
