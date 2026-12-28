import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// The Pedidos screen over the real app: a store without a linked WhatsApp takes
// an order from the carta to the register, and one with it never ends up with
// two sales for the same food.

const sent: { conversationId: number; text: string }[] = [];
vi.mock('../wa/outbound.js', () => {
  const send = async (m: any) => { sent.push(m); return true; };
  return { sendText: send, sendReply: send, sendOwnerText: async () => true };
});
let linked = false;
const opened = vi.hoisted(() => vi.fn());
vi.mock('../wa/state.js', async (original) => ({
  ...(await original() as object), waSessionOpen: opened, waState: async () => ({ status: linked ? 'connected' : 'disconnected', qr: null, me: null }),
}));

let schema: string;
let db: typeof import('../db/index.js');
let orders: typeof import('../modules/carta-orders.js');
let ctx: typeof import('../context.js');
let inbound: typeof import('../wa/inbound.js');
let app: FastifyInstance;
const A = { id: 0, h: {} as Record<string, string> };
const B = { id: 0, h: {} as Record<string, string> };
let pollo = 0;
const events: any[] = [];

const call = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, h: Record<string, string> = {}, payload?: any) =>
  app.inject({ method, url, headers: h, ...(payload ? { payload } : {}) });
const settings = (over = {}) => ({
  slug: 'don-broaster', published: true, notice: '', phone: '987654321', delivery: true, pickup: true, delivery_note: '',
  delivery_fee: 5, auto_orders: true, hours: null, orders_after_hours: false, category_order: [], ...over,
});
const L = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
let n = 0;
const newCode = () => { n++; return `PEDD${L[Math.floor(n / L.length)]}${L[n % L.length]}`; };
let ip = 0;
/** What the page does when the customer taps "Pedir por WhatsApp". */
async function place(over: any = {}) {
  const code = over.code ?? newCode();
  const body = {
    code, message: `Pedido #${code}\nTotal`, customer: { name: 'Rosa Díaz', mode: 'delivery', address: 'Av. Lima 123', reference: 'portón azul' },
    lines: [{ productId: pollo, qty: 2, picks: [], note: 'sin ají' }], ...over,
  };
  const res = await call('POST', '/api/public/carta/don-broaster/orders', { 'x-forwarded-for': `10.1.0.${++ip}` }, body);
  return { code, message: body.message, registered: res.json().registered as boolean };
}
let wa = 0;
const receive = (jid: string, text: string) => ctx.runWithBusiness(A.id, () => inbound.handleInbound({
  type: 'notify', messages: [{ key: { remoteJid: jid, id: `o-${++wa}`, fromMe: false }, message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000), pushName: 'Rosa' } as any],
}));
const list = async (view = 'open', h = A.h) => (await call('GET', `/api/orders?view=${view}`, h)).json() as any[];
const byCode = async (code: string, view = 'open') => (await list(view)).find((o) => o.code === code);
const act = (id: number, action: string, body: object = {}, h = A.h) => call('POST', `/api/orders/${id}/${action}`, h, body);
const stock = async () => (await db.one<{ stock: number }>('SELECT stock FROM products WHERE id = $1', [pollo]))!.stock;
const sales = () => db.many<any>(`SELECT * FROM sales WHERE business_id = $1 AND status = 'completed' ORDER BY id`, [A.id]);
const newCount = async () => (await call('GET', '/api/orders/new-count', A.h)).json().count;

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  ctx = await import('../context.js');
  orders = await import('../modules/carta-orders.js');
  inbound = await import('../wa/inbound.js');
  (await import('../events.js')).bus.on('event', (e) => { if (e.type === 'order.updated') events.push(e); });
  app = await (await import('./server.js')).buildApi();
  for (const [t, email] of [[A, 'a@example.com'], [B, 'b@example.com']] as const) {
    const res = await call('POST', '/api/auth/register', {}, { email, password: 'clave-segura-123', business_name: 'Tienda' });
    t.id = res.json().business.id; // on the free plan: this is what a new shop gets
    t.h = { authorization: `Bearer ${res.json().token}` };
  }
  pollo = (await call('POST', '/api/products', A.h, { name: 'Pollo', price: 23, cost: 10, trackStock: true, stock: 100 })).json().id;
  await call('PUT', '/api/settings', A.h, { payments_yape_name: 'Don Broaster', payments_yape_phone: '987654321' });
});
beforeEach(async () => {
  linked = false; sent.length = 0; events.length = 0;
  await db.none(`UPDATE settings SET value = '' WHERE key = 'account_phone'`);
  expect((await call('PUT', '/api/carta', A.h, settings())).statusCode).toBe(200);
});
afterAll(async () => { await app.close(); await db.pool.end(); await dropTempSchema(schema); });

