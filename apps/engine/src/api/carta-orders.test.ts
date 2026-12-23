import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Carta order → WhatsApp message → charge → paid sale, over the real app and
// the real inbound pipeline. Only the WhatsApp socket is faked.

const sent: { conversationId: number; text: string }[] = [];
vi.mock('../wa/outbound.js', () => {
  const send = async (m: any) => { sent.push(m); return true; };
  return { sendText: send, sendReply: send, sendOwnerText: async () => true };
});

// Receipts in these tests are already read; without a key every one would go to review.
vi.mock('../ai/receipt-extractor.js', async (original) => ({ ...(await original() as object), isExtractorAvailable: () => true }));

let schema: string;
let db: typeof import('../db/index.js');
let orders: typeof import('../modules/carta-orders.js');
let charges: typeof import('../modules/charges.js');
let ctx: typeof import('../context.js');
let inbound: typeof import('../wa/inbound.js');
let tools: typeof import('../ai/tools.js');
let app: FastifyInstance;
const A = { id: 0, h: {} as Record<string, string> };
const B = { id: 0, h: {} as Record<string, string> };
let pollo = 0; let gaseosa = 0;

const call = (method: 'GET' | 'PUT' | 'POST', url: string, h: Record<string, string> = {}, payload?: any) =>
  app.inject({ method, url, headers: h, ...(payload ? { payload } : {}) });
const settings = (over = {}) => ({
  slug: 'don-broaster', published: true, title: '', tagline: '', notice: '', color: '#D6282F', theme: 'light', font: 'audaz',
  phone: '987654321', address: '', instagram: '', facebook: '', tiktok: '',
  delivery: true, pickup: true, delivery_note: '', delivery_fee: 5, auto_orders: true, hours: null, orders_after_hours: false, category_order: [], ...over,
});

let n = 0;
const L = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => { n++; return `TEST${L[Math.floor(n / L.length)]}${L[n % L.length]}`; };
const order = (over: any = {}) => {
  const code = over.code ?? newCode();
  return {
    code, message: `*Nuevo pedido · Don Bróaster*\nPedido #${code}\n\n*2 x Pollo* — S/ 46.00\n*Total: S/ 51.00*`,
    customer: { name: 'Rosa Díaz', mode: 'delivery', address: 'Av. Lima 123', reference: 'portón azul' },
    lines: [{ productId: pollo, qty: 2, picks: [['Papas'], []], note: 'sin ají' }], ...over,
  };
};
let ip = 0;
const register = async (o: any) => (await call('POST', '/api/public/carta/don-broaster/orders', { 'x-forwarded-for': `10.0.0.${++ip}` }, o));
let wa = 0;
const receive = (business: number, jid: string, text: string) => ctx.runWithBusiness(business, () => inbound.handleInbound({
  type: 'notify', messages: [{ key: { remoteJid: jid, id: `wa-${++wa}`, fromMe: false }, message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000), pushName: 'Rosa' } as any],
}));
const chargesOf = async (h: Record<string, string>) => (await call('GET', '/api/charges', h)).json() as any[];
const byCode = async (code: string) => (await chargesOf(A.h)).find((c) => c.order_code === code);

