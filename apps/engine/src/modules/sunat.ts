import { z } from 'zod';
import type pg from 'pg';
import { one, many, none, tx } from '../db/index.js';
import { currentBusinessId, runWithBusiness } from '../context.js';
import { logger } from '../logger.js';
import { CUSTOMER_DOC_TYPES, DocumentError, customerDocError, formatDocCode, linesFromSale, loadSale, type CustomerDocType, type DocLine } from './documents.js';
import { CODE, isNubefactRoute, nubefact, type NubefactAccount, type NubefactResult } from './nubefact.js';

// Boletas and facturas of a sale, issued through the shop's own Nubefact
// account. A legal document can't be sent twice nor invented, so:
//   · the number is taken and the exact request stored BEFORE sending;
//   · a lost answer leaves it in 'sending', and the next step is always to ask
//     Nubefact about that number, never to send another one;
//   · nothing is shown as issued until Nubefact says it has it, nor as accepted
//     until SUNAT says so.

type SunatDocType = 'boleta' | 'factura';
const TYPE_CODE = { factura: 1, boleta: 2 } as const;
const CUSTOMER_CODE: Record<CustomerDocType, string> = { '': '-', dni: '1', ce: '4', ruc: '6', pasaporte: '7' };
/** From here on a boleta has to say who bought. */
const IDENTIFY_FROM = 700;
const SEND_TIMEOUT = 45; // seconds; longer than the request itself

const round = (n: number) => Math.round(n * 100) / 100;
const now = () => Math.floor(Date.now() / 1000);
/** SUNAT wants the current date, in Peru (UTC-5 all year). */
const today = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('-');

// ---------------------------------------------------------------------------
// The account

interface AccountRow extends NubefactAccount {
  igv_rate: number; series_boleta: string; series_factura: string; next_boleta: number; next_factura: number;
}

const series = (letter: string) => z.string().trim().toUpperCase()
  .regex(new RegExp(`^${letter}[A-Z0-9]{3}$`), `La serie empieza con ${letter} y tiene 4 caracteres (ej. ${letter}001).`);
export const accountInput = z.object({
  route: z.string().trim().max(300).refine(isNubefactRoute, 'Copia la ruta completa desde Nubefact. Empieza con https://api.nubefact.com/'),
  /** Empty keeps the saved one. */
  token: z.string().trim().max(300).default(''),
  igv_rate: z.number().min(0).max(18).default(18),
  series_boleta: series('B').default('B001'),
  series_factura: series('F').default('F001'),
  next_boleta: z.number().int().min(1).max(99_999_999).default(1),
  next_factura: z.number().int().min(1).max(99_999_999).default(1),
});

const loadAccount = () => one<AccountRow>(
  'SELECT route, token, igv_rate, series_boleta, series_factura, next_boleta, next_factura FROM sunat_accounts WHERE business_id = $1', [currentBusinessId()]);

async function requireAccount(): Promise<AccountRow> {
  const a = await loadAccount();
  if (!a) throw new DocumentError(400, 'SUNAT_REQUIRED', 'Conecta tu cuenta de Nubefact en Ajustes → Boletas para emitir boletas y facturas.');
  return a;
}

/** The token never goes back to a browser. */
export async function getSunatAccount() {
  const a = await loadAccount();
  if (!a) return { connected: false as const };
  const { token: _t, ...rest } = a;
  const used = await many<{ doc_type: SunatDocType; next: number }>(
    `SELECT doc_type, MAX(number) + 1 AS next FROM sunat_documents
      WHERE business_id = $1 AND ((doc_type = 'boleta' AND series = $2) OR (doc_type = 'factura' AND series = $3)) GROUP BY doc_type`,
    [currentBusinessId(), a.series_boleta, a.series_factura]);
  const next = (t: SunatDocType, from: number) => Math.max(from, Number(used.find((u) => u.doc_type === t)?.next ?? 1));
  return { connected: true as const, ...rest, next_boleta: next('boleta', a.next_boleta), next_factura: next('factura', a.next_factura) };
}

