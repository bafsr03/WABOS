import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { config } from '../config.js';
import { costUsd, usageOf } from './pricing.js';
import { logger } from '../logger.js';
import { normalizeText, searchTerms } from './text-search.js';

// The register's camera. The cashier points the phone at a product, and this
// says which catalog item it is. It runs in two passes:
//
//   1. Shortlist. The model reads the photo against the catalog as text, then
//      reports every word it can read and up to 8 candidate ids. A keyword
//      match on those words adds candidates the model missed. A legible barcode
//      or SKU that equals a products.sku is a fact, not a guess: that product
//      is confirmed at once and pass 2 is skipped.
//   2. Visual check. The model sees the cashier's photo next to each candidate's
//      catalog photo and says which one, if any, is the SAME product. Shop
//      catalogs name things by brand or model ("Phoenix 30cm"), so text alone
//      can only say "some bong". Only a photo can tell which one.
//
// Only a confirmed candidate (an exact code, or one the visual check picked
// with high confidence) is shown as "Encontrado". Everything else goes to the
// cashier as options to choose from. The model only ever picks from the ids we
// hand it, and unknown ids are discarded, so a hallucinated id can never reach
// the cart.

const client = config.anthropicApiKey ? new Anthropic({ apiKey: config.anthropicApiKey, maxRetries: 2, timeout: 60_000 }) : null;

export function isIdentifierAvailable(): boolean {
  return client !== null;
}

export interface CatalogEntry {
  id: number; name: string; sku: string | null; category: string;
  description?: string | null; image_path?: string | null;
}

export interface RawIdentification {
  code: string | null;
  description: string;
  seen_text?: string;
  hint?: string;
  matches: { product_id: number; confidence: number }[];
}

export interface Candidate { productId: number; confidence: number; verified: boolean }

export interface Identification {
  candidates: Candidate[];
  code: string | null;
  description: string;
  /** One or two words the cashier would type to find it by hand. */
  hint: string;
}

export interface Verdict { product_id: number | null; confidence: number; others: number[] }

const MAX_CATALOG = 2000;
const SHORTLIST = 8;
const MAX_CANDIDATES = 4;
const MAX_VERIFY_IMAGES = 6;
const MIN_SHORTLIST_CONFIDENCE = 0.2;
// A candidate nobody verified can never look sure. Without a photo, or with a
// photo the model would not vouch for, it is only an option.
const UNVERIFIED_CAP = 0.6;
const VERIFIED_MIN = 0.75;
const DESC_CHARS = 80;

const rawSchema = z.object({
  code: z.string().nullable().default(null),
  description: z.string().default(''),
  seen_text: z.string().default(''),
  hint: z.string().default(''),
  matches: z.array(z.object({
    product_id: z.number().int(),
    confidence: z.number().min(0).max(1),
  })).default([]),
});

const verdictSchema = z.object({
  product_id: z.number().int().nullable().default(null),
  confidence: z.number().min(0).max(1).default(0),
  others: z.array(z.number().int()).default([]),
});

// ── Pass 1: shortlist ──────────────────────────────────────────────────────

const SHORTLIST_PROMPT = `You are the product recognizer of a point-of-sale register in a small shop in Peru. The cashier photographs ONE product with a phone. Your job in this step is to SHORTLIST which items of the shop's catalog it could be; a second step will compare photos to pick the exact one. The catalog is given below as lines of the form "#<id> | <name> | sku: <sku> | <category> | <description>".

## How to shortlist
- First read every visible text on the product and its packaging: brand, product name, model, flavor/variant, size or weight ("500 ml", "30 cm", "1 1/4"), color. Put all of it in "seen_text", exactly as printed. Do not translate it.
- Shop catalogs often name products only by brand or model and group them by category ("Phoenix" filed under "bongs"). So match on brand/model words AND on what the object is (its category), not only on the name.
- Return up to 8 candidate ids, best first, that the photo could plausibly be. Include every catalog item of the right type whose name, brand or description is consistent with what you see. confidence (0 to 1) means how sure you are that THIS line is the exact product: 0.9+ only when the brand/model AND the variant/size you can read match that one line; 0.4-0.7 when the type matches but nothing readable pins down the exact item; below 0.3 for a loose guess.
- If a barcode number (EAN-13, EAN-8, UPC: the digits printed under the bars) or a SKU/code label is clearly legible, transcribe it digit by digit in "code". Never guess digits; if any digit is unreadable, report code as null.
- Only return ids that appear in the catalog. Never invent an id. If nothing in the catalog is even the same kind of object, return an empty matches list.
- description: a short Spanish description of what the photo shows (brand + product + size if visible), at most 8 words, e.g. "Bong de vidrio azul 30 cm".
- hint: one or two Spanish words the cashier would type to find this product by hand, usually its type or brand, e.g. "bong", "grinder", "Inca Kola".

If the photo is not a product (a person, a blurry frame, a screen), return an empty matches list and describe what you see.

Always respond by calling the report_identification tool exactly once.`;

