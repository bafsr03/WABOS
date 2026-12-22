import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Delivery capture. The rule the AI depends on: an address always attaches to
// the order the customer just paid for, and never to an older one — a customer
// who buys twice a week must not have Tuesday's address land on last Friday's
// order.

let schema: string;
let db: typeof import('../db/index.js');
let charges: typeof import('./charges.js');
let store: typeof import('./store.js');

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  charges = await import('./charges.js');
  store = await import('./store.js');
});

afterAll(async () => { await db.pool.end(); await dropTempSchema(schema); });

beforeEach(async () => {
  await db.none('DELETE FROM charges');
  await db.none('DELETE FROM contacts');
});

async function contact(): Promise<number> {
  const c = await store.upsertContactByJid(`51${Math.floor(Math.random() * 1e9)}@s.whatsapp.net`);
  return c.id;
}

/** A charge in the state the delivery question leaves it: paid, and asked. */
async function paidAndAsked(contactId: number, concept: string, paidAt: number): Promise<number> {
  const row = await db.one<{ id: number }>(
    `INSERT INTO charges (business_id, contact_id, amount, concept, status, paid_at, delivery_asked_at)
     VALUES (1, $1, 50, $2, 'paid', $3, $3) RETURNING id`,
    [contactId, concept, paidAt],
  );
  return row!.id;
}

describe('latestChargeAwaitingDelivery', () => {
  it('finds the order the customer just paid for', async () => {
    const c = await contact();
    const id = await paidAndAsked(c, 'Pedido de hoy', Math.floor(Date.now() / 1000));
    expect((await charges.latestChargeAwaitingDelivery(c))?.id).toBe(id);
  });

  it('picks the most recent when the customer has bought before', async () => {
    const c = await contact();
    const oldOrder = await paidAndAsked(c, 'Pedido del viernes', Math.floor(Date.now() / 1000) - 86400 * 4);
    const newOrder = await paidAndAsked(c, 'Pedido de hoy', Math.floor(Date.now() / 1000));
    expect((await charges.latestChargeAwaitingDelivery(c))?.id).toBe(newOrder);
    expect(newOrder).not.toBe(oldOrder);
  });

  it('ignores an order that already has an address', async () => {
    const c = await contact();
    const id = await paidAndAsked(c, 'Ya despachado', Math.floor(Date.now() / 1000));
    await charges.setChargeDelivery(id, 'Av. Aviación 5024');
    expect(await charges.latestChargeAwaitingDelivery(c)).toBeUndefined();
  });

  it('ignores an unpaid order — the address is only asked for after payment', async () => {
    const c = await contact();
    await db.none(
      `INSERT INTO charges (business_id, contact_id, amount, concept, status, delivery_asked_at)
       VALUES (1, $1, 50, 'Sin pagar', 'pending', $2)`,
      [c, Math.floor(Date.now() / 1000)],
    );
    expect(await charges.latestChargeAwaitingDelivery(c)).toBeUndefined();
  });

  it('ignores a paid order the AI never asked about', async () => {
    const c = await contact();
    await db.none(
      "INSERT INTO charges (business_id, contact_id, amount, concept, status, paid_at) VALUES (1, $1, 50, 'Retiro en tienda', 'paid', $2)",
      [c, Math.floor(Date.now() / 1000)],
    );
    expect(await charges.latestChargeAwaitingDelivery(c)).toBeUndefined();
  });

  it('does not reach into another customer’s orders', async () => {
    const mine = await contact();
    const theirs = await contact();
    await paidAndAsked(theirs, 'Pedido ajeno', Math.floor(Date.now() / 1000));
    expect(await charges.latestChargeAwaitingDelivery(mine)).toBeUndefined();
  });
});

describe('setChargeDelivery', () => {
  it('stores the address and the reference', async () => {
    const c = await contact();
    const id = await paidAndAsked(c, 'Pedido', Math.floor(Date.now() / 1000));
    await charges.setChargeDelivery(id, 'Av. Aviación 5024, Surco', 'frente al parque, portón azul');

    const row = await db.one<{ delivery_address: string; delivery_reference: string }>(
      'SELECT delivery_address, delivery_reference FROM charges WHERE id = $1', [id]);
    expect(row).toEqual({ delivery_address: 'Av. Aviación 5024, Surco', delivery_reference: 'frente al parque, portón azul' });
  });

  it('works when the customer gives no reference', async () => {
    const c = await contact();
    const id = await paidAndAsked(c, 'Pedido', Math.floor(Date.now() / 1000));
    await charges.setChargeDelivery(id, 'Jr. Lampa 123');
    const row = await db.one<{ delivery_reference: string | null }>(
      'SELECT delivery_reference FROM charges WHERE id = $1', [id]);
    expect(row?.delivery_reference).toBeNull();
  });

  it('copies the address onto the sale, so the register knows where it went', async () => {
    const c = await contact();
    const id = await paidAndAsked(c, 'Pedido', Math.floor(Date.now() / 1000));
    await db.none(
      `INSERT INTO sales (business_id, contact_id, channel, subtotal, total, payment_method, net, currency, charge_id, created_by)
       VALUES (1, $1, 'whatsapp', 50, 50, 'yape', 50, 'PEN', $2, 'ai')`,
      [c, id],
    );
    await charges.setChargeDelivery(id, 'Av. Aviación 5024');

    const sale = await db.one<{ delivery_address: string }>(
      'SELECT delivery_address FROM sales WHERE charge_id = $1', [id]);
    expect(sale?.delivery_address).toBe('Av. Aviación 5024');
  });
});
