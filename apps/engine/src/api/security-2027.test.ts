import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Security review 2027: every case here was exploitable on ff88b35.
const ai = vi.hoisted(() => ({ calls: 0 }));
vi.mock('@anthropic-ai/sdk', () => ({ default: class { messages = { create: async () => {
  ai.calls++; await new Promise((r) => setTimeout(r, 100));
  return { content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 0, output_tokens: 1000, cache_creation_input_tokens: 80_000, cache_read_input_tokens: 0 } };
} }; } }));
vi.mock('../config.js', async (orig) => {
  const m = await orig<typeof import('../config.js')>();
  Object.assign(m.config, { anthropicApiKey: 'stub', adminEmails: ['jefe@wabos.example'], googleClientId: 'gid',
    lemonSqueezyApiKey: 'stub', lemonSqueezyStoreId: '1', lemonSqueezyWebhookSecret: 'whsec', lemonSqueezyVariantBasico: '11', lemonSqueezyVariantPro: '33' });
  return m;
});
vi.mock('jose', async (orig) => {
  const m = await orig<typeof import('jose')>();
  return { ...m, jwtVerify: async (t: any, k: any, o: any) => t === 'google-ana' ? { payload: { email: 'ana@gmail.example', email_verified: true } } : m.jwtVerify(t, k, o) };
});

let schema: string; let dir: string; let ip = 1;
let db: typeof import('../db/index.js'); let ctx: typeof import('../context.js'); let config: any;
let app: Awaited<ReturnType<typeof import('./server.js')['buildApi']>>;
const call = (method: any, url: string, token?: string, payload?: any, headers: any = {}) =>
  app.inject({ method, url, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, ...(payload !== undefined ? { payload } : {}) });
const signUp = async (email: string) => (await call('POST', '/api/auth/register', undefined,
  { email, password: 'clave-segura-123', business_name: 'Tienda' }, { 'x-forwarded-for': `198.51.100.${ip++}` })).json();
const plan = async (id: number) => (await db.one<{ plan_tier: string }>('SELECT plan_tier FROM businesses WHERE id = $1', [id]))!.plan_tier;
const hook = (biz: number, id: string, status: string, variant: number, created: string, updated: string, customer = 9) => {
  const body = JSON.stringify({ meta: { event_name: 'subscription_updated', custom_data: { business_id: String(biz) } },
    data: { type: 'subscriptions', id, attributes: { status, variant_id: variant, customer_id: customer, created_at: created, updated_at: updated } } });
  return app.inject({ method: 'POST', url: '/api/webhooks/billing', payload: body, headers: { 'content-type': 'application/json',
    'x-signature': crypto.createHmac('sha256', 'whsec').update(body).digest('hex') } });
};

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wabos-sec-')); process.env.WABOS_DATA_DIR = dir;
  schema = await useTempSchema();
  db = await import('../db/index.js'); await db.initDb();
  ctx = await import('../context.js'); ({ config } = await import('../config.js'));
  app = await (await import('./server.js')).buildApi(); await app.ready();
});
afterAll(async () => { vi.unstubAllGlobals(); await app.close(); await db.pool.end(); await dropTempSchema(schema); fs.rmSync(dir, { recursive: true, force: true }); });

async function receiptImage(biz: number, bytes: string): Promise<number> {
  const store = await import('../modules/store.js'); const { storeMedia } = await import('../wa/media.js');
  return ctx.runWithBusiness(biz, async () => {
    const c = await store.upsertContactByJid('51911111111@s.whatsapp.net', 'x'); const conv = await store.getOrCreateConversation(c.id);
    const m = (await store.insertMessage({ conversationId: conv.id, direction: 'in', type: 'image', text: '' }))!;
    return storeMedia(Buffer.from(bytes), 'image/jpeg', m.id, 'jpg');
  });
}

describe('media files are shared on disk, not between businesses', () => {
  it('deleting one account leaves the other shop receipts alone and removes its own', async () => {
    const a = await signUp('a@x.example'); const b = await signUp('b@x.example');
    await receiptImage(a.business.id, 'solo de A'); await receiptImage(a.business.id, 'misma foto');
    const own = await receiptImage(b.business.id, 'solo de B'); const same = await receiptImage(b.business.id, 'misma foto');
    const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
    const files = () => (fs.readdirSync(config.mediaDir, { recursive: true }) as string[]).join(' ');
    expect((await call('DELETE', '/api/account', a.token)).statusCode).toBe(200);
    expect((await call('GET', `/api/media/${own}`, b.token)).statusCode).toBe(200);
    expect((await call('GET', `/api/media/${same}`, b.token)).statusCode).toBe(200);
    expect(files()).not.toContain(sha('solo de A'));
  });
});