const link = async (phone = '51987654321') => { linked = true; await ctx.runWithBusiness(A.id, () => db.setSetting('account_phone', phone)); };

describe('a store that never linked its WhatsApp', () => {
  it('sees the order at once and takes it to the register', async () => {
    const before = { stock: await stock(), sales: (await sales()).length, count: await newCount() };
    const { code, registered } = await place();
    expect(registered).toBe(true);
    expect(events).toMatchObject([{ arrived: true, order: { code, total: 'S/ 51.00', summary: '2 x Pollo', name: 'Rosa Díaz' } }]);
    expect(await newCount()).toBe(before.count + 1);
    const o = await byCode(code);
    expect(o).toMatchObject({
      status: 'new', unsent: false, message_arrived: false, paid: false, subtotal: 46, fee: 5, customer_name: 'Rosa Díaz', address: 'Av. Lima 123',
      items: [{ productId: pollo, name: 'Pollo', qty: 2, unitPrice: 23, detail: 'Nota: sin ají' }],
    });

    expect((await act(o.id, 'pay', { method: 'yape' })).json().code).toBe('NOT_ACCEPTED');
    const accepted = (await act(o.id, 'accept')).json();
    expect(accepted.sent).toBe(false);
    expect(accepted.reply).toContain('Total: *S/ 51.00*');
    expect(accepted.reply).toContain('Yape: Don Broaster (987654321)');
    expect((await act(o.id, 'accept')).statusCode).toBe(409);
    expect((await act(o.id, 'done')).json().code).toBe('UNPAID');
    expect((await act(o.id, 'pay', { method: 'bitcoin' })).statusCode).toBe(400);

    expect((await act(o.id, 'pay', { method: 'cash' })).statusCode).toBe(200);
    expect(await byCode(code)).toMatchObject({ status: 'accepted', paid: true, payment_method: 'cash' });
    expect(await stock()).toBe(before.stock - 2);
    const all = await sales();
    expect(all).toHaveLength(before.sales + 1);
    expect(all.at(-1)).toMatchObject({ total: 51, cost_total: 20, channel: 'whatsapp', payment_method: 'cash', delivery_address: 'Av. Lima 123' });
    const lines = await db.many('SELECT name, qty, line_total FROM sale_items WHERE sale_id = $1 ORDER BY id', [all.at(-1).id]);
    expect(lines).toEqual([{ name: 'Pollo', qty: 2, line_total: 46 }, { name: 'Delivery', qty: 1, line_total: 5 }]);

    expect((await act(o.id, 'cancel')).json().code).toBe('PAID');
    expect((await act(o.id, 'done')).statusCode).toBe(200);
    expect(await byCode(code)).toBeUndefined();
    expect(await byCode(code, 'closed')).toMatchObject({ status: 'done', paid: true });
    expect(sent).toHaveLength(0); // there is nothing linked to send with
  });

  it('records one sale however many times the button is tapped', async () => {
    const o = await byCode((await place()).code);
    await act(o.id, 'accept');
    const before = { stock: await stock(), sales: (await sales()).length };
    const codes = (await Promise.all([1, 2, 3, 4].map(() => act(o.id, 'pay', { method: 'yape', done: true })))).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 409, 409, 409]);
    expect(await sales()).toHaveLength(before.sales + 1);
    expect(await stock()).toBe(before.stock - 2);
  });

  it('asks for the delivery cost when the store has no fixed one', async () => {
    await call('PUT', '/api/carta', A.h, settings({ delivery_fee: null }));
    const o = await byCode((await place()).code);
    expect(o.fee).toBeNull();
    expect((await act(o.id, 'accept')).json().code).toBe('FEE_REQUIRED');
    expect((await act(o.id, 'accept', { deliveryFee: -1 })).statusCode).toBe(400);
    expect((await act(o.id, 'accept', { deliveryFee: 7.5 })).json().reply).toContain('Total: *S/ 53.50*');
    const pickup = await byCode((await place({ customer: { name: 'Luis', mode: 'pickup' } })).code);
    expect((await act(pickup.id, 'accept')).json().reply).not.toContain('Delivery');
  });

  it('can be charged again after its sale is voided', async () => {
    const o = await byCode((await place()).code);
    await act(o.id, 'accept'); await act(o.id, 'pay', { method: 'yape' });
    const { sale_id } = await byCode(o.code);
    const { voidSale } = await import('../modules/sales.js');
    await ctx.runWithBusiness(A.id, () => voidSale(sale_id));
    expect(await byCode(o.code)).toMatchObject({ paid: false });
    expect((await act(o.id, 'pay', { method: 'cash' })).statusCode).toBe(200);
    expect(await byCode(o.code)).toMatchObject({ paid: true, payment_method: 'cash' });
  });

  it('still charges an order whose product was deleted meanwhile', async () => {
    const id = (await call('POST', '/api/products', A.h, { name: 'Temporal', price: 8 })).json().id;
    const o = await byCode((await place({ lines: [{ productId: id, qty: 1, picks: [] }] })).code);
    await act(o.id, 'accept');
    await db.none('DELETE FROM products WHERE id = $1', [id]);
    expect((await act(o.id, 'pay', { method: 'cash' })).statusCode).toBe(200);
    expect((await sales()).at(-1)).toMatchObject({ total: 13 });
  });

  it('keeps one order when the customer changes the cart before sending', async () => {
    const first = await place();
    const second = await place({ replaces: first.code, lines: [{ productId: pollo, qty: 3, picks: [] }] });
    expect(await byCode(first.code)).toBeUndefined();
    expect(await byCode(second.code)).toMatchObject({ subtotal: 69 });
    // Once accepted it is the store's: a later one is another order.
    await act((await byCode(second.code)).id, 'accept');
    await place({ replaces: second.code });
    expect(await byCode(second.code)).toBeTruthy();
  });
});

