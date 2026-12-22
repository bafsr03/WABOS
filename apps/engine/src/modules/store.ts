import { one, many, none } from '../db/index.js';
import { bus } from '../events.js';
import { currentBusinessId } from '../context.js';
import { recordEvent } from './analytics.js';

export interface Contact {
  id: number; jid: string; phone: string; name: string; notes: string; created_at: number;
}
export interface Conversation {
  id: number; contact_id: number; mode: 'ai' | 'human'; unread_count: number; last_message_at: number;
  /** Set only when the AI stepped aside for the owner; NULL = a person claimed this thread. */
  ai_paused_at: number | null;
}
export interface Message {
  id: number; wa_message_id: string | null; conversation_id: number;
  direction: 'in' | 'out'; type: string; text: string; from_ai: number; status: string; timestamp: number;
}

export function jidToPhone(jid: string): string {
  return jid.split('@')[0].split(':')[0];
}

export async function upsertContactByJid(jid: string, name?: string): Promise<Contact> {
  const businessId = currentBusinessId();
  const existing = await one<Contact>('SELECT * FROM contacts WHERE business_id = $1 AND jid = $2', [businessId, jid]);
  if (existing) {
    // Keep a manually-set name; only fill in the WhatsApp pushName when we have nothing
    if (name && !existing.name) {
      await none('UPDATE contacts SET name = $1 WHERE id = $2', [name, existing.id]);
      existing.name = name;
    }
    return existing;
  }
  return (await one<Contact>(
    'INSERT INTO contacts (business_id, jid, phone, name) VALUES ($1, $2, $3, $4) RETURNING *',
    [businessId, jid, jidToPhone(jid), name ?? ''],
  ))!;
}

export async function getOrCreateConversation(contactId: number): Promise<Conversation> {
  const businessId = currentBusinessId();
  const existing = await one<Conversation>('SELECT * FROM conversations WHERE contact_id = $1 AND business_id = $2', [contactId, businessId]);
  if (existing) return existing;
  // Only for one of this tenant's own contacts.
  const created = await one<Conversation>(
    'INSERT INTO conversations (business_id, contact_id) SELECT business_id, id FROM contacts WHERE id = $1 AND business_id = $2 RETURNING *',
    [contactId, businessId],
  );
  if (!created) throw Object.assign(new Error('Contact not found'), { code: 'CONTACT_NOT_FOUND' });
  return created;
}

export async function getConversation(id: number): Promise<(Conversation & Contact & { contact_id: number }) | undefined> {
  return one(`
    SELECT c.*, ct.jid, ct.phone, ct.name, ct.notes, ct.is_test
    FROM conversations c JOIN contacts ct ON ct.id = c.contact_id
    WHERE c.id = $1 AND c.business_id = $2
  `, [id, currentBusinessId()]);
}

// True when the conversation's contact carries `tagName`. Used to route model
// tiering (sales-tagged chats get the stronger model). Case-insensitive to match
// how tag_customer stores tags (lowercased).
export async function conversationHasTag(conversationId: number, tagName: string): Promise<boolean> {
  const row = await one(`
    SELECT 1 FROM conversations c
    JOIN contact_tags ct ON ct.contact_id = c.contact_id
    JOIN tags t ON t.id = ct.tag_id
    WHERE c.id = $1 AND c.business_id = $2 AND lower(t.name) = lower($3)
    LIMIT 1
  `, [conversationId, currentBusinessId(), tagName]);
  return row !== undefined;
}

export async function insertMessage(msg: {
  waMessageId?: string | null;
  conversationId: number;
  direction: 'in' | 'out';
  type?: string;
  text: string;
  fromAi?: boolean;
  timestamp?: number;
}): Promise<Message | null> {
  const ts = msg.timestamp ?? Math.floor(Date.now() / 1000);
  const inserted = await one<{ id: number }>(`
    INSERT INTO messages (wa_message_id, conversation_id, direction, type, text, from_ai, timestamp)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    ON CONFLICT (wa_message_id) WHERE wa_message_id IS NOT NULL DO NOTHING
    RETURNING id
  `, [msg.waMessageId ?? null, msg.conversationId, msg.direction, msg.type ?? 'text', msg.text, msg.fromAi ? 1 : 0, ts]);
  if (!inserted) return null; // duplicate wa_message_id

  const unreadDelta = msg.direction === 'in' ? 1 : 0;
  await none('UPDATE conversations SET last_message_at = $1, unread_count = unread_count + $2 WHERE id = $3',
    [ts, unreadDelta, msg.conversationId]);

  const row = (await one<Message>('SELECT * FROM messages WHERE id = $1', [inserted.id]))!;
  recordEvent(msg.direction === 'in' ? 'message.in' : 'message.out', {
    meta: { conversationId: msg.conversationId, fromAi: Boolean(msg.fromAi), type: msg.type ?? 'text' },
  });
  if (msg.direction === 'out' && msg.fromAi) recordEvent('ai.reply', { meta: { conversationId: msg.conversationId } });
  bus.emitEvent({ type: 'message.new', conversationId: msg.conversationId, message: row });
  bus.emitEvent({ type: 'conversation.updated', conversation: await getConversation(msg.conversationId) });
  return row;
}