/** Saved only after Nubefact recognises it, and with numbers nobody used there. */
export async function saveSunatAccount(input: z.infer<typeof accountInput>) {
  const token = input.token || (await loadAccount())?.token;
  if (!token) throw new DocumentError(400, 'TOKEN', 'Copia el token desde Nubefact.');
  for (const [type, serie, numero] of [['boleta', input.series_boleta, input.next_boleta], ['factura', input.series_factura, input.next_factura]] as const) {
    const r = await consult({ route: input.route, token }, type, serie, numero);
    if (r.kind === 'unknown') throw new DocumentError(502, 'PROVIDER', `${r.message} Intenta otra vez en unos minutos.`);
    if (r.kind === 'rejected' && r.code !== CODE.notFound) {
      throw new DocumentError(400, 'PROVIDER', r.code === CODE.badToken ? 'Nubefact no reconoce ese token.' : r.code === CODE.badRoute ? 'Nubefact no reconoce esa ruta.' : `Nubefact respondió: ${r.message}`);
    }
    const ours = await one('SELECT 1 FROM sunat_documents WHERE business_id = $1 AND doc_type = $2 AND series = $3 AND number = $4', [currentBusinessId(), type, serie, numero]);
    if (r.kind === 'ok' && !ours) throw new DocumentError(409, 'NUMBER_TAKEN', `La ${type} ${formatDocCode(serie, numero)} ya existe en Nubefact. Pon el número que sigue, o usa una serie solo para WABOS.`);
  }
  await none(
    `INSERT INTO sunat_accounts (business_id, route, token, igv_rate, series_boleta, series_factura, next_boleta, next_factura)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (business_id) DO UPDATE SET route = $2, token = $3, igv_rate = $4, series_boleta = $5, series_factura = $6,
       next_boleta = $7, next_factura = $8, updated_at = extract(epoch from now())::bigint`,
    [currentBusinessId(), input.route, token, input.igv_rate, input.series_boleta, input.series_factura, input.next_boleta, input.next_factura]);
  return getSunatAccount();
}

export async function disconnectSunat(): Promise<void> {
  const open = await one(`SELECT 1 FROM sunat_documents WHERE business_id = $1 AND status IN ('sending', 'voiding')`, [currentBusinessId()]);
  if (open) throw new DocumentError(409, 'IN_PROGRESS', 'Hay un comprobante que aún no se confirma. Espera a que termine para desconectar.');
  await none('DELETE FROM sunat_accounts WHERE business_id = $1', [currentBusinessId()]);
}

// ---------------------------------------------------------------------------
// The document

export const issueInput = z.object({
  doc_type: z.enum(['boleta', 'factura']),
  customer_doc_type: z.enum(CUSTOMER_DOC_TYPES).default(''),
  customer_doc_number: z.string().trim().max(15).default(''),
  customer_name: z.string().trim().max(100).default(''),
  customer_address: z.string().trim().max(100).default(''),
  descriptions: z.array(z.string().max(250)).max(500).default([]),
  notes: z.string().trim().max(500).default(''),
});
export type IssueInput = z.infer<typeof issueInput>;

interface DocRow {
  id: number; sale_id: number; doc_type: SunatDocType; series: string; number: number; total: number; request: Record<string, any>;
  status: 'sending' | 'issued' | 'rejected' | 'voiding' | 'voided'; accepted: boolean; message: string; pdf_url: string | null;
  attempts: number; created_at: number;
}

const view = (d: DocRow) => ({
  id: d.id, sale_id: d.sale_id, doc_type: d.doc_type, code: `${d.series}-${d.number}`, total: d.total, status: d.status, accepted: d.accepted,
  message: d.message, pdf_url: d.pdf_url, created_at: d.created_at,
  customer_name: String(d.request.cliente_denominacion), customer_doc_number: String(d.request.cliente_numero_de_documento),
});

