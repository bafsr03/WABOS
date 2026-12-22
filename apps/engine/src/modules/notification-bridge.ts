import { logger } from '../logger.js';
import { getSetting } from '../db/index.js';
import { insertNotification } from './payment-notifications.js';
import { parseNotificationText } from './notification-parse.js';
import { jidToPhone } from './store.js';

// The WhatsApp bridge: the owner forwards the Yape/Plin alert from their phone
// to their own business number, and it lands in the ground-truth ledger.
//
// Why this exists next to the webhook and the IMAP poller: those two are the
// automated paths, but one needs an Android automation app and the other needs
// the bank to send emails. This one needs nothing at all and works on an
// iPhone, so there is always a way to close the loop while the automated
// bridges are being set up — or when they break.
//
// Safety: only the configured owner's number is trusted. A customer forwarding
// a screenshot of someone else's Yape must never be able to write to the
// ledger, because the ledger is exactly what the receipt is checked against.

/** Digits-only comparison; the setting is typed by hand and formats vary. */
const digits = (v: string) => v.replace(/\D/g, '');

/**
 * True when this JID is the owner's personal number, as configured for the
 * daily digest. Empty setting → nobody is trusted, which is the safe default.
 */
export async function isOwnerPhone(jid: string): Promise<boolean> {
  const configured = digits(await getSetting('digest_owner_phone', ''));
  if (!configured) return false;
  const from = digits(jidToPhone(jid));
  if (!from) return false;
  // Compare by suffix: the setting may or may not carry the 51 country code.
  return from.endsWith(configured) || configured.endsWith(from);
}

export interface BridgeResult {
  handled: boolean;
  ingested?: boolean;
  reason?: 'not_owner' | 'not_a_payment' | 'duplicate';
}

/**
 * Try to read an inbound message as a forwarded payment alert.
 *
 * `handled: true` means the caller must stop — this was the owner talking to
 * their own number about a payment, not a customer to answer. The AI is never
 * run on these: it would try to sell to the owner.
 */
export async function ingestForwardedNotification(input: {
  jid: string;
  text: string;
  waMessageId: string | null | undefined;
  timestamp?: number;
}): Promise<BridgeResult> {
  if (!(await isOwnerPhone(input.jid))) return { handled: false, reason: 'not_owner' };

  const parsed = parseNotificationText({ text: input.text });
  // The owner messaging their own number about anything else is left alone, so
  // the business line still works as a normal chat for them.
  if (!parsed) return { handled: false, reason: 'not_a_payment' };

  const row = await insertNotification({
    source: 'whatsapp',
    provider: parsed.provider,
    amount: parsed.amount,
    currency: parsed.currency,
    operationNumber: parsed.operationNumber,
    senderName: parsed.senderName,
    rawText: input.text.slice(0, 2000),
    receivedAt: input.timestamp,
    // The WhatsApp message id makes a double-forward idempotent on the existing
    // (business_id, source, external_id) unique index.
    externalId: input.waMessageId || `wa:${input.jid}:${input.timestamp ?? Date.now()}`,
  });

  if (!row) return { handled: true, ingested: false, reason: 'duplicate' };
  logger.info({ amount: parsed.amount, provider: parsed.provider }, 'payment notification ingested from WhatsApp forward');

  // Resolve any screenshot already sitting in the recheck loop instead of making
  // the customer wait out the remaining tries.
  //
  // Imported lazily on purpose: workers/receipt-verifier imports wa/inbound for
  // scheduleAiReply, and wa/inbound calls into this module — a static import
  // here would close that loop. Deferring it to call time breaks the cycle
  // without anyone having to remember an import ordering rule.
  const { rekickPendingReceipts } = await import('../workers/receipt-verifier.js');
  await rekickPendingReceipts();

  return { handled: true, ingested: true };
}
