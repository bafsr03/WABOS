import { logger } from '../logger.js';
import { many, none, getSetting } from '../db/index.js';
import { runWithBusiness, currentBusinessId } from '../context.js';
import { bus } from '../events.js';
import { getConversation } from '../modules/store.js';

// Gives the AI back a conversation the owner took over from their own phone.
//
// The pause itself is instant (wa/inbound.ts → pauseAiForOwner). Handing it
// back is deliberately NOT a countdown from the moment the owner typed: it
// waits for the whole conversation to go quiet, so the AI can never cut into a
// live back-and-forth. Owner and customer trading messages for two hours keeps
// the AI out for two hours; a thread nobody touches comes back on schedule.
//
// Scope: only conversations with ai_paused_at set — i.e. only automatic
// pauses. A thread a person deliberately claimed (inbox toggle, manual reply,
// handoff_to_human, the receipt review handoff) has it NULL and is never
// touched here. A customer who asked for a human does not get the bot back.

const SWEEP_INTERVAL_MS = 60_000;

/** Minutes of silence before the AI resumes; 0 (or junk) disables it entirely. */
export async function resumeAfterMinutes(): Promise<number> {
  const raw = await getSetting('ai_resume_after_minutes', '60');
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Businesses that currently have at least one auto-paused conversation. */
export async function businessesWithPausedConversations(): Promise<number[]> {
  const rows = await many<{ business_id: number }>(
    'SELECT DISTINCT business_id FROM conversations WHERE ai_paused_at IS NOT NULL',
  );
  return rows.map((r) => r.business_id);
}

/**
 * Resume every conversation of the current business that has gone quiet for
 * long enough. Returns the ids it resumed, which is what the tests assert on.
 */
export async function resumeQuietConversations(now = Math.floor(Date.now() / 1000)): Promise<number[]> {
  const minutes = await resumeAfterMinutes();
  if (minutes === 0) return []; // "nunca" — the owner keeps the thread until they hand it back

  const quietBefore = now - minutes * 60;
  const rows = await many<{ id: number }>(
    `UPDATE conversations
        SET mode = 'ai', ai_paused_at = NULL
      WHERE business_id = $1 AND ai_paused_at IS NOT NULL AND last_message_at <= $2
      RETURNING id`,
    [currentBusinessId(), quietBefore],
  );

  for (const r of rows) {
    logger.info({ conversationId: r.id, minutes }, 'conversation quiet — AI resumed');
    bus.emitEvent({ type: 'conversation.updated', conversation: await getConversation(r.id) });
  }
  return rows.map((r) => r.id);
}

/** One pass across every tenant, mirroring workers/collections.ts. */
export async function sweepAiResume(now?: number): Promise<void> {
  for (const businessId of await businessesWithPausedConversations()) {
    try {
      await runWithBusiness(businessId, () => resumeQuietConversations(now));
    } catch (err) {
      logger.warn({ err, businessId }, 'AI resume sweep failed for business');
    }
  }
}

export function startAiResumeScheduler(): void {
  setInterval(
    () => void sweepAiResume().catch((err) => logger.warn({ err }, 'AI resume sweep failed')),
    SWEEP_INTERVAL_MS,
  ).unref();
}