const customerError = (i: IssueInput, total: number): string | null => {
  if (i.doc_type === 'factura') {
    if (i.customer_doc_type !== 'ruc') return 'La factura necesita el RUC de tu cliente.';
    if (!i.customer_name || !i.customer_address) return 'La factura necesita la razón social y la dirección de tu cliente.';
  } else if (!i.customer_doc_type && total >= IDENTIFY_FROM) return `Desde S/ ${IDENTIFY_FROM} la boleta necesita el documento y el nombre de tu cliente.`;
  if (i.customer_doc_type && !i.customer_name) return 'Escribe el nombre de tu cliente.';
  return customerDocError(i.customer_doc_type, i.customer_doc_number);
};

/** Splits `total` over the lines in proportion, to the cent. */
function share(lines: DocLine[], total: number): number[] {
  const gross = lines.reduce((s, l) => s + l.line_total, 0);
  const goal = Math.round(total * 100);
  const exact = lines.map((l) => (gross > 0 ? (l.line_total / gross) * goal : 0));
  const cents = exact.map(Math.floor);
  const order = exact.map((e, i) => [e - cents[i], i]).sort((a, b) => b[0] - a[0]);
  for (let left = goal - cents.reduce((s, c) => s + c, 0), k = 0; left > 0; left--, k++) cents[order[k % order.length][1]]++;
  return cents.map((c) => c / 100);
}

/**
 * Our prices include IGV and may carry a discount on the whole sale; the
 * document wants every line net, and lines that add up to the total. So each
 * line gets what was really paid for it, and base and IGV come out of that.
 */
export function buildRequest(input: IssueInput, lines: DocLine[], sale: { total: number; discount: number }, igvRate: number): Record<string, any> {
  const paid = share(lines, sale.total);
  const items = lines.map((l, i) => {
    const total = paid[i];
    const subtotal = round(total / (1 + igvRate / 100));
    return {
      unidad_de_medida: 'NIU', codigo: '', descripcion: l.description.slice(0, 250), cantidad: l.qty,
      valor_unitario: Number((subtotal / l.qty).toFixed(10)), precio_unitario: Number((total / l.qty).toFixed(10)),
      descuento: '', subtotal, tipo_de_igv: igvRate > 0 ? 1 : 8, igv: round(total - subtotal), total, anticipo_regularizacion: false,
    };
  });
  const sum = (k: 'subtotal' | 'igv' | 'total') => round(items.reduce((s, i) => s + i[k], 0));
  const known = input.customer_doc_type !== '';
  const notes = [sale.discount > 0 ? `Incluye un descuento de S/ ${sale.discount.toFixed(2)}` : '', input.notes].filter(Boolean).join('<br>');
  return {
    operacion: 'generar_comprobante', tipo_de_comprobante: TYPE_CODE[input.doc_type], serie: '', numero: 0, sunat_transaction: 1,
    cliente_tipo_de_documento: CUSTOMER_CODE[input.customer_doc_type],
    cliente_numero_de_documento: known ? input.customer_doc_number.toUpperCase() : '-',
    cliente_denominacion: input.customer_name || 'CLIENTES VARIOS', cliente_direccion: input.customer_address || '-',
    fecha_de_emision: today(), moneda: 1, porcentaje_de_igv: igvRate || 18,
    total_gravada: igvRate > 0 ? sum('subtotal') : '', total_exonerada: igvRate > 0 ? '' : sum('subtotal'),
    total_igv: igvRate > 0 ? sum('igv') : '', total: sum('total'),
    observaciones: notes, enviar_automaticamente_a_la_sunat: true, enviar_automaticamente_al_cliente: false, formato_de_pdf: 'TICKET',
    items,
  };
}

const activeDocument = (saleId: number) => one<DocRow>(
  `SELECT * FROM sunat_documents WHERE business_id = $1 AND sale_id = $2 AND status IN ('sending', 'issued', 'voiding')`, [currentBusinessId(), saleId]);

