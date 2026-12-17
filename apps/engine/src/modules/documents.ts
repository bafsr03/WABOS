import { z } from 'zod';
import { one, many, tx, getSetting } from '../db/index.js';
import { currentBusinessId } from '../context.js';

// Comprobantes for a sale: the document a shop hands its customer, opened from
// the sale's receipt in the history and exported as an image or PDF.
//
// Phase 1 issues NOTAS DE VENTA only. A boleta or factura is a comprobante de
// pago only once SUNAT has it (through an OSE/PSE such as Nubefact), and a PDF
// we draw ourselves would not be one. The types exist so a provider can be
// plugged in, but saving one is refused until then: SUNAT_REQUIRED.

export const DOC_TYPES = ['nota', 'boleta', 'factura'] as const;
export type DocType = (typeof DOC_TYPES)[number];
export const CUSTOMER_DOC_TYPES = ['', 'dni', 'ruc', 'ce', 'pasaporte'] as const;
export type CustomerDocType = (typeof CUSTOMER_DOC_TYPES)[number];

export interface DocLine { description: string; qty: number; unit_price: number; line_total: number }

export interface DocumentProfile {
  trade_name: string; legal_name: string; ruc: string; address: string;
  phone: string; email: string; footer: string; logo: string | null; series_nota: string;
}

export interface SaleDocumentView {
  id: number; sale_id: number; sale_status: 'completed' | 'void';
  doc_type: DocType; series: string; number: number; code: string;
  customer_doc_type: CustomerDocType; customer_doc_number: string; customer_name: string; customer_address: string;
  lines: DocLine[]; subtotal: number; discount: number; total: number; total_words: string;
  notes: string; issued_at: number; updated_at: number;
}

export interface SaleDocumentDraft {
  doc_type: DocType;
  customer_doc_type: CustomerDocType; customer_doc_number: string; customer_name: string; customer_address: string;
  lines: DocLine[]; subtotal: number; discount: number; total: number; notes: string;
}

export class DocumentError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

// ---------------------------------------------------------------------------
// Pure helpers

/** NV01 + 123 → "NV01-00000123" (SUNAT's correlativo is up to 8 digits). */
export const formatDocCode = (series: string, number: number) => `${series}-${String(number).padStart(8, '0')}`;

/** RUC: 11 digits, a known taxpayer prefix and SUNAT's mod-11 check digit. */
export function isValidRuc(ruc: string): boolean {
  if (!/^(10|15|16|17|20)\d{9}$/.test(ruc)) return false;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((acc, w, i) => acc + w * Number(ruc[i]), 0);
  const r = 11 - (sum % 11);
  const check = r === 10 ? 0 : r === 11 ? 1 : r;
  return check === Number(ruc[10]);
}

/** null when fine, otherwise what to tell the person. */
export function customerDocError(type: CustomerDocType, number: string): string | null {
  const n = number.trim();
  switch (type) {
    case '': return null; // "Sin documento": the number is ignored
    case 'dni': return /^\d{8}$/.test(n) ? null : 'El DNI tiene 8 dígitos.';
    case 'ruc': return isValidRuc(n) ? null : 'El RUC no es válido (11 dígitos, empieza con 10 o 20).';
    case 'ce': return /^[A-Za-z0-9]{8,12}$/.test(n) ? null : 'El carné de extranjería tiene de 8 a 12 caracteres.';
    case 'pasaporte': return /^[A-Za-z0-9]{6,12}$/.test(n) ? null : 'El pasaporte tiene de 6 a 12 caracteres.';
  }
}

