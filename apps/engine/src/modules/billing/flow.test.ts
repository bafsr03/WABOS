import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { useTempSchema, dropTempSchema } from '../../test-helpers/tempSchema.js';

let schema: string, db: typeof import('../../db/index.js'), flow: typeof import('./flow.js'), plans: typeof import('../manual-plans.js'), app: any;
const DAY = 86_400, now = () => Math.floor(Date.now() / 1000);
// Flow, faked: what each token is worth, and every call we made.
const flowSays = new Map<string, any>(); const calls: { url: string; body: URLSearchParams }[] = [];
let n = 0, email = 0;

const shop = async () => {
  const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email: `f${++email}@x.pe`, password: 'clave-larga-1', business_name: 'F' } });
  const headers = { authorization: `Bearer ${r.json().token}` };
  const id = (await db.one<any>('SELECT m.business_id AS id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1', [`f${email}@x.pe`])).id;
  return { id, headers };
};
const get = (id: number) => db.one('SELECT plan_tier AS t, subscription_status AS s, current_period_end AS e, billing_provider AS p FROM businesses WHERE id = $1', [id]) as Promise<any>;
const checkout = async (headers: any, tier = 'basico') => {
  const r = await app.inject({ method: 'POST', url: '/api/billing/checkout', headers, payload: { tier } });
  return { r, token: r.statusCode === 200 ? new URL(r.json().url).searchParams.get('token')! : '' };
};
const pay = (token: string, over = {}) => flowSays.set(token, { ...flowSays.get(token), status: 2, ...over });
const notice = (token: string) => app.inject({ method: 'POST', url: '/api/webhooks/flow', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: `token=${token}` });

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../../db/index.js'); await db.initDb();
  const { config } = await import('../../config.js');
  Object.assign(config, { billingProvider: 'flow', flowApiKey: 'key', flowSecretKey: 'secret', flowApiUrl: 'https://flow.test/api' });
  flow = await import('./flow.js'); plans = await import('../manual-plans.js');
  vi.stubGlobal('fetch', async (url: string, init: any) => {
    if (!String(url).startsWith('https://flow.test/')) throw new Error(`unexpected request to ${url}`);
    const body = init.body ?? new URL(url).searchParams; calls.push({ url, body });
    const { s, ...rest } = Object.fromEntries(body) as Record<string, string>;
    if (s !== flow.signFlow(rest, 'secret')) return Response.json({ code: 1, message: 'bad signature' }, { status: 401 });
    if (url.endsWith('/payment/create')) {
      const token = `T${++n}`;
      flowSays.set(token, { flowOrder: 9000 + n, commerceOrder: rest.commerceOrder, status: 1, currency: 'PEN', amount: Number(rest.amount) });
      return Response.json({ url: 'https://flow.test/pay', token, flowOrder: 9000 + n });
    }
    return Response.json(flowSays.get(rest.token!));
  });
  app = await (await import('../../api/server.js')).buildApi();
});
afterAll(async () => { vi.unstubAllGlobals(); await app.close(); await db.pool.end(); await dropTempSchema(schema); });
beforeEach(() => { calls.length = 0; });

describe('Flow', () => {
  it('signs the way the Flow docs say', () => {
    // printf 'amount5000apiKeyXXXX-XXXX-XXXXcurrencyCLP' | openssl dgst -sha256 -hmac secret
    expect(flow.signFlow({ currency: 'CLP', apiKey: 'XXXX-XXXX-XXXX', amount: '5000' }, 'secret')).toBe('fe613067477f15cff28b4fdd1116e23343c4fe995f9072f4d87014aba1ac7246');
  });

  it('starts the plan only when Flow says it is paid, and only once', async () => {
    const { id, headers } = await shop(); const { token } = await checkout(headers);
    expect(Object.fromEntries(calls[0]!.body)).toMatchObject({ amount: '39', currency: 'PEN' });
    expect((await notice(token)).statusCode).toBe(200); expect((await get(id)).t).toBe('free');
    pay(token);
    await Promise.all([notice(token), notice(token), notice(token)]);
    const paid = await get(id);
    expect(paid).toMatchObject({ t: 'basico', s: 'manual', p: 'flow' });
    expect(paid.e - now()).toBeLessThan(32 * DAY);
    await notice(token); expect((await get(id)).e).toBe(paid.e);
    expect(await db.many("SELECT 1 FROM owner_notices WHERE dedupe LIKE 'flow-paid:%'")).toHaveLength(1);
  });

  it('refuses a wrong amount and tells the owner', async () => {
    const { id, headers } = await shop(); const { token } = await checkout(headers, 'pro');
    pay(token, { amount: 1 });
    expect((await notice(token)).statusCode).toBe(502); await notice(token);
    expect((await get(id)).t).toBe('free');
    expect(await db.many("SELECT 1 FROM owner_notices WHERE dedupe LIKE 'flow-stuck:%'")).toHaveLength(1);
  });

  it('an unknown token never reaches Flow', async () => {
    expect((await notice('made-up')).statusCode).toBe(200); expect((await notice('')).statusCode).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('the customer comes back by POST to the plan page', async () => {
    const { headers } = await shop(); const { token } = await checkout(headers);
    const back = () => app.inject({ method: 'POST', url: '/api/billing/flow/return', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: `token=${token}` });
    let r = await back(); expect(r.statusCode).toBe(303); expect(r.headers.location).toContain('billing=pending');
    pay(token); r = await back(); expect(r.headers.location).toContain('billing=success');
  });

  it('finds a payment whose notice was lost', async () => {
    const { id, headers } = await shop(); const { token } = await checkout(headers);
    pay(token); await db.none('UPDATE flow_orders SET created_at = created_at - 300 WHERE token = $1', [token]);
    await flow.sweepFlowOrders(); expect((await get(id)).t).toBe('basico');
  });

  it('does not take money from complimentary shops', async () => {
    const { id, headers } = await shop(); await db.none("UPDATE businesses SET plan_tier = 'pro' WHERE id = $1", [id]);
    const { r } = await checkout(headers); expect(r.statusCode).toBe(400); expect(calls).toHaveLength(0);
  });

  it('keeps the old price while the plan does not lapse, and only for that plan', async () => {
    const { id, headers } = await shop();
    const prices = async () => (await app.inject({ method: 'GET', url: '/api/status', headers })).json().planPrices;
    expect(await prices()).toEqual({ basico: 39, avanzado: 79, pro: 139 });
    await plans.activatePrepaidPlan({ businessId: id, tier: 'basico', months: 2, amount: 58, operationNumber: `old-${id}`, provider: 'manual', userId: null });
    expect(await prices()).toEqual({ basico: 29, avanzado: 79, pro: 139 });
    await checkout(headers);
    expect(Object.fromEntries(calls[0]!.body)).toMatchObject({ amount: '29' });
    await db.none("UPDATE businesses SET plan_tier = 'free', subscription_status = 'expired' WHERE id = $1", [id]);
    expect((await prices()).basico).toBe(39);
  });

  it('days left keep their value on another plan', async () => {
    const { id } = await shop();
    const buy = (tier: any, op: string) => plans.activatePrepaidPlan({ businessId: id, tier, months: 1, amount: 1, operationNumber: op, provider: 'flow', userId: null });
    const first = (await buy('basico', 'a1')).periodEnd;
    const left = first - now();
    const second = (await buy('pro', 'a2')).periodEnd;
    expect(Math.abs(second - now() - left * 39 / 139 - 30.5 * DAY)).toBeLessThan(3 * DAY);
  });
});