/** For the sale's sheet: can it be issued here, and the current one (or the last that was undone). */
export async function getSaleSunat(saleId: number) {
  const doc = await activeDocument(saleId)
    ?? await one<DocRow>('SELECT * FROM sunat_documents WHERE business_id = $1 AND sale_id = $2 ORDER BY id DESC LIMIT 1', [currentBusinessId(), saleId]);
  return { connected: !!(await loadAccount()), document: doc ? view(doc) : null };
}

export async function issueDocument(saleId: number, input: IssueInput) {
  const account = await requireAccount();
  const { sale, items } = await loadSale(saleId);
  if (sale.status === 'void') throw new DocumentError(409, 'SALE_VOID', 'La venta está anulada.');
  if (sale.currency !== 'PEN') throw new DocumentError(400, 'CURRENCY', 'Por ahora solo se emite en soles.');
  const problem = customerError(input, sale.total);
  if (problem) throw new DocumentError(400, 'CUSTOMER_DOC', problem);
  const lines = linesFromSale(sale, items, input.descriptions);
  if (lines.some((l) => !(l.qty > 0) || !(l.line_total > 0))) {
    throw new DocumentError(400, 'ZERO_LINE', 'Esta venta tiene un producto en S/ 0. Emítela directamente en Nubefact.');
  }

  const request = buildRequest(input, lines, sale, account.igv_rate);
  const row = await tx(async (c) => {
    // The account row is the numbering lock: two people issuing at once wait here.
    const a = (await c.query<AccountRow>('SELECT * FROM sunat_accounts WHERE business_id = $1 FOR UPDATE', [currentBusinessId()])).rows[0];
    if (!a) throw new DocumentError(400, 'SUNAT_REQUIRED', 'Conecta tu cuenta de Nubefact.');
    // Voiding locks the sale too: whichever comes second sees what the first did.
    const live = (await c.query<{ status: string }>('SELECT status FROM sales WHERE id = $1 AND business_id = $2 FOR SHARE', [saleId, currentBusinessId()])).rows[0];
    if (live?.status !== 'completed') throw new DocumentError(409, 'SALE_VOID', 'La venta está anulada.');
    const other = (await c.query(`SELECT 1 FROM sunat_documents WHERE business_id = $1 AND sale_id = $2 AND status IN ('sending', 'issued', 'voiding')`, [currentBusinessId(), saleId])).rows[0];
    if (other) throw new DocumentError(409, 'ALREADY', 'Esta venta ya tiene un comprobante.');
    const [serie, from] = input.doc_type === 'boleta' ? [a.series_boleta, a.next_boleta] : [a.series_factura, a.next_factura];
    const last = (await c.query<{ n: number | null }>('SELECT MAX(number) AS n FROM sunat_documents WHERE business_id = $1 AND doc_type = $2 AND series = $3', [currentBusinessId(), input.doc_type, serie])).rows[0].n;
    const numero = Math.max(from, Number(last ?? 0) + 1);
    return (await c.query<DocRow>(
      `INSERT INTO sunat_documents (business_id, sale_id, doc_type, series, number, total, request) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING *`,
      [currentBusinessId(), saleId, input.doc_type, serie, numero, sale.total, JSON.stringify({ ...request, serie, numero })])).rows[0];
  });
  const claimed = await claim(row.id);
  return view(claimed ? await send(claimed, account) : row);
}

/** One sender at a time: a second tap, another phone or the sweep must not post the same document in parallel. */
const claim = (id: number) => one<DocRow>(
  `UPDATE sunat_documents SET attempts = attempts + 1, attempted_at = $3 WHERE id = $1 AND business_id = $2 AND attempted_at < $4 RETURNING *`,
  [id, currentBusinessId(), now(), now() - SEND_TIMEOUT]);

const save = async (d: DocRow, status: DocRow['status'], accepted: boolean, message = '', pdf: string | null = d.pdf_url) => (await one<DocRow>(
  `UPDATE sunat_documents SET status = $3, accepted = $4, message = $5, pdf_url = $6, attempted_at = 0, updated_at = extract(epoch from now())::bigint
    WHERE id = $1 AND business_id = $2 RETURNING *`, [d.id, currentBusinessId(), status, accepted, message.slice(0, 400), pdf]))!;

