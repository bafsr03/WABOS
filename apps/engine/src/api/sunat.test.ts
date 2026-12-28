import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Boletas and facturas over the real app, against a Nubefact that behaves as its
// manual says. What matters: never two documents for one sale, never one shown
// as issued that isn't.

const ROUTE = 'https://api.nubefact.com/api/v1/prueba';
const TOKEN = 'token-de-prueba';
type Doc = { req: any; accepted: boolean; voided?: 'pending' | 'done'; code?: string };
const provider = {
  docs: new Map<string, Doc>(),
  calls: [] as any[],
  /** What goes wrong with the next generar_comprobante. */
  next: null as null | 'lost-after' | 'lost-before' | 'refuse' | 'sunat-refuses',
  accept: true,
};
const key = (b: any) => `${b.tipo_de_comprobante}-${b.serie}-${b.numero}`;
const reply = (status: number, body: any) => new Response(JSON.stringify(body), { status });
const answer = (d: Doc) => ({
  tipo_de_comprobante: d.req.tipo_de_comprobante, serie: d.req.serie, numero: d.req.numero, enlace: `https://www.nubefact.com/cpe/${key(d.req)}`, enlace_del_pdf: '',
  aceptada_por_sunat: d.accepted, sunat_description: d.accepted ? 'Ha sido aceptada' : null, sunat_responsecode: d.code ?? (d.accepted ? '0' : null), anulado: d.voided === 'done',
  cadena_para_codigo_qr: `20131312955 | 03 | ${d.req.serie} | ${d.req.numero} | ${d.req.total_igv} | ${d.req.total} | 28/12/2026 |`,
});
const realFetch = globalThis.fetch;
const fakeFetch = async (url: any, init: any): Promise<Response> => {
  if (!String(url).startsWith('https://')) return realFetch(url, init);
  const b = JSON.parse(init.body);
  provider.calls.push(b);
  if (String(url) !== ROUTE) return reply(400, { errors: 'Ruta incorrecta', codigo: 11 });
  if (init.headers.Authorization !== TOKEN) return reply(401, { errors: 'Token incorrecto', codigo: 10 });
  const d = provider.docs.get(key(b));
  if (b.operacion === 'generar_comprobante') {
    const how = provider.next; provider.next = null;
    if (how === 'lost-before') throw new TypeError('fetch failed');
    if (how === 'refuse') return reply(400, { errors: 'El RUC del cliente no existe', codigo: 21 });
    if (d) return reply(400, { errors: 'Este documento ya existe en NubeFacT', codigo: 23 });
    const doc: Doc = { req: b, accepted: provider.accept && how !== 'sunat-refuses', ...(how === 'sunat-refuses' ? { code: '2800' } : {}) };
    provider.docs.set(key(b), doc);
    if (how === 'lost-after') throw new TypeError('socket hang up');
    return reply(200, answer(doc));
  }
  if (!d) return reply(400, { errors: 'El documento no existe', codigo: 24 });
  if (b.operacion === 'consultar_comprobante') return reply(200, answer(d));
  if (b.operacion === 'generar_anulacion') d.voided = 'pending';
  if (!d.voided) return reply(400, { errors: 'No existe la anulación', codigo: 24 });
  return reply(200, { numero: b.numero, sunat_ticket_numero: '1', aceptada_por_sunat: d.voided === 'done', sunat_responsecode: null });
};

let schema: string;
let db: typeof import('../db/index.js');
let sunat: typeof import('../modules/sunat.js');
let app: FastifyInstance;
const A = { id: 0, h: {} as Record<string, string> };
const B = { id: 0, h: {} as Record<string, string> };
let pan = 0;
let torta = 0;

