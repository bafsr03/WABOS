import fs from 'node:fs';
import { logger } from '../logger.js';
import { bus } from '../events.js';
import { many, tx } from '../db/index.js';
import { currentBusinessId } from '../context.js';
import { sendReply } from '../wa/outbound.js';
import { scheduleAiReply } from '../wa/inbound.js';
import { setConversationMode } from '../modules/store.js';
import { mediaAbsolutePath } from '../wa/media.js';
import { extractReceipt, isExtractorAvailable } from '../ai/receipt-extractor.js';
import { decideOutcome, matchCharge } from '../modules/verification.js';
import { enqueueJob, pokePoller } from '../jobs/queue.js';
import {
  getCharge, getReceipt, getReceiptDetailed, getMedia, getPaymentSettings, markDeliveryAsked, shouldAskDelivery,
  listPendingCharges, markChargePaid, setChargeStatus, setReceiptOutcome, setReceiptNotification,
  saveReceiptExtraction, isOperationNumberUsed, emitChargeUpdated,
  type Charge, type Receipt, type PaymentSettings,
} from '../modules/charges.js';
import { findMatchingNotification, consumeNotification } from '../modules/payment-notifications.js';
import { createSaleFromCharge } from '../modules/sales.js';
import { recordEvent } from '../modules/analytics.js';

const ACK_MESSAGE = 'Recibimos tu comprobante, lo estamos validando ✅';

// Only the partial idx_receipts_opnum means "this operation number is already
// spent". Any other 23505 raised inside the transaction is a real bug, and must
// surface as a failed job instead of being reported to the customer as fraud.
const isOpnumViolation = (err: any) => err?.code === '23505' && err?.constraint === 'idx_receipts_opnum';

function renderTemplate(template: string, charge: Charge): string {
  return template
    .replaceAll('{{amount}}', charge.amount.toFixed(2))
    .replaceAll('{{currency}}', charge.currency === 'PEN' ? 'S/' : charge.currency)
    .replaceAll('{{concept}}', charge.concept);
}

async function sendToReview(receipt: Receipt, reasons: string[], charge: Charge | null, settings: PaymentSettings) {
  recordEvent('receipt.review', { contactId: receipt.contact_id, meta: { reasons } });
  await setReceiptOutcome(receipt.id, 'review', reasons, charge ? charge.id : undefined);
  if (charge && charge.status === 'pending') await setChargeStatus(charge.id, 'review');
  if (settings.handoffOnReview) await setConversationMode(receipt.conversation_id, 'human'); // let the owner take over
  bus.emitEvent({ type: 'receipt.review_needed', receipt: await getReceiptDetailed(receipt.id) });
}

