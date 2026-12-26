import { one, many, none, getAllSettings } from '../db/index.js';
import { currentBusinessId } from '../context.js';
import { bus } from '../events.js';
import { recordEvent } from './analytics.js';
import { createSaleFromCharge } from './sales.js';

// What a charge is for, when the AI raised it from the catalog. NULL on charges
// created from the dashboard or the API, which know an amount and not much else.
export interface ChargeItem {
  /** null = a line that isn't a product (the delivery of a carta order); `name` says what. */
  productId: number | null;
  name?: string;
  /** Options and note of a carta order, for whoever prepares it. */
  detail?: string;
  qty: number;
  unitPrice?: number;
}

export interface Charge {
  id: number;
  contact_id: number;
  amount: number;
  currency: string;
  concept: string;
  status: 'pending' | 'paid' | 'review' | 'rejected' | 'expired' | 'cancelled';
  created_by: string;
  due_at: number | null;
  paid_at: number | null;
  receipt_id: number | null;
  last_reminded_at: number | null;
  reminder_count: number;
  items: ChargeItem[] | null;
  delivery_address: string | null;
  delivery_reference: string | null;
  /** When the AI asked for the address, so it never asks twice. */
  delivery_asked_at: number | null;
  /** Set on orders from the carta digital (modules/carta-orders.ts). */
  order_code: string | null;
  delivery_mode: 'delivery' | 'pickup' | null;
  needs_confirm: 'delivery' | 'edited' | null;
  created_at: number;
}

export interface Receipt {
  id: number;
  media_id: number;
  message_id: number;
  contact_id: number;
  conversation_id: number;
  charge_id: number | null;
  is_receipt: number | null;
  provider: string | null;
  amount: number | null;
  currency: string | null;
  date: string | null;
  operation_number: string | null;
  sender_name: string | null;
  recipient_name: string | null;
  recipient_phone_suffix: string | null;
  confidence: number | null;
  outcome: 'pending' | 'auto_verified' | 'review' | 'rejected' | 'not_receipt' | 'manual_verified' | 'manual_rejected';
  reasons: string;
  raw_extraction: string | null;
  notification_id: number | null;
  verification_method: string | null;
  created_at: number;
}

export interface MediaRow {
  id: number;
  message_id: number;
  mime: string;
  path: string;
  size_bytes: number;
  sha256: string;
  created_at: number;
}

export interface PaymentSettings {
  yapeName: string;
  yapePhone: string;
  plinName: string;
  plinPhone: string;
  autoConfirm: boolean;
  amountTolerance: number;
  dateWindowHours: number;
  confidenceThreshold: number;
  downloadPolicy: 'pending_charge' | 'always';
  confirmationTemplate: string;
  requireBankMatch: boolean;
  groundTruthSource: 'email' | 'webhook' | 'off';
  matchWindowMinutes: number;
  recheckIntervalSeconds: number;
  recheckMaxTries: number;
  webhookSecret: string;
  handoffOnReview: boolean;
  remindersEnabled: boolean;
  reminderOffsetsHours: string; // raw "24,72"; parsed by reminders.ts
  overdueAfterHours: number;
  reminderTemplate: string;
  deliveryEnabled: boolean;
  deliveryPromptTemplate: string;
}

