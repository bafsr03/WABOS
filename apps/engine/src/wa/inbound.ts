import type { proto, WAMessage } from '@whiskeysockets/baileys';
import { logger } from '../logger.js';
import { getSetting } from '../db/index.js';
import { currentBusinessId, runWithBusiness } from '../context.js';
import {
  getConversation,
  getOrCreateConversation,
  insertMessage,
  pauseAiForOwner,
  upsertContactByJid,
  wasSentByAiRecently,
} from '../modules/store.js';
import { runAiEmployee } from '../ai/employee.js';
import { handleInboundImage, handleInboundAudio, handleInboundIntake, type IntakeOutcome } from './media.js';
import { getIntakeSettings, isAllowedSender, isIntakeConfigured } from '../modules/cuadra-intake.js';
import { ingestForwardedNotification, type BridgeResult } from '../modules/notification-bridge.js';
import { claimOrder } from '../modules/carta-orders.js';
import { sendText } from './outbound.js';

const AI_DEBOUNCE_MS = 4000;
const pendingAi = new Map<number, NodeJS.Timeout>();
let replying = 0;
/** True when no customer is waiting for an AI reply. */
export const repliesIdle = () => pendingAi.size === 0 && replying === 0;

export function extractText(message: proto.IMessage | null | undefined): { text: string; type: string } | null {
  if (!message) return null;
  if (message.conversation) return { text: message.conversation, type: 'text' };
  if (message.extendedTextMessage?.text) return { text: message.extendedTextMessage.text, type: 'text' };
  if (message.imageMessage) return { text: message.imageMessage.caption ?? '[imagen]', type: 'image' };
  if (message.videoMessage) return { text: message.videoMessage.caption ?? '[video]', type: 'video' };
  if (message.audioMessage) return { text: '[nota de voz]', type: 'audio' };
  if (message.documentMessage) return { text: `[documento] ${message.documentMessage.fileName ?? ''}`.trim(), type: 'document' };
  if (message.documentWithCaptionMessage) return extractText(message.documentWithCaptionMessage.message);
  if (message.stickerMessage) return { text: '[sticker]', type: 'sticker' };
  if (message.locationMessage) return { text: '[ubicación]', type: 'location' };
  if (message.contactMessage) return { text: '[contacto]', type: 'contact' };
  if (message.ephemeralMessage) return extractText(message.ephemeralMessage.message);
  if (message.viewOnceMessage) return extractText(message.viewOnceMessage.message);
  return null;
}

export function isIgnorableJid(jid: string): boolean {
  return (
    jid.endsWith('@g.us') ||          // groups
    jid.endsWith('@broadcast') ||     // status / broadcast lists
    jid.endsWith('@newsletter') ||    // channels
    jid === 'status@broadcast'
  );
}