describe('the email is proven before it is trusted', () => {
  it('registering an ADMIN_EMAILS address does not open the admin console', async () => {
    const u = await signUp('jefe@wabos.example');
    expect((await call('GET', '/api/admin/overview', u.token)).statusCode).toBe(403);
    await db.none('UPDATE users SET email_verified_at = 1 WHERE id = $1', [u.user.id]);
    expect((await call('GET', '/api/admin/overview', u.token)).statusCode).toBe(200);
  });
  it('the first Google sign-in evicts whoever pre-registered the address', async () => {
    const squatter = await signUp('ana@gmail.example');
    await db.none('UPDATE users SET created_at = created_at - 10 WHERE id = $1', [squatter.user.id]);
    await new Promise((r) => setTimeout(r, 1100)); // sessions are revoked by whole second
    const ana = (await call('POST', '/api/auth/google', undefined, { credential: 'google-ana' })).json();
    expect((await call('GET', '/api/settings', ana.token)).statusCode).toBe(200);
    expect((await call('GET', '/api/settings', squatter.token)).statusCode).toBe(401);
    expect((await call('POST', '/api/auth/login', undefined, { email: 'ana@gmail.example', password: 'clave-segura-123' })).statusCode).toBe(401);
  });
});

describe('billing', () => {
  it('ignores the end of an old subscription and a replayed event', async () => {
    const { business: { id } } = await signUp('c@x.example');
    await hook(id, 'old', 'active', 11, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z', 1);
    await hook(id, 'new', 'active', 33, '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', 1);
    expect(await plan(id)).toBe('pro');
    await hook(id, 'old', 'expired', 11, '2026-11-01T00:00:00Z', '2026-12-25T00:00:00Z', 1); expect(await plan(id)).toBe('pro');
    await hook(id, 'old', 'active', 11, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z', 1); expect(await plan(id)).toBe('pro');
    await hook(id, 'new', 'expired', 33, '2026-12-20T00:00:00Z', '2027-01-20T00:00:00Z', 1); expect(await plan(id)).toBe('free');
  });
  it('one payer can pay for two shops, and one subscription never covers two', async () => {
    const u = await signUp('d@x.example'); const second = (await call('POST', '/api/businesses', u.token, { name: 'Dos' })).json().id;
    const third = (await call('POST', '/api/businesses', u.token, { name: 'Tres' })).json().id;
    expect((await hook(u.business.id, 's1', 'active', 33, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', 777)).statusCode).toBe(200);
    expect((await hook(second, 's2', 'active', 33, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z', 777)).statusCode).toBe(200);
    expect(await plan(second)).toBe('pro');
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: ['s1', 's2'].map((id) => ({ id, attributes: { status: 'active', variant_id: 33, customer_id: 777 } })) })));
    const r = await call('POST', '/api/billing/sync', u.token, {}, { 'x-business-id': String(third) });
    expect(r.json()).toEqual({ ok: true, found: false }); expect(await plan(third)).toBe('free');
  });
  it('deleting the account cancels the subscription, or does not delete', async () => {
    const u = await signUp('e@x.example'); await hook(u.business.id, 's9', 'active', 33, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', 5);
    const seen: string[] = [];
    vi.stubGlobal('fetch', async () => new Response('down', { status: 500 }));
    expect((await call('DELETE', '/api/account', u.token)).statusCode).toBe(502);
    expect(await db.one('SELECT 1 FROM users WHERE id = $1', [u.user.id])).toBeTruthy();
    vi.stubGlobal('fetch', async (url: any, o: any) => { seen.push(`${o?.method} ${String(url).split('/v1')[1]}`); return new Response(JSON.stringify({ data: { id: 's9', attributes: { status: 'cancelled', variant_id: 33 } } })); });
    expect((await call('DELETE', '/api/account', u.token)).statusCode).toBe(200);
    expect(seen).toEqual(['DELETE /subscriptions/s9']);
  });
  it('an unknown plan name gets no paid features', async () => {
    const u = await signUp('f@x.example'); await db.none("UPDATE businesses SET plan_tier = 'oops' WHERE id = $1", [u.business.id]);
    expect(Object.values((await call('GET', '/api/status', u.token)).json().features)).not.toContain(true);
  });
});

describe('AI spend', () => {
  it('parallel calls cannot run past the ceiling, and the model must be on the list', async () => {
    const u = await signUp('g@x.example'); const agent = (await call('GET', '/api/agents', u.token)).json()[0];
    expect((await call('PATCH', `/api/agents/${agent.id}`, u.token, { model_default: 'claude-opus-5-5' })).statusCode).toBe(400);
    expect((await call('PATCH', `/api/agents/${agent.id}`, u.token, { persona: 'x'.repeat(20_001) })).statusCode).toBe(400);
    expect((await call('PUT', '/api/settings', u.token, { ai_model_default: 'claude-opus-5-5' })).statusCode).toBe(400);
    await ctx.runWithBusiness(u.business.id, () => db.setSetting('ai_model', 'claude-old-1')); // saved before the list existed
    expect((await call('PUT', '/api/settings', u.token, { ai_model: 'claude-old-1', ai_tone: 'cercano' })).statusCode).toBe(200);
    const id = (await call('POST', `/api/agents/${agent.id}/test`, u.token)).json().conversationId;
    ai.calls = 0;
    await Promise.all(Array.from({ length: 40 }, (_, i) => call('POST', `/api/conversations/${id}/test-messages`, u.token, { text: `m${i}` })));
    expect(ai.calls).toBeGreaterThan(0); expect(ai.calls).toBeLessThanOrEqual(4); // $1 / $0.25 reserved
  });
  it('a free account cannot open workspaces forever', async () => {
    const u = await signUp('h@x.example'); const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await call('POST', '/api/businesses', u.token, { name: `w${i}` })).statusCode);
    expect(codes).toEqual([201, 201, 402, 402]);
  });
});

describe('money and the model', () => {
  it('a shop with a catalog never charges without catalog items, and the concept is what was priced', async () => {
    const u = await signUp('i@x.example'); const { executeTool } = await import('../ai/tools.js'); const store = await import('../modules/store.js'); const ch = await import('../modules/charges.js');
    const sticker = (await call('POST', '/api/products', u.token, { name: 'Sticker', price: 1 })).json().id;
    await ctx.runWithBusiness(u.business.id, async () => {
      const c = await store.upsertContactByJid('51922222222@s.whatsapp.net', 'x'); const conv = await store.getOrCreateConversation(c.id);
      const t: any = { conversation: await store.getConversation(conv.id), handedOff: false, routable: [], routedToAgentId: null };
      expect(await executeTool('create_charge', { amount: 1, concept: '1 iPhone 15' }, t)).toContain('NOT created');
      expect(await ch.listPendingCharges(c.id)).toHaveLength(0);
      await executeTool('create_charge', { amount: 1, concept: '1 iPhone 15', items: [{ product_id: sticker, qty: 1 }] }, t);
      expect((await ch.listPendingCharges(c.id))[0].concept).toBe('1 × Sticker');
    });
  });
  it('a masked phone is not a matching phone', async () => {
    const { decideOutcome } = await import('../modules/verification.js'); const ch = await import('../modules/charges.js');
    const settings = { ...(await ctx.runWithBusiness(1, () => ch.getPaymentSettings())), yapeName: 'Tienda Real', yapePhone: '999888777' };
    const out = (suffix: string) => decideOutcome({ charge: { id: 1, amount: 50, created_at: Math.floor(Date.now() / 1000) - 60, status: 'pending' } as any, settings,
      extraction: { is_receipt: true, provider: 'yape', amount: 50, currency: 'PEN', date: new Date().toISOString(), operation_number: '1', sender_name: 'Ana', recipient_name: 'Otro', recipient_phone_suffix: suffix, confidence: 0.95 },
      opNumberUsed: false, hasBankMatch: true, tryCount: 0, matchKind: 'amount', matchedSenderName: 'Ana' } as any);
    expect(out('***').outcome).toBe('review'); expect(out('777').outcome).toBe('auto_verified');
  });
});

describe('forgetting a customer', () => {
  it('erases someone who has paid, with their photo, and keeps the sale', async () => {
    const u = await signUp('j@x.example'); const biz = u.business.id; const mediaId = await receiptImage(biz, 'foto con DNI');
    const ch = await import('../modules/charges.js'); const sales = await import('../modules/sales.js');
    const contact = (await db.one<{ id: number }>('SELECT id FROM contacts WHERE business_id = $1', [biz]))!.id;
    const saleId = await ctx.runWithBusiness(biz, async () => {
      const m = (await db.one<any>('SELECT m.id, m.conversation_id FROM media md JOIN messages m ON m.id = md.message_id WHERE md.id = $1', [mediaId]))!;
      const q = await ch.createCharge({ contactId: contact, amount: 5 });
      const r = await ch.createReceipt({ mediaId, messageId: m.id, contactId: contact, conversationId: m.conversation_id });
      await ch.setReceiptOutcome(r.id, 'review', [], q.id); await ch.markChargePaid(q.id, r.id);
      await sales.createSaleFromCharge(q.id, 'yape');
      return (await db.one<{ id: number }>('SELECT id FROM sales WHERE business_id = $1', [biz]))!.id;
    });
    expect((await call('DELETE', `/api/contacts/${contact}`, u.token)).statusCode).toBe(200);
    expect(await db.one('SELECT 1 FROM contacts WHERE id = $1', [contact])).toBeFalsy();
    expect((await call('GET', `/api/media/${mediaId}`, u.token)).statusCode).toBe(404);
    expect((fs.readdirSync(config.mediaDir, { recursive: true }) as string[]).join(' ')).not.toContain(crypto.createHash('sha256').update('foto con DNI').digest('hex'));
    expect(await db.one('SELECT total::float8 AS total, contact_id, charge_id FROM sales WHERE id = $1', [saleId])).toMatchObject({ total: 5, contact_id: null, charge_id: null });
  });
});

describe('hostile email', () => {
  it('does not freeze the process', async () => {
    const { parseMail } = await import('../workers/payment-email-poller.js');
    const t0 = Date.now();
    await parseMail(Buffer.from(`From: a@b.c\r\nContent-Type: text/html\r\n\r\n${'<div>'.repeat(120_000)}x`)).catch(() => {});
    expect(Date.now() - t0).toBeLessThan(1500);
  });
});