const shortlistTool: Anthropic.Tool = {
  name: 'report_identification',
  description: 'Report the text read on the product and the catalog items it could be.',
  input_schema: {
    type: 'object' as const,
    properties: {
      seen_text: { type: 'string', description: 'Every word, number and size legible on the product, as printed.' },
      code: { type: ['string', 'null'], description: 'Barcode digits or SKU text, only if fully legible.' },
      description: { type: 'string', description: 'Short Spanish description of the photo, max 8 words.' },
      hint: { type: 'string', description: 'One or two Spanish words to search the catalog by hand.' },
      matches: {
        type: 'array',
        maxItems: SHORTLIST,
        items: {
          type: 'object',
          properties: {
            product_id: { type: 'integer', description: 'The #id of a catalog line.' },
            confidence: { type: 'number', minimum: 0, maximum: 1 },
          },
          required: ['product_id', 'confidence'],
        },
      },
    },
    required: ['seen_text', 'code', 'description', 'hint', 'matches'],
  },
};

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

export function catalogText(catalog: CatalogEntry[]): string {
  const lines = catalog.slice(0, MAX_CATALOG).map((p) => {
    const desc = clean(p.description).slice(0, DESC_CHARS);
    return `#${p.id} | ${clean(p.name)}${p.sku ? ` | sku: ${p.sku.trim()}` : ''}${p.category ? ` | ${clean(p.category)}` : ''}${desc ? ` | ${desc}` : ''}`;
  });
  return `## Catalog (${lines.length} products)\n${lines.join('\n')}`;
}

// Codes compare loosely on purpose: a SKU saved as "ABC-001" should match a
// label read as "abc 001", and an EAN saved with spaces should match its digits.
const normCode = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const digitsOnly = (s: string) => s.replace(/\D/g, '');

function skuMatch(code: string, catalog: CatalogEntry[]): CatalogEntry | null {
  const n = normCode(code);
  const d = digitsOnly(code);
  if (!n) return null;
  return catalog.find((p) => p.sku && normCode(p.sku) === n)
    // Digit-only fallback needs a real barcode's worth of digits, or "12" would
    // match any SKU that happens to contain 1 and 2 among its letters.
    ?? (d.length >= 6 ? catalog.find((p) => p.sku && digitsOnly(p.sku) === d) ?? null : null);
}

// Catalog items whose name/category/description share words with what the
// model read on the product, best first. This catches the right item when the
// model read the brand correctly but ranked another line above it.
export function keywordCandidates(text: string, catalog: CatalogEntry[], limit = SHORTLIST): number[] {
  const terms = searchTerms(text).filter((t) => t.length >= 3);
  if (terms.length === 0) return [];
  const scored: { id: number; score: number }[] = [];
  for (const p of catalog) {
    const name = normalizeText(p.name);
    const rest = normalizeText(`${p.category ?? ''} ${p.description ?? ''} ${p.sku ?? ''}`);
    let score = 0;
    for (const t of terms) score += name.includes(t) ? 2 : rest.includes(t) ? 1 : 0;
    // Name hits are what tell products apart. A shared category word alone
    // ("vidrio") would pull in half the shop.
    if (score >= 2) scored.push({ id: p.id, score });
  }
  scored.sort((a, b) => b.score - a.score || a.id - b.id);
  return scored.slice(0, limit).map((s) => s.id);
}

// Pure: the pass-1 answer reduced to a safe shortlist. A SKU hit is confirmed;
// everything else is an unverified candidate waiting for the visual check.
export function resolveIdentification(raw: RawIdentification, catalog: CatalogEntry[]): Identification {
  const known = new Set(catalog.map((p) => p.id));
  const seen = new Set<number>();
  const candidates: Candidate[] = [];

  const code = raw.code && raw.code.trim() ? raw.code.trim() : null;
  if (code) {
    const hit = skuMatch(code, catalog);
    if (hit) { candidates.push({ productId: hit.id, confidence: 1, verified: true }); seen.add(hit.id); }
  }

  const ranked = [...raw.matches].sort((a, b) => b.confidence - a.confidence);
  for (const m of ranked) {
    if (candidates.length >= SHORTLIST) break;
    if (!known.has(m.product_id) || seen.has(m.product_id)) continue;
    if (m.confidence < MIN_SHORTLIST_CONFIDENCE) continue;
    candidates.push({ productId: m.product_id, confidence: Math.round(m.confidence * 100) / 100, verified: false });
    seen.add(m.product_id);
  }

  for (const id of keywordCandidates(`${raw.seen_text ?? ''} ${raw.description}`, catalog)) {
    if (candidates.length >= SHORTLIST) break;
    if (seen.has(id)) continue;
    candidates.push({ productId: id, confidence: 0.3, verified: false });
    seen.add(id);
  }

  return { candidates, code, description: raw.description.trim(), hint: clean(raw.hint) };
}

