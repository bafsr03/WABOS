import { cache } from 'react';
import type { Carta } from './carta';

const ENGINE_ORIGIN = process.env.ENGINE_ORIGIN ?? 'http://localhost:4000';
export const engineCartaUrl = (slug: string, preview = '', path = '') =>
  `${ENGINE_ORIGIN}/api/public/carta/${encodeURIComponent(slug)}${path}${preview ? `?preview=${encodeURIComponent(preview)}` : ''}`;

/** Straight from the engine. null = no such carta (or not visible). */
export async function fetchCarta(slug: string, preview = ''): Promise<Carta | null> {
  const res = await fetch(engineCartaUrl(slug, preview), { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`carta: engine responded ${res.status}`);
  return res.json();
}

// A link shared in a status is opened by hundreds of people in the same minute:
// they share one read. Short on purpose, because the owner changes a price and
// opens the link to check it; a page nobody opened just before is always fresh.
const FRESH_MS = 10_000;
const KEEP_MS = 10 * 60_000; // and it still opens while the engine restarts
const MAX_ENTRIES = 300;
const kept = new Map<string, { at: number; carta: Carta }>();
const inFlight = new Map<string, Promise<Carta | null>>();

async function shared(slug: string): Promise<Carta | null> {
  const old = kept.get(slug);
  if (old && Date.now() - old.at < FRESH_MS) return old.carta;
  let reading = inFlight.get(slug);
  if (!reading) {
    reading = fetchCarta(slug).then((carta) => {
      kept.delete(slug); // so the oldest entry is always the first one
      if (carta) kept.set(slug, { at: Date.now(), carta });
      if (kept.size > MAX_ENTRIES) kept.delete(kept.keys().next().value!);
      return carta;
    }).finally(() => inFlight.delete(slug));
    inFlight.set(slug, reading);
  }
  try { return await reading; }
  catch (err) {
    if (old && Date.now() - old.at < KEEP_MS) return old.carta;
    throw err; // an error page, never "this store doesn't exist"
  }
}

/** For the page. cache() shares it between generateMetadata and the render. */
export const loadCarta = cache((slug: string, preview = ''): Promise<Carta | null> =>
  (preview ? fetchCarta(slug, preview) : shared(slug.toLowerCase())));
