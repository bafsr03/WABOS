import { one } from '../db/index.js';
import { logger } from '../logger.js';

// The monitor refuses alerts over 8000 bytes, and one refused would hold up the rest.
const fit = (text: string) => Buffer.from(text).subarray(0, 7000).toString();

/** Queues an email to the platform owner (sent by ops/watchdog.sh). Throws if it can't be saved.
 *  False when that notice (same `dedupe`) already existed. */
export async function queueNotice(text: string, dedupe?: string): Promise<boolean> {
  return !!(await one('INSERT INTO owner_notices (text, dedupe) VALUES ($1, $2) ON CONFLICT (dedupe) DO NOTHING RETURNING id', [fit(text), dedupe ?? null]));
}

/** The same, for news about something that must go on regardless. */
export const notifyOwner = (text: string, dedupe?: string): Promise<boolean> =>
  queueNotice(text, dedupe).catch((err) => { logger.error({ err }, 'could not queue an owner notice'); return false; });