describe('a store with its WhatsApp linked', () => {
  it('tells nobody until the message arrives, then charges once', async () => {
    await link();
    const count = await newCount();
    const p = await place();
    expect(events[0].arrived).toBe(false);
    expect(await byCode(p.code)).toMatchObject({ unsent: true });
    expect(await newCount()).toBe(count);

    await receive('51911111111@s.whatsapp.net', p.message);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(events.at(-1)).toMatchObject({ arrived: true, order: { code: p.code, conversationId: expect.any(Number) } });
    const o = await byCode(p.code);
    expect(o).toMatchObject({ unsent: false, message_arrived: true, contact_phone: '51911111111', charge_id: expect.any(Number) });
    expect(await newCount()).toBe(count + 1);

    // The customer already has the total: accepting doesn't repeat it.
    expect((await act(o.id, 'accept')).json()).toEqual({ reply: null, sent: false });
    const before = (await sales()).length;
    expect((await Promise.all([1, 2].map(() => act(o.id, 'pay', { method: 'cash' })))).map((r) => r.statusCode)).toContain(200);
    expect(await sales()).toHaveLength(before + 1);
    expect((await sales()).at(-1)).toMatchObject({ total: 51, payment_method: 'cash', charge_id: o.charge_id });
    expect((await call('GET', '/api/charges?status=paid', A.h)).json().some((c: any) => c.id === o.charge_id)).toBe(true);
  });

  it('expects no message when orders go to another number', async () => {
    await link('51900000000');
    expect(await byCode((await place()).code)).toMatchObject({ unsent: false });
  });

  it('a payment confirmed from the receipt marks the order paid', async () => {
    await link();
    const p = await place();
    await receive('51922222222@s.whatsapp.net', p.message);
    const o = await byCode(p.code);
    const { createSaleFromCharge } = await import('../modules/sales.js');
    await ctx.runWithBusiness(A.id, () => createSaleFromCharge(o.charge_id, 'yape'));
    expect(await byCode(p.code)).toMatchObject({ paid: true, payment_method: 'yape' });
    await act(o.id, 'accept');
    expect((await act(o.id, 'pay', { method: 'cash' })).json().code).toBe('PAID');
    expect((await act(o.id, 'done')).statusCode).toBe(200);
  });

  it('sends the total when the store confirms the delivery cost', async () => {
    await call('PUT', '/api/carta', A.h, settings({ delivery_fee: null }));
    await link();
    const p = await place();
    await receive('51933333333@s.whatsapp.net', p.message);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const o = await byCode(p.code);
    expect(o.needs_confirm).toBe('delivery');
    expect((await act(o.id, 'accept')).json().code).toBe('FEE_REQUIRED');
    expect((await act(o.id, 'accept', { deliveryFee: 6 })).json()).toMatchObject({ sent: true });
    expect(sent[1].text).toContain('Total: *S/ 52.00*');
    expect(await byCode(p.code)).toMatchObject({ status: 'accepted', fee: 6, needs_confirm: null });
  });

  it('with automatic orders off, waits for the store and never lets the AI charge the same food', async () => {
    await call('PUT', '/api/carta', A.h, settings({ auto_orders: false }));
    await link();
    const p = await place();
    await receive('51944444444@s.whatsapp.net', p.message);
    const o = await byCode(p.code);
    expect(o).toMatchObject({ message_arrived: true, charge_id: null });
    const prompt = () => ctx.runWithBusiness(A.id, () => orders.openOrderPrompt(o.contact_id));
    expect(await prompt()).toMatch(/do not state a total/);
    expect((await act(o.id, 'accept')).json()).toMatchObject({ sent: true });
    expect(await prompt()).toMatch(/Total to pay: S\/ 51\.00/);
    expect((await byCode(p.code)).charge_id).toEqual(expect.any(Number)); // so the capture can be verified
  });

  it('cancelling the order cancels its charge, and the other way round', async () => {
    await link();
    const status = async (id: number) => (await call('GET', '/api/charges', A.h)).json().find((c: any) => c.id === id).status;
    const one = await place(); await receive('51955555555@s.whatsapp.net', one.message);
    const a = await byCode(one.code);
    expect((await act(a.id, 'cancel')).statusCode).toBe(200);
    expect(await status(a.charge_id)).toBe('cancelled');
    const two = await place(); await receive('51966666666@s.whatsapp.net', two.message);
    const b = await byCode(two.code);
    await call('POST', `/api/charges/${b.charge_id}/cancel`, A.h, {});
    expect(await byCode(two.code, 'closed')).toMatchObject({ status: 'cancelled' });
  });
});

