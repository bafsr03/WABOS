import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { useTempSchema, dropTempSchema } from '../../test-helpers/tempSchema.js';

let schema: string, db: typeof import('../../db/index.js'), flow: typeof import('./flow.js'), renewals: typeof import('./flow-renewals.js'), plans: typeof import('../manual-plans.js'), app: any;
const DAY = 86_400, now = () => Math.floor(Date.now() / 1000);
// Flow, faked: what each token is worth, and every call we made.
const flowSays = new Map<string, any>(); const calls: { url: string; body: URLSearchParams }[] = [];
let n = 0, email = 0;
// What Flow does with an automatic charge. Each test picks one.
const record = (rest: any, status: number) => { const st = { flowOrder: 9000 + ++n, commerceOrder: rest.commerceOrder, status, currency: 'PEN', amount: Number(rest.amount) }; flowSays.set(rest.commerceOrder, st); return st; };
const accepts = (rest: any) => Response.json(record(rest, 2));
let charge: (rest: any) => Response = accepts, lookupDown = false;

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
  flow = await import('./flow.js'); renewals = await import('./flow-renewals.js'); plans = await import('../manual-plans.js');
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
    if (url.endsWith('/customer/create')) return Response.json({ customerId: `cus_${++n}` });
    if (url.endsWith('/customer/register')) { flowSays.set(`R${++n}`, { status: '1', customerId: rest.customerId, creditCardType: 'Visa', last4CardDigits: '4425' }); return Response.json({ url: 'https://flow.test/link', token: `R${n}` }); }
    if (url.endsWith('/customer/unRegister')) return Response.json({ customerId: rest.customerId });
    if (url.endsWith('/customer/charge')) return charge(rest);
    if (url.includes('/payment/getStatusByCommerceId')) {
      if (lookupDown) return Response.json({ message: 'try later' }, { status: 503 });
      const st = flowSays.get(rest.commerceId!);
      return st ? Response.json(st) : Response.json({ code: 105, message: 'Transaction not found' }, { status: 400 });
    }
    return Response.json(flowSays.get(rest.token!));
  });
  app = await (await import('../../api/server.js')).buildApi();
});
afterAll(async () => { vi.unstubAllGlobals(); await app.close(); await db.pool.end(); await dropTempSchema(schema); });
beforeEach(() => { calls.length = 0; charge = accepts; lookupDown = false; });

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

describe('a year in one payment', () => {
  it('costs 5% less in whole soles and gives twelve months', async () => {
    const { id, headers } = await shop();
    const status = (await app.inject({ method: 'GET', url: '/api/status', headers })).json();
    expect(status.yearPrices).toEqual({ basico: 444, avanzado: 900, pro: 1584 });
    for (const t of ['basico', 'avanzado', 'pro']) expect(status.yearPrices[t]).toBeLessThanOrEqual(status.planPrices[t] * 12 * 0.95);
    const r = await app.inject({ method: 'POST', url: '/api/billing/checkout', headers, payload: { tier: 'basico', interval: 'year' } });
    expect(Object.fromEntries(calls[0]!.body)).toMatchObject({ amount: '444', subject: 'WABOS Básico - 12 meses' });
    const token = new URL(r.json().url).searchParams.get('token')!;
    pay(token); await notice(token); await notice(token);
    const paid = await get(id);
    expect(paid).toMatchObject({ t: 'basico', s: 'manual' });
    expect((paid.e - now()) / DAY).toBeGreaterThan(364); expect((paid.e - now()) / DAY).toBeLessThan(367);
    // Paying the year must not look like the old, cheaper monthly price.
    expect((await app.inject({ method: 'GET', url: '/api/status', headers })).json().planPrices.basico).toBe(39);
  });
});