export async function processReceiptJob(payload: { receiptId: number; tryCount?: number }): Promise<void> {
  const receipt = await getReceipt(payload.receiptId);
  if (!receipt) return;
  if (receipt.outcome !== 'pending') return; // already resolved (idempotent across retries)
  const tryCount = payload.tryCount ?? 0;
  const firstPass = tryCount === 0;

  const media = await getMedia(receipt.media_id);
  if (!media) throw new Error(`media ${receipt.media_id} not found`);

  const openCharges = (await listPendingCharges(receipt.contact_id)).filter((c) => c.status === 'pending');
  const settings = await getPaymentSettings();

  // Without an API key we degrade to manual handling: everything a human could
  // plausibly need to see lands in the review queue.
  if (!isExtractorAvailable()) {
    await sendToReview(receipt, ['extraction_unavailable'], openCharges[0] ?? null, settings);
    await sendReply({ conversationId: receipt.conversation_id, text: ACK_MESSAGE, fromAi: true });
    return;
  }

  // On the first pass, run the vision extraction and persist it. On re-checks we
  // reuse what we already extracted (no repeat AI cost) and only re-query the ledger.
  let extraction;
  if (firstPass) {
    const imgBase64 = fs.readFileSync(mediaAbsolutePath(media)).toString('base64');
    extraction = await extractReceipt(imgBase64, media.mime);
    await saveReceiptExtraction(receipt.id, extraction);
  } else {
    extraction = extractionFromReceipt(receipt);
    if (!extraction) throw new Error(`receipt ${receipt.id} missing stored extraction on re-check`);
  }

  if (!extraction.is_receipt) {
    await setReceiptOutcome(receipt.id, 'not_receipt', ['not_a_receipt']);
    scheduleAiReply(receipt.conversation_id); // let the AI employee answer the image normally
    return;
  }

  const charge = matchCharge(extraction, openCharges, settings.amountTolerance);
  const opUsed = Boolean(
    extraction.provider && extraction.operation_number &&
    await isOperationNumberUsed(extraction.provider, extraction.operation_number, receipt.id),
  );
  const match = await findMatchingNotification({
    provider: extraction.provider,
    operationNumber: extraction.operation_number,
    amount: extraction.amount,
    tolerance: settings.amountTolerance,
    windowStart: Math.floor(Date.now() / 1000) - settings.matchWindowMinutes * 60,
    senderName: extraction.sender_name,
  });
  const decision = decideOutcome({
    extraction, charge, settings, opNumberUsed: opUsed, hasBankMatch: Boolean(match), tryCount,
    matchedSenderName: match?.sender_name ?? null,
    matchKind: match ? (match.operation_number ? 'operation' : 'amount') : null,
  });
  logger.info({ receiptId: receipt.id, tryCount, outcome: decision.outcome, method: decision.method, reasons: decision.reasons }, 'receipt decision');

  if (decision.outcome === 'not_receipt') {
    await setReceiptOutcome(receipt.id, 'not_receipt', decision.reasons);
    scheduleAiReply(receipt.conversation_id);
    return;
  }

  // The total isn't final yet (delivery cost, edited order), so a payment that
  // matches it may still be short: a person decides.
  if (charge?.needs_confirm) {
    await sendToReview(receipt, ['order_unconfirmed', ...decision.reasons], charge, settings);
    if (firstPass) await sendReply({ conversationId: receipt.conversation_id, text: ACK_MESSAGE, fromAi: true });
    return;
  }

  if (decision.outcome === 'recheck') {
    // The screenshot looks good but the merchant's alert hasn't arrived yet.
    // Ack once, then poll the ledger again shortly (reuses jobs.run_at).
    if (firstPass) await sendReply({ conversationId: receipt.conversation_id, text: ACK_MESSAGE, fromAi: true });
    await enqueueJob(
      'receipt.process',
      { receiptId: receipt.id, tryCount: tryCount + 1 },
      Math.floor(Date.now() / 1000) + settings.recheckIntervalSeconds,
    );
    return;
  }

  if (decision.outcome === 'auto_verified' && charge) {
    const paid = await confirmPaymentAtomically(receipt, charge, match ? match.id : null, decision.method ?? 'screenshot_only');
    if (!paid.ok) {
      // Operation number / notification claimed concurrently → fall back to review.
      await sendToReview(receipt, [paid.reason], charge, settings);
      if (firstPass) await sendReply({ conversationId: receipt.conversation_id, text: ACK_MESSAGE, fromAi: true });
      return;
    }
    // Ask for the delivery address here rather than in a follow-up message: one
    // notification, and the customer answers the question they just read. The
    // conversation stays in 'ai' mode, so their reply runs the AI normally and
    // it calls save_delivery_address — no extra state machine.
    const askDelivery = shouldAskDelivery(settings, charge);
    if (askDelivery) await markDeliveryAsked(charge.id);

    await sendReply({
      conversationId: receipt.conversation_id,
      text: renderTemplate(settings.confirmationTemplate, charge)
        + (askDelivery ? `\n\n${settings.deliveryPromptTemplate}` : ''),
      fromAi: true,
    });
    return;
  }

  await sendToReview(receipt, decision.reasons, charge, settings);
  if (firstPass) await sendReply({ conversationId: receipt.conversation_id, text: ACK_MESSAGE, fromAi: true });
}

// Rebuild the extraction shape from the stored receipt row for re-check passes.
function extractionFromReceipt(r: Receipt) {
  if (r.is_receipt === null) return null;
  return {
    is_receipt: r.is_receipt === 1,
    provider: r.provider as any,
    amount: r.amount,
    currency: r.currency,
    date: r.date,
    operation_number: r.operation_number,
    sender_name: r.sender_name,
    recipient_name: r.recipient_name,
    recipient_phone_suffix: r.recipient_phone_suffix,
    confidence: r.confidence ?? 0,
  };
}

// Consume the matched notification, mark the receipt verified and the charge
// paid — all or nothing (single transaction), so a notification is never
// double-spent and a reused op number aborts the whole confirmation.
async function confirmPaymentAtomically(
  receipt: Receipt,
  charge: Charge,
  notificationId: number | null,
  method: 'bank_match' | 'screenshot_only',
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    await tx(async (client) => {
      if (notificationId !== null) {
        const consumed = await client.query(
          'UPDATE payment_notifications SET consumed_by_receipt_id = $1 WHERE id = $2 AND consumed_by_receipt_id IS NULL RETURNING id',
          [receipt.id, notificationId],
        );
        if (consumed.rowCount === 0) throw new Error('NOTIFICATION_CONSUMED');
        await client.query('UPDATE receipts SET notification_id = $1 WHERE id = $2', [notificationId, receipt.id]);
      }
      // May raise 23505 on the partial opnum unique index.
      await client.query(
        `UPDATE receipts SET outcome = 'auto_verified', reasons = '[]', charge_id = $1,
           verification_method = COALESCE($2, verification_method) WHERE id = $3`,
        [charge.id, method, receipt.id],
      );
      await client.query(
        `UPDATE charges SET status = 'paid', paid_at = (extract(epoch from now())::bigint), receipt_id = $1 WHERE id = $2`,
        [receipt.id, charge.id],
      );
    });
    recordEvent('charge.paid', { contactId: charge.contact_id, amount: charge.amount, meta: { method } });
    recordEvent('receipt.verified', { contactId: charge.contact_id, amount: charge.amount, meta: { method } });
    // Unify revenue: the verified charge becomes a sale in the register (idempotent).
    await createSaleFromCharge(charge.id, receipt.provider ?? 'yape');
    await emitChargeUpdated(charge.id);
    return { ok: true };
  } catch (err: any) {
    const msg = String(err?.message ?? err);
    if (msg.includes('NOTIFICATION_CONSUMED')) return { ok: false, reason: 'notification_already_used' };
    if (isOpnumViolation(err)) return { ok: false, reason: 'operation_number_reused' };
    throw err;
  }
}

