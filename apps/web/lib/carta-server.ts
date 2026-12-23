import { cache } from 'react';
import type { Carta } from './carta';

const ENGINE_ORIGIN = process.env.ENGINE_ORIGIN ?? 'http://localhost:4000';
export const engineCartaUrl = (slug: string, preview = '', path = '') =>
  `${ENGINE_ORIGIN}/api/public/carta/${encodeURIComponent(slug)}${path}${preview ? `?preview=${encodeURIComponent(preview)}` : ''}`;

/**
 * Never cached: the owner changes a price and opens the link to check it.
 * cache() only shares one request between generateMetadata and the page.
 * null = no such carta (or not visible). Anything else throws, so an engine
 * restart shows an error page instead of telling diners the store is gone.
 */
export const loadCarta = cache(async (slug: string, preview = ''): Promise<Carta | null> => {
  const res = await fetch(engineCartaUrl(slug, preview), { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`carta: engine responded ${res.status}`);
  return res.json();
});
