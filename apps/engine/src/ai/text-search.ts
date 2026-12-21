// Word matching shared by the AI's catalog search (tools.ts) and the register
// camera (product-identifier.ts). Pure: no DB, safe to import from tests.

export const STOPWORDS = new Set([
  'de', 'del', 'la', 'las', 'el', 'los', 'un', 'una', 'unos', 'unas', 'para', 'por', 'con', 'sin', 'y', 'o', 'en',
  'que', 'qué', 'me', 'mi', 'tu', 'su', 'al', 'lo', 'le', 'se', 'es', 'hay', 'tienen', 'tienes', 'tiene', 'venden',
  'vendes', 'vende', 'quiero', 'busco', 'algun', 'alguna', 'algunos', 'algunas', 'completo', 'completos', 'completa',
  'completas', 'precio', 'precios', 'cuanto', 'cuesta', 'the', 'a', 'of', 'for', 'and',
]);

export function normalizeText(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** "bongs" → "bong", "adaptadores" → "adaptador", "luces" stays usable as a substring. */
export function stemWord(w: string): string {
  if (w.length > 4 && w.endsWith('es') && /[rlndzj]es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function searchTerms(query: string): string[] {
  const words = normalizeText(query).split(/[^a-z0-9ñ]+/).filter(Boolean);
  const kept = words.filter((w) => w.length >= 2 && !STOPWORDS.has(w));
  // All filler ("lo que tienen") — fall back to the raw words rather than nothing.
  const base = kept.length > 0 ? kept : words.filter((w) => w.length >= 2);
  return [...new Set(base.map(stemWord))].slice(0, 6);
}