export async function getPaymentSettings(): Promise<PaymentSettings> {
  const s = await getAllSettings();
  const g = (k: string, fb = '') => s[k] ?? fb;
  return {
    yapeName: g('payments_yape_name'),
    yapePhone: g('payments_yape_phone'),
    plinName: g('payments_plin_name'),
    plinPhone: g('payments_plin_phone'),
    autoConfirm: g('payments_auto_confirm', '0') === '1',
    amountTolerance: Number(g('payments_amount_tolerance', '0.10')) || 0.1,
    dateWindowHours: Number(g('payments_date_window_hours', '48')) || 48,
    confidenceThreshold: Number(g('payments_confidence_threshold', '0.85')) || 0.85,
    downloadPolicy: g('payments_download_policy', 'pending_charge') === 'always' ? 'always' : 'pending_charge',
    confirmationTemplate: g('payments_confirmation_template', '¡Pago de {{currency}} {{amount}} confirmado! ✅ Gracias por tu compra.'),
    requireBankMatch: g('payments_require_bank_match', '1') === '1',
    groundTruthSource: (() => {
      const v = g('payments_ground_truth_source', 'off');
      return v === 'email' || v === 'webhook' ? v : 'off';
    })(),
    matchWindowMinutes: Number(g('payments_match_window_minutes', '180')) || 180,
    // How long a customer's screenshot waits for the merchant's own alert before
    // giving up to human review. The old default (45s x 4 = 3 min) was tuned for
    // the webhook bridge, which is near-instant; over the email bridge the IMAP
    // sweep alone runs on a 60s cycle and the provider adds its own delay, so
    // legitimate payments were timing out into review. 60s x 6 = 6 min covers
    // both without making anyone wait noticeably longer in the fast case — the
    // first arriving notification resolves the receipt immediately either way.
    recheckIntervalSeconds: Number(g('payments_recheck_interval_seconds', '60')) || 60,
    recheckMaxTries: Number(g('payments_recheck_max_tries', '6')) || 6,
    webhookSecret: g('payments_webhook_secret', ''),
    handoffOnReview: g('payments_handoff_on_review', '1') === '1',
    remindersEnabled: g('payments_reminders_enabled', '0') === '1',
    reminderOffsetsHours: g('payments_reminder_offsets_hours', '24,72'),
    overdueAfterHours: Number(g('payments_overdue_after_hours', '168')) || 168,
    reminderTemplate: g('payments_reminder_template', 'Hola 👋 Te recordamos que tienes un pago pendiente de {{currency}} {{amount}} ({{concept}}). Cuando lo realices, envíanos tu comprobante por aquí. ¡Gracias!'),
    // Off by default: most businesses don't deliver, and an assistant asking a
    // walk-in customer for their address is worse than not asking at all.
    deliveryEnabled: g('delivery_enabled', '0') === '1',
    deliveryPromptTemplate: g('payments_delivery_prompt_template',
      '¿A qué dirección te lo enviamos? Mándanos la dirección y una referencia para ubicarla 📍'),
  };
}

/** "Yape: Don Broaster (987 654 321)", one entry per configured wallet. Empty = none configured. */
export function paymentDetails(s: Pick<PaymentSettings, 'yapeName' | 'yapePhone' | 'plinName' | 'plinPhone'>, separator: string): string {
  const entry = (label: string, name: string, phone: string) =>
    (name || phone ? `${label}: ${name ? `${name}${phone ? ` (${phone})` : ''}` : phone}` : null);
  return [entry('Yape', s.yapeName, s.yapePhone), entry('Plin', s.plinName, s.plinPhone)].filter(Boolean).join(separator);
}

/** Whether a paid charge still needs an address. A pickup order never does. */
export const shouldAskDelivery = (s: Pick<PaymentSettings, 'deliveryEnabled'>, c: Pick<Charge, 'delivery_address' | 'delivery_mode'>) =>
  s.deliveryEnabled && !c.delivery_address && c.delivery_mode !== 'pickup';

// ---- charges ---------------------------------------------------------------

/**
 * Record where a paid order should go.
 *
 * Written both to the charge and to any sale already created from it, so the
 * register shows the destination without having to join back through the
 * charge. Called by the AI's save_delivery_address tool once the customer
 * answers, which is after the payment is confirmed.
 */
export async function setChargeDelivery(
  chargeId: number,
  address: string,
  reference?: string | null,
): Promise<void> {
  await none(
    'UPDATE charges SET delivery_address = $1, delivery_reference = $2 WHERE id = $3 AND business_id = $4',
    [address, reference ?? null, chargeId, currentBusinessId()],
  );
  await none(
    'UPDATE sales SET delivery_address = $1, delivery_reference = $2 WHERE charge_id = $3 AND business_id = $4',
    [address, reference ?? null, chargeId, currentBusinessId()],
  );
  await emitChargeUpdated(chargeId);
}

