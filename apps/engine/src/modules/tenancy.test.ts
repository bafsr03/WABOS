import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// The schema + runtime are tenant-shaped: the same helpers, run under different
// business contexts, read and clear only their own tenant's data.

let schema: string;
let db: typeof import('../db/index.js');
let store: typeof import('./store.js');
let reset: typeof import('./reset.js');
let charges: typeof import('./charges.js');
let notifications: typeof import('./payment-notifications.js');
let ctx: typeof import('../context.js');

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  store = await import('./store.js');
  reset = await import('./reset.js');
  charges = await import('./charges.js');
  notifications = await import('./payment-notifications.js');
  ctx = await import('../context.js');
  // Business 1 is seeded by the migration; add a second tenant.
  await db.none("INSERT INTO businesses (id, name) VALUES (2, 'Biz Two')");
});

afterAll(async () => { await db.pool.end(); await dropTempSchema(schema); });

const contactCount = async (businessId: number) =>
  (await db.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM contacts WHERE business_id = $1', [businessId]))!.n;

describe('per-business scoping', () => {
  it('isolates settings, contacts and conversations by business context', async () => {
    await ctx.runWithBusiness(1, async () => {
      await db.setSetting('business_name', 'Alpha');
      const c = await store.upsertContactByJid('5111@s.whatsapp.net', 'Ana');
      await store.getOrCreateConversation(c.id);
    });
    await ctx.runWithBusiness(2, async () => {
      await db.setSetting('business_name', 'Beta');
      const c = await store.upsertContactByJid('5222@s.whatsapp.net', 'Bob');
      await store.getOrCreateConversation(c.id);
    });

    // Settings don't bleed across tenants (same key, different values).
    expect(await ctx.runWithBusiness(1, () => db.getSetting('business_name', ''))).toBe('Alpha');
    expect(await ctx.runWithBusiness(2, () => db.getSetting('business_name', ''))).toBe('Beta');

    // listConversations returns only the current tenant's chats.
    expect(await ctx.runWithBusiness(1, () => store.listConversations())).toHaveLength(1);
    expect(await ctx.runWithBusiness(2, () => store.listConversations())).toHaveLength(1);

    expect(await contactCount(1)).toBe(1);
    expect(await contactCount(2)).toBe(1);
  });

  it('clears connection data for one tenant without touching the other', async () => {
    await ctx.runWithBusiness(1, () => reset.clearConnectionData());

    expect(await ctx.runWithBusiness(1, () => store.listConversations())).toHaveLength(0);
    expect(await contactCount(1)).toBe(1); // CRM kept
    expect(await ctx.runWithBusiness(2, () => store.listConversations())).toHaveLength(1);
    expect(await ctx.runWithBusiness(2, () => db.getSetting('business_name', ''))).toBe('Beta');
  });
});

// A verified receipt for the current tenant, carrying the given operation
// number. Receipts hang off media -> message -> conversation -> contact, so the
// whole chain has to exist for the unique index to be exercised for real.
const verifiedReceipt = async (jid: string, provider: string, opNumber: string) => {
  const contact = await store.upsertContactByJid(jid, 'Cli');
  const convo = await store.getOrCreateConversation(contact.id);
  const message = (await store.insertMessage({ conversationId: convo.id, direction: 'in', text: 'foto' }))!;
  const media = (await db.one<{ id: number }>(
    `INSERT INTO media (message_id, mime, path, size_bytes, sha256)
     VALUES ($1, 'image/jpeg', '/tmp/x.jpg', 1, 'abc') RETURNING id`,
    [message.id],
  ))!;
  return (await db.one<{ id: number }>(
    `INSERT INTO receipts (business_id, media_id, message_id, contact_id, conversation_id,
       provider, operation_number, outcome)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'auto_verified') RETURNING id`,
    [ctx.currentBusinessId(), media.id, message.id, contact.id, convo.id, provider, opNumber],
  ))!;
};

describe('cross-tenant uniqueness', () => {
  // Both of these indexes were global until migration 0015, so one shop's data
  // could block another's.
  it('lets two businesses verify the same operation number', async () => {
    await ctx.runWithBusiness(1, () => verifiedReceipt('51900001@s.whatsapp.net', 'yape', '99887766'));
    // The same op number under another tenant must insert, not raise 23505.
    await expect(
      ctx.runWithBusiness(2, () => verifiedReceipt('51900002@s.whatsapp.net', 'yape', '99887766')),
    ).resolves.toBeDefined();

    expect(await ctx.runWithBusiness(1, () => charges.isOperationNumberUsed('yape', '99887766'))).toBe(true);
    expect(await ctx.runWithBusiness(3 as number, () => charges.isOperationNumberUsed('yape', '99887766'))).toBe(false);
  });

  it('still blocks a reused operation number inside one business', async () => {
    await expect(
      ctx.runWithBusiness(1, () => verifiedReceipt('51900003@s.whatsapp.net', 'yape', '99887766')),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('keeps both tenants\' payment notifications when the external id collides', async () => {
    const insert = () => notifications.insertNotification({ source: 'webhook', externalId: 'evt_same', amount: 10 });
    expect(await ctx.runWithBusiness(1, insert)).not.toBeNull();
    expect(await ctx.runWithBusiness(2, insert)).not.toBeNull();
    // Within one tenant it is still a duplicate.
    expect(await ctx.runWithBusiness(1, insert)).toBeNull();
  });
});