describe('what the owner reads', () => {
  const digest = async () => (await import('../modules/digest.js')).composeDigest;
  const day = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const close = async () => ctx.runWithBusiness(A.id, async () => (await digest())(day()));

  it('the daily close counts what is left to charge and to deliver, without WhatsApp', async () => {
    const address = `Jr. Cierre ${newCode()}`;
    const { code } = await place({ customer: { name: 'Rosa Díaz', mode: 'delivery', address, reference: '' } });
    const o = await byCode(code);
    await act(o.id, 'accept');
    const open = (await close()).text;
    expect(open).not.toContain(address);
    await act(o.id, 'pay', { method: 'cash' });
    const paid = (await close()).text;
    expect(paid).toContain(address);
    expect(paid).not.toBe(open);
    await act(o.id, 'done');
    expect((await close()).text).not.toContain(address);
  });

  it('gives back the confirmation to send again, until it is paid', async () => {
    const { code } = await place();
    const o = await byCode(code);
    expect(o.reply).toBeFalsy();
    const accepted = (await act(o.id, 'accept')).json();
    expect((await byCode(code)).reply).toBe(accepted.reply);
    await act(o.id, 'pay', { method: 'cash' });
    expect((await byCode(code)).reply).toBeFalsy();
  });
});

describe('opening the app', () => {
  it('only starts WhatsApp by itself for a store that had linked it', async () => {
    await call('POST', '/api/session/open', A.h, { resume: true });
    expect(opened).not.toHaveBeenCalled();
    await call('POST', '/api/session/open', A.h, {}); // the owner asked for the QR
    expect(opened).toHaveBeenCalledTimes(1);
    await link();
    await call('POST', '/api/session/open', A.h, { resume: true });
    expect(opened).toHaveBeenCalledTimes(2);
  });
});

describe('limits and privacy', () => {
  it('another store can neither see nor touch an order', async () => {
    const o = await byCode((await place()).code);
    expect(await list('open', B.h)).toEqual([]);
    for (const action of ['accept', 'done', 'cancel']) expect((await act(o.id, action, {}, B.h)).statusCode).toBe(404);
    expect((await act(o.id, 'pay', { method: 'cash' }, B.h)).statusCode).toBe(404);
    expect((await call('DELETE', `/api/orders/${o.id}`, B.h)).statusCode).toBe(404);
    expect((await call('GET', '/api/orders')).statusCode).toBe(401);
  });

  it('forgets what led to nothing and closes what nobody closed', async () => {
    await link();
    const unsent = await place();
    linked = false;
    const ignored = await place();
    const paid = await place();
    const o = await byCode(paid.code);
    await act(o.id, 'accept'); await act(o.id, 'pay', { method: 'cash' });
    const now = Math.floor(Date.now() / 1000);
    await orders.sweepOrders(now + 3 * 86400);
    expect(await byCode(unsent.code)).toBeUndefined();
    expect(await byCode(paid.code, 'closed')).toMatchObject({ status: 'done' });
    expect(await byCode(ignored.code)).toMatchObject({ status: 'new' });
    await orders.sweepOrders(now + 8 * 86400);
    expect(await byCode(ignored.code, 'closed')).toMatchObject({ status: 'expired' });
    await orders.sweepOrders(now + 39 * 86400);
    expect(await byCode(ignored.code, 'closed')).toBeUndefined();
    expect(await byCode(paid.code, 'closed')).toBeTruthy(); // a sale's order stays
  });

  it('deletes a closed order on request, and everything with the account', async () => {
    const o = await byCode((await place()).code);
    expect((await call('DELETE', `/api/orders/${o.id}`, A.h)).statusCode).toBe(409);
    await act(o.id, 'cancel');
    expect((await call('DELETE', `/api/orders/${o.id}`, A.h)).statusCode).toBe(200);
    await place();
    expect((await call('DELETE', '/api/account', A.h)).statusCode).toBe(200);
    expect(await db.many('SELECT 1 FROM orders WHERE business_id = $1', [A.id])).toEqual([]);
  });
});