export async function listConversations() {
  return many(`
    SELECT c.id, c.mode, c.unread_count, c.last_message_at, c.ai_paused_at,
           ct.id AS contact_id, ct.jid, ct.phone, ct.name, ct.is_test,
           (SELECT text FROM messages m WHERE m.conversation_id = c.id ORDER BY m.timestamp DESC, m.id DESC LIMIT 1) AS last_message,
           (SELECT direction FROM messages m WHERE m.conversation_id = c.id ORDER BY m.timestamp DESC, m.id DESC LIMIT 1) AS last_direction
    FROM conversations c JOIN contacts ct ON ct.id = c.contact_id
    WHERE c.business_id = $1
    ORDER BY c.last_message_at DESC
  `, [currentBusinessId()]);
}

export async function listMessages(conversationId: number, limit = 100): Promise<Message[]> {
  // messages carry no business_id: scope through the conversation, or any
  // tenant could read any thread by walking conversation ids.
  const rows = await many<Message>(`
    SELECT m.* FROM messages m JOIN conversations c ON c.id = m.conversation_id
    WHERE m.conversation_id = $1 AND c.business_id = $3
    ORDER BY m.timestamp DESC, m.id DESC LIMIT $2
  `, [conversationId, limit, currentBusinessId()]);
  return rows.reverse();
}

/**
 * A deliberate decision by a person: the inbox toggle, a manual reply from the
 * dashboard, handoff_to_human, the receipt review handoff.
 *
 * Always clears ai_paused_at, so any of those decisions sticks until someone
 * changes it again — only the automatic owner-typed pause resumes on its own.
 */
export async function setConversationMode(id: number, mode: 'ai' | 'human') {
  await none('UPDATE conversations SET mode = $1, ai_paused_at = NULL WHERE id = $2 AND business_id = $3', [mode, id, currentBusinessId()]);
  bus.emitEvent({ type: 'conversation.updated', conversation: await getConversation(id) });
}

/**
 * The owner started typing in this thread from their own phone, so step aside.
 *
 * Unlike setConversationMode this is reversible without anyone touching the
 * dashboard: ai_paused_at is what workers/ai-resume.ts looks for. No-op when
 * the thread is already human — a conversation a person deliberately claimed
 * must not be downgraded into one that will silently resume.
 *
 * Returns true when it actually paused, so the caller can log it.
 */
export async function pauseAiForOwner(id: number): Promise<boolean> {
  const row = await one<{ id: number }>(
    `UPDATE conversations
        SET mode = 'human', ai_paused_at = (extract(epoch from now())::bigint)
      WHERE id = $1 AND business_id = $2 AND mode = 'ai'
      RETURNING id`,
    [id, currentBusinessId()],
  );
  if (!row) return false;
  bus.emitEvent({ type: 'conversation.updated', conversation: await getConversation(id) });
  return true;
}

/**
 * Did WABOS itself send this exact text a moment ago?
 *
 * The owner-typed signal is "a fromMe message that survived the wa_message_id
 * de-dupe". That is reliable while Baileys returns an id for everything we
 * send — but if a send ever comes back without one, our own echo would look
 * like the owner typing and the AI would mute itself after every reply. This
 * turns that from unlikely into impossible.
 */
export async function wasSentByAiRecently(conversationId: number, text: string, withinSeconds = 60): Promise<boolean> {
  const row = await one<{ id: number }>(
    `SELECT id FROM messages
      WHERE conversation_id = $1 AND direction = 'out' AND from_ai = 1
        AND text = $2 AND timestamp >= (extract(epoch from now())::bigint) - $3
      LIMIT 1`,
    [conversationId, text, withinSeconds],
  );
  return row !== undefined;
}

export async function markConversationRead(id: number) {
  await none('UPDATE conversations SET unread_count = 0 WHERE id = $1 AND business_id = $2', [id, currentBusinessId()]);
  bus.emitEvent({ type: 'conversation.updated', conversation: await getConversation(id) });
}