/** Mark that the AI has already asked, so a re-check never asks twice. */
export async function markDeliveryAsked(chargeId: number): Promise<void> {
  await none(
    'UPDATE charges SET delivery_asked_at = (extract(epoch from now())::bigint) WHERE id = $1 AND business_id = $2',
    [chargeId, currentBusinessId()],
  );
}

/**
 * The most recent paid charge for a contact that still has no address — the one
 * a delivery answer belongs to. Scoped to charges the AI actually asked about,
 * so an old paid order can never absorb a fresh address.
 */
export async function latestChargeAwaitingDelivery(contactId: number): Promise<Charge | undefined> {
  return one<Charge>(
    `SELECT * FROM charges
      WHERE business_id = $1 AND contact_id = $2 AND status = 'paid'
        AND delivery_address IS NULL AND delivery_asked_at IS NOT NULL
      ORDER BY paid_at DESC NULLS LAST, id DESC LIMIT 1`,
    [currentBusinessId(), contactId],
  );
}

async function chargeWithContact(id: number) {
  return one(`
    SELECT ch.*, ct.name AS contact_name, ct.phone AS contact_phone
    FROM charges ch JOIN contacts ct ON ct.id = ch.contact_id
    WHERE ch.id = $1 AND ch.business_id = $2
  `, [id, currentBusinessId()]) as Promise<(Charge & { contact_name: string; contact_phone: string }) | undefined>;
}

export async function emitChargeUpdated(id: number) {
  bus.emitEvent({ type: 'charge.updated', charge: await chargeWithContact(id) });
}

export async function createCharge(input: {
  contactId: number;
  amount: number;
  currency?: string;
  concept?: string;
  dueAt?: number | null;
  items?: ChargeItem[] | null;
  createdBy?: 'dashboard' | 'ai' | 'carta';
  order?: { code: string; mode: 'delivery' | 'pickup'; address: string | null; reference: string | null; needsConfirm: Charge['needs_confirm'] };
}): Promise<Charge> {
  // The tenant comes from the caller's context, and the contact must be one of
  // its own: deriving business_id from the contact let a charge be raised in
  // another tenant's books just by naming one of its contact ids.
  const charge = await one<Charge>(`
    INSERT INTO charges (business_id, contact_id, amount, currency, concept, due_at, created_by, items,
                         order_code, delivery_mode, delivery_address, delivery_reference, needs_confirm)
    SELECT business_id, id, $2, $3, $4, $5, $6, $7::jsonb, $9, $10, $11, $12, $13 FROM contacts WHERE id = $1 AND business_id = $8
    RETURNING *
  `, [
    input.contactId, input.amount, input.currency ?? 'PEN', input.concept ?? '', input.dueAt ?? null,
    input.createdBy ?? 'dashboard', input.items?.length ? JSON.stringify(input.items) : null, currentBusinessId(),
    input.order?.code ?? null, input.order?.mode ?? null, input.order?.address ?? null, input.order?.reference ?? null, input.order?.needsConfirm ?? null,
  ]);
  if (!charge) throw Object.assign(new Error('Contact not found'), { code: 'CONTACT_NOT_FOUND' });
  recordEvent('charge.created', { contactId: charge.contact_id, amount: charge.amount, meta: { createdBy: charge.created_by } });
  await emitChargeUpdated(charge.id);
  return charge;
}

// Every read and write below is scoped to the current business. The API calls
// these with ids straight from the URL, and the workers run inside the job's
// business context, so an id from another tenant simply matches nothing.
export async function getCharge(id: number): Promise<Charge | undefined> {
  return one<Charge>('SELECT * FROM charges WHERE id = $1 AND business_id = $2', [id, currentBusinessId()]);
}

export async function listCharges(status?: string) {
  const where = status ? 'AND ch.status = $2' : '';
  return many(`
    SELECT ch.*, ct.name AS contact_name, ct.phone AS contact_phone,
           r.verification_method AS method
    FROM charges ch
    JOIN contacts ct ON ct.id = ch.contact_id
    LEFT JOIN receipts r ON r.id = ch.receipt_id
    WHERE ch.business_id = $1 ${where}
    ORDER BY ch.created_at DESC
  `, status ? [currentBusinessId(), status] : [currentBusinessId()]);
}

