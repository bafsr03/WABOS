import { one, none } from '../db/index.js';
import { currentBusinessId } from '../context.js';
import { bus } from '../events.js';
import { getConversation, getOrCreateConversation, insertMessage, pauseAiForOwner } from './store.js';
import { getAgent, setConversationAgent } from './agents.js';
import { createReceipt } from './charges.js';
import { insertNotification } from './payment-notifications.js';
import { storeMedia } from '../wa/media.js';
import { enqueueJob, pokePoller } from '../jobs/queue.js';
import { rekickPendingReceipts } from '../workers/receipt-verifier.js';
import { runAiEmployee, isAiAvailable, type ReplyDeliverer } from '../ai/employee.js';
import { logger } from '../logger.js';

// Agent testing. A business can exercise an agent from the Inbox against a
// flagged, non-deliverable "test contact" that never touches real WhatsApp,
// isn't billed, and stays out of the CRM/broadcasts. The reply is delivered
// socket-free by writing the outbound message straight to the store (which also
// streams it to the dashboard over the websocket).

// Deliver an AI reply without a WhatsApp socket: persist it as an outbound
// message. insertMessage emits message.new + conversation.updated to the UI.
const testDeliver: ReplyDeliverer = async (conversationId, text) => {
  await insertMessage({ conversationId, direction: 'out', text, fromAi: true });
};

// Returned when a bench action targets a real customer thread. The API maps
// it to a 400 (vs 404 for a missing thread), so it is compared, not just shown.
export const NOT_A_TEST = 'Esta conversación no es de prueba';

// Without these the bench used to answer {ok:true} and then nothing ever came
// back — an owner testing their agent saw silence and no reason for it.
export const AI_UNAVAILABLE = 'La IA no está disponible en este momento, así que el agente no puede responder. (Falta configurar ANTHROPIC_API_KEY en el servidor.)';
export const AI_FAILED = 'El agente no pudo responder ahora: falló la conexión con la IA. Intenta de nuevo en un momento.';

// Synthetic jid so a test contact can never collide with a real WhatsApp jid and
// is obviously non-deliverable. One per agent, per business.
function testJid(agentId: number): string {
  return `test-${agentId}@wabos.test`;
}

// Create (or reset) the test conversation for an agent and return its id. Each
// start clears prior messages so a fresh test begins from an empty thread.
export async function startAgentTest(agentId: number): Promise<{ conversationId: number }> {
  const businessId = currentBusinessId();
  const agent = await getAgent(agentId);
  const jid = testJid(agentId);
  const name = `Prueba · ${agent?.name ?? 'Agente'}`;

  const existing = await one<{ id: number }>('SELECT id FROM contacts WHERE business_id = $1 AND jid = $2', [businessId, jid]);
  const contactId = existing
    ? existing.id
    : (await one<{ id: number }>(
        'INSERT INTO contacts (business_id, jid, phone, name, is_test) VALUES ($1, $2, $3, $4, 1) RETURNING id',
        [businessId, jid, jid, name],
      ))!.id;
  // Keep the label current if the agent was renamed.
  await none('UPDATE contacts SET name = $1 WHERE id = $2', [name, contactId]);

  const conversation = await getOrCreateConversation(contactId);
  // Fresh thread + AI mode, pinned to the agent under test.
  await none("UPDATE conversations SET mode = 'ai', unread_count = 0 WHERE id = $1", [conversation.id]);
  await none('DELETE FROM messages WHERE conversation_id = $1', [conversation.id]);
  await setConversationAgent(conversation.id, agentId);

  return { conversationId: conversation.id };
}

// Send a message AS the customer into a test conversation and run the agent.
// Guards that the target really is a test conversation so this path can never
// insert into or reply on a real customer thread.
export async function sendTestMessage(conversationId: number, text: string): Promise<{ ok: boolean; error?: string }> {
  const convo = await getConversation(conversationId);
  if (!convo) return { ok: false, error: 'Conversación no encontrada' };
  if ((convo as any).is_test !== 1) return { ok: false, error: NOT_A_TEST };

  // Stored first either way, so the owner sees what they typed above the error.
  await insertMessage({ conversationId, direction: 'in', text });
  if (!isAiAvailable()) return { ok: false, error: AI_UNAVAILABLE };
  try {
    await runAiEmployee(conversationId, 0, testDeliver);
  } catch (err) {
    logger.error({ err, conversationId }, 'test agent reply failed');
    return { ok: false, error: AI_FAILED };
  }
  return { ok: true };
}

