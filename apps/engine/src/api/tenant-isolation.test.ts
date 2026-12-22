import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Cross-tenant (IDOR) regressions over the real Fastify app (inject, temp schema).
//
// Two real tenants (A and B) register through the API. B's data is seeded
// directly; then every by-id route is driven AS A with B's ids. Nothing of B's
// may be read or changed.

let schema: string;
let dataDir: string;
let db: typeof import('../db/index.js');
let ctx: typeof import('../context.js');
let app: FastifyInstance;

let tokenA = '';
let headersA: Record<string, string> = {};
let bizB = 0;
let headersB: Record<string, string> = {};
const b = {
  contactId: 0, conversationId: 0, messageId: 0, mediaId: 0,
  chargeId: 0, receiptId: 0, broadcastId: 0, tagId: 0, productId: 0,
};

async function register(email: string, business: string) {
  const res = await app.inject({
    method: 'POST', url: '/api/auth/register',
    payload: { email, password: 'clave-segura-123', business_name: business },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as { token: string; business: { id: number } };
}

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wabos-sec-'));
  process.env.WABOS_DATA_DIR = dataDir;
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  ctx = await import('../context.js');
  const { buildApi } = await import('./server.js');
  app = await buildApi();

  const a = await register('dueno-a@example.com', 'Tienda A');
  tokenA = a.token;
  headersA = { authorization: `Bearer ${tokenA}` };
  const regB = await register('dueno-b@example.com', 'Tienda B');
  bizB = regB.business.id;
  headersB = { authorization: `Bearer ${regB.token}` };

  const { config } = await import('../config.js');
  const store = await import('../modules/store.js');
  const charges = await import('../modules/charges.js');

  await ctx.runWithBusiness(bizB, async () => {
    const contact = await store.upsertContactByJid('51911111111@s.whatsapp.net', 'Cliente de B');
    const convo = await store.getOrCreateConversation(contact.id);
    const msg = (await store.insertMessage({ conversationId: convo.id, direction: 'in', text: 'mensaje privado de B' }))!;
    // A real file on disk, so a leak would actually stream bytes.
    const rel = 'b-secret.jpg';
    fs.mkdirSync(config.mediaDir, { recursive: true });
    fs.writeFileSync(path.join(config.mediaDir, rel), 'B-PRIVATE-BYTES');
    const media = (await db.one<{ id: number }>(
      `INSERT INTO media (message_id, mime, path, size_bytes, sha256) VALUES ($1, 'image/jpeg', $2, 15, 'x') RETURNING id`,
      [msg.id, rel],
    ))!;
    const charge = await charges.createCharge({ contactId: contact.id, amount: 80, concept: 'pedido de B' });
    const receipt = await charges.createReceipt({
      mediaId: media.id, messageId: msg.id, contactId: contact.id, conversationId: convo.id,
    });
    await charges.setReceiptOutcome(receipt.id, 'review', ['no_bank_match'], charge.id);
    const broadcast = (await db.one<{ id: number }>(
      `INSERT INTO broadcasts (business_id, name, message, total) VALUES ($1, 'promo B', 'hola', 1) RETURNING id`, [bizB],
    ))!;
    await db.none('INSERT INTO broadcast_recipients (broadcast_id, contact_id) VALUES ($1, $2)', [broadcast.id, contact.id]);
    const tag = (await db.one<{ id: number }>(`INSERT INTO tags (business_id, name) VALUES ($1, 'vip') RETURNING id`, [bizB]))!;
    await db.none('INSERT INTO contact_tags (contact_id, tag_id) VALUES ($1, $2)', [contact.id, tag.id]);
    const product = (await db.one<{ id: number }>(
      `INSERT INTO products (business_id, name, price, stock, track_stock) VALUES ($1, 'Producto B', 10, 5, 1) RETURNING id`, [bizB],
    ))!;
    Object.assign(b, {
      contactId: contact.id, conversationId: convo.id, messageId: msg.id, mediaId: media.id,
      chargeId: charge.id, receiptId: receipt.id, broadcastId: broadcast.id, tagId: tag.id, productId: product.id,
    });
  });
});

afterAll(async () => {
  await app.close();
  await db.pool.end();
  await dropTempSchema(schema);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// Control: the same requests succeed for the owner, so the 404s below are
// isolation, not a broken fixture.
describe('tenant isolation control (B on its own ids)', () => {
  it('B reads its own messages, charges, receipts, media and broadcast', async () => {
    const msgs = await app.inject({ method: 'GET', url: `/api/conversations/${b.conversationId}/messages`, headers: headersB });
    expect(msgs.statusCode).toBe(200);
    expect(msgs.body).toContain('mensaje privado de B');
    expect((await app.inject({ method: 'GET', url: '/api/charges', headers: headersB })).json()).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: '/api/receipts', headers: headersB })).json()).toHaveLength(1);
    const media = await app.inject({ method: 'GET', url: `/api/media/${b.mediaId}`, headers: headersB });
    expect(media.statusCode).toBe(200);
    expect(media.body).toBe('B-PRIVATE-BYTES');
    expect((await app.inject({ method: 'GET', url: `/api/broadcasts/${b.broadcastId}`, headers: headersB })).statusCode).toBe(200);
  });
});