export async function listPendingCharges(contactId: number): Promise<Charge[]> {
  return many<Charge>(`
    SELECT * FROM charges WHERE contact_id = $1 AND business_id = $2 AND status IN ('pending','review') ORDER BY created_at DESC
  `, [contactId, currentBusinessId()]);
}

export async function setChargeStatus(id: number, status: Charge['status']) {
  await none('UPDATE charges SET status = $1 WHERE id = $2 AND business_id = $3', [status, id, currentBusinessId()]);
  await emitChargeUpdated(id);
}

// Businesses that have at least one pending charge with a due date — the set the
// reminder scheduler needs to sweep. Global (no business scope) on purpose.
export async function businessesWithDueCharges(): Promise<number[]> {
  const rows = await many<{ business_id: number }>(
    `SELECT DISTINCT business_id FROM charges WHERE status = 'pending' AND due_at IS NOT NULL`,
  );
  return rows.map((r) => r.business_id);
}

// Pending, dated charges for the current business — candidates for a reminder or
// expiry. Scoped by business_id via the caller's context.
export async function listDueCharges(businessId: number): Promise<Charge[]> {
  return many<Charge>(
    `SELECT * FROM charges WHERE business_id = $1 AND status = 'pending' AND due_at IS NOT NULL ORDER BY due_at`,
    [businessId],
  );
}

/** Books the next reminder; false if it was already booked or the charge is no longer pending. */
export async function claimReminder(charge: Charge): Promise<boolean> {
  const row = await one<{ id: number }>(
    `UPDATE charges SET reminder_count = reminder_count + 1, last_reminded_at = (extract(epoch from now())::bigint)
      WHERE id = $1 AND business_id = $2 AND status = 'pending' AND reminder_count = $3 RETURNING id`,
    [charge.id, currentBusinessId(), charge.reminder_count],
  );
  if (row) await emitChargeUpdated(charge.id);
  return Boolean(row);
}

/** The message didn't go out: put the charge back so the next sweep tries again. */
export async function unclaimReminder(charge: Charge): Promise<void> {
  await none(
    `UPDATE charges SET reminder_count = $3, last_reminded_at = $4 WHERE id = $1 AND business_id = $2 AND reminder_count = $3 + 1`,
    [charge.id, currentBusinessId(), charge.reminder_count, charge.last_reminded_at],
  );
  await emitChargeUpdated(charge.id);
}

export async function markChargePaid(chargeId: number, receiptId: number) {
  await none(`UPDATE charges SET status = 'paid', paid_at = (extract(epoch from now())::bigint), receipt_id = $1 WHERE id = $2 AND business_id = $3`,
    [receiptId, chargeId, currentBusinessId()]);
  const charge = await getCharge(chargeId);
  if (charge) recordEvent('charge.paid', { contactId: charge.contact_id, amount: charge.amount, meta: { method: 'manual' } });
  // Unify revenue: a paid charge becomes a sale in the register (idempotent).
  const receipt = await getReceipt(receiptId);
  await createSaleFromCharge(chargeId, receipt?.provider ?? 'yape');
  await emitChargeUpdated(chargeId);
}

// ---- receipts ----------------------------------------------------------------

export async function createReceipt(input: {
  mediaId: number;
  messageId: number;
  contactId: number;
  conversationId: number;
}): Promise<Receipt> {
  const receipt = await one<Receipt>(`
    INSERT INTO receipts (business_id, media_id, message_id, contact_id, conversation_id)
    SELECT business_id, $1, $2, id, $4 FROM contacts WHERE id = $3 AND business_id = $5
    RETURNING *
  `, [input.mediaId, input.messageId, input.contactId, input.conversationId, currentBusinessId()]);
  if (!receipt) throw Object.assign(new Error('Contact not found'), { code: 'CONTACT_NOT_FOUND' });
  return receipt;
}

export async function getReceipt(id: number): Promise<Receipt | undefined> {
  return one<Receipt>('SELECT * FROM receipts WHERE id = $1 AND business_id = $2', [id, currentBusinessId()]);
}

