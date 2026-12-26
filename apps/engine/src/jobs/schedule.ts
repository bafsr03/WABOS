import { logger } from '../logger.js';

/** Runs fn every ms, and skips a tick while the previous run is still going. */
export function every(ms: number, name: string, fn: () => Promise<unknown>): void {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try { await fn(); } catch (err) { logger.warn({ err }, `${name} failed`); } finally { running = false; }
  }, ms).unref();
}

/** Runs fn over items, at most `limit` at once, so one slow shop doesn't hold up the rest. */
export async function eachLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  const rest = [...items];
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (rest.length) await fn(rest.shift()!);
  }));
}

/** Resolves true once idle() is, or false when ms run out. */
export async function waitUntil(idle: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (!idle()) {
    if (Date.now() >= end) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
  return true;
}