describe('automatic renewal', () => {
  let config: any;
  beforeAll(async () => { config = (await import('../../config.js')).config; });
  beforeEach(async () => { config.flowAutoRenew = true; await db.none('UPDATE flow_customers SET auto_renew = false, linked_at = NULL'); });
  const charges = () => calls.filter((c) => c.url.endsWith('/customer/charge'));
  const toggle = (headers: any, on: boolean) => app.inject({ method: 'POST', url: '/api/billing/auto-renew', headers, payload: { on } });
  const back = (token: string) => app.inject({ method: 'POST', url: '/api/billing/flow/linked', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: `token=${token}` });
  const auto = async (headers: any) => (await app.inject({ method: 'GET', url: '/api/status', headers })).json().autoRenew;
  const paidShop = async (tier = 'basico') => { const s = await shop(); const { token } = await checkout(s.headers, tier); pay(token); await notice(token); return s; };
  const linked = async (tier?: string) => {
    const s = await paidShop(tier); const token = new URL((await toggle(s.headers, true)).json().url).searchParams.get('token')!;
    expect((await back(token)).headers.location).toContain('auto=on'); calls.length = 0;
    return { ...s, token };
  };
  /** The plan ended `days` ago. Earlier tries move with it. */
  const ended = async (id: number, days = 0) => {
    const e = now() - days * DAY - 5;
    await db.none('UPDATE flow_orders SET renews_end = $2 WHERE business_id = $1 AND renews_end IS NOT NULL', [id, e]);
    await db.none('UPDATE businesses SET current_period_end = $2 WHERE id = $1', [id, e]);
  };
  const orders = (id: number) => db.many('SELECT * FROM flow_orders WHERE business_id = $1 AND renews_end IS NOT NULL ORDER BY attempt', [id]) as Promise<any[]>;

  it('is invisible and refuses until Flow has activated it', async () => {
    const { id, headers } = await linked(); await ended(id); config.flowAutoRenew = false;
    expect(await auto(headers)).toEqual({ available: false, on: false, label: null, amount: null });
    expect((await toggle(headers, true)).statusCode).toBe(503);
    await renewals.sweepAutoRenewals(); expect(charges()).toHaveLength(0);
  });

  it('asks to pay first, and linking charges nothing', async () => {
    const free = await shop(); expect((await toggle(free.headers, true)).statusCode).toBe(409);
    const { headers } = await linked(); expect(charges()).toHaveLength(0);
    expect(await auto(headers)).toEqual({ available: true, on: true, label: 'Visa terminada en 4425', amount: 39 });
    await renewals.sweepAutoRenewals(); expect(charges()).toHaveLength(0); // not due yet
  });

  it('charges once on the date and adds a month', async () => {
    const { id } = await linked(); await ended(id);
    await Promise.all([renewals.sweepAutoRenewals(), renewals.sweepAutoRenewals(), renewals.sweepAutoRenewals()]);
    await renewals.sweepAutoRenewals();
    expect(charges()).toHaveLength(1);
    expect(Object.fromEntries(charges()[0]!.body)).toMatchObject({ amount: '39', currency: 'PEN' });
    const b = await get(id); expect(b.t).toBe('basico'); expect((b.e - now()) / DAY).toBeGreaterThan(27);
  });

  it('after a timeout it asks what happened and never charges twice', async () => {
    const { id } = await linked(); await ended(id);
    charge = (rest) => { record(rest, 2); throw new Error('timeout'); }; lookupDown = true;
    await renewals.sweepAutoRenewals(); await renewals.sweepAutoRenewals();
    expect(charges()).toHaveLength(1); expect((await orders(id))[0]).toMatchObject({ paid_at: null, failed_at: null });
    lookupDown = false; await renewals.sweepAutoRenewals();
    expect(charges()).toHaveLength(1); expect((await get(id)).e).toBeGreaterThan(now());
  });

  it('a timeout Flow knows nothing about waits a day before counting as failed', async () => {
    const { id } = await linked(); await ended(id);
    charge = () => { throw new Error('timeout'); };
    await renewals.sweepAutoRenewals(); await ended(id, 3); await renewals.sweepAutoRenewals();
    expect(charges()).toHaveLength(1);
    await db.none('UPDATE flow_orders SET created_at = created_at - 90000 WHERE business_id = $1', [id]);
    charge = accepts; await renewals.sweepAutoRenewals();
    expect(charges()).toHaveLength(2); expect((await get(id)).e).toBeGreaterThan(now());
  });

  it('a refused charge is tried three times on separate days, then stops', async () => {
    const { id } = await linked(); await ended(id);
    charge = (rest) => { record(rest, 3); return Response.json({ message: 'Rechazo general' }, { status: 401 }); };
    for (const [days, total] of [[0, 1], [1, 1], [2, 2], [3, 2], [4, 3], [4.9, 3]] as const) {
      await ended(id, days); await renewals.sweepAutoRenewals(); await renewals.sweepAutoRenewals();
      expect([days, charges().length]).toEqual([days, total]);
    }
    expect(await db.many("SELECT 1 FROM owner_notices WHERE dedupe LIKE 'flow-auto:%' AND text LIKE '%Rechazo general%'")).toHaveLength(3);
    await ended(id, 6); await plans.sweepManualPlans(); expect((await get(id)).t).toBe('free');
    calls.length = 0; await renewals.sweepAutoRenewals();
    expect(calls.map((c) => c.url)).toEqual(['https://flow.test/api/customer/unRegister']);
  });

  it('an earlier try that went through late counts, instead of a new charge', async () => {
    const { id } = await linked(); await ended(id);
    charge = (rest) => { record(rest, 1); return Response.json({ message: 'x' }, { status: 400 }); };
    await renewals.sweepAutoRenewals(); const [first] = await orders(id); expect(first.failed_at).toBeTruthy();
    flowSays.get(first.id).status = 2; charge = accepts;
    await ended(id, 2); await renewals.sweepAutoRenewals();
    expect(charges()).toHaveLength(1); expect((await get(id)).e).toBeGreaterThan(now());
  });

  it('a payment by QR minutes before is found first', async () => {
    const { id, headers } = await linked(); const { token } = await checkout(headers); pay(token); await ended(id);
    await renewals.sweepAutoRenewals(); expect(charges()).toHaveLength(0); expect((await get(id)).e).toBeGreaterThan(now());
  });

  it('turning it off is immediate, and an old page cannot turn it on again', async () => {
    const { id, headers, token } = await linked(); expect((await toggle(headers, false)).json()).toEqual({ ok: true });
    expect(calls.some((c) => c.url.endsWith('/customer/unRegister'))).toBe(true);
    expect((await back(token)).headers.location).toContain('auto=failed');
    await ended(id); await renewals.sweepAutoRenewals();
    expect(charges()).toHaveLength(0); expect((await auto(headers)).on).toBe(false);
  });

  it('does not believe a link made by someone else, or not made', async () => {
    const { headers } = await paidShop(); const token = new URL((await toggle(headers, true)).json().url).searchParams.get('token')!;
    const real = flowSays.get(token);
    for (const lie of [{ ...real, status: '0' }, { ...real, customerId: 'cus_other' }]) { flowSays.set(token, lie); expect((await back(token)).headers.location).toContain('auto=failed'); }
    expect((await back('made-up')).headers.location).toContain('auto=failed'); expect((await auto(headers)).on).toBe(false);
  });

  it('never charges more than what was agreed, and follows a change of plan', async () => {
    const { id, headers } = await linked(); await db.none('UPDATE flow_customers SET amount = 35 WHERE business_id = $1', [id]);
    expect((await auto(headers)).amount).toBe(35);
    const { token } = await checkout(headers, 'avanzado'); pay(token); await notice(token);
    expect(await auto(headers)).toMatchObject({ on: true, amount: 79 });
  });

  it('paying a year stops the monthly charge', async () => {
    const { headers } = await linked();
    const r = await app.inject({ method: 'POST', url: '/api/billing/checkout', headers, payload: { tier: 'basico', interval: 'year' } });
    const token = new URL(r.json().url).searchParams.get('token')!; pay(token); await notice(token);
    expect((await auto(headers)).on).toBe(false);
    await renewals.sweepAutoRenewals(); expect(calls.some((c) => c.url.endsWith('/customer/unRegister'))).toBe(true);
  });

  it('deleting the account unlinks it at Flow', async () => {
    const { headers } = await linked(); expect((await app.inject({ method: 'DELETE', url: '/api/account', headers })).statusCode).toBe(200);
    expect(calls.some((c) => c.url.endsWith('/customer/unRegister'))).toBe(true);
  });
});