const UNITS = ['', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ', 'ONCE', 'DOCE',
  'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE', 'VEINTIUNO', 'VEINTIDÓS',
  'VEINTITRÉS', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
const TENS = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const HUNDREDS = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS',
  'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

const below100 = (n: number) => (n < 30 ? UNITS[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ` Y ${UNITS[n % 10]}` : ''));
const below1000 = (n: number) => (n === 100 ? 'CIEN' : [HUNDREDS[Math.floor(n / 100)], below100(n % 100)].filter(Boolean).join(' '));
// "uno" shortens before a noun: VEINTIÚN MIL, CIENTO UN MIL, TREINTA Y UN MILLONES.
const apocope = (s: string) => s.replace(/VEINTIUNO$/, 'VEINTIÚN').replace(/UNO$/, 'UN');

export function integerToWords(n: number): string {
  if (n === 0) return 'CERO';
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;
  const parts: string[] = [];
  if (millions) parts.push(millions === 1 ? 'UN MILLÓN' : `${apocope(integerToWords(millions))} MILLONES`);
  if (thousands) parts.push(thousands === 1 ? 'MIL' : `${apocope(below1000(thousands))} MIL`);
  if (rest) parts.push(below1000(rest));
  return parts.join(' ');
}

const CURRENCY_WORDS: Record<string, string> = { PEN: 'SOLES', USD: 'DÓLARES AMERICANOS' };

/** 120.5 → "CIENTO VEINTE CON 50/100 SOLES", as Peruvian receipts print the total. */
export function amountInWords(amount: number, currency = 'PEN'): string {
  const cents = Math.round(Math.abs(amount) * 100);
  return `${integerToWords(Math.floor(cents / 100))} CON ${String(cents % 100).padStart(2, '0')}/100 ${CURRENCY_WORDS[currency] ?? currency}`;
}

/** The sale's lines (or one line for a sale charged without detail), with reworded descriptions. */
export function linesFromSale(
  sale: { subtotal: number; total: number; concept: string | null },
  items: { name: string; qty: number; unit_price: number; line_total: number }[],
  descriptions: string[] = [],
): DocLine[] {
  const base: DocLine[] = items.length
    ? items.map((i) => ({ description: i.name, qty: i.qty, unit_price: i.unit_price, line_total: i.line_total }))
    : [{ description: sale.concept?.trim() || 'Venta', qty: 1, unit_price: sale.subtotal || sale.total, line_total: sale.subtotal || sale.total }];
  return base.map((l, i) => ({ ...l, description: descriptions[i]?.trim() || l.description }));
}

// ---------------------------------------------------------------------------
// Issuer profile

export const profileInput = z.object({
  trade_name: z.string().trim().max(120).default(''),
  legal_name: z.string().trim().max(160).default(''),
  ruc: z.string().trim().refine((s) => s === '' || isValidRuc(s), 'El RUC no es válido (11 dígitos, empieza con 10 o 20).').default(''),
  address: z.string().trim().max(240).default(''),
  phone: z.string().trim().max(40).default(''),
  email: z.string().trim().max(120).default(''),
  footer: z.string().trim().max(300).default(''),
  // undefined keeps the current logo, null removes it.
  logo: z.string().max(500_000, 'El logo es muy pesado').regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Logo inválido').nullable().optional(),
  series_nota: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,4}$/, 'La serie tiene hasta 4 letras o números (ej. NV01).').default('NV01'),
});
export type ProfileInput = z.infer<typeof profileInput>;

const PROFILE_COLUMNS = 'trade_name, legal_name, ruc, address, phone, email, footer, logo, series_nota';

export async function getDocumentProfile(): Promise<DocumentProfile> {
  const row = await one<DocumentProfile>(`SELECT ${PROFILE_COLUMNS} FROM document_profiles WHERE business_id = $1`, [currentBusinessId()]);
  const base: DocumentProfile = row ?? { trade_name: '', legal_name: '', ruc: '', address: '', phone: '', email: '', footer: '', logo: null, series_nota: 'NV01' };
  // Until they name it here, the document carries the name from Perfil.
  return base.trade_name ? base : { ...base, trade_name: await getSetting('business_name', '') };
}