beforeAll(async () => {
  process.env.ANTHROPIC_API_KEY = '';
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  ctx = await import('../context.js');
  orders = await import('../modules/carta-orders.js');
  charges = await import('../modules/charges.js');
  inbound = await import('../wa/inbound.js');
  tools = await import('../ai/tools.js');
  app = await (await import('./server.js')).buildApi();
  for (const [t, email] of [[A, 'a@example.com'], [B, 'b@example.com']] as const) {
    const res = await call('POST', '/api/auth/register', {}, { email, password: 'clave-segura-123', business_name: 'Tienda' });
    t.id = res.json().business.id;
    t.h = { authorization: `Bearer ${res.json().token}` };
    await db.none("UPDATE businesses SET plan_tier = 'pro' WHERE id = $1", [t.id]);
  }
  pollo = (await call('POST', '/api/products', A.h, { name: 'Pollo', price: 20, trackStock: true, stock: 50 })).json().id;
  gaseosa = (await call('POST', '/api/products', A.h, { name: 'Gaseosa', price: 4 })).json().id;
  const options = [
    { name: 'Guarnición', required: true, max: 1, choices: [{ name: 'Papas', price: 3 }, { name: 'Arroz', price: 0 }] },
    { name: 'Extras', required: false, max: 2, choices: [{ name: 'Queso', price: 2 }, { name: 'Tocino', price: 4 }] },
  ];
  await db.none('UPDATE products SET carta_options = $2::jsonb WHERE id = $1', [pollo, JSON.stringify(options)]);
  await ctx.runWithBusiness(A.id, async () => {
    await db.setSetting('payments_yape_name', 'Don Broaster'); await db.setSetting('payments_yape_phone', '987654321');
    await db.setSetting('delivery_enabled', '1');
  });
});
beforeEach(async () => {
  sent.length = 0;
  expect((await call('PUT', '/api/carta', A.h, settings())).statusCode).toBe(200);
});
afterAll(async () => { await app.close(); await db.pool.end(); await dropTempSchema(schema); });

describe('registering an order', () => {
  it('prices options and refuses invalid choices', () => {
    const groups = [{ name: 'G', required: true, max: 1, choices: [{ name: 'a', price: 1.1 }, { name: 'b', price: 0 }] }];
    expect(orders.priceWithOptions(2.2, groups, [['a']])).toBe(3.3);
    for (const bad of [[], [[]], [['a', 'b']], [['zzz']], [['a'], ['x']]]) expect(orders.priceWithOptions(2.2, groups, bad)).toBeNull();
    expect(orders.priceWithOptions(1, [{ ...groups[0], max: 0 }], [['a', 'a']])).toBeNull();
  });

  it('refuses what the carta does not sell or the store does not offer', async () => {
    const other = (await call('POST', '/api/products', B.h, { name: 'Ajeno', price: 1 })).json().id;
    const agotado = (await call('POST', '/api/products', A.h, { name: 'Agotado', price: 1, trackStock: true, stock: 0 })).json().id;
    const line = (productId: number, picks: string[][] = []) => ({ lines: [{ productId, qty: 1, picks }] });
    for (const bad of [line(other), line(agotado), line(pollo), line(pollo, [['Papas'], ['Oro']])]) {
      expect((await register(order(bad))).json()).toEqual({ registered: false });
    }
    expect((await register(order({ customer: { name: 'Rosa', mode: 'delivery', address: '' } }))).json().registered).toBe(false);
    await call('PUT', '/api/carta', A.h, settings({ pickup: false }));
    expect((await register(order({ customer: { name: 'Rosa', mode: 'pickup' } }))).json().registered).toBe(false);
    await call('PUT', '/api/carta', A.h, settings({ auto_orders: false }));
    expect((await register(order())).json().registered).toBe(false);
    await call('PUT', '/api/carta', A.h, settings({ published: false }));
    expect((await register(order())).json().registered).toBe(false);
    expect((await register({ ...order(), code: 'corto' })).statusCode).toBe(400);
    expect((await register(order({ lines: [{ productId: pollo, qty: -1, picks: [['Papas']] }] }))).statusCode).toBe(400);
  });

  it('limits how many one address can register', async () => {
    const codes = [];
    for (let i = 0; i < 41; i++) codes.push((await call('POST', '/api/public/carta/nadie/orders', { 'x-forwarded-for': '9.9.9.9' }, order())).statusCode);
    expect(codes.at(-2)).toBe(200);
    expect(codes.at(-1)).toBe(429);
  });
});

