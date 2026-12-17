import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Every engine module is imported dynamically, after the temp schema is set:
// documents.ts imports the DB, and a static import would bind the pool to the
// real DATABASE_URL schema.
let schema: string;
let db: typeof import('../db/index.js');
let sales: typeof import('./sales.js');
let docs: typeof import('./documents.js');
let ctx: typeof import('../context.js');

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  sales = await import('./sales.js');
  docs = await import('./documents.js');
  ctx = await import('../context.js');
  await db.none("INSERT INTO businesses (id, name) VALUES (2, 'Otra tienda') ON CONFLICT DO NOTHING");
});

afterAll(async () => { await db.pool.end(); await dropTempSchema(schema); });

const sell = (items: { name: string; qty: number; price: number }[], over: { discount?: number; contactId?: number } = {}) =>
  sales.createSale({
    items: items.map((i) => ({ productId: null, name: i.name, qty: i.qty, unitPrice: i.price })),
    paymentMethod: 'cash', discount: over.discount, contactId: over.contactId ?? null,
  });

describe('pure helpers', () => {
  it('validates RUC check digits', () => {
    expect(docs.isValidRuc('20131312955')).toBe(true);  // SUNAT's own
    expect(docs.isValidRuc('20131312954')).toBe(false); // wrong check digit
    expect(docs.isValidRuc('30131312955')).toBe(false); // unknown prefix
    expect(docs.isValidRuc('2013131295')).toBe(false);
  });

  it('checks customer documents by type', () => {
    expect(docs.customerDocError('dni', '12345678')).toBeNull();
    expect(docs.customerDocError('dni', '1234567')).toMatch(/8 dígitos/);
    expect(docs.customerDocError('ruc', '20131312955')).toBeNull();
    expect(docs.customerDocError('ruc', '12345678901')).toMatch(/RUC/);
    expect(docs.customerDocError('ce', '001234567')).toBeNull();
    expect(docs.customerDocError('', 'cualquier cosa')).toBeNull();
  });

  it('writes amounts in words the way receipts print them', () => {
    expect(docs.integerToWords(0)).toBe('CERO');
    expect(docs.integerToWords(16)).toBe('DIECISÉIS');
    expect(docs.integerToWords(21)).toBe('VEINTIUNO');
    expect(docs.integerToWords(45)).toBe('CUARENTA Y CINCO');
    expect(docs.integerToWords(100)).toBe('CIEN');
    expect(docs.integerToWords(101)).toBe('CIENTO UNO');
    expect(docs.integerToWords(1000)).toBe('MIL');
    expect(docs.integerToWords(1999)).toBe('MIL NOVECIENTOS NOVENTA Y NUEVE');
    expect(docs.integerToWords(21000)).toBe('VEINTIÚN MIL');
    expect(docs.integerToWords(101500)).toBe('CIENTO UN MIL QUINIENTOS');
    expect(docs.integerToWords(1_000_000)).toBe('UN MILLÓN');
    expect(docs.integerToWords(2_300_001)).toBe('DOS MILLONES TRESCIENTOS MIL UNO');
    expect(docs.amountInWords(120.5)).toBe('CIENTO VEINTE CON 50/100 SOLES');
    expect(docs.amountInWords(35)).toBe('TREINTA Y CINCO CON 00/100 SOLES');
    expect(docs.amountInWords(0.1 + 0.2)).toBe('CERO CON 30/100 SOLES');
  });

  it('formats the correlativo with 8 digits', () => {
    expect(docs.formatDocCode('NV01', 12)).toBe('NV01-00000012');
  });

  it('builds lines from the sale, with reworded descriptions', () => {
    const items = [{ name: 'Bowl azul', qty: 2, unit_price: 35, line_total: 70 }, { name: 'Taza', qty: 1, unit_price: 25, line_total: 25 }];
    expect(docs.linesFromSale({ subtotal: 95, total: 95, concept: null }, items, ['Bowl azul 18 cm', '  '])).toEqual([
      { description: 'Bowl azul 18 cm', qty: 2, unit_price: 35, line_total: 70 },
      { description: 'Taza', qty: 1, unit_price: 25, line_total: 25 },
    ]);
    // A sale charged without detail still prints one line for its amount.
    expect(docs.linesFromSale({ subtotal: 80, total: 80, concept: 'Pedido #12' }, [])).toEqual([
      { description: 'Pedido #12', qty: 1, unit_price: 80, line_total: 80 },
    ]);
  });
});

