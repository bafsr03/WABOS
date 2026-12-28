// Comprobantes of a sale: notas de venta are ours (engine: modules/documents.ts);
// boletas and facturas go through the shop's Nubefact account (modules/sunat.ts).

export type DocType = 'nota' | 'boleta' | 'factura';
export type CustomerDocType = '' | 'dni' | 'ruc' | 'ce' | 'pasaporte';

export interface DocLine { description: string; qty: number; unit_price: number; line_total: number }

export interface DocumentProfile {
  trade_name: string; legal_name: string; ruc: string; address: string;
  phone: string; email: string; footer: string; logo: string | null; series_nota: string;
}

export interface SaleDocument {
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

/**
 * Boletas and facturas are built to Nubefact's manual but no real document has
 * gone through yet (docs/lanzamiento-pendientes.md §2). Until one has, shops see
 * "próximamente" and only /settings?tab=boletas opens the connection. A shop
 * that is connected can issue either way.
 */
export const SUNAT_OPEN: boolean = false;

export interface SunatDocument {
  id: number; sale_id: number; doc_type: 'boleta' | 'factura'; code: string; total: number;
  /** sending = nobody knows yet if it got there */
  status: 'sending' | 'issued' | 'rejected' | 'voiding' | 'voided';
  accepted: boolean; message: string; pdf_url: string | null; created_at: number;
  customer_name: string; customer_doc_number: string;
}

export type SunatAccount = { connected: false } | {
  connected: true; route: string; igv_rate: number;
  series_boleta: string; series_factura: string; next_boleta: number; next_factura: number;
};

export const DOC_TYPE_LABEL: Record<DocType, string> = { nota: 'Nota de venta', boleta: 'Boleta', factura: 'Factura' };
export const DOC_TYPE_TITLE: Record<DocType, string> = { nota: 'NOTA DE VENTA', boleta: 'BOLETA DE VENTA ELECTRÓNICA', factura: 'FACTURA ELECTRÓNICA' };

export const CUSTOMER_DOC_OPTIONS: { value: CustomerDocType; label: string; short: string }[] = [
  { value: '', label: 'Sin documento', short: '' },
  { value: 'dni', label: 'DNI', short: 'DNI' },
  { value: 'ruc', label: 'RUC', short: 'RUC' },
  { value: 'ce', label: 'Carné de extranjería', short: 'C.E.' },
  { value: 'pasaporte', label: 'Pasaporte', short: 'Pasaporte' },
];

// Same rules as the engine, for instant feedback while typing.
export function isValidRuc(ruc: string): boolean {
  if (!/^(10|15|16|17|20)\d{9}$/.test(ruc)) return false;
  const sum = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((acc, w, i) => acc + w * Number(ruc[i]), 0);
  const r = 11 - (sum % 11);
  return (r === 10 ? 0 : r === 11 ? 1 : r) === Number(ruc[10]);
}

export function customerDocError(type: CustomerDocType, number: string): string | null {
  const n = number.trim();
  if (type === '') return null;
  if (type === 'dni') return /^\d{8}$/.test(n) ? null : 'El DNI tiene 8 dígitos.';
  if (type === 'ruc') return isValidRuc(n) ? null : 'El RUC no es válido (11 dígitos, empieza con 10 o 20).';
  if (type === 'ce') return /^[A-Za-z0-9]{8,12}$/.test(n) ? null : 'De 8 a 12 caracteres.';
  return /^[A-Za-z0-9]{6,12}$/.test(n) ? null : 'De 6 a 12 caracteres.';
}
