import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Carta digital over the real app. The public endpoints are the only ones that
// show a store's catalog to strangers, so what they leak (and when) is what
// these tests pin down.

let schema: string;
let db: typeof import('../db/index.js');
let carta: typeof import('../modules/carta.js');
let app: FastifyInstance;
const A = { id: 0, h: {} as Record<string, string> };
const B = { id: 0, h: {} as Record<string, string> };

const plan = (id: number, tier: string) => db.none('UPDATE businesses SET plan_tier = $2 WHERE id = $1', [id, tier]);
const call = (method: 'GET' | 'PUT' | 'POST', url: string, h: Record<string, string> = {}, payload?: any) =>
  app.inject({ method, url, headers: h, ...(payload ? { payload } : {}) });
const input = (over = {}) => ({
  slug: 'don-broaster', published: true, notice: '', phone: '987654321',
  delivery: true, pickup: true, delivery_note: '', hours: null, orders_after_hours: false, category_order: ['Pollos', 'Bebidas'], ...over,
});

const brandBody = (over = {}) => ({
  trade_name: 'Don Bróaster', legal_name: '', ruc: '', address: '', phone: '', email: '', footer: 'Gracias', series_nota: 'NV01',
  tagline: 'Desde 1999', badge: '1999', color: '#D6282F', accent: null, theme: 'light', font: 'audaz', background: 'cuadros', layout: 'fotos',
  instagram: 'https://www.instagram.com/don.broaster/?hl=es', facebook: '', tiktok: '@donbroaster', ...over,
});

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  carta = await import('../modules/carta.js');
  app = await (await import('./server.js')).buildApi();
  for (const [t, email, name] of [[A, 'a@example.com', 'Don Bróaster'], [B, 'b@example.com', 'Don Broaster']] as const) {
    const res = await call('POST', '/api/auth/register', {}, { email, password: 'clave-segura-123', business_name: name });
    t.id = res.json().business.id;
    t.h = { authorization: `Bearer ${res.json().token}` };
  }
});
afterAll(async () => { await app.close(); await db.pool.end(); await dropTempSchema(schema); });

const product = async (h: Record<string, string>, p: object) => (await call('POST', '/api/products', h, p)).json().id as number;

describe('helpers', () => {
  it('normalises slugs, phones and social handles', async () => {
    const { socialHandle } = await import('../modules/brand.js');
    expect(carta.slugify('  Don Bróaster & Cía. ')).toBe('don-broaster-cia');
    expect(carta.waPhone('987 654 321')).toBe('51987654321');
    expect(carta.waPhone('+51 987 654 321')).toBe('51987654321');
    expect(socialHandle('https://www.instagram.com/tienda.pe/?hl=es')).toBe('tienda.pe');
    expect(socialHandle('@tienda')).toBe('tienda');
  });
  it('orders categories as chosen, the rest A–Z and the uncategorised last', () => {
    const items = ['', 'Zumos', 'Bebidas', 'Pollos', 'Aves'].map((category) => ({ category }));
    expect(carta.groupByCategory(items, ['Pollos', 'Bebidas']).map((g) => g.name)).toEqual(['Pollos', 'Bebidas', 'Aves', 'Zumos', '']);
  });
});

describe('plan gate', () => {
  it('refuses every tier below Pro', async () => {
    for (const tier of ['free', 'basico', 'avanzado']) {
      await plan(A.id, tier);
      expect((await call('GET', '/api/carta', A.h)).statusCode).toBe(402);
      expect((await call('PUT', '/api/carta', A.h, input())).statusCode).toBe(402);
      expect((await call('PUT', '/api/brand/photo/cover', A.h, { image: { contentType: 'image/png', data: 'AAAA' } })).statusCode).toBe(402);
    }
    await plan(A.id, 'avanzado');
    expect((await call('GET', '/api/status', A.h)).json().features).toMatchObject({ style_analysis: true, carta: false });
    await plan(A.id, 'pro'); await plan(B.id, 'pro');
    expect((await call('GET', '/api/status', A.h)).json().features).toMatchObject({ style_analysis: true, carta: true });
  });
});