const call = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, h = A.h, payload?: any) => app.inject({ method, url, headers: h, ...(payload ? { payload } : {}) });
const account = (over = {}) => ({ route: ROUTE, token: TOKEN, igv_rate: 18, series_boleta: 'B001', series_factura: 'F001', next_boleta: 1, next_factura: 1, ...over });
const line = (productId: number, qty = 1, unitPrice = productId === pan ? 3.35 : 350) => ({ productId, name: productId === pan ? 'Pan' : 'Torta', qty, unitPrice });
const sell = async (items = [line(pan, 3)], over = {}) => {
  const res = await call('POST', '/api/sales', A.h, { items, paymentMethod: 'cash', ...over });
  expect(res.statusCode).toBe(201);
  return res.json().id as number;
};
const issue = (sale: number, over = {}, h = A.h) => call('POST', `/api/sales/${sale}/sunat`, h, { doc_type: 'boleta', ...over });
const sheet = async (sale: number) => (await call('GET', `/api/sales/${sale}/document`)).json().sunat;
const refresh = (id: number) => call('POST', `/api/sunat/documents/${id}/refresh`, A.h, {});
const sentCount = () => provider.calls.filter((c) => c.operacion === 'generar_comprobante').length;
const cents = (n: number) => Math.round(n * 100);

beforeAll(async () => {
  schema = await useTempSchema();
  vi.stubGlobal('fetch', fakeFetch);
  db = await import('../db/index.js');
  await db.initDb();
  sunat = await import('../modules/sunat.js');
  app = await (await import('./server.js')).buildApi();
  for (const [t, email] of [[A, 'a@example.com'], [B, 'b@example.com']] as const) {
    const res = await call('POST', '/api/auth/register', {}, { email, password: 'clave-segura-123', business_name: 'Tienda' });
    t.id = res.json().business.id;
    t.h = { authorization: `Bearer ${res.json().token}` };
  }
  pan = (await call('POST', '/api/products', A.h, { name: 'Pan', price: 3.35, trackStock: true, stock: 1000 })).json().id;
  torta = (await call('POST', '/api/products', A.h, { name: 'Torta', price: 350 })).json().id;
});
beforeEach(() => { provider.calls.length = 0; provider.next = null; provider.accept = true; });
afterAll(async () => { await app.close(); await db.pool.end(); await dropTempSchema(schema); vi.unstubAllGlobals(); });

describe('connecting Nubefact', () => {
  it('refuses to issue before there is an account', async () => {
    const res = await issue(await sell());
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('SUNAT_REQUIRED');
  });

  it('only ever posts to Nubefact', async () => {
    for (const route of ['http://api.nubefact.com/api/v1/x', 'https://localhost/x', 'https://api.nubefact.com.evil.pe/x', 'https://api.nubefact.com:8443/x', 'https://a@api.nubefact.com/x', 'https://evil.com/?https://api.nubefact.com']) {
      expect((await call('PUT', '/api/sunat', A.h, account({ route }))).statusCode, route).toBe(400);
    }
    expect(provider.calls).toHaveLength(0);
  });

  it('saves it only once Nubefact recognises it, and never gives the token back', async () => {
    expect((await call('PUT', '/api/sunat', A.h, account({ token: 'otro' }))).json().error).toContain('token');
    expect((await call('GET', '/api/sunat')).json()).toEqual({ connected: false });
    provider.docs.set('2-B001-7', { req: { tipo_de_comprobante: 2, serie: 'B001', numero: 7, total: 1, total_igv: 0 }, accepted: true });
    expect((await call('PUT', '/api/sunat', A.h, account({ next_boleta: 7 }))).json().code).toBe('NUMBER_TAKEN');
    const res = await call('PUT', '/api/sunat', A.h, account({ next_boleta: 8 }));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ connected: true, route: ROUTE, next_boleta: 8, next_factura: 1 });
    expect(res.body).not.toContain(TOKEN);
    expect((await call('GET', '/api/sunat')).body).not.toContain(TOKEN);
    expect((await call('PUT', '/api/sunat', A.h, account({ token: '', next_boleta: 8 }))).statusCode).toBe(200); // keeps the saved one
    expect((await call('GET', '/api/sunat', B.h)).json()).toEqual({ connected: false });
  });
});