export async function saveDocumentProfile(input: ProfileInput): Promise<DocumentProfile> {
  const keepLogo = input.logo === undefined;
  await one(
    `INSERT INTO document_profiles (business_id, trade_name, legal_name, ruc, address, phone, email, footer, logo, series_nota, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, extract(epoch from now())::bigint)
     ON CONFLICT (business_id) DO UPDATE SET
       trade_name = EXCLUDED.trade_name, legal_name = EXCLUDED.legal_name, ruc = EXCLUDED.ruc,
       address = EXCLUDED.address, phone = EXCLUDED.phone, email = EXCLUDED.email, footer = EXCLUDED.footer,
       logo = CASE WHEN $11 THEN document_profiles.logo ELSE EXCLUDED.logo END,
       series_nota = EXCLUDED.series_nota, updated_at = EXCLUDED.updated_at
     RETURNING business_id`,
    [currentBusinessId(), input.trade_name, input.legal_name, input.ruc, input.address, input.phone, input.email,
      input.footer, input.logo ?? null, input.series_nota, keepLogo]);
  return getDocumentProfile();
}

// ---------------------------------------------------------------------------
// The document of a sale

export const documentInput = z.object({
  doc_type: z.enum(DOC_TYPES).default('nota'),
  customer_doc_type: z.enum(CUSTOMER_DOC_TYPES).default(''),
  customer_doc_number: z.string().trim().max(20).default(''),
  customer_name: z.string().trim().max(160).default(''),
  customer_address: z.string().trim().max(240).default(''),
  descriptions: z.array(z.string().max(300)).max(500).default([]),
  notes: z.string().trim().max(500).default(''),
});
export type DocumentInput = z.infer<typeof documentInput>;

interface SaleRow { id: number; status: 'completed' | 'void'; subtotal: number; discount: number; total: number; contact_id: number | null; contact_name: string | null; concept: string | null }
interface ItemRow { name: string; qty: number; unit_price: number; line_total: number }

async function loadSale(saleId: number): Promise<{ sale: SaleRow; items: ItemRow[] }> {
  const sale = await one<SaleRow>(
    `SELECT s.id, s.status, s.subtotal, s.discount, s.total, s.contact_id, c.name AS contact_name, ch.concept
       FROM sales s
       LEFT JOIN contacts c ON c.id = s.contact_id
       LEFT JOIN charges ch ON ch.id = s.charge_id
      WHERE s.id = $1 AND s.business_id = $2`, [saleId, currentBusinessId()]);
  if (!sale) throw new DocumentError(404, 'NOT_FOUND', 'Venta no encontrada');
  const items = await many<ItemRow>('SELECT name, qty, unit_price, line_total FROM sale_items WHERE sale_id = $1 ORDER BY id', [saleId]);
  return { sale, items };
}

function toView(doc: any, saleStatus: SaleRow['status']): SaleDocumentView {
  return {
    id: doc.id, sale_id: doc.sale_id, sale_status: saleStatus, doc_type: doc.doc_type, series: doc.series, number: doc.number,
    code: formatDocCode(doc.series, doc.number),
    customer_doc_type: doc.customer_doc_type, customer_doc_number: doc.customer_doc_number,
    customer_name: doc.customer_name, customer_address: doc.customer_address,
    lines: doc.lines, subtotal: doc.subtotal, discount: doc.discount, total: doc.total,
    total_words: amountInWords(doc.total), notes: doc.notes, issued_at: doc.issued_at, updated_at: doc.updated_at,
  };
}

