import { createHash, createHmac, randomBytes } from 'node:crypto';
import { getAllSettings } from '../db/index.js';
import { assertPublicUrl, EgressBlockedError } from '../security/egress.js';

// Cuadra intake: this business's WhatsApp number is a mailbox for a Cuadra
// (accounts-payable) tenant. Invoice PDFs, SUNAT XML and photos sent by
// allow-listed phones are forwarded, signed, to Cuadra's /api/intake/whatsapp.
// WABOS only delivers files: it never reads, approves or answers about invoices.
//
// Wire contract (Cuadra verifies it):
//   POST <url>   multipart/form-data
//     file         the document bytes (filename + content type)
//     external_id  the WhatsApp message id (idempotency key)
//     sender       the sender's phone, digits only
//     received_at  unix seconds the message arrived
//   X-Cuadra-Key        connector key id
//   X-Cuadra-Timestamp  unix seconds when signed
//   X-Cuadra-Signature  hex HMAC-SHA256(secret, `${timestamp}.${sha256hex(body)}`)

export const INTAKE_MAX_BYTES = 15 * 1024 * 1024;

export interface IntakeSettings {
  enabled: boolean;
  url: string;
  keyId: string;
  secret: string;
  allowedSenders: string[]; // digits only
  ackText: string;
}

export const DEFAULT_ACK_TEXT = 'Recibido ✅, lo pasamos a revisión.';

export async function getIntakeSettings(): Promise<IntakeSettings> {
  const s = await getAllSettings();
  return {
    enabled: s['cuadra_intake_enabled'] === '1',
    url: (s['cuadra_intake_url'] ?? '').trim(),
    keyId: (s['cuadra_intake_key_id'] ?? '').trim(),
    secret: s['cuadra_intake_secret'] ?? '',
    allowedSenders: parseSenders(s['cuadra_intake_senders'] ?? ''),
    ackText: (s['cuadra_intake_ack'] ?? '').trim() || DEFAULT_ACK_TEXT,
  };
}

export function isIntakeConfigured(s: IntakeSettings): boolean {
  return s.enabled && /^https?:\/\//.test(s.url) && s.keyId !== '' && s.secret !== '';
}

const digits = (v: string) => v.replace(/\D/g, '');

// Comma/semicolon/newline separated phones (spaces inside a number are fine) → unique digit strings.
export function parseSenders(raw: string): string[] {
  return [...new Set(raw.split(/[,;\n]+/).map(digits).filter((d) => d.length >= 6))];
}

// Matches on the full number, or on the last 9 digits so "999888777" in the
// allow-list also matches "51999888777@s.whatsapp.net" (Peruvian mobiles).
export function isAllowedSender(allowed: string[], jidOrPhone: string): boolean {
  const sender = digits(jidOrPhone.split('@')[0]);
  if (!sender) return false;
  return allowed.some((a) => a === sender || (a.length >= 9 && sender.endsWith(a.slice(-9))));
}

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  xml: 'application/xml',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
};
const EXT_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

// The content type Cuadra will accept for this file, or null to skip it. A
// generic mimetype (octet-stream) falls back to the file extension.
export function intakeMime(mime: string | null | undefined, fileName?: string | null): string | null {
  const m = (mime ?? '').split(';')[0].trim().toLowerCase();
  if (EXT_BY_MIME[m]) return m === 'text/xml' ? 'application/xml' : m;
  const ext = (fileName ?? '').split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? null;
}

export function extForMime(mime: string): string {
  return EXT_BY_MIME[mime] ?? 'bin';
}

export function signBody(secret: string, timestamp: number, body: Buffer): string {
  const bodySha = createHash('sha256').update(body).digest('hex');
  return createHmac('sha256', secret).update(`${timestamp}.${bodySha}`).digest('hex');
}

// Built by hand (not FormData) because the signature covers the exact bytes.
export function buildMultipart(
  fields: Record<string, string>,
  file: { name: string; mime: string; data: Buffer },
): { body: Buffer; contentType: string } {
  const boundary = `----wabos${randomBytes(12).toString('hex')}`;
  const safeName = file.name.replace(/["\r\n]/g, '_');
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\n`
    + `Content-Type: ${file.mime}\r\n\r\n`,
  ));
  parts.push(file.data, Buffer.from(`\r\n--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

export interface ForwardInput {
  externalId: string;
  sender: string;
  receivedAt: number;
  file: { name: string; mime: string; data: Buffer };
}

export interface ForwardResult { documentId: string | null; duplicate: boolean }

export class PermanentIntakeError extends Error {}

// One signed POST. Throws on network errors and 5xx/429 so the job queue
// retries; throws PermanentIntakeError on other 4xx (retrying cannot help).
export async function forwardToCuadra(
  s: IntakeSettings,
  input: ForwardInput,
  fetchImpl: typeof fetch = fetch,
  now: () => number = () => Math.floor(Date.now() / 1000),
): Promise<ForwardResult> {
  const { body, contentType } = buildMultipart(
    { external_id: input.externalId, sender: digits(input.sender), received_at: String(input.receivedAt) },
    input.file,
  );
  const timestamp = now();
  // The URL is typed by the shop owner: never let it reach the private network.
  // A blocked URL is permanent (retrying won't change it) and says why.
  try { await assertPublicUrl(s.url); } catch (err) {
    if (err instanceof EgressBlockedError) throw new PermanentIntakeError(err.message);
    throw err;
  }
  const res = await fetchImpl(s.url, {
    method: 'POST',
    redirect: 'manual', // a redirect could point the signed upload somewhere internal
    headers: {
      'content-type': contentType,
      'x-cuadra-key': s.keyId,
      'x-cuadra-timestamp': String(timestamp),
      'x-cuadra-signature': signBody(s.secret, timestamp, body),
    },
    body,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (res.status >= 500 || res.status === 429) throw new Error(`cuadra intake ${res.status}: ${text.slice(0, 200)}`);
  if (!res.ok) throw new PermanentIntakeError(`cuadra intake ${res.status}: ${text.slice(0, 200)}`);
  let data: any = {};
  try { data = JSON.parse(text); } catch { /* tolerate an empty 2xx body */ }
  return { documentId: data.document_id ?? null, duplicate: Boolean(data.duplicate) };
}