const consult = (a: NubefactAccount, type: SunatDocType, serie: string, numero: number, operacion = 'consultar_comprobante') =>
  nubefact(a, { operacion, tipo_de_comprobante: TYPE_CODE[type], serie, numero });

const said = (b: Record<string, any>) => String(b.sunat_soap_error || b.sunat_description || b.sunat_note || '');
/** SUNAT's own ranges: 2000–3999 means it refused the document for good. */
const refused = (b: Record<string, any>) => { const c = Number(b.sunat_responsecode); return b.aceptada_por_sunat !== true && c >= 2000 && c < 4000; };
const pdfOf = (b: Record<string, any>) => [b.enlace_del_pdf, b.enlace && `${b.enlace}.pdf`].find((u) => typeof u === 'string' && u.startsWith('https://')) ?? null;

function adopt(d: DocRow, b: Record<string, any>) {
  if (b.anulado === true) return save(d, 'voided', true, '', pdfOf(b));
  if (refused(b)) return save(d, 'rejected', false, said(b), pdfOf(b));
  const accepted = b.aceptada_por_sunat === true;
  return save(d, 'issued', accepted, accepted ? '' : said(b), pdfOf(b));
}

async function send(d: DocRow, account: NubefactAccount, asked = false): Promise<DocRow> {
  const r = await nubefact(account, d.request);
  if (r.kind === 'ok') return adopt(d, r.body);
  if (r.kind === 'unknown') return save(d, 'sending', false, r.message);
  if (r.code === CODE.exists && d.attempts > 1) { // an earlier attempt did get there
    return asked ? save(d, 'sending', false, r.message) : ask(d, account);
  }
  // Refused before existing: the number is free again, and so is the sale.
  await none(`DELETE FROM sunat_documents WHERE id = $1 AND business_id = $2 AND status = 'sending'`, [d.id, currentBusinessId()]);
  if (r.code === CODE.exists) {
    throw new DocumentError(409, 'NUMBER_TAKEN', `La ${d.doc_type} ${d.series}-${d.number} ya existe en Nubefact. Pon el número que sigue en Ajustes → Boletas.`);
  }
  throw new DocumentError(400, 'PROVIDER', `Nubefact no la aceptó: ${r.message}`);
}

/** Is the document we sent there? Only if it isn't do we send it again, under the same number. */
async function ask(d: DocRow, account: NubefactAccount): Promise<DocRow> {
  const r = await consult(account, d.doc_type, d.series, d.number);
  if (r.kind === 'ok') {
    if (d.status === 'sending' && !isOurs(d, r)) return save(d, 'sending', false, `En Nubefact hay otra ${d.doc_type} con el número ${d.series}-${d.number}. Revísala ahí.`);
    return adopt(d, r.body);
  }
  if (r.kind === 'rejected' && r.code === CODE.notFound && d.status === 'sending') {
    const request = { ...d.request, fecha_de_emision: today() };
    await none('UPDATE sunat_documents SET request = $2::jsonb WHERE id = $1', [d.id, JSON.stringify(request)]);
    return send({ ...d, request }, account, true);
  }
  return save(d, d.status, d.accepted, r.message);
}

/** The QR text carries the total: "RUC | 03 | B001 | 5 | IGV | TOTAL | date | …". */
function isOurs(d: DocRow, r: Extract<NubefactResult, { kind: 'ok' }>): boolean {
  const qr = r.body.cadena_para_codigo_qr;
  return typeof qr !== 'string' || qr === '' || qr.split('|').some((p) => p.trim() !== '' && Number(p) === d.total);
}

