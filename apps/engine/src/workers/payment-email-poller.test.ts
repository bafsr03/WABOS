import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Tenant routing for Yape/Plin email ingestion.
//
// The IMAP conversation itself isn't exercised here (that needs a mail server);
// what is exercised is the part that was broken: WHICH businesses get polled.
// The poller used to be kicked off once at boot with no business context, so it
// read business 1's settings and served only business 1 — every other tenant
// could fill in their IMAP details and never be polled at all.

let schema: string;
let db: typeof import('../db/index.js');
let poller: typeof import('./payment-email-poller.js');
let ctx: typeof import('../context.js');

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  ctx = await import('../context.js');
  poller = await import('./payment-email-poller.js');
});

afterAll(async () => { await db.pool.end(); await dropTempSchema(schema); });

beforeEach(async () => {
  await db.none("DELETE FROM settings WHERE key LIKE 'payments_%'");
});

/** A second/third tenant, so "business 1 only" bugs have somewhere to hide. */
async function makeBusiness(name: string): Promise<number> {
  const row = await db.one<{ id: number }>(
    "INSERT INTO businesses (name, plan_tier) VALUES ($1, 'free') RETURNING id", [name]);
  return row!.id;
}

const enableEmail = (businessId: number) =>
  db.none(
    `INSERT INTO settings (business_id, key, value) VALUES ($1, 'payments_ground_truth_source', 'email')
     ON CONFLICT (business_id, key) DO UPDATE SET value = EXCLUDED.value`,
    [businessId],
  );

describe('businessesWithEmailIngest', () => {
  it('finds no tenants when nobody has turned email ingestion on', async () => {
    expect(await poller.businessesWithEmailIngest()).toEqual([]);
  });

  it('finds a tenant that is NOT business 1', async () => {
    const other = await makeBusiness('Bodega Dos');
    await enableEmail(other);

    // The regression: this used to be unreachable, because the only inbox ever
    // polled was whichever one the default business context pointed at.
    expect(await poller.businessesWithEmailIngest()).toEqual([other]);
  });

  it('finds every tenant that has it on, and ignores the ones that do not', async () => {
    const a = await makeBusiness('Tienda A');
    const b = await makeBusiness('Tienda B');
    const c = await makeBusiness('Tienda C');
    await enableEmail(a);
    await enableEmail(c);
    await db.none(
      "INSERT INTO settings (business_id, key, value) VALUES ($1, 'payments_ground_truth_source', 'webhook')",
      [b],
    );

    const found = await poller.businessesWithEmailIngest();
    expect(found.sort()).toEqual([a, c].sort());
  });

  it('picks up a tenant that enables it after boot, with no restart', async () => {
    const late = await makeBusiness('Tienda Tardía');
    expect(await poller.businessesWithEmailIngest()).toEqual([]);
    await enableEmail(late);
    expect(await poller.businessesWithEmailIngest()).toEqual([late]);
  });
});

describe('sweepPaymentEmails', () => {
  it('does nothing, and throws nothing, when no tenant has it on', async () => {
    await expect(poller.sweepPaymentEmails()).resolves.toBeUndefined();
  });

  it('keeps sweeping the other tenants when one mailbox is unreachable', async () => {
    // Both have ingestion on but no reachable IMAP host, so pollPaymentEmails()
    // bails on the empty-config guard rather than dialling out. What matters is
    // that the sweep visits each tenant and completes.
    const a = await makeBusiness('Tienda A');
    const b = await makeBusiness('Tienda B');
    await enableEmail(a);
    await enableEmail(b);

    await expect(poller.sweepPaymentEmails()).resolves.toBeUndefined();
  });

  it('enters each tenant context rather than leaking the default business', async () => {
    const other = await makeBusiness('Bodega Dos');
    await enableEmail(other);
    await poller.sweepPaymentEmails();
    // The sweep must not have left a tenant bound to the ambient context.
    expect(ctx.currentBusinessId()).toBe(ctx.DEFAULT_BUSINESS_ID);
  });
});
