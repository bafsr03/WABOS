import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { every, eachLimit } from '../jobs/schedule.js';
import { logger } from '../logger.js';
import { getAllSettings, many } from '../db/index.js';
import { runWithBusiness } from '../context.js';
import { insertNotification } from '../modules/payment-notifications.js';
import { parseNotificationEmail } from '../modules/notification-parse.js';
import { rekickPendingReceipts } from './receipt-verifier.js';
import { assertPublicHost, EgressBlockedError } from '../security/egress.js';

// Senders we trust as payment-notification sources.
const SENDER_ALLOWLIST = ['yape.com.pe', 'viabcp.com', 'interbank.pe', 'bbva.pe', 'bbva.com', 'scotiabank.com.pe'];

export interface EmailIngestConfig {
  enabled: boolean; host: string; port: number; user: string; pass: string;
}

/** Reads the CURRENT business's IMAP config — call inside runWithBusiness. */
async function emailConfig(): Promise<EmailIngestConfig> {
  const s = await getAllSettings();
  return {
    enabled: (s.payments_ground_truth_source ?? 'off') === 'email',
    host: s.payments_imap_host ?? '',
    port: Number(s.payments_imap_port ?? '993') || 993,
    user: s.payments_imap_user ?? '',
    pass: s.payments_imap_pass ?? '',
  };
}

/** Domain of an address, lowercased, without a trailing dot. */
function domainOf(address: string): string {
  const at = address.lastIndexOf('@');
  return at < 0 ? '' : address.slice(at + 1).trim().toLowerCase().replace(/\.$/, '');
}

/**
 * The From address belongs to an allow-listed domain (or a subdomain of one).
 * This used to be a substring test, so `yape.com.pe.attacker.net` — a domain
 * anyone can register, with valid DKIM of its own — counted as Yape.
 */
