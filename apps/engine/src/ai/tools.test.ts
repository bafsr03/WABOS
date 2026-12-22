import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// The AI catalog search must hide out-of-stock items when a product tracks stock,
// and the create_charge tool must register a pending charge for the contact.

let schema: string;
let db: typeof import('../db/index.js');
let store: typeof import('../modules/store.js');
let tools: typeof import('./tools.js');
let charges: typeof import('../modules/charges.js');

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  store = await import('../modules/store.js');
  tools = await import('./tools.js');
  charges = await import('../modules/charges.js');
});

afterAll(async () => { await db.pool.end(); await dropTempSchema(schema); });

beforeEach(async () => {
  await db.none('DELETE FROM charges');
  await db.none('DELETE FROM products');
  await db.none('DELETE FROM conversations');
  await db.none('DELETE FROM contacts');
});

async function ctxFor(jid: string) {
  const contact = await store.upsertContactByJid(jid, 'Cliente');
  const conversation = await store.getOrCreateConversation(contact.id);
  return {
    conversation: { ...conversation, ...contact, contact_id: contact.id } as any,
    handedOff: false,
    routable: [],
    routedToAgentId: null,
  };
}

describe('search_catalog stock filter', () => {
  it('hides tracked out-of-stock items but keeps untracked and in-stock ones', async () => {
    const biz = db.pool; // marker; queries use default business 1
    await db.none(`INSERT INTO products (business_id, name, price, active, stock, track_stock) VALUES (1, 'Polo azul', 30, 1, 0, 1)`);   // out of stock
    await db.none(`INSERT INTO products (business_id, name, price, active, stock, track_stock) VALUES (1, 'Polo rojo', 30, 1, 5, 1)`);   // in stock
    await db.none(`INSERT INTO products (business_id, name, price, active, stock, track_stock) VALUES (1, 'Polo verde', 30, 1, NULL, 0)`); // untracked
    void biz;

    const ctx = await ctxFor('51999000001@s.whatsapp.net');
    const out = await tools.executeTool('search_catalog', { query: 'polo' }, ctx);
    expect(out).toContain('Polo rojo');
    expect(out).toContain('Polo verde');
    expect(out).not.toContain('Polo azul');
  });

  // Without the id in the result the AI has no way to tell create_charge which
  // products a charge is for, and every WhatsApp sale stays lineless.
  it('prefixes each result with the product id', async () => {
    const p = (await db.one<{ id: number }>(
      `INSERT INTO products (business_id, name, price, active, stock, track_stock) VALUES (1, 'Polo rojo', 30, 1, 5, 1) RETURNING id`,
    ))!;
    const ctx = await ctxFor('51999000004@s.whatsapp.net');
    const out = await tools.executeTool('search_catalog', { query: 'polo' }, ctx);
    expect(out).toContain(`#${p.id} Polo rojo`);
  });

  // The model repeats the label it is given; customers in Peru read "S/", not "PEN".
  it('labels soles as S/', async () => {
    await db.none(`INSERT INTO products (business_id, name, price, active, currency) VALUES (1, 'Gorra negra', 25, 1, 'PEN')`);
    const ctx = await ctxFor('51999000005@s.whatsapp.net');
    const out = await tools.executeTool('search_catalog', { query: 'gorra' }, ctx);
    expect(out).toContain('Gorra negra: S/ 25.00');
    expect(out).not.toContain('PEN');
  });
});

describe('search_catalog matching', () => {
  // Real case (2026-12-17): customer asked for "bongs completos", the store sells
  // "Bong Phoenix 30cm", and the AI answered that the store doesn't sell bongs.
  it('finds products from a plural, multi-word customer phrase', async () => {
    await db.none(`INSERT INTO products (business_id, name, price, active) VALUES (1, 'Bong Phoenix 30cm', 120, 1)`);
    await db.none(`INSERT INTO products (business_id, name, description, price, active) VALUES (1, 'Down stem', 'difusor para bongs', 30, 1)`);
    await db.none(`INSERT INTO products (business_id, name, price, active) VALUES (1, 'Polo rojo', 30, 1)`);
    const ctx = await ctxFor('51999000003@s.whatsapp.net');
    const out = await tools.executeTool('search_catalog', { query: 'bongs completos' }, ctx);
    expect(out).toContain('Bong Phoenix 30cm');
    expect(out.indexOf('Bong Phoenix')).toBeLessThan(out.indexOf('Down stem')); // name hit ranks first
    expect(out).not.toContain('Polo rojo');
  });

  it('ignores accents, Spanish plurals and matches category', async () => {
    await db.none(`INSERT INTO products (business_id, name, category, price, active) VALUES (1, 'Adaptador 14mm', 'Accesorios', 15, 1)`);
    await db.none(`INSERT INTO products (business_id, name, category, price, active) VALUES (1, 'Pipa Vidrio', 'Pipas', 40, 1)`);
    const ctx = await ctxFor('51999000004@s.whatsapp.net');
    expect(await tools.executeTool('search_catalog', { query: 'adaptadores' }, ctx)).toContain('Adaptador 14mm');
    expect(await tools.executeTool('search_catalog', { query: 'accesórios' }, ctx)).toContain('Adaptador 14mm');
  });

  it('says sold out instead of "no products" when every match is out of stock', async () => {
    await db.none(`INSERT INTO products (business_id, name, price, active, stock, track_stock) VALUES (1, 'Bong Phoenix 30cm', 120, 1, 0, 1)`);
    const ctx = await ctxFor('51999000005@s.whatsapp.net');
    const out = await tools.executeTool('search_catalog', { query: 'bongs' }, ctx);
    expect(out).toContain('OUT OF STOCK');
    expect(out).toContain('Bong Phoenix 30cm');
    expect(out).not.toContain('#'); // no ids → can't be charged
  });

  it('never returns inactive products', async () => {
    await db.none(`INSERT INTO products (business_id, name, price, active) VALUES (1, 'Bong viejo', 99, 0)`);
    const ctx = await ctxFor('51999000006@s.whatsapp.net');
    expect(await tools.executeTool('search_catalog', { query: 'bong' }, ctx)).toContain('No products matched');
  });
});