// ── Pass 2: visual check ───────────────────────────────────────────────────

const VERIFY_PROMPT = `You are checking a point-of-sale scan. The FIRST image is a photo the cashier just took of one product. After it come catalog photos of candidate products, each introduced by a line "Candidate #<id>: <name>". Some candidates have no photo and are listed by name only.

Decide which candidate is the SAME product as the one in the cashier's photo: the same shape, color, material, label and printed text, design and size. The same kind of object is NOT enough. Two different blue glass bongs are different products. The catalog photo may be taken from another angle, in other light, or on a white background; judge the object itself.

- product_id: the matching candidate's id, or null if none of the candidates is clearly the same product.
- confidence (0 to 1): 0.9+ when the design, colors and any printed text clearly match; 0.6-0.8 when it very likely matches but a detail can't be confirmed; below 0.5 when you are unsure. A candidate with no photo can only be picked on readable text (brand/model/size printed on the product), and never above 0.6.
- others: up to 3 other candidate ids that look closest, best first.

Never return an id that is not one of the candidates. Always respond by calling the report_match tool exactly once.`;

const verifyTool: Anthropic.Tool = {
  name: 'report_match',
  description: 'Report which candidate is the same product as the cashier\'s photo.',
  input_schema: {
    type: 'object' as const,
    properties: {
      product_id: { type: ['integer', 'null'], description: 'The matching candidate id, or null.' },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
      others: { type: 'array', items: { type: 'integer' }, maxItems: 3, description: 'Closest other candidates.' },
    },
    required: ['product_id', 'confidence', 'others'],
  },
};

/** Only public https URLs can be handed to the API as image sources. */
export const photoUrl = (p: CatalogEntry | undefined): string | null =>
  p?.image_path && /^https:\/\//i.test(p.image_path) ? p.image_path : null;

// Pure: merge the visual verdict into the shortlist. Only the verdict's own
// pick, at high confidence, comes out verified. Every other candidate stays an
// unverified option, capped so it can never look sure.
export function applyVerdict(shortlist: Candidate[], verdict: Verdict, catalog: CatalogEntry[]): Candidate[] {
  const inList = new Set(shortlist.map((c) => c.productId));
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const out: Candidate[] = [];
  const seen = new Set<number>();
  const push = (c: Candidate) => { if (!seen.has(c.productId)) { out.push(c); seen.add(c.productId); } };

  if (verdict.product_id !== null && inList.has(verdict.product_id)) {
    const hasPhoto = photoUrl(byId.get(verdict.product_id)) !== null;
    const conf = Math.round(Math.min(verdict.confidence, hasPhoto ? 1 : UNVERIFIED_CAP) * 100) / 100;
    push({ productId: verdict.product_id, confidence: conf, verified: hasPhoto && conf >= VERIFIED_MIN });
  }
  for (const id of verdict.others) {
    if (inList.has(id)) push({ productId: id, confidence: Math.min(0.5, shortlist.find((c) => c.productId === id)!.confidence), verified: false });
  }
  for (const c of shortlist) push({ ...c, confidence: Math.min(c.confidence, UNVERIFIED_CAP), verified: false });
  return out.slice(0, MAX_CANDIDATES);
}

// When the visual check can't run (no candidate has a photo, or it failed), the
// shortlist goes out as options only: nothing unverified may look sure.
export function unverified(shortlist: Candidate[]): Candidate[] {
  return shortlist
    .map((c) => (c.verified ? c : { ...c, confidence: Math.min(c.confidence, UNVERIFIED_CAP) }))
    .slice(0, MAX_CANDIDATES);
}

// ── Running it ─────────────────────────────────────────────────────────────

const SUPPORTED_MEDIA = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
type SupportedMedia = (typeof SUPPORTED_MEDIA)[number];

interface Usage { inputTokens: number; outputTokens: number; cacheWriteTokens: number; cacheReadTokens: number; costUsd: number }
// inputTokens is UNCACHED input only (as the API reports it); cache writes and
// reads are kept apart so costUsd prices each at its own rate.
const addUsage = (acc: Usage, u: Anthropic.Usage, model: string) => {
  const t = usageOf(u);
  acc.inputTokens += t.inputTokens;
  acc.outputTokens += t.outputTokens;
  acc.cacheWriteTokens += t.cacheWriteTokens;
  acc.cacheReadTokens += t.cacheReadTokens;
  acc.costUsd += costUsd(model, t);
};

