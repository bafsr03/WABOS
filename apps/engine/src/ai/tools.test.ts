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