describe('publishing', () => {
  it('starts as an unpublished draft that only the preview link opens', async () => {
    const mine = (await call('GET', '/api/carta', A.h)).json();
    expect(mine).toMatchObject({ slug: 'don-broaster', published: false, brand: { name: 'Don Bróaster' } });
    expect(mine.qr).toMatch(/^data:image\/png/);
    expect((await call('GET', '/api/public/carta/don-broaster')).statusCode).toBe(404);
    expect((await call('GET', '/api/public/carta/don-broaster?preview=nope')).statusCode).toBe(404);
    const ok = await call('GET', `/api/public/carta/don-broaster?preview=${mine.preview_token}`);
    expect(ok.json()).toMatchObject({ preview: true });
    expect(ok.body).not.toContain(mine.preview_token);
  });

  it('gives a second store with the same name another link, and refuses a taken one', async () => {
    expect((await call('GET', '/api/carta', B.h)).json().slug).toBe('don-broaster-2');
    const res = await call('PUT', '/api/carta', B.h, input());
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('SLUG_TAKEN');
  });

  it('validates the link, the phone and the delivery modes', async () => {
    for (const bad of [{ slug: 'ab' }, { slug: 'con espacio' }, { slug: 'admin' }, { phone: '123' }, { delivery: false, pickup: false }]) {
      expect((await call('PUT', '/api/carta', A.h, input(bad))).statusCode, JSON.stringify(bad)).toBe(400);
    }
    for (const bad of [{ color: 'red;}' }, { accent: '#fff' }, { instagram: 'javascript:alert(1)' }, { background: 'url(x)' }]) {
      expect((await call('PUT', '/api/brand', A.h, brandBody(bad))).statusCode, JSON.stringify(bad)).toBe(400);
    }
    const noPhone = await call('PUT', '/api/carta', A.h, input({ phone: '' }));
    expect(noPhone.json().code).toBe('PHONE_REQUIRED');
  });

  it('shows the live catalog without internal data', async () => {
    const shown = await product(A.h, { name: 'Pecho', price: 15, cost: 7.77, sku: 'SECRETO1', category: 'Pollos', trackStock: true, stock: 7788 });
    await product(A.h, { name: 'Gaseosa', price: 4, category: 'Bebidas', trackStock: true, stock: 0 });
    const hidden = await product(A.h, { name: 'Oculto', price: 1, category: 'Pollos' });
    const draft = await product(A.h, { name: 'Borrador', price: 1 });
    await call('PUT', `/api/carta/products/${hidden}`, A.h, { visible: false });
    await app.inject({ method: 'PATCH', url: `/api/products/${draft}`, headers: A.h, payload: { active: false } });
    await product(B.h, { name: 'De la otra tienda', price: 1 });

    expect((await call('PUT', '/api/carta', A.h, input({ promo_title: 'Chaufa gratis' }))).statusCode).toBe(200);
    expect((await call('PUT', '/api/brand', A.h, brandBody())).statusCode).toBe(200);
    const res = await call('GET', '/api/public/carta/don-broaster');
    const c = res.json();
    expect(c).toMatchObject({ preview: false, title: 'Don Bróaster', badge: '1999', background: 'cuadros', promoTitle: 'Chaufa gratis', phone: '51987654321', instagram: 'don.broaster', tiktok: 'donbroaster' });
    expect(c.categories.map((g: any) => [g.name, g.products.map((p: any) => [p.name, p.soldOut])]))
      .toEqual([['Pollos', [['Pecho', false]]], ['Bebidas', [['Gaseosa', true]]]]);
    for (const leak of ['cost', '7.77', 'SECRETO1', '7788', 'preview_token', 'business_id', 'De la otra']) expect(res.body).not.toContain(leak);

    await app.inject({ method: 'PATCH', url: `/api/products/${shown}`, headers: A.h, payload: { price: 18 } });
    expect((await call('GET', '/api/public/carta/don-broaster')).json().categories[0].products[0].price).toBe(18);
  });

  it('serves the shared logo and keeps the rest of the document profile', async () => {
    await call('PUT', '/api/documents/profile', A.h, { address: 'Surquillo' });
    expect((await call('GET', '/api/public/carta/don-broaster/logo')).statusCode).toBe(404);
    const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
    expect((await call('PUT', '/api/brand/logo', A.h, { logo: `data:image/png;base64,${png}` })).statusCode).toBe(200);
    const logo = await call('GET', '/api/public/carta/don-broaster/logo');
    expect(logo.headers['content-type']).toBe('image/png');
    expect(logo.rawPayload.toString('base64')).toBe(png);
    // Same record: the nota de venta and the carta can't drift apart.
    expect((await call('GET', '/api/documents/profile', A.h)).json()).toMatchObject({ address: 'Surquillo', logo: `data:image/png;base64,${png}` });
    expect((await call('GET', '/api/public/carta/don-broaster')).json()).toMatchObject({ address: 'Surquillo', badge: '1999' });
    await call('PUT', '/api/brand', A.h, brandBody({ address: 'Miraflores' }));
    expect((await call('GET', '/api/brand', A.h)).json()).toMatchObject({ address: 'Miraflores', carta: true, logo: `data:image/png;base64,${png}` });
    expect((await call('GET', '/api/brand', B.h)).json()).toMatchObject({ badge: '', logo: null });
    expect((await call('PUT', '/api/brand/logo', A.h, { logo: 'data:image/svg+xml;base64,AAAA' })).statusCode).toBe(400);
  });

  it('uses a background photo as soon as it is uploaded, and never points at a missing one', async () => {
    const { setBrandImage } = await import('../modules/brand.js');
    const { runWithBusiness } = await import('../context.js');
    const set = (slot: 'cover' | 'background', url: string | null) => runWithBusiness(A.id, () => setBrandImage(slot, url));
    const page = async () => (await call('GET', '/api/public/carta/don-broaster')).json();

    await set('background', 'https://img.example/fondo.jpg');
    expect(await page()).toMatchObject({ background: 'foto', backgroundPhoto: 'https://img.example/fondo.jpg', cover: null });
    expect((await call('PUT', '/api/brand/photo/background', A.h, { image: null })).statusCode).toBe(200);
    expect(await page()).toMatchObject({ background: 'liso', backgroundPhoto: null });

    // The promotion's photo is a different thing: it leaves the background alone.
    await call('PUT', '/api/brand', A.h, brandBody());
    await set('cover', 'https://img.example/promo.jpg');
    expect(await page()).toMatchObject({ background: 'cuadros', cover: 'https://img.example/promo.jpg' });
    expect((await call('GET', '/api/carta', A.h)).json().promo_photo).toBe('https://img.example/promo.jpg');
    expect((await call('GET', '/api/brand', A.h)).json().texts).toEqual({ notice: '', promo_title: 'Chaufa gratis', promo_text: '' });
    await set('cover', null);
  });
});