/** The sale's document, or a draft to start one from (customer remembered from their last document). */
export async function getSaleDocument(saleId: number): Promise<{ document: SaleDocumentView | null; draft: SaleDocumentDraft | null }> {
  const { sale, items } = await loadSale(saleId);
  const doc = await one<any>('SELECT * FROM sale_documents WHERE business_id = $1 AND sale_id = $2', [currentBusinessId(), saleId]);
  if (doc) return { document: toView(doc, sale.status), draft: null };

  let customer = { customer_doc_type: '' as CustomerDocType, customer_doc_number: '', customer_name: sale.contact_name ?? '', customer_address: '' };
  if (sale.contact_id) {
    const prev = await one<typeof customer>(
      `SELECT d.customer_doc_type, d.customer_doc_number, d.customer_name, d.customer_address
         FROM sale_documents d JOIN sales s ON s.id = d.sale_id
        WHERE d.business_id = $1 AND s.contact_id = $2 ORDER BY d.id DESC LIMIT 1`, [currentBusinessId(), sale.contact_id]);
    if (prev) customer = prev;
  }
  return {
    document: null,
    draft: { doc_type: 'nota', ...customer, lines: linesFromSale(sale, items), subtotal: sale.subtotal, discount: sale.discount, total: sale.total, notes: '' },
  };
}

/** Create or edit the sale's document. A new one takes the next number of its series. */
export async function saveSaleDocument(saleId: number, input: DocumentInput): Promise<SaleDocumentView> {
  if (input.doc_type !== 'nota') {
    throw new DocumentError(400, 'SUNAT_REQUIRED', 'La boleta y la factura se emiten con SUNAT. Por ahora puedes emitir una nota de venta.');
  }
  const docError = customerDocError(input.customer_doc_type, input.customer_doc_number);
  if (docError) throw new DocumentError(400, 'CUSTOMER_DOC', docError);

  const { sale, items } = await loadSale(saleId);
  if (sale.status === 'void') throw new DocumentError(409, 'SALE_VOID', 'La venta está anulada.');
  const lines = linesFromSale(sale, items, input.descriptions);
  const businessId = currentBusinessId();
  const customerNumber = input.customer_doc_type ? input.customer_doc_number.toUpperCase() : '';

  const row = await tx(async (c) => {
    // The profile row is the business's numbering lock: two documents saved at
    // once wait for each other instead of both taking the same number.
    await c.query('INSERT INTO document_profiles (business_id) VALUES ($1) ON CONFLICT (business_id) DO NOTHING', [businessId]);
    const { series_nota } = (await c.query('SELECT series_nota FROM document_profiles WHERE business_id = $1 FOR UPDATE', [businessId])).rows[0];
    const existing = (await c.query('SELECT id, doc_type FROM sale_documents WHERE business_id = $1 AND sale_id = $2', [businessId, saleId])).rows[0];
    const fields = [input.customer_doc_type, customerNumber, input.customer_name, input.customer_address,
      JSON.stringify(lines), sale.subtotal, sale.discount, sale.total, input.notes];

    if (existing && existing.doc_type === input.doc_type) {
      // Editing keeps the series and number it was issued with.
      return (await c.query(
        `UPDATE sale_documents SET customer_doc_type = $1, customer_doc_number = $2, customer_name = $3, customer_address = $4,
                lines = $5::jsonb, subtotal = $6, discount = $7, total = $8, notes = $9, updated_at = extract(epoch from now())::bigint
          WHERE id = $10 RETURNING *`, [...fields, existing.id])).rows[0];
    }
    const { n } = (await c.query(
      'SELECT COALESCE(MAX(number), 0) + 1 AS n FROM sale_documents WHERE business_id = $1 AND doc_type = $2 AND series = $3',
      [businessId, input.doc_type, series_nota])).rows[0];
    if (existing) await c.query('DELETE FROM sale_documents WHERE id = $1', [existing.id]);
    return (await c.query(
      `INSERT INTO sale_documents (business_id, sale_id, doc_type, series, number, customer_doc_type, customer_doc_number,
              customer_name, customer_address, lines, subtotal, discount, total, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14) RETURNING *`,
      [businessId, saleId, input.doc_type, series_nota, Number(n), ...fields])).rows[0];
  });
  return toView(row, sale.status);
}