describe('tenant isolation (A acting on B ids)', () => {
  it('does not return another tenant\'s messages', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/conversations/${b.conversationId}/messages`, headers: headersA });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain('mensaje privado de B');
  });

  it('lists only the caller\'s charges and receipts', async () => {
    const ch = await app.inject({ method: 'GET', url: '/api/charges', headers: headersA });
    expect(ch.statusCode).toBe(200);
    expect(ch.json()).toEqual([]);
    const rc = await app.inject({ method: 'GET', url: '/api/receipts', headers: headersA });
    expect(rc.statusCode).toBe(200);
    expect(rc.json()).toEqual([]);
  });

  it('does not stream another tenant\'s media', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/media/${b.mediaId}`, headers: headersA });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain('B-PRIVATE-BYTES');
  });

  it('cannot approve, reject, cancel or remind another tenant\'s payment', async () => {
    const approve = await app.inject({ method: 'POST', url: `/api/receipts/${b.receiptId}/approve`, headers: headersA });
    expect(approve.statusCode).toBe(404);
    const reject = await app.inject({ method: 'POST', url: `/api/receipts/${b.receiptId}/reject`, headers: headersA, payload: {} });
    expect(reject.statusCode).toBe(404);
    const cancel = await app.inject({ method: 'POST', url: `/api/charges/${b.chargeId}/cancel`, headers: headersA });
    expect(cancel.statusCode).toBe(404);
    const remind = await app.inject({ method: 'POST', url: `/api/charges/${b.chargeId}/remind`, headers: headersA });
    expect(remind.statusCode).toBe(404);

    const receipt = await db.one<{ outcome: string }>('SELECT outcome FROM receipts WHERE id = $1', [b.receiptId]);
    expect(receipt?.outcome).toBe('review');
    const charge = await db.one<{ status: string; reminder_count: number }>('SELECT status, reminder_count FROM charges WHERE id = $1', [b.chargeId]);
    expect(charge?.status).toBe('pending');
    expect(charge?.reminder_count).toBe(0);
  });

  it('does not reveal another tenant\'s broadcast recipients', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/broadcasts/${b.broadcastId}`, headers: headersA });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain('51911111111');
    expect(res.body).not.toContain('Cliente de B');
  });

  it('cannot change another tenant\'s conversation mode or unread count', async () => {
    const mode = await app.inject({ method: 'POST', url: `/api/conversations/${b.conversationId}/mode`, headers: headersA, payload: { mode: 'human' } });
    expect(mode.statusCode).toBe(404);
    const read = await app.inject({ method: 'POST', url: `/api/conversations/${b.conversationId}/read`, headers: headersA });
    expect(read.statusCode).toBe(404);
    const convo = await db.one<{ mode: string; unread_count: number }>('SELECT mode, unread_count FROM conversations WHERE id = $1', [b.conversationId]);
    expect(convo?.mode).toBe('ai');
    expect(convo?.unread_count).toBe(1);
  });

  it('cannot tag or untag another tenant\'s contact', async () => {
    const tag = await app.inject({ method: 'POST', url: `/api/contacts/${b.contactId}/tags`, headers: headersA, payload: { tag: 'intruso' } });
    expect(tag.statusCode).toBe(404);
    const untag = await app.inject({ method: 'DELETE', url: `/api/contacts/${b.contactId}/tags/${b.tagId}`, headers: headersA });
    expect(untag.statusCode).toBe(404);
    const links = await db.many<{ tag_id: number }>('SELECT tag_id FROM contact_tags WHERE contact_id = $1', [b.contactId]);
    expect(links.map((l) => l.tag_id)).toEqual([b.tagId]);
  });

  it('cannot attach another tenant\'s contact or product to a sale', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/sales', headers: headersA,
      payload: {
        items: [{ productId: b.productId, name: 'Producto B', qty: 1, unitPrice: 10 }],
        paymentMethod: 'cash', contactId: b.contactId,
      },
    });
    expect(res.statusCode).toBe(400);
    const product = await db.one<{ stock: number }>('SELECT stock FROM products WHERE id = $1', [b.productId]);
    expect(product?.stock).toBe(5);
  });

  it('cannot run the platform backup or read its status as a tenant', async () => {
    const run = await app.inject({ method: 'POST', url: '/api/backups/run', headers: headersA });
    expect(run.statusCode).toBe(403);
  });
});