describe('the message arrives', () => {
  it('creates the charge from the catalog, replies with the total, and becomes a sale with stock', async () => {
    const o = order();
    expect((await register(o)).json()).toEqual({ registered: true });
    expect(await byCode(o.code)).toBeUndefined(); // nothing until the customer really sends it
    await receive(A.id, '51911111111@s.whatsapp.net', o.message.replace(/\*/g, '').replace(/\n/g, ' \n'));

    const c = await byCode(o.code);
    expect(c).toMatchObject({
      amount: 51, status: 'pending', needs_confirm: null, delivery_mode: 'delivery', delivery_address: 'Av. Lima 123', delivery_reference: 'portón azul',
      items: [{ productId: pollo, name: 'Pollo', qty: 2, unitPrice: 23, detail: 'Papas · Nota: sin ají' }, { productId: null, name: 'Delivery', qty: 1, unitPrice: 5 }],
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('Total: *S/ 51.00*');
    expect(sent[0].text).toContain('Yape: Don Broaster (987654321)');

    // The same message again must not charge twice, whether or not the page registered it again.
    await receive(A.id, '51911111111@s.whatsapp.net', o.message);
    await register(o);
    await receive(A.id, '51911111111@s.whatsapp.net', o.message);
    expect((await chargesOf(A.h)).filter((x) => x.order_code === o.code)).toHaveLength(1);
    expect(sent).toHaveLength(1);

    const stock = async () => (await db.one<{ stock: number }>('SELECT stock FROM products WHERE id = $1', [pollo]))!.stock;
    const before = await stock();
    await ctx.runWithBusiness(A.id, async () => {
      const { createSaleFromCharge } = await import('../modules/sales.js');
      await createSaleFromCharge(c.id, 'yape');
    });
    expect(await stock()).toBe(before - 2);
    const lines = await db.many('SELECT i.name, i.product_id, i.line_total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.charge_id = $1 ORDER BY i.id', [c.id]);
    expect(lines).toEqual([{ name: 'Pollo', product_id: pollo, line_total: 46 }, { name: 'Delivery', product_id: null, line_total: 5 }]);
  });

  it('never lets another store claim the order', async () => {
    const o = order();
    await register(o);
    await receive(B.id, '51922222222@s.whatsapp.net', o.message);
    expect(await chargesOf(B.h)).toEqual([]);
    expect(sent).toHaveLength(0);
    await receive(A.id, '51922222222@s.whatsapp.net', o.message);
    expect(await byCode(o.code)).toBeTruthy();
  });

  it('ignores an unknown or expired code', async () => {
    const o = order();
    await register(o);
    await db.none('UPDATE carta_orders SET created_at = created_at - 200000 WHERE code = $1', [o.code]);
    await receive(A.id, '51933333333@s.whatsapp.net', o.message);
    await receive(A.id, '51933333333@s.whatsapp.net', 'Pedido #ZZZZZZ por favor');
    expect(await byCode(o.code)).toBeUndefined();
    expect(sent).toHaveLength(0);
  });

  it('holds an edited order: real prices, and no payment request until the owner confirms', async () => {
    const o = order();
    await register(o);
    await receive(A.id, '51944444444@s.whatsapp.net', o.message.replace('S/ 51.00', 'S/ 1.00'));
    const c = await byCode(o.code);
    expect(c).toMatchObject({ amount: 51, needs_confirm: 'edited' });
    expect(sent[0].text).not.toMatch(/Yape|S\/ /);
  });

  it('waits for the delivery cost, then sends the full total once', async () => {
    await call('PUT', '/api/carta', A.h, settings({ delivery_fee: null }));
    const o = order();
    await register(o);
    const jid = '51955555555@s.whatsapp.net';
    await receive(A.id, jid, o.message);
    const c = await byCode(o.code);
    expect(c).toMatchObject({ amount: 46, needs_confirm: 'delivery' });
    expect(sent[0].text).not.toMatch(/Yape|S\/ /);

    const prompt = () => ctx.runWithBusiness(A.id, () => orders.openOrderPrompt(c.contact_id));
    expect(await prompt()).toMatch(/do not state a total/);
    expect((await call('POST', `/api/charges/${c.id}/remind`, A.h, {})).statusCode).toBe(409);
    expect((await call('POST', `/api/charges/${c.id}/confirm-order`, B.h, { deliveryFee: 1 })).statusCode).toBe(409);
    expect((await call('POST', `/api/charges/${c.id}/confirm-order`, A.h, { deliveryFee: 7.5 })).json()).toEqual({ ok: true, sent: true });
    expect(await byCode(o.code)).toMatchObject({ amount: 53.5, needs_confirm: null });
    expect(sent[1].text).toContain('Total: *S/ 53.50*');
    expect(await prompt()).toMatch(/Total to pay: S\/ 53\.50/);
    expect((await call('POST', `/api/charges/${c.id}/confirm-order`, A.h, { deliveryFee: 7.5 })).statusCode).toBe(409);

    // The AI can't add a second charge for the same food.
    const conversation = await ctx.runWithBusiness(A.id, async () => {
      const { getConversation, getOrCreateConversation } = await import('../modules/store.js');
      return (await getConversation((await getOrCreateConversation(c.contact_id)).id))!;
    });
    const before = (await chargesOf(A.h)).length;
    const said = await ctx.runWithBusiness(A.id, () => tools.executeTool('create_charge', { amount: 46 }, { conversation, handedOff: false, routable: [], routedToAgentId: null } as any));
    expect(said).toMatch(/NOT created/);
    expect(await chargesOf(A.h)).toHaveLength(before);
  });

  it('a pickup order has no delivery cost and is never asked for an address', async () => {
    const o = order({ customer: { name: 'Rosa', mode: 'pickup', address: 'x' }, lines: [{ productId: gaseosa, qty: 1, picks: [] }] });
    await register(o);
    await receive(A.id, '51966666666@s.whatsapp.net', o.message);
    const c = await byCode(o.code);
    expect(c).toMatchObject({ amount: 4, delivery_mode: 'pickup', delivery_address: null, needs_confirm: null });
    expect(charges.shouldAskDelivery({ deliveryEnabled: true }, c)).toBe(false);
    expect(charges.shouldAskDelivery({ deliveryEnabled: true }, { ...c, delivery_mode: null })).toBe(true);
  });

  it('auto-confirms a payment for a settled order, but sends one for an unsettled order to a person', async () => {
    const verifier = await import('../workers/receipt-verifier.js');
    await ctx.runWithBusiness(A.id, async () => {
      await db.setSetting('payments_auto_confirm', '1'); await db.setSetting('payments_require_bank_match', '0');
    });
    // A screenshot already read by the AI (second pass), for exactly the charge's amount.
    const pay = async (code: string, operation: string) => {
      const c = await byCode(code);
      return ctx.runWithBusiness(A.id, async () => {
        const conv = (await db.one<{ id: number }>('SELECT id FROM conversations WHERE contact_id = $1', [c.contact_id]))!.id;
        const msg = (await db.one<{ id: number }>("INSERT INTO messages (conversation_id, direction, text, timestamp) VALUES ($1, 'in', '[imagen]', 1) RETURNING id", [conv]))!.id;
        const media = (await db.one<{ id: number }>("INSERT INTO media (message_id, mime, path, size_bytes, sha256) VALUES ($1, 'image/png', 'x', 1, $2) RETURNING id", [msg, operation]))!.id;
        const r = await charges.createReceipt({ mediaId: media, messageId: msg, contactId: c.contact_id, conversationId: conv });
        await charges.saveReceiptExtraction(r.id, {
          is_receipt: true, provider: 'yape', amount: c.amount, currency: 'PEN', date: new Date().toISOString(), operation_number: operation,
          sender_name: 'Rosa', recipient_name: 'Don Broaster', recipient_phone_suffix: '321', confidence: 0.99,
        } as any);
        await verifier.processReceiptJob({ receiptId: r.id, tryCount: 1 });
        return (await charges.getReceipt(r.id))!;
      });
    };
    const settled = order();
    await register(settled); await receive(A.id, '51977777777@s.whatsapp.net', settled.message);
    expect((await pay(settled.code, '11111111')).outcome).toBe('auto_verified');
    expect(await byCode(settled.code)).toMatchObject({ status: 'paid' });

    await call('PUT', '/api/carta', A.h, settings({ delivery_fee: null }));
    const open = order();
    await register(open); await receive(A.id, '51988888888@s.whatsapp.net', open.message);
    const r = await pay(open.code, '22222222');
    expect(r.outcome).toBe('review');
    expect(r.reasons).toContain('order_unconfirmed');
    expect(await byCode(open.code)).toMatchObject({ status: 'review' });
  });
});