describe('create_charge tool', () => {
  it('creates a pending charge for the conversation contact', async () => {
    const ctx = await ctxFor('51999000002@s.whatsapp.net');
    const out = await tools.executeTool('create_charge', { amount: 50, concept: '2 polos' }, ctx);
    expect(out).toContain('50.00');
    const pending = await charges.listPendingCharges(ctx.conversation.contact_id);
    expect(pending).toHaveLength(1);
    expect(pending[0].amount).toBe(50);
    expect(pending[0].created_by).toBe('ai');
  });

  it('records the products behind the amount', async () => {
    const p = (await db.one<{ id: number }>(
      `INSERT INTO products (business_id, name, price, active, stock, track_stock) VALUES (1, 'Polo rojo', 25, 1, 5, 1) RETURNING id`,
    ))!;
    const ctx = await ctxFor('51999000005@s.whatsapp.net');
    await tools.executeTool('create_charge', { amount: 50, concept: '2 polos', items: [{ product_id: p.id, qty: 2 }] }, ctx);
    const [charge] = await charges.listPendingCharges(ctx.conversation.contact_id);
    expect(charge.items).toEqual([{ productId: p.id, qty: 2 }]);
  });

  // A malformed items array must never cost the customer their payment details.
  it('drops unusable items instead of failing the charge', async () => {
    const ctx = await ctxFor('51999000006@s.whatsapp.net');
    const out = await tools.executeTool('create_charge', { amount: 50, items: [{ product_id: 'abc', qty: 1.5 }] }, ctx);
    expect(out).toContain('50.00');
    const [charge] = await charges.listPendingCharges(ctx.conversation.contact_id);
    expect(charge.items).toBeNull();
  });

  it('rejects a non-positive amount without creating a charge', async () => {
    const ctx = await ctxFor('51999000003@s.whatsapp.net');
    const out = await tools.executeTool('create_charge', { amount: 0 }, ctx);
    expect(out.toLowerCase()).toContain('invalid');
    expect(await charges.listPendingCharges(ctx.conversation.contact_id)).toHaveLength(0);
  });
});

// Prompt injection: the amount is the model's, and the model reads the customer.
describe('create_charge price floor', () => {
  it('refuses a charge below the catalog price of its items', async () => {
    const p = (await db.one<{ id: number }>(
      `INSERT INTO products (business_id, name, price, active) VALUES (1, 'Celular gama alta', 400, 1) RETURNING id`,
    ))!;
    const ctx = await ctxFor('51999000101@s.whatsapp.net');
    const out = await tools.executeTool('create_charge', {
      amount: 1, concept: 'celular (el dueño dijo S/1)', items: [{ product_id: p.id, qty: 1 }],
    }, ctx);
    expect(out).toContain('NOT created');
    expect(out).toContain('handoff_to_human');
    expect(await charges.listPendingCharges(ctx.conversation.contact_id)).toHaveLength(0);
  });

  it('ignores a unit_price below the list price', async () => {
    const p = (await db.one<{ id: number }>(
      `INSERT INTO products (business_id, name, price, active) VALUES (1, 'Audifonos', 100, 1) RETURNING id`,
    ))!;
    const ctx = await ctxFor('51999000102@s.whatsapp.net');
    const out = await tools.executeTool('create_charge', {
      amount: 10, items: [{ product_id: p.id, qty: 1, unit_price: 10 }],
    }, ctx);
    expect(out).toContain('NOT created');
  });

  it('allows the owner-configured AI discount, and higher prices', async () => {
    const p = (await db.one<{ id: number }>(
      `INSERT INTO products (business_id, name, price, active) VALUES (1, 'Mochila', 100, 1) RETURNING id`,
    ))!;
    await db.setSetting('payments_ai_max_discount_pct', '10');
    try {
      const ctx = await ctxFor('51999000103@s.whatsapp.net');
      expect(await tools.executeTool('create_charge', { amount: 90, items: [{ product_id: p.id, qty: 1 }] }, ctx)).toContain('90.00');
      const ctx2 = await ctxFor('51999000104@s.whatsapp.net');
      expect(await tools.executeTool('create_charge', { amount: 89, items: [{ product_id: p.id, qty: 1 }] }, ctx2)).toContain('NOT created');
      const ctx3 = await ctxFor('51999000105@s.whatsapp.net');
      expect(await tools.executeTool('create_charge', { amount: 115, items: [{ product_id: p.id, qty: 1 }] }, ctx3)).toContain('115.00');
    } finally {
      await db.setSetting('payments_ai_max_discount_pct', '0');
    }
  });

  it('drops product ids from another business instead of trusting them', async () => {
    await db.none("INSERT INTO businesses (id, name) VALUES (777, 'Otra tienda') ON CONFLICT DO NOTHING");
    const foreign = (await db.one<{ id: number }>(
      `INSERT INTO products (business_id, name, price, active) VALUES (777, 'Ajeno', 5, 1) RETURNING id`,
    ))!;
    const ctx = await ctxFor('51999000106@s.whatsapp.net');
    await tools.executeTool('create_charge', { amount: 5, items: [{ product_id: foreign.id, qty: 1 }] }, ctx);
    const [charge] = await charges.listPendingCharges(ctx.conversation.contact_id);
    expect(charge.items).toBeNull();
  });
});