describe('issuing', () => {
  it('sends a boleta whose lines add up to what was paid', async () => {
    const sale = await sell([line(pan, 3), line(pan, 1, 0.99), line(torta)], { discount: 10 });
    const total = (await db.one<{ total: number }>('SELECT total FROM sales WHERE id = $1', [sale]))!.total;
    const res = await issue(sale, { descriptions: ['Pan francés'] });
    expect(res.json()).toMatchObject({ code: 'B001-8', status: 'issued', accepted: true, total, pdf_url: 'https://www.nubefact.com/cpe/2-B001-8.pdf' });
    const req = provider.calls.at(-1);
    expect(req).toMatchObject({
      operacion: 'generar_comprobante', tipo_de_comprobante: 2, serie: 'B001', numero: 8, moneda: 1, porcentaje_de_igv: 18,
      cliente_tipo_de_documento: '-', cliente_denominacion: 'CLIENTES VARIOS', total, enviar_automaticamente_a_la_sunat: true,
    });
    expect(req.fecha_de_emision).toMatch(/^\d{2}-\d{2}-\d{4}$/);
    expect(req.items[0].descripcion).toBe('Pan francés');
    const sum = (k: string) => req.items.reduce((s: number, i: any) => s + cents(i[k]), 0);
    expect(sum('total')).toBe(cents(total));
    expect(sum('subtotal')).toBe(cents(req.total_gravada));
    expect(sum('igv')).toBe(cents(req.total_igv));
    expect(cents(req.total_gravada) + cents(req.total_igv)).toBe(cents(total));
    for (const i of req.items) {
      expect(cents(i.valor_unitario * i.cantidad)).toBe(cents(i.subtotal));
      expect(cents(i.precio_unitario * i.cantidad)).toBe(cents(i.total));
    }
    const listed = (await call('GET', '/api/sales/history')).json();
    expect(JSON.stringify(listed)).toContain('"document_code":"B001-8","sunat_type":"boleta"');
  });

  it('asks for what each document needs', async () => {
    const big = await sell([line(torta, 2)]); // S/ 700
    expect((await issue(big)).json().error).toContain('700');
    expect((await issue(big, { customer_doc_type: 'dni', customer_doc_number: '12345678' })).json().error).toContain('nombre');
    expect((await issue(big, { doc_type: 'factura', customer_doc_type: 'dni', customer_doc_number: '12345678', customer_name: 'Rosa' })).json().error).toContain('RUC');
    expect(sentCount()).toBe(0);
    const res = await issue(big, { doc_type: 'factura', customer_doc_type: 'ruc', customer_doc_number: '20131312955', customer_name: 'SUNAT', customer_address: 'Av. Garcilaso 1472' });
    expect(res.json()).toMatchObject({ doc_type: 'factura', code: 'F001-1', status: 'issued' });
    expect(provider.calls.at(-1)).toMatchObject({ tipo_de_comprobante: 1, cliente_tipo_de_documento: '6', cliente_numero_de_documento: '20131312955' });
  });

  it('sends exempt sales without IGV', async () => {
    await call('PUT', '/api/sunat', A.h, account({ igv_rate: 0, next_boleta: 9 }));
    await issue(await sell());
    expect(provider.calls.at(-1)).toMatchObject({ total: 10.05, total_exonerada: 10.05, total_gravada: '', total_igv: '', items: [{ tipo_de_igv: 8, igv: 0, subtotal: 10.05 }] });
    await call('PUT', '/api/sunat', A.h, account({ next_boleta: 10 }));
  });

  it('gives one document per sale however many times it is tapped', async () => {
    const sale = await sell();
    const all = await Promise.all([issue(sale), issue(sale), issue(sale)]);
    expect(all.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(sentCount()).toBe(1);
  });

  it('gives different numbers to sales issued at once', async () => {
    const sales = await Promise.all([sell(), sell(), sell(), sell()]);
    const codes = (await Promise.all(sales.map((s) => issue(s)))).map((r) => r.json().code);
    expect(new Set(codes).size).toBe(4);
  });

  it('frees the sale and the number when Nubefact refuses it', async () => {
    const sale = await sell();
    provider.next = 'refuse';
    const res = await issue(sale);
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('El RUC del cliente no existe');
    expect((await sheet(sale)).document).toBeNull();
    expect((await issue(sale)).json().status).toBe('issued');
  });

  it("is another shop's business", async () => {
    const sale = await sell();
    const doc = (await issue(sale)).json();
    expect((await issue(sale, {}, B.h)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await call('POST', `/api/sunat/documents/${doc.id}/refresh`, B.h, {})).statusCode).toBe(404);
  });
});

describe('when the answer gets lost', () => {
  it('finds the one that did arrive instead of sending another', async () => {
    const sale = await sell();
    provider.next = 'lost-after';
    const doc = (await issue(sale)).json();
    expect(doc).toMatchObject({ status: 'sending', accepted: false });
    expect((await issue(sale)).statusCode).toBe(409);
    expect((await call('POST', `/api/sales/${sale}/void`, A.h, {})).statusCode).toBeGreaterThanOrEqual(400);
    expect((await refresh(doc.id)).json()).toMatchObject({ code: doc.code, status: 'issued', accepted: true });
    expect(sentCount()).toBe(1);
  });

  it('sends the same number again when it never arrived', async () => {
    const sale = await sell();
    provider.next = 'lost-before';
    const doc = (await issue(sale)).json();
    expect(doc.status).toBe('sending');
    await db.none('UPDATE sunat_documents SET updated_at = 0 WHERE id = $1', [doc.id]);
    await sunat.sweepSunat();
    expect((await sheet(sale)).document).toMatchObject({ code: doc.code, status: 'issued' });
    expect(sentCount()).toBe(2);
  });

  it("does not adopt somebody else's document with that number", async () => {
    const sale = await sell();
    provider.next = 'lost-before';
    const doc = (await issue(sale)).json();
    const [serie, numero] = doc.code.split('-');
    provider.docs.set(`2-${doc.code}`, { req: { tipo_de_comprobante: 2, serie, numero: Number(numero), total: 999, total_igv: 0 }, accepted: true });
    expect((await refresh(doc.id)).json()).toMatchObject({ status: 'sending', message: expect.stringContaining('hay otra boleta') });
  });
});

describe("SUNAT's answer", () => {
  it('says issued but not accepted until SUNAT confirms', async () => {
    provider.accept = false;
    const sale = await sell();
    const doc = (await issue(sale)).json();
    expect(doc).toMatchObject({ status: 'issued', accepted: false });
    provider.docs.get(`2-${doc.code}`)!.accepted = true;
    expect((await refresh(doc.id)).json()).toMatchObject({ status: 'issued', accepted: true });
  });

  it('lets a refused one be issued again with a new number', async () => {
    const sale = await sell();
    provider.next = 'sunat-refuses';
    const doc = (await issue(sale)).json();
    expect(doc.status).toBe('rejected');
    const again = (await issue(sale)).json();
    expect(again.status).toBe('issued');
    expect(again.code).not.toBe(doc.code);
  });
});

describe('undoing', () => {
  it('annuls the document first, then the sale, and keeps the sale on file', async () => {
    const sale = await sell();
    const doc = (await issue(sale)).json();
    const blocked = await call('POST', `/api/sales/${sale}/void`, A.h, {});
    expect(blocked.json().error).toContain(doc.code);
    const voiding = await call('POST', `/api/sunat/documents/${doc.id}/void`, A.h, { reason: 'Error en el pedido' });
    expect(voiding.json().status).toBe('voiding');
    expect((await call('POST', `/api/sales/${sale}/void`, A.h, {})).statusCode).toBeGreaterThanOrEqual(400);
    provider.docs.get(`2-${doc.code}`)!.voided = 'done';
    expect((await refresh(doc.id)).json().status).toBe('voided');
    expect((await call('POST', `/api/sales/${sale}/void`, A.h, {})).statusCode).toBe(200);
    expect((await call('DELETE', `/api/sales/${sale}`)).json().error).toContain(doc.code);
  });

  it('never issues for a voided sale', async () => {
    const sale = await sell();
    await call('POST', `/api/sales/${sale}/void`, A.h, {});
    expect((await issue(sale)).json().code).toBe('SALE_VOID');
  });

  it('disconnects without losing what was issued, but not half way', async () => {
    await db.none(`UPDATE sunat_documents SET status = 'rejected' WHERE status IN ('sending', 'voiding')`);
    const sale = await sell();
    provider.next = 'lost-before';
    const doc = (await issue(sale)).json();
    expect((await call('DELETE', '/api/sunat')).json().code).toBe('IN_PROGRESS');
    await refresh(doc.id);
    expect((await call('DELETE', '/api/sunat')).statusCode).toBe(200);
    expect(await sheet(sale)).toMatchObject({ connected: false, document: { code: doc.code, status: 'issued' } });
  });
});