export async function refreshDocument(id: number) {
  const d = await one<DocRow>('SELECT * FROM sunat_documents WHERE id = $1 AND business_id = $2', [id, currentBusinessId()]);
  if (!d) throw new DocumentError(404, 'NOT_FOUND', 'Comprobante no encontrado');
  if (['voided', 'rejected'].includes(d.status) || (d.status === 'issued' && d.accepted)) return view(d);
  const account = await requireAccount();
  const claimed = await claim(id);
  if (!claimed) return view(d); // someone is on it right now
  if (claimed.status !== 'voiding') return view(await ask(claimed, account));

  const r = await consult(account, d.doc_type, d.series, d.number, 'consultar_anulacion');
  if (r.kind === 'ok') {
    if (r.body.aceptada_por_sunat === true) return view(await save(claimed, 'voided', true));
    return view(refused(r.body) ? await save(claimed, 'issued', true, `SUNAT no aceptó la anulación: ${said(r.body)}`) : await save(claimed, 'voiding', d.accepted, said(r.body)));
  }
  // The annulment never got there.
  if (r.kind === 'rejected' && r.code === CODE.notFound) return view(await save(claimed, 'issued', d.accepted, 'La anulación no se registró. Intenta otra vez.'));
  return view(await save(claimed, 'voiding', d.accepted, r.message));
}

export async function voidDocument(id: number, reason: string) {
  const account = await requireAccount();
  const d = await one<DocRow>(`SELECT * FROM sunat_documents WHERE id = $1 AND business_id = $2`, [id, currentBusinessId()]);
  if (!d) throw new DocumentError(404, 'NOT_FOUND', 'Comprobante no encontrado');
  if (d.status !== 'issued') throw new DocumentError(409, 'NOT_ISSUED', 'Solo se anula un comprobante ya emitido.');
  const claimed = await claim(id);
  if (!claimed) throw new DocumentError(409, 'IN_PROGRESS', 'Este comprobante se está consultando. Intenta en un momento.');
  const r = await nubefact(account, { operacion: 'generar_anulacion', tipo_de_comprobante: TYPE_CODE[d.doc_type], serie: d.series, numero: d.number, motivo: reason.slice(0, 100), codigo_unico: '' });
  if (r.kind === 'rejected') {
    await save(claimed, 'issued', d.accepted, d.message);
    throw new DocumentError(400, 'PROVIDER', `Nubefact no la anuló: ${r.message}`);
  }
  if (r.kind === 'unknown') return view(await save(claimed, 'voiding', d.accepted, r.message));
  return view(await save(claimed, r.body.aceptada_por_sunat === true ? 'voided' : 'voiding', d.accepted, said(r.body)));
}

/** A sale can't be undone behind a live comprobante. null = it can. */
export async function saleLock(saleId: number, action: 'void' | 'delete', client?: pg.PoolClient): Promise<string | null> {
  const sql = `SELECT doc_type, series, number FROM sunat_documents WHERE business_id = $1 AND sale_id = $2 ${action === 'void' ? `AND status IN ('sending', 'issued', 'voiding')` : ''} LIMIT 1`;
  const d = client ? (await client.query<DocRow>(sql, [currentBusinessId(), saleId])).rows[0] : await one<DocRow>(sql, [currentBusinessId(), saleId]);
  if (!d) return null;
  return action === 'void'
    ? `Esta venta tiene la ${d.doc_type} ${d.series}-${d.number}. Anúlala primero desde su comprobante.`
    : `Esta venta tuvo la ${d.doc_type} ${d.series}-${d.number}, así que se conserva.`;
}

/** Finishes what was left half way and asks SUNAT's answer for the rest. */
export async function sweepSunat(): Promise<void> {
  const rows = await many<{ id: number; business_id: number }>(
    `SELECT d.id, d.business_id FROM sunat_documents d JOIN sunat_accounts a ON a.business_id = d.business_id
      WHERE (d.status IN ('sending', 'voiding') OR (d.status = 'issued' AND NOT d.accepted)) AND d.updated_at < $1 AND d.created_at > $2
      ORDER BY d.updated_at LIMIT 50`, [now() - 600, now() - 10 * 86400]);
  for (const r of rows) {
    await runWithBusiness(r.business_id, () => refreshDocument(r.id))
      .catch((err) => logger.warn({ businessId: r.business_id, documentId: r.id, reason: err?.message }, 'sunat: refresh failed'));
  }
}