describe('sale documents', () => {
  it('issues consecutive notas de venta and keeps the number on edit', async () => {
    const a = await sell([{ name: 'Bowl azul', qty: 2, price: 35 }], { discount: 5 });
    const b = await sell([{ name: 'Taza', qty: 1, price: 25 }]);

    const { document, draft } = await docs.getSaleDocument(a.id);
    expect(document).toBeNull();
    expect(draft).toMatchObject({ doc_type: 'nota', subtotal: 70, discount: 5, total: 65 });

    const d1 = await docs.saveSaleDocument(a.id, docs.documentInput.parse({ customer_doc_type: 'dni', customer_doc_number: '12345678', customer_name: 'Ana Ruiz' }));
    expect(d1).toMatchObject({ code: 'NV01-00000001', total: 65, total_words: 'SESENTA Y CINCO CON 00/100 SOLES', customer_name: 'Ana Ruiz' });
    const d2 = await docs.saveSaleDocument(b.id, docs.documentInput.parse({}));
    expect(d2.code).toBe('NV01-00000002');

    const edited = await docs.saveSaleDocument(a.id, docs.documentInput.parse({ customer_name: 'Ana Ruiz Díaz', descriptions: ['Bowl azul 18 cm'], customer_doc_type: 'dni', customer_doc_number: '12345678' }));
    expect(edited.code).toBe('NV01-00000001');
    expect(edited.lines[0].description).toBe('Bowl azul 18 cm');
    expect((await docs.getSaleDocument(a.id)).document?.customer_name).toBe('Ana Ruiz Díaz');
  });

  it('numbers each business on its own, and follows a changed series', async () => {
    const other = await ctx.runWithBusiness(2, async () => {
      const s = await sell([{ name: 'Ajeno', qty: 1, price: 10 }]);
      return docs.saveSaleDocument(s.id, docs.documentInput.parse({}));
    });
    expect(other.code).toBe('NV01-00000001');

    await docs.saveDocumentProfile(docs.profileInput.parse({ series_nota: 'nv02' }));
    const s = await sell([{ name: 'Plato', qty: 1, price: 40 }]);
    expect((await docs.saveSaleDocument(s.id, docs.documentInput.parse({}))).code).toBe('NV02-00000001');
  });

  it('remembers the customer for the next sale to the same contact', async () => {
    const c = (await db.one<{ id: number }>("INSERT INTO contacts (jid, phone, name) VALUES ('51988@s', '51988', 'Luis WhatsApp') RETURNING id"))!;
    const first = await sell([{ name: 'Bowl', qty: 1, price: 30 }], { contactId: c.id });
    expect((await docs.getSaleDocument(first.id)).draft?.customer_name).toBe('Luis WhatsApp');
    await docs.saveSaleDocument(first.id, docs.documentInput.parse({ customer_doc_type: 'ruc', customer_doc_number: '20131312955', customer_name: 'Luis SAC', customer_address: 'Av. Lima 123' }));
    const second = await sell([{ name: 'Taza', qty: 1, price: 20 }], { contactId: c.id });
    expect((await docs.getSaleDocument(second.id)).draft).toMatchObject({ customer_doc_type: 'ruc', customer_doc_number: '20131312955', customer_name: 'Luis SAC' });
  });

  it('refuses boleta/factura until SUNAT is connected, bad documents and voided sales', async () => {
    const s = await sell([{ name: 'Bowl', qty: 1, price: 30 }]);
    await expect(docs.saveSaleDocument(s.id, docs.documentInput.parse({ doc_type: 'boleta' }))).rejects.toMatchObject({ code: 'SUNAT_REQUIRED', status: 400 });
    await expect(docs.saveSaleDocument(s.id, docs.documentInput.parse({ customer_doc_type: 'dni', customer_doc_number: '123' }))).rejects.toMatchObject({ code: 'CUSTOMER_DOC' });
    await sales.voidSale(s.id);
    await expect(docs.saveSaleDocument(s.id, docs.documentInput.parse({}))).rejects.toMatchObject({ code: 'SALE_VOID', status: 409 });
    await expect(docs.getSaleDocument(999999)).rejects.toMatchObject({ status: 404 });
  });

  it('does not let one business read another business sale', async () => {
    const s = await sell([{ name: 'Bowl', qty: 1, price: 30 }]);
    await expect(ctx.runWithBusiness(2, () => docs.getSaleDocument(s.id))).rejects.toMatchObject({ status: 404 });
  });
});

describe('document profile', () => {
  it('falls back to the business name, keeps the logo unless replaced or removed', async () => {
    await ctx.runWithBusiness(2, async () => {
      await db.setSetting('business_name', 'Stand 120');
      expect((await docs.getDocumentProfile()).trade_name).toBe('Stand 120');
      const logo = 'data:image/png;base64,iVBORw0KGgo=';
      await docs.saveDocumentProfile(docs.profileInput.parse({ trade_name: 'Stand 120', ruc: '20131312955', logo }));
      expect((await docs.saveDocumentProfile(docs.profileInput.parse({ trade_name: 'Stand 120', address: 'Jr. Lima' }))).logo).toBe(logo);
      expect((await docs.saveDocumentProfile(docs.profileInput.parse({ trade_name: 'Stand 120', logo: null }))).logo).toBeNull();
    });
    expect(() => docs.profileInput.parse({ ruc: '123' })).toThrow();
    expect(() => docs.profileInput.parse({ logo: 'https://evil.example/x.png' })).toThrow();
  });
});
