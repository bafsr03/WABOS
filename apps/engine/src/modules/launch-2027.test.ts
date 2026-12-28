import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

let schema: string, db: typeof import('../db/index.js'), m: typeof import('./manual-plans.js'), app: any;
const DAY = 86_400, now = () => Math.floor(Date.now() / 1000);
const shop = async (cols = '') => (await db.one<{ id: number }>(`INSERT INTO businesses (name${cols && ', plan_tier, subscription_status, current_period_end'}) VALUES ('x'${cols}) RETURNING id`))!.id;
const get = (id: number) => db.one('SELECT plan_tier AS t, subscription_status AS s, current_period_end AS e FROM businesses WHERE id = $1', [id]) as Promise<any>;
let op = 1000, uid: number;
const pay = (businessId: number, tier: any = 'basico', months = 1) => m.activateManualPlan({ businessId, tier, months, amount: 29, operationNumber: String(op++), userId: uid });

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js'); await db.initDb();
  m = await import('./manual-plans.js');
  uid = (await db.one<{ id: number }>("INSERT INTO users (email, password_hash) VALUES ('a@x.pe','x') RETURNING id"))!.id;
  app = await (await import('../api/server.js')).buildApi();
});
afterAll(async () => { await app.close(); await db.pool.end(); await dropTempSchema(schema); });

describe('plans paid by hand', () => {
  it('activates, adds up when paid early, and refuses a repeated operation', async () => {
    const id = await shop();
    const first = await pay(id);
    expect(first.periodEnd - now()).toBeGreaterThan(27 * DAY);
    const second = await pay(id);
    expect(second.periodEnd - first.periodEnd).toBeGreaterThan(27 * DAY);
    expect(await get(id)).toMatchObject({ t: 'basico', s: 'manual', e: second.periodEnd });
    await expect(m.activateManualPlan({ businessId: id, tier: 'pro', months: 1, amount: 139, operationNumber: '1000', userId: uid })).rejects.toThrow('ya se usó');
  });
  it('never touches complimentary shops or people paying by card', async () => {
    const free = await shop(", 'pro', NULL, NULL"), card = await shop(", 'pro', 'active', 1");
    await expect(pay(free)).rejects.toThrow('cortesía');
    await expect(pay(card)).rejects.toThrow('tarjeta');
    await m.sweepManualPlans();
    expect((await get(free)).t).toBe('pro'); expect((await get(card)).t).toBe('pro');
  });
  it('warns once before, once after, and ends the plan after 5 days', async () => {
    const id = await shop(); const { periodEnd } = await pay(id);
    const notices = async () => (await db.many('SELECT text FROM owner_notices WHERE dedupe LIKE $1', [`plan:${id}:%`])).length;
    await m.sweepManualPlans(periodEnd - 4 * DAY); expect(await notices()).toBe(0);
    await m.sweepManualPlans(periodEnd - 2 * DAY); await m.sweepManualPlans(periodEnd - DAY); expect(await notices()).toBe(1);
    await m.sweepManualPlans(periodEnd + 4 * DAY); expect(await notices()).toBe(2); expect((await get(id)).t).toBe('basico');
    await m.sweepManualPlans(periodEnd + 6 * DAY); expect(await get(id)).toMatchObject({ t: 'free', s: 'expired' });
  });
  it('only an admin can activate', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email: 'n@x.pe', password: 'clave-larga-1', business_name: 'Nueva' } });
    expect(res.statusCode).toBeLessThan(300);
    const r = await app.inject({ method: 'POST', url: '/api/admin/plan', headers: { authorization: `Bearer ${res.json().token}` }, payload: { businessId: 1, tier: 'pro', months: 1, amount: 1, operationNumber: '9999' } });
    expect(r.statusCode).toBe(403);
    expect((await db.one("SELECT count(*)::int n FROM owner_notices WHERE text LIKE 'Registro nuevo%n@x.pe%'") as any).n).toBe(1);
  });
});

it('a contact message is kept for the owner', async () => {
  const r = await app.inject({ method: 'POST', url: '/api/public/contact', payload: { nombre: 'Ana', email: 'ana@x.pe', mensaje: 'Quiero saber de los planes' } });
  expect(r.statusCode).toBe(200);
  expect((await db.one("SELECT text FROM owner_notices WHERE text LIKE '%ana@x.pe%'") as any).text).toContain('Quiero saber de los planes');
});

it('the first AI message of a chat says it is an AI', async () => {
  const { aiNotice } = await import('../ai/employee.js');
  expect(aiNotice('STAND 120')).toBe('_Soy el asistente virtual (IA) de STAND 120_ 🤖');
});

it('the mailbox password is never sent back, and saving the dots keeps it', async () => {
  const reg = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email: 's@x.pe', password: 'clave-larga-1', business_name: 'S' } });
  const headers = { authorization: `Bearer ${reg.json().token}` };
  const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/settings', headers, payload });
  expect((await put({ payments_imap_pass: 'secreta-123' })).body).not.toContain('secreta-123');
  const page = (await app.inject({ url: '/api/settings', headers })).json();
  expect(page.payments_imap_pass).toBe('••••••••');
  await put({ payments_imap_pass: page.payments_imap_pass, business_name: 'S2' });
  const stored = await db.one("SELECT value FROM settings WHERE key = 'payments_imap_pass' AND value = 'secreta-123'");
  expect(stored).toBeTruthy();
});