describe('product options', () => {
  const cremas = [{ name: 'Cremas', required: false, max: 0, choices: [{ name: 'Ají', price: 0 }, { name: 'Tártara', price: 1.5 }] }];

  it('saves to one product or its whole category, never to another store', async () => {
    const one = await product(A.h, { name: 'Alita', price: 10, category: 'Pollos' });
    expect((await call('PUT', `/api/carta/products/${one}`, A.h, { options: cremas })).json().updated).toBe(1);
    expect((await call('PUT', `/api/carta/products/${one}`, A.h, { options: cremas, applyToCategory: true })).json().updated).toBe(3);
    const c = (await call('GET', '/api/public/carta/don-broaster')).json();
    expect(c.categories[0].products.every((p: any) => p.options[0].choices.length === 2)).toBe(true);
    expect(c.categories[1].products[0].options).toEqual([]);
    expect((await call('PUT', `/api/carta/products/${one}`, B.h, { options: [] })).statusCode).toBe(404);
  });

  it('rejects malformed groups', async () => {
    const id = await product(A.h, { name: 'X', price: 1 });
    for (const bad of [[{ ...cremas[0], choices: [] }], [{ ...cremas[0], name: '' }], [{ ...cremas[0], choices: [{ name: 'a', price: -1 }] }]]) {
      expect((await call('PUT', `/api/carta/products/${id}`, A.h, { options: bad })).statusCode).toBe(400);
    }
  });
});

describe('leaving', () => {
  it('goes offline when the store leaves Pro and comes back intact', async () => {
    await plan(A.id, 'basico');
    expect((await call('GET', '/api/public/carta/don-broaster')).statusCode).toBe(404);
    expect((await call('GET', '/api/public/carta/don-broaster/logo')).statusCode).toBe(404);
    await plan(A.id, 'pro');
    expect((await call('GET', '/api/public/carta/don-broaster')).json().tagline).toBe('Desde 1999');
  });

  it('is removed with the account', async () => {
    expect((await app.inject({ method: 'DELETE', url: '/api/account', headers: A.h })).statusCode).toBe(200);
    expect((await call('GET', '/api/public/carta/don-broaster')).statusCode).toBe(404);
  });
});