function toolInput(response: Anthropic.Message, name: string): unknown {
  const block = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === name);
  if (!block) throw new Error(`identifier returned no ${name} call (stop: ${response.stop_reason})`);
  return block.input;
}

export interface IdentifyOptions { model?: string; verify?: boolean }

export async function identifyProduct(
  imgBase64: string,
  mime: string,
  catalog: CatalogEntry[],
  opts: IdentifyOptions = {},
): Promise<Identification & { usage: Usage; passes: number }> {
  if (!client) throw new Error('ANTHROPIC_API_KEY not configured');
  const model = opts.model ?? config.aiPosVisionModel;
  const mediaType = (SUPPORTED_MEDIA as readonly string[]).includes(mime) ? (mime as SupportedMedia) : 'image/jpeg';
  const shot: Anthropic.ImageBlockParam = { type: 'image', source: { type: 'base64', media_type: mediaType, data: imgBase64 } };
  const usage: Usage = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, costUsd: 0 };
  const started = Date.now();

  // A forced tool call. On Haiku 5.5 it skips thinking, which keeps a scan fast.
  const first = await client.messages.create({
    model,
    max_tokens: 1024,
    // Two blocks: the fixed instructions, then this shop's catalog. The cache
    // breakpoint sits on the catalog so a cashier scanning item after item
    // re-reads both from cache (when the catalog is long enough to be cached).
    system: [
      { type: 'text', text: SHORTLIST_PROMPT },
      { type: 'text', text: catalogText(catalog), cache_control: { type: 'ephemeral' } },
    ],
    tools: [shortlistTool],
    tool_choice: { type: 'tool', name: 'report_identification' },
    messages: [{ role: 'user', content: [shot, { type: 'text', text: '¿Qué producto del catálogo podría ser este?' }] }],
  });
  addUsage(usage, first.usage, model);
  const raw = rawSchema.parse(toolInput(first, 'report_identification'));
  const pass1 = resolveIdentification(raw, catalog);
  const t1 = Date.now() - started;

  const byId = new Map(catalog.map((p) => [p.id, p]));
  const exact = pass1.candidates[0]?.verified === true;
  const withPhoto = pass1.candidates.filter((c) => photoUrl(byId.get(c.productId)) !== null);
  let candidates = unverified(pass1.candidates);
  let passes = 1;

  if (opts.verify !== false && !exact && withPhoto.length > 0) {
    passes = 2;
    try {
      // Photos for the first few candidates that have one. The rest are named
      // in text, so the verdict can still point at them.
      const shown = new Set(withPhoto.slice(0, MAX_VERIFY_IMAGES).map((c) => c.productId));
      const content: Anthropic.ContentBlockParam[] = [{ type: 'text', text: 'Foto del cajero:' }, shot];
      const nameOnly: string[] = [];
      for (const c of pass1.candidates) {
        const p = byId.get(c.productId)!;
        const label = `Candidate #${p.id}: ${clean(p.name)}${p.category ? ` (${clean(p.category)})` : ''}`;
        if (shown.has(c.productId)) {
          content.push({ type: 'text', text: label });
          content.push({ type: 'image', source: { type: 'url', url: photoUrl(p)! } });
        } else {
          nameOnly.push(`${label}: no photo`);
        }
      }
      if (nameOnly.length) content.push({ type: 'text', text: nameOnly.join('\n') });
      if (raw.seen_text) content.push({ type: 'text', text: `Text read on the product: ${raw.seen_text}` });
      content.push({ type: 'text', text: '¿Cuál de los candidatos es el mismo producto de la foto del cajero?' });

      const second = await client.messages.create({
        model,
        max_tokens: 512,
        system: VERIFY_PROMPT,
        tools: [verifyTool],
        tool_choice: { type: 'tool', name: 'report_match' },
        messages: [{ role: 'user', content }],
      });
      addUsage(usage, second.usage, model);
      candidates = applyVerdict(pass1.candidates, verdictSchema.parse(toolInput(second, 'report_match')), catalog);
    } catch (err) {
      // A catalog photo the API can't fetch, or a bad answer: fall back to the
      // shortlist as unverified options, never to an error at the register.
      logger.warn({ err }, 'product identifier: visual check failed; showing the shortlist unverified');
    }
  }

  logger.info({
    model, catalog: catalog.length, passes, shortlist: pass1.candidates.length, photos: withPhoto.length,
    top: candidates[0] ?? null, ms: Date.now() - started, msPass1: t1,
    input: usage.inputTokens, output: usage.outputTokens,
    cacheRead: first.usage.cache_read_input_tokens ?? 0,
  }, 'product identifier usage');

  return { ...pass1, candidates, usage, passes };
}