// When a real notification arrives, immediately re-check any receipts that are
// waiting on a bank match instead of waiting for the next poll tick.
export async function rekickPendingReceipts() {
  const rows = await many<{ id: number }>(
    `SELECT id FROM receipts WHERE outcome = 'pending' AND is_receipt = 1 AND business_id = $1`,
    [currentBusinessId()],
  );
  for (const r of rows) await enqueueJob('receipt.process', { receiptId: r.id, tryCount: 1 });
  if (rows.length) pokePoller();
}

// A job that exhausted its retries must still surface to a human.
export async function onReceiptJobDead(payload: { receiptId: number }) {
  const receipt = await getReceipt(payload.receiptId);
  if (!receipt || receipt.outcome !== 'pending') return;
  await setReceiptOutcome(receipt.id, 'review', ['processing_failed']);
  bus.emitEvent({ type: 'receipt.review_needed', receipt: await getReceiptDetailed(receipt.id) });
}

// Manual review actions (called from the API).
export async function approveReceipt(receiptId: number): Promise<{ ok: boolean; error?: string }> {
  const receipt = await getReceipt(receiptId);
  if (!receipt) return { ok: false, error: 'Comprobante no encontrado' };
  if (receipt.outcome === 'manual_verified' || receipt.outcome === 'auto_verified') return { ok: true };
  if (receipt.outcome !== 'review' && receipt.outcome !== 'pending') {
    return { ok: false, error: 'Este comprobante ya fue revisado' };
  }

  const attached = receipt.charge_id ? await getCharge(receipt.charge_id) : undefined;
  const charge = attached && attached.status !== 'paid'
    ? attached
    : (await listPendingCharges(receipt.contact_id))[0] ?? null;
  if (!charge) return { ok: false, error: 'Este cliente no tiene un cobro pendiente al que aplicar el comprobante. Crea el cobro primero.' };

  try {
    await setReceiptOutcome(receipt.id, 'manual_verified', [], charge.id, 'manual');
  } catch (err: any) {
    if (isOpnumViolation(err)) {
      return { ok: false, error: 'Ese N° de operación ya se usó en otro comprobante verificado' };
    }
    throw err;
  }
  await markChargePaid(charge.id, receipt.id);
  recordEvent('receipt.verified', { contactId: receipt.contact_id, amount: charge.amount, meta: { method: 'manual' } });

  // Same delivery question as the automatic path — approving by hand from the
  // review queue must not quietly skip collecting the address.
  const manualSettings = await getPaymentSettings();
  const askDelivery = shouldAskDelivery(manualSettings, charge);
  if (askDelivery) await markDeliveryAsked(charge.id);

  await sendReply({
    conversationId: receipt.conversation_id,
    text: renderTemplate(manualSettings.confirmationTemplate, charge)
      + (askDelivery ? `\n\n${manualSettings.deliveryPromptTemplate}` : ''),
    fromAi: true,
  });
  return { ok: true };
}

export async function rejectReceipt(receiptId: number, reason?: string): Promise<{ ok: boolean; error?: string }> {
  const receipt = await getReceipt(receiptId);
  if (!receipt) return { ok: false, error: 'Comprobante no encontrado' };
  if (receipt.outcome === 'manual_rejected') return { ok: true };
  if (receipt.outcome !== 'review' && receipt.outcome !== 'pending') {
    return { ok: false, error: 'Este comprobante ya fue revisado' };
  }

  await setReceiptOutcome(receipt.id, 'manual_rejected', reason ? [reason] : []);
  if (receipt.charge_id) {
    await setChargeStatus(receipt.charge_id, 'pending'); // back to awaiting a valid payment
  }
  await sendReply({
    conversationId: receipt.conversation_id,
    text: 'No pudimos validar tu comprobante. Por favor verifica el pago o comunícate con nosotros 🙏',
    fromAi: true,
  });
  return { ok: true };
}