/** Shared guard: every bench action must refuse to touch a real customer. */
async function requireTestConversation(conversationId: number) {
  const convo = await getConversation(conversationId);
  if (!convo) return { error: 'Conversación no encontrada' as const };
  if ((convo as { is_test?: number }).is_test !== 1) return { error: NOT_A_TEST };
  return { convo };
}

/**
 * Drop a receipt image into a test conversation and run the real verifier on it.
 *
 * This is the piece that was missing: until now the only way to exercise the
 * receipt pipeline was for a real customer to send a real screenshot of a real
 * Yape. Every branch an owner is likely to hit in front of a customer — amount
 * mismatch, reused operation number, screenshot before the alert, no alert at
 * all — is now reachable from a button.
 *
 * The job goes through the normal queue, so what runs is the production path,
 * not a rehearsal of it.
 */
export async function sendTestReceipt(
  conversationId: number,
  image: { buffer: Buffer; mime: string },
): Promise<{ ok: boolean; error?: string; receiptId?: number }> {
  const guard = await requireTestConversation(conversationId);
  if ('error' in guard) return { ok: false, error: guard.error };

  const message = await insertMessage({ conversationId, direction: 'in', type: 'image', text: '[imagen]' });
  if (!message) return { ok: false, error: 'No se pudo guardar el mensaje de prueba' };

  const mediaId = await storeMedia(image.buffer, image.mime, message.id, image.mime === 'image/png' ? 'png' : 'jpg');
  const receipt = await createReceipt({
    mediaId,
    messageId: message.id,
    contactId: guard.convo.contact_id,
    conversationId,
  });

  await enqueueJob('receipt.process', { receiptId: receipt.id });
  pokePoller();
  return { ok: true, receiptId: receipt.id };
}

/**
 * Pretend the merchant's Yape/Plin alert just arrived.
 *
 * Inserted with source 'manual' — it is a real ledger row, because the whole
 * point is to watch the real matching logic decide. Any screenshot already
 * sitting in the recheck loop is re-examined immediately.
 */
export async function injectTestNotification(input: {
  amount: number;
  provider?: 'yape' | 'plin' | 'transfer' | 'other';
  operationNumber?: string | null;
  senderName?: string | null;
}): Promise<{ ok: boolean; notificationId?: number }> {
  const row = await insertNotification({
    source: 'manual',
    provider: input.provider ?? 'yape',
    amount: input.amount,
    currency: 'PEN',
    operationNumber: input.operationNumber ?? null,
    senderName: input.senderName ?? null,
    rawText: 'Notificación simulada desde el banco de pruebas.',
    externalId: `bench:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
  });
  await rekickPendingReceipts();
  return { ok: true, notificationId: row?.id };
}

/**
 * Pretend the owner just typed in this thread from their own phone.
 *
 * Mirrors what wa/inbound.ts does with a fromMe message: store it as outbound
 * and step the AI aside. Lets an owner see the pause badge and the hand-back
 * without needing a second phone and a real customer.
 */
export async function simulateOwnerReply(
  conversationId: number,
  text: string,
): Promise<{ ok: boolean; error?: string; paused?: boolean }> {
  const guard = await requireTestConversation(conversationId);
  if ('error' in guard) return { ok: false, error: guard.error };

  await insertMessage({ conversationId, direction: 'out', text, fromAi: false });
  const paused = await pauseAiForOwner(conversationId);
  return { ok: true, paused };
}

// Delete a test conversation by removing its contact (cascades conversation +
// messages). Guarded to test conversations only.
export async function deleteTestConversation(conversationId: number): Promise<{ ok: boolean; error?: string }> {
  const convo = await getConversation(conversationId);
  if (!convo) return { ok: false, error: 'Conversación no encontrada' };
  if ((convo as any).is_test !== 1) return { ok: false, error: NOT_A_TEST };

  await none('DELETE FROM contacts WHERE id = $1 AND business_id = $2', [(convo as any).contact_id, currentBusinessId()]);
  return { ok: true };
}