export async function getReceiptDetailed(id: number) {
  return one(`
    SELECT r.*, ct.name AS contact_name, ct.phone AS contact_phone,
           ch.amount AS charge_amount, ch.currency AS charge_currency, ch.concept AS charge_concept
    FROM receipts r
    JOIN contacts ct ON ct.id = r.contact_id
    LEFT JOIN charges ch ON ch.id = r.charge_id
    WHERE r.id = $1 AND r.business_id = $2
  `, [id, currentBusinessId()]);
}

export async function listReceipts(outcome?: string) {
  const where = outcome ? 'AND r.outcome = $2' : '';
  return many(`
    SELECT r.*, ct.name AS contact_name, ct.phone AS contact_phone,
           ch.amount AS charge_amount, ch.currency AS charge_currency, ch.concept AS charge_concept
    FROM receipts r
    JOIN contacts ct ON ct.id = r.contact_id
    LEFT JOIN charges ch ON ch.id = r.charge_id
    WHERE r.business_id = $1 ${where}
    ORDER BY r.created_at DESC
  `, outcome ? [currentBusinessId(), outcome] : [currentBusinessId()]);
}

export async function saveReceiptExtraction(id: number, ex: {
  is_receipt: boolean;
  provider: string | null;
  amount: number | null;
  currency: string | null;
  date: string | null;
  operation_number: string | null;
  sender_name: string | null;
  recipient_name: string | null;
  recipient_phone_suffix: string | null;
  confidence: number;
}) {
  await none(`
    UPDATE receipts SET
      is_receipt = $1, provider = $2, amount = $3, currency = $4, date = $5,
      operation_number = $6, sender_name = $7, recipient_name = $8, recipient_phone_suffix = $9,
      confidence = $10, raw_extraction = $11
    WHERE id = $12 AND business_id = $13
  `, [
    ex.is_receipt ? 1 : 0, ex.provider, ex.amount, ex.currency, ex.date,
    ex.operation_number, ex.sender_name, ex.recipient_name, ex.recipient_phone_suffix,
    ex.confidence, JSON.stringify(ex), id, currentBusinessId(),
  ]);
}

export async function setReceiptOutcome(
  id: number,
  outcome: Receipt['outcome'],
  reasons: string[] = [],
  chargeId?: number | null,
  method?: string,
) {
  if (chargeId !== undefined) {
    await none('UPDATE receipts SET outcome = $1, reasons = $2, charge_id = $3, verification_method = COALESCE($4, verification_method) WHERE id = $5 AND business_id = $6',
      [outcome, JSON.stringify(reasons), chargeId, method ?? null, id, currentBusinessId()]);
  } else {
    await none('UPDATE receipts SET outcome = $1, reasons = $2, verification_method = COALESCE($3, verification_method) WHERE id = $4 AND business_id = $5',
      [outcome, JSON.stringify(reasons), method ?? null, id, currentBusinessId()]);
  }
}

export async function setReceiptNotification(id: number, notificationId: number) {
  await none('UPDATE receipts SET notification_id = $1 WHERE id = $2 AND business_id = $3', [notificationId, id, currentBusinessId()]);
}

// Scoped to the current business: another shop verifying the same operation
// number is none of our business, and must not read as a reused receipt here.
export async function isOperationNumberUsed(provider: string, operationNumber: string, excludeReceiptId?: number): Promise<boolean> {
  const row = await one(`
    SELECT id FROM receipts
    WHERE business_id = $1 AND provider = $2 AND operation_number = $3
      AND outcome IN ('auto_verified','manual_verified')
      AND id <> $4
    LIMIT 1
  `, [currentBusinessId(), provider, operationNumber, excludeReceiptId ?? -1]);
  return row !== undefined;
}

// media has no business_id of its own: scope through the message's conversation.
export async function getMedia(id: number): Promise<MediaRow | undefined> {
  return one<MediaRow>(
    `SELECT m.* FROM media m
       JOIN messages msg ON msg.id = m.message_id
       JOIN conversations c ON c.id = msg.conversation_id
      WHERE m.id = $1 AND c.business_id = $2`,
    [id, currentBusinessId()],
  );
}