export function isAllowedSender(address: string): boolean {
  const domain = domainOf(address);
  return !!domain && SENDER_ALLOWLIST.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/**
 * Did the receiving mail server authenticate the From domain?
 *
 * A From header is free text: without this, anyone who knows the shop's
 * inbox could email a fake "Recibiste S/ 50" from @yape.com.pe and it would
 * become ground truth for a fake screenshot. Reads only the TOPMOST
 * Authentication-Results (added by the shop's own provider — lower ones can be
 * planted by the sender). 'unknown' = the provider adds no such header.
 */
export function senderAuthVerdict(topAuthResults: string | null | undefined, fromAddress: string): 'pass' | 'fail' | 'unknown' {
  if (!topAuthResults) return 'unknown';
  const ar = topAuthResults.toLowerCase();
  const from = domainOf(fromAddress);
  if (/\bdmarc=(fail|permerror|temperror)/.test(ar)) return 'fail';
  if (/\bdmarc=pass\b/.test(ar)) return 'pass';
  // No DMARC verdict: accept only a passing DKIM signature by the From domain.
  const aligned = [...ar.matchAll(/\bdkim=pass\b[^;]*?header\.[di]=@?([a-z0-9.-]+)/g)]
    .map((m) => m[1].replace(/\.$/, ''))
    .some((d) => d === from || from.endsWith(`.${d}`));
  return aligned ? 'pass' : 'fail';
}

// Anyone can write to this mailbox, and parsing runs before the sender is known,
// on the one process that serves every shop. 1.2 MB of nested <div> froze it for
// 19 s. Bank alerts are a few KB: refuse to parse HTML larger than that.
const MAX_MAIL_HTML = 100_000;
export const parseMail = (source: Buffer) => simpleParser(source, { maxHtmlLengthToParse: MAX_MAIL_HTML });

/** First Authentication-Results header as mailparser exposes it (string or list). */
function topAuthenticationResults(headers: Map<string, unknown> | undefined): string | null {
  const v = headers?.get('authentication-results');
  if (!v) return null;
  const first = Array.isArray(v) ? v[0] : v;
  return typeof first === 'string' ? first : null;
}

export function openMailbox(cfg: { host: string; port: number; user: string; pass: string }): ImapFlow {
  const client = new ImapFlow({
    host: cfg.host, port: cfg.port, secure: true,
    auth: { user: cfg.user, pass: cfg.pass }, logger: false,
    connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 45_000,
  });
  // Without a listener, one shop's mailbox dropping the connection exits the
  // process for every shop. The pending call still rejects and is handled there.
  client.on('error', (err) => logger.warn({ err }, 'mailbox connection failed'));
  return client;
}

// One IMAP sweep: fetch UNSEEN mail, parse payment alerts into the ledger, mark seen.
export async function pollPaymentEmails(): Promise<void> {
  const cfg = await emailConfig();
  if (!cfg.enabled || !cfg.host || !cfg.user || !cfg.pass) return;
  await assertPublicHost(cfg.host); // the host is tenant-typed: no internal network

  const client = openMailbox(cfg);
  await client.connect();
  let ingested = 0;
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      for await (const msg of client.fetch({ seen: false }, { source: true, envelope: true })) {
        try {
          const parsed = await parseMail(msg.source as Buffer);
          const from = parsed.from?.value?.[0]?.address ?? '';
          if (!isAllowedSender(from)) continue;
          if (senderAuthVerdict(topAuthenticationResults(parsed.headers as Map<string, unknown>), from) === 'fail') {
            logger.warn({ fromDomain: from.split('@')[1] ?? '' }, 'payment email failed sender authentication — ignored');
            continue;
          }
          const info = parseNotificationEmail({
            from,
            subject: parsed.subject ?? '',
            text: parsed.text ?? parsed.html?.toString() ?? '',
          });
          if (info) {
            const externalId = parsed.messageId ?? `${from}:${msg.uid}`;
            const receivedAt = parsed.date ? Math.floor(parsed.date.getTime() / 1000) : undefined;
            const row = await insertNotification({
              source: 'email',
              provider: info.provider,
              amount: info.amount,
              currency: info.currency,
              operationNumber: info.operationNumber,
              senderName: info.senderName,
              rawText: (parsed.text ?? '').slice(0, 2000),
              receivedAt,
              externalId,
            });
            if (row) ingested++;
          }
        } finally {
          await client.messageFlagsAdd(msg.uid, ['\\Seen'], { uid: true }).catch(() => {});
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }

  if (ingested > 0) {
    logger.info({ ingested }, 'payment emails ingested');
    await rekickPendingReceipts();
  }
}

export interface ImapTestResult {
  ok: boolean;
  /** Spanish, shown verbatim in Ajustes — this is a setup screen, not a log. */
  message: string;
  mailbox?: string;
  unseen?: number;
  /** What the most recent matching alert parsed to, when there is one. */
  lastMatch?: { from: string; subject: string; amount: number | null; provider: string; operationNumber: string | null };
}

/**
 * Connect to the configured mailbox and report what is actually there.
 *
 * "Connected fine but no Yape emails matched" and "wrong password" look
 * identical from outside — both are simply no notifications — so this
 * distinguishes them before the owner starts blaming the product during a sale.
 * Read-only: it never marks anything seen, so a real sweep still picks it up.
 */
export async function testImapConnection(): Promise<ImapTestResult> {
  const cfg = await emailConfig();
  if (!cfg.enabled) return { ok: false, message: 'La fuente de verdad no está en "Correo (IMAP)".' };
  if (!cfg.host || !cfg.user || !cfg.pass) return { ok: false, message: 'Faltan datos: servidor, usuario o contraseña.' };
  // The host is tenant-typed, and the error text below is shown to them: an
  // internal address would turn this button into a port scanner.
  try { await assertPublicHost(cfg.host); } catch (err) {
    if (err instanceof EgressBlockedError) return { ok: false, message: err.message };
    throw err;
  }
  if (![993, 143, 465, 587, 995].includes(cfg.port) && process.env.NODE_ENV === 'production') {
    return { ok: false, message: 'Usa el puerto IMAP de tu proveedor (normalmente 993).' };
  }

  const client = openMailbox(cfg);

  try {
    await client.connect();
  } catch (err: any) {
    return { ok: false, message: `No se pudo conectar: ${err?.responseText ?? err?.message ?? 'error desconocido'}` };
  }

  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const status = await client.status('INBOX', { messages: true, unseen: true });
      let lastMatch: ImapTestResult['lastMatch'];
      let scanned = 0;

      // Walk the newest messages only; a full mailbox scan on a setup button
      // would hang on a busy inbox for no extra information.
      for await (const msg of client.fetch({ seen: false }, { source: true, envelope: true })) {
        if (++scanned > 25) break;
        const parsed = await parseMail(msg.source as Buffer);
        const from = parsed.from?.value?.[0]?.address ?? '';
        if (!isAllowedSender(from)) continue;
        if (senderAuthVerdict(topAuthenticationResults(parsed.headers as Map<string, unknown>), from) === 'fail') continue;
        const info = parseNotificationEmail({ from, subject: parsed.subject ?? '', text: parsed.text ?? '' });
        if (!info) continue;
        lastMatch = {
          from, subject: parsed.subject ?? '',
          amount: info.amount, provider: info.provider, operationNumber: info.operationNumber,
        };
        break;
      }

      return {
        ok: true,
        mailbox: 'INBOX',
        unseen: status.unseen ?? 0,
        lastMatch,
        message: lastMatch
          ? `Conectado. Se leyó una alerta de ${lastMatch.provider} por S/ ${lastMatch.amount ?? '?'}.`
          : 'Conectado, pero no hay ninguna alerta de pago sin leer. Haz un Yape de prueba y vuelve a probar.',
      };
    } finally {
      lock.release();
    }
  } catch (err: any) {
    return { ok: false, message: `Conectado, pero falló la lectura: ${err?.message ?? 'error desconocido'}` };
  } finally {
    await client.logout().catch(() => {});
  }
}

const SWEEP_INTERVAL_MS = 60_000;

/**
 * Every business that has turned on email ingestion.
 *
 * Read straight from `settings` rather than from a list of businesses, because
 * a tenant flips this in the dashboard at any time and the sweep has to notice
 * without a restart.
 */
export async function businessesWithEmailIngest(): Promise<number[]> {
  const rows = await many<{ business_id: number }>(
    `SELECT business_id FROM settings WHERE key = 'payments_ground_truth_source' AND value = 'email'`,
  );
  return rows.map((r) => r.business_id);
}

/**
 * One sweep across every tenant that has email ingestion on.
 *
 * This used to be a self-rescheduling job kicked off once at boot, outside any
 * business context — so it read business 1's settings and polled business 1's
 * inbox, forever. Every other tenant could fill in their IMAP details in the
 * dashboard and nothing would ever poll them, and business 1 itself had to
 * restart the engine for a newly-enabled inbox to be picked up.
 *
 * Now it mirrors the collections scheduler: a global sweep that enters each
 * business's context before touching its data. One tenant's failing mailbox is
 * logged and skipped, never allowed to stop the others.
 */
export async function sweepPaymentEmails(): Promise<void> {
  await eachLimit(await businessesWithEmailIngest(), 8, async (businessId) => {
    try {
      await runWithBusiness(businessId, () => pollPaymentEmails());
    } catch (err) {
      logger.warn({ err, businessId }, 'payment email poll failed for business');
    }
  });
}

export function startEmailPolling(): void {
  every(SWEEP_INTERVAL_MS, 'payment email sweep', () => sweepPaymentEmails());
}
