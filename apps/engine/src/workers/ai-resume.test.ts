import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// Owner take-over and hand-back.
//
// The rule being protected here: an AI that stepped aside for the owner comes
// back on its own, and an AI that a PERSON deliberately switched off does not.
// Those two look identical in `mode`; only ai_paused_at tells them apart.

let schema: string;
let db: typeof import('../db/index.js');
let store: typeof import('../modules/store.js');
let resume: typeof import('./ai-resume.js');

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  store = await import('../modules/store.js');
  resume = await import('./ai-resume.js');
});

afterAll(async () => { await db.pool.end(); await dropTempSchema(schema); });

beforeEach(async () => {
  await db.none('DELETE FROM messages');
  await db.none('DELETE FROM conversations');
  await db.none('DELETE FROM contacts');
  await db.none("DELETE FROM settings WHERE key = 'ai_resume_after_minutes'");
});

const MIN = 60;
const now = () => Math.floor(Date.now() / 1000);

async function conversation(): Promise<number> {
  const contact = await store.upsertContactByJid(`51${Math.floor(Math.random() * 1e9)}@s.whatsapp.net`);
  const convo = await store.getOrCreateConversation(contact.id);
  return convo.id;
}

/** Backdate the thread so the sweep sees it as quiet. */
const quietFor = (id: number, minutes: number) =>
  db.none('UPDATE conversations SET last_message_at = $1 WHERE id = $2', [now() - minutes * MIN, id]);

const modeOf = async (id: number) =>
  (await db.one<{ mode: string; ai_paused_at: number | null }>(
    'SELECT mode, ai_paused_at FROM conversations WHERE id = $1', [id]))!;

describe('pauseAiForOwner', () => {
  it('flips an AI thread to human and marks it as auto-paused', async () => {
    const id = await conversation();
    expect(await store.pauseAiForOwner(id)).toBe(true);
    expect(await modeOf(id)).toMatchObject({ mode: 'human' });
    expect((await modeOf(id)).ai_paused_at).toBeGreaterThan(0);
  });

  it('leaves a thread a person already claimed alone', async () => {
    const id = await conversation();
    await store.setConversationMode(id, 'human'); // the inbox toggle / handoff
    expect(await store.pauseAiForOwner(id)).toBe(false);
    // Still human, but NOT auto-paused — so it will never resume by itself.
    expect(await modeOf(id)).toEqual({ mode: 'human', ai_paused_at: null });
  });

  it('is cleared when a person makes a deliberate decision', async () => {
    const id = await conversation();
    await store.pauseAiForOwner(id);
    await store.setConversationMode(id, 'human');
    expect((await modeOf(id)).ai_paused_at).toBeNull();
  });
});

describe('wasSentByAiRecently (the echo guard)', () => {
  // Baileys echoes our own outbound messages back as fromMe. They normally
  // de-dupe on wa_message_id — but if a send ever came back without an id, the
  // echo would look exactly like the owner typing and the AI would mute itself
  // after every single reply. This is the belt to that suspenders.
  it('recognises a message the AI just sent', async () => {
    const id = await conversation();
    await store.insertMessage({ conversationId: id, direction: 'out', text: 'Tenemos stock 👍', fromAi: true });
    expect(await store.wasSentByAiRecently(id, 'Tenemos stock 👍')).toBe(true);
  });

  it('does not mistake the owner typing something else', async () => {
    const id = await conversation();
    await store.insertMessage({ conversationId: id, direction: 'out', text: 'Tenemos stock 👍', fromAi: true });
    expect(await store.wasSentByAiRecently(id, 'te lo dejo en 80 soles')).toBe(false);
  });

  it('does not mistake the owner repeating a line the AI sent long ago', async () => {
    const id = await conversation();
    const old = Math.floor(Date.now() / 1000) - 3600;
    await store.insertMessage({ conversationId: id, direction: 'out', text: 'Tenemos stock 👍', fromAi: true, timestamp: old });
    expect(await store.wasSentByAiRecently(id, 'Tenemos stock 👍')).toBe(false);
  });

  it('does not treat a manual dashboard reply as an AI echo', async () => {
    const id = await conversation();
    await store.insertMessage({ conversationId: id, direction: 'out', text: 'ya te mando la foto', fromAi: false });
    expect(await store.wasSentByAiRecently(id, 'ya te mando la foto')).toBe(false);
  });
});

describe('resumeQuietConversations', () => {
  it('resumes a thread that has gone quiet past the window', async () => {
    const id = await conversation();
    await store.pauseAiForOwner(id);
    await quietFor(id, 90); // default window is 60 min

    expect(await resume.resumeQuietConversations()).toEqual([id]);
    expect(await modeOf(id)).toEqual({ mode: 'ai', ai_paused_at: null });
  });

  it('leaves a thread alone while the conversation is still live', async () => {
    const id = await conversation();
    await store.pauseAiForOwner(id);
    await quietFor(id, 10); // owner and customer still talking

    expect(await resume.resumeQuietConversations()).toEqual([]);
    expect((await modeOf(id)).mode).toBe('human');
  });

  it('never resumes a thread a person deliberately took over', async () => {
    const id = await conversation();
    await store.setConversationMode(id, 'human'); // e.g. handoff_to_human
    await quietFor(id, 60 * 24 * 7); // a week of silence

    expect(await resume.resumeQuietConversations()).toEqual([]);
    expect((await modeOf(id)).mode).toBe('human');
  });

  it('honours a custom window', async () => {
    await db.setSetting('ai_resume_after_minutes', '5');
    const id = await conversation();
    await store.pauseAiForOwner(id);
    await quietFor(id, 10);

    expect(await resume.resumeQuietConversations()).toEqual([id]);
  });

  it('never resumes when the window is set to "nunca"', async () => {
    await db.setSetting('ai_resume_after_minutes', '0');
    const id = await conversation();
    await store.pauseAiForOwner(id);
    await quietFor(id, 60 * 24);

    expect(await resume.resumeQuietConversations()).toEqual([]);
    expect((await modeOf(id)).mode).toBe('human');
  });
});

describe('sweepAiResume', () => {
  it('only visits businesses that actually have a paused thread', async () => {
    expect(await resume.businessesWithPausedConversations()).toEqual([]);
    const id = await conversation();
    await store.pauseAiForOwner(id);
    expect(await resume.businessesWithPausedConversations()).toHaveLength(1);
  });

  it('runs clean when there is nothing to do', async () => {
    await expect(resume.sweepAiResume()).resolves.toBeUndefined();
  });
});
