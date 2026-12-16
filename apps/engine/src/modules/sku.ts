// Consecutive SKUs per category.
//
// Owners number their products by hand (BWL001, BWL002, … for Bowls) and had
// to go looking for the last number used before adding the next product. This
// works it out instead: pick a category, get the next code of its series.
//
//   * A category that already has a series continues it: the dominant prefix
//     among its SKUs, max number + 1, same zero-padding (BWL012 → BWL013).
//   * The number is the max across the WHOLE business for that prefix, not just
//     the category, so a product filed under the wrong category can't make the
//     suggestion collide with it.
//   * A category without a series gets a prefix derived from its name (Bowls →
//     BWL), in the house style (separator and padding) of the shop's other SKUs,
//     avoiding a prefix another category already uses where possible.
//   * Barcodes (8+ bare digits) are codes, not a series, and are ignored.
//
// Pure: callers pass the products in. GET /api/products/next-sku wraps it.

export interface SkuProduct { id: number; sku: string | null; category: string | null; name?: string }

export interface SkuSuggestion {
  sku: string;
  prefix: string;
  /** Highest existing code of the series being continued; null for a new series. */
  last: string | null;
  /** True when continuing a series already present in this category. */
  continues: boolean;
}

interface ParsedSku { prefix: string; key: string; num: number; width: number }

const DEFAULT_WIDTH = 3;
const FALLBACK_PREFIX = 'PRD'; // "Producto", for a product without a category

const stripAccents = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Same loose comparison the POS and the camera use to match a typed or read code. */
export const normCode = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export const normCategory = (s: string | null | undefined) =>
  stripAccents(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** "BWL012" → { prefix: "BWL", num: 12, width: 3 }; null when it isn't a series code. */
export function parseSku(raw: string | null | undefined): ParsedSku | null {
  const sku = (raw ?? '').trim();
  const m = sku.match(/^(.*?)(\d+)$/);
  if (!m) return null;
  const [, prefix, digits] = m;
  // Bare digits from 8 up are a barcode (EAN-8/13, UPC): incrementing one
  // would invent another product's barcode.
  if (!/[a-z]/i.test(prefix) && digits.length >= 8) return null;
  if (digits.length > 9) return null; // beyond what a shop numbers by hand
  return { prefix, key: prefix.toUpperCase(), num: parseInt(digits, 10), width: digits.length };
}

/** Candidate prefixes for a category name, most natural first. */
export function prefixCandidates(category: string): string[] {
  const words = stripAccents(category).toUpperCase().replace(/[^A-Z]+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [FALLBACK_PREFIX];
  // First letter, then the consonants that follow, without doubled letters:
  // BOWLS → BWL, PLATOS → PLT, ACCESORIOS → ACS. Letters only, so a prefix never
  // ends in a digit (PL2 + 001 would read back as PL + 2001).
  const skeleton = (w: string) => {
    let out = w[0];
    for (const c of w.slice(1)) if (!'AEIOU'.includes(c) && c !== out[out.length - 1]) out += c;
    return out;
  };
  const joined = words.join('');
  const out: string[] = [];
  const push = (p: string) => { if (p && !out.includes(p)) out.push(p); };
  const sk = skeleton(joined);
  push(sk.length >= 3 ? sk.slice(0, 3) : joined.slice(0, 3)); // short names: TÉ → TE, ROPA → RP… → ROP
  if (words.length > 1) {
    // Platos hondos vs Platos llanos: two letters of the first word + the next word's initial.
    const first = skeleton(words[0]);
    push(((first.length >= 2 ? first.slice(0, 2) : words[0].slice(0, 2)) + words[1][0]).slice(0, 3));
    if (words.length > 2) push(words.slice(0, 3).map((w) => w[0]).join(''));
  }
  push(joined.slice(0, 3));
  if (sk.length >= 4) push(sk.slice(0, 4));
  return out;
}

const mode = <T>(xs: T[], keyOf: (x: T) => string): T | undefined => {
  const counts = new Map<string, { x: T; n: number }>();
  for (const x of xs) {
    const k = keyOf(x);
    const c = counts.get(k);
    if (c) c.n++; else counts.set(k, { x, n: 1 });
  }
  let best: { x: T; n: number } | undefined;
  for (const c of counts.values()) if (!best || c.n > best.n) best = c;
  return best?.x;
};

export function suggestSku(category: string, products: SkuProduct[], opts: { excludeId?: number } = {}): SkuSuggestion {
  const others = products.filter((p) => p.id !== opts.excludeId);
  const parsed = others
    .map((p) => ({ p, s: parseSku(p.sku) }))
    .filter((x): x is { p: SkuProduct; s: ParsedSku } => x.s !== null);
  const taken = new Set(others.map((p) => normCode(p.sku ?? '')).filter(Boolean));
  const cat = normCategory(category);

  const nextFree = (prefix: string, from: number, width: number) => {
    let n = from;
    let code = prefix + String(n).padStart(width, '0');
    while (taken.has(normCode(code))) code = prefix + String(++n).padStart(width, '0');
    return code;
  };

  // 1. Continue this category's series.
  const inCategory = parsed.filter((x) => normCategory(x.p.category) === cat);
  if (inCategory.length > 0) {
    // Dominant prefix by count; a tie goes to the most recently created product.
    const byKey = new Map<string, { n: number; newest: { p: SkuProduct; s: ParsedSku } }>();
    for (const x of inCategory) {
      const g = byKey.get(x.s.key);
      if (!g) byKey.set(x.s.key, { n: 1, newest: x });
      else { g.n++; if (x.p.id > g.newest.p.id) g.newest = x; }
    }
    const group = [...byKey.values()].sort((a, b) => b.n - a.n || b.newest.p.id - a.newest.p.id)[0];
    const prefix = group.newest.s.prefix;
    const series = parsed.filter((x) => x.s.key === group.newest.s.key);
    const top = series.reduce((a, b) => (b.s.num > a.s.num || (b.s.num === a.s.num && b.p.id > a.p.id) ? b : a));
    const width = Math.max(...series.map((x) => x.s.width));
    return { sku: nextFree(prefix, top.s.num + 1, width), prefix, last: top.p.sku!.trim(), continues: true };
  }

  // 2. Start a series: house style from the shop's other lettered SKUs.
  const lettered = parsed.filter((x) => /[a-z]/i.test(x.s.prefix));
  const sep = mode(lettered.map((x) => x.s.prefix.match(/[^a-z0-9]*$/i)![0]), (s) => s) ?? '';
  const width = mode(lettered.map((x) => x.s.width), String) ?? DEFAULT_WIDTH;
  const usedElsewhere = new Set(parsed.map((x) => x.s.key));
  const candidates = prefixCandidates(category).map((c) => c + sep);
  const prefix = candidates.find((c) => !usedElsewhere.has(c.toUpperCase())) ?? candidates[0];
  const key = prefix.toUpperCase();
  // If every candidate is taken the series is shared: keep numbering past it.
  const shared = parsed.filter((x) => x.s.key === key);
  const start = shared.length ? Math.max(...shared.map((x) => x.s.num)) + 1 : 1;
  return { sku: nextFree(prefix, start, Math.max(width, ...shared.map((x) => x.s.width))), prefix, last: null, continues: false };
}

/** The product (other than `excludeId`) already using this code, compared the way the POS compares. */
export function findSkuOwner<T extends SkuProduct>(sku: string | null | undefined, products: T[], excludeId?: number): T | null {
  const n = normCode(sku ?? '');
  if (!n) return null;
  return products.find((p) => p.id !== excludeId && normCode(p.sku ?? '') === n) ?? null;
}