// The caller (the per-business socket in connection.ts) already runs this inside
// runWithBusiness(businessId), so every query/emit here scopes to that tenant.
export async function handleInbound(upsert: { messages: WAMessage[]; type: string }): Promise<void> {
  if (upsert.type !== 'notify' && upsert.type !== 'append') return;
  for (const msg of upsert.messages) {
    const jid = msg.key.remoteJid;
    if (!jid || isIgnorableJid(jid)) continue;

    const extracted = extractText(msg.message);
    if (!extracted) continue;

    const fromMe = Boolean(msg.key.fromMe);
    const contact = await upsertContactByJid(jid, fromMe ? undefined : msg.pushName ?? undefined);
    const conversation = await getOrCreateConversation(contact.id);

    const stored = await insertMessage({
      waMessageId: msg.key.id,
      conversationId: conversation.id,
      direction: fromMe ? 'out' : 'in',
      type: extracted.type,
      text: extracted.text,
      timestamp: Number(msg.messageTimestamp) || undefined,
    });
    if (!stored) continue; // duplicate

    // A fromMe message that survived insertMessage's wa_message_id de-dupe was
    // typed by a person on the owner's phone (or another linked device) — every
    // message WABOS sends is stored with the id Baileys returned, so our own
    // echoes never reach this line. When the owner steps in, the AI steps out:
    // otherwise it answers over them on the customer's next message.
    if (fromMe) {
      if (!(await wasSentByAiRecently(conversation.id, extracted.text))) {
        // Cancel a reply already counting down, or the debounce would fire a
        // last AI message on top of the owner mid-sentence.
        const pending = pendingAi.get(conversation.id);
        if (pending) { clearTimeout(pending); pendingAi.delete(conversation.id); }
        if (await pauseAiForOwner(conversation.id)) {
          logger.info({ conversationId: conversation.id }, 'owner replied from their phone — AI paused');
        }
      }
      continue;
    }

    // The owner forwarding their own Yape/Plin alert to the business number is
    // not a customer to answer — it is ground truth for the ledger. Checked
    // before anything else so the AI never tries to sell to the owner.
    const bridged = await ingestForwardedNotification({
      jid, text: extracted.text, waMessageId: msg.key.id, timestamp: Number(msg.messageTimestamp) || undefined,
    }).catch((err): BridgeResult => { logger.error({ err }, 'notification bridge failed'); return { handled: false }; });
    if (bridged.handled) {
      await sendText({
        conversationId: conversation.id,
        text: bridged.ingested ? 'Notificación registrada ✅' : 'Esa notificación ya estaba registrada.',
        humanized: false,
      });
      continue;
    }

    // An order from the carta digital becomes a charge and gets a fixed reply:
    // no AI cost, and the amount is never up to a model. If anything fails the
    // message is answered like any other, since it spells out the whole order.
    if (extracted.type === 'text') {
      const order = await claimOrder(extracted.text, contact.id, conversation.id)
        .catch((err) => { logger.error({ err, messageId: stored.id }, 'carta order failed'); return null; });
      if (order) {
        // A reply already counting down for an earlier "hola" would answer over this one.
        const pending = pendingAi.get(conversation.id);
        if (pending) { clearTimeout(pending); pendingAi.delete(conversation.id); }
        // Not awaited: the send queue waits seconds, and more messages may follow.
        void sendText({ conversationId: conversation.id, text: order.reply, fromAi: true });
        continue;
      }
    }

    // Cuadra intake: invoice files from allow-listed senders are forwarded to
    // the accounts-payable tenant. They never reach the receipt verifier or the
    // AI, and the only reply is a plain acknowledgement.
    if (extracted.type === 'image' || extracted.type === 'document') {
      const intake = await getIntakeSettings();
      if (isIntakeConfigured(intake) && isAllowedSender(intake.allowedSenders, contact.phone || jid)) {
        const outcome: IntakeOutcome | 'failed' = await handleInboundIntake(msg, stored, contact)
          .catch((err) => { logger.error({ err, messageId: stored.id }, 'cuadra intake failed'); return 'failed' as const; });
        const reply = INTAKE_REPLIES[outcome];
        if (outcome === 'queued') scheduleIntakeAck(conversation.id, intake.ackText);
        else if (reply) await sendText({ conversationId: conversation.id, text: reply, humanized: false });
        continue;
      }
    }

    if (extracted.type === 'image') {
      const claimed = await handleInboundImage(msg, stored, contact, conversation)
        .catch((err) => { logger.error({ err, messageId: stored.id }, 'inbound image handling failed'); return false; });
      if (claimed) continue; // the receipt worker owns the reply — skip the AI debounce
    } else if (extracted.type === 'audio') {
      // Store the voice note (best-effort); it never blocks or claims the reply.
      await handleInboundAudio(msg, stored, contact)
        .catch((err) => logger.error({ err, messageId: stored.id }, 'inbound audio handling failed'));
    }

    await scheduleAiReply(conversation.id);
  }
}

const INTAKE_REPLIES: Record<IntakeOutcome | 'failed', string | null> = {
  queued: null, // acknowledged once per burst, see scheduleIntakeAck
  not_a_file: null,
  unsupported: 'Solo podemos recibir facturas en PDF, XML o foto (JPG o PNG).',
  too_large: 'El archivo es muy grande (máximo 15 MB). ¿Puedes enviarlo en PDF más liviano?',
  failed: 'No pudimos recibir el archivo. Por favor, vuelve a enviarlo.',
};

// A supplier usually sends a PDF and its XML together (or several invoices at
// once): answer the burst with one acknowledgement, not one per file.
const INTAKE_ACK_DEBOUNCE_MS = 15_000;
const pendingIntakeAck = new Map<number, NodeJS.Timeout>();

function scheduleIntakeAck(conversationId: number, text: string): void {
  const existing = pendingIntakeAck.get(conversationId);
  if (existing) clearTimeout(existing);
  const businessId = currentBusinessId();
  pendingIntakeAck.set(conversationId, setTimeout(() => {
    pendingIntakeAck.delete(conversationId);
    void runWithBusiness(businessId, () => sendText({ conversationId, text, humanized: false }))
      .catch((err) => logger.error({ err, conversationId }, 'cuadra intake ack failed'));
  }, INTAKE_ACK_DEBOUNCE_MS));
}

// Debounce so someone typing 3 quick messages gets one coherent reply, not three.
// Exported so the receipt worker can hand non-receipt images back to the AI.
export async function scheduleAiReply(conversationId: number): Promise<void> {
  if (await getSetting('ai_enabled', '1') !== '1') return;
  const conversation = await getConversation(conversationId);
  if (!conversation || conversation.mode !== 'ai') return;

  const existing = pendingAi.get(conversationId);
  if (existing) clearTimeout(existing);

  // The debounce timer fires outside the current async context, so capture the
  // business now and re-enter it when the deferred reply runs.
  const businessId = currentBusinessId();
  pendingAi.set(conversationId, setTimeout(() => runWithBusiness(businessId, async () => {
    replying++;
    pendingAi.delete(conversationId);
    try {
      // Re-check right before running: the owner may have taken over meanwhile
      const fresh = await getConversation(conversationId);
      if (!fresh || fresh.mode !== 'ai' || (await getSetting('ai_enabled', '1')) !== '1') return;
      await runAiEmployee(conversationId);
    } catch (err) {
      logger.error({ err, conversationId }, 'AI employee failed');
    } finally {
      replying--;
    }
  }), AI_DEBOUNCE_MS));
}
