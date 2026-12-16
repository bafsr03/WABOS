import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { config } from '../config.js';
import { logger } from '../logger.js';

// The register's camera. The cashier points the phone at a product, and this
// says which catalog item it is. Two signals, in order of trust:
//
//   1. A barcode or SKU legible in the photo — an exact string match against
//      products.sku is a fact, not a guess, so it always ranks first.
//   2. What the model sees — matched by name/description against the catalog.
//
// The model only ever picks from the ids we hand it, and resolveIdentification
// throws away anything else, so a hallucinated id can never reach the cart.

const client = config.anthropicApiKey ? new Anthropic({ apiKey: config.anthropicApiKey, maxRetries: 4 }) : null;

export function isIdentifierAvailable(): boolean {
  return client !== null;
}

export interface CatalogEntry { id: number; name: string; sku: string | null; category: string }

export interface RawIdentification {
  code: string | null;
  description: string;
  matches: { product_id: number; confidence: number }[];
}

export interface Candidate { productId: number; confidence: number }

export interface Identification {
  candidates: Candidate[];
  code: string | null;
  description: string;
}

const MAX_CATALOG = 2000;
const MAX_CANDIDATES = 3;
const MIN_CONFIDENCE = 0.35;

const rawSchema = z.object({
  code: z.string().nullable(),
  description: z.string().default(''),
  matches: z.array(z.object({
    product_id: z.number().int(),
    confidence: z.number().min(0).max(1),
  })).default([]),
});

const SYSTEM_PROMPT = `You are the product recognizer of a point-of-sale register in a small shop in Peru. The cashier photographs ONE product with a phone, and you say which item of the shop's catalog it is. The catalog is given below as lines of the form "#<id> | <name> | sku: <sku> | <category>".

## How to decide
- Read every visible text on the product: brand, product name, flavor/variant, size or weight (e.g. "500 ml", "1 L", "90 g"), and color. Match those against catalog names. Size and variant matter: "Coca-Cola 500 ml" and "Coca-Cola 1.5 L" are different products — only pick the one whose size you can actually see, and lower confidence if the size is not visible.
- If a barcode number (EAN-13, EAN-8, UPC — the digits printed under the bars) or a SKU/code label is clearly legible, transcribe it digit by digit in "code". Never guess digits; if any digit is unreadable, report code as null.
- Only return product ids that appear in the catalog. Never invent an id.
- Return up to 3 matches, best first. confidence is 0 to 1: 0.9+ when the name AND variant/size clearly match one catalog line; 0.5-0.8 when the product type matches but the exact variant is uncertain; below 0.4 when it is only a loose guess. If nothing in the catalog plausibly matches, return an empty matches list.
- description: a short Spanish description of what the photo shows (brand + product + size if visible), at most 8 words, e.g. "Inca Kola botella 500 ml". The cashier will use it to search by hand if no match is right.

If the photo is not a product (a person, a blurry frame, a screen of text), return an empty matches list and describe what you see.

Always respond by calling the report_identification tool exactly once.`;

const reportTool: Anthropic.Tool = {
  name: 'report_identification',
  description: 'Report which catalog product the photo shows.',
  input_schema: {
    type: 'object' as const,
    properties: {
      code: { type: ['string', 'null'], description: 'Barcode digits or SKU text, only if fully legible.' },
      description: { type: 'string', description: 'Short Spanish description of the photo, max 8 words.' },
      matches: {
        type: 'array',
        maxItems: MAX_CANDIDATES,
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
    required: ['code', 'description', 'matches'],
  },
};

function catalogText(catalog: CatalogEntry[]): string {
  const lines = catalog.slice(0, MAX_CATALOG).map((p) =>
    `#${p.id} | ${p.name.replace(/\s+/g, ' ').trim()}${p.sku ? ` | sku: ${p.sku.trim()}` : ''}${p.category ? ` | ${p.category}` : ''}`);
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

// Pure: everything the model said, reduced to what is safe to show the cashier.
export function resolveIdentification(raw: RawIdentification, catalog: CatalogEntry[]): Identification {
  const known = new Set(catalog.map((p) => p.id));
  const seen = new Set<number>();
  const candidates: Candidate[] = [];

  const code = raw.code && raw.code.trim() ? raw.code.trim() : null;
  if (code) {
    const hit = skuMatch(code, catalog);
    if (hit) { candidates.push({ productId: hit.id, confidence: 1 }); seen.add(hit.id); }
  }

  const ranked = [...raw.matches].sort((a, b) => b.confidence - a.confidence);
  for (const m of ranked) {
    if (candidates.length >= MAX_CANDIDATES) break;
    if (!known.has(m.product_id) || seen.has(m.product_id)) continue;
    if (m.confidence < MIN_CONFIDENCE) continue;
    candidates.push({ productId: m.product_id, confidence: Math.round(m.confidence * 100) / 100 });
    seen.add(m.product_id);
  }

  return { candidates, code, description: raw.description.trim() };
}

const SUPPORTED_MEDIA = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
type SupportedMedia = (typeof SUPPORTED_MEDIA)[number];

export async function identifyProduct(
  imgBase64: string,
  mime: string,
  catalog: CatalogEntry[],
): Promise<Identification & { usage: { inputTokens: number; outputTokens: number } }> {
  if (!client) throw new Error('ANTHROPIC_API_KEY not configured');
  const mediaType = (SUPPORTED_MEDIA as readonly string[]).includes(mime) ? (mime as SupportedMedia) : 'image/jpeg';

  const response = await client.messages.create({
    model: config.aiVisionModel,
    max_tokens: 512,
    // Two blocks: the fixed instructions, then this shop's catalog. The cache
    // breakpoint sits on the catalog so a cashier scanning item after item
    // re-reads both from cache (when the catalog is long enough to be cached).
    system: [
      { type: 'text', text: SYSTEM_PROMPT },
      { type: 'text', text: catalogText(catalog), cache_control: { type: 'ephemeral' } },
    ],
    tools: [reportTool],
    tool_choice: { type: 'tool', name: 'report_identification' },
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: imgBase64 } },
        { type: 'text', text: '¿Qué producto del catálogo es este?' },
      ],
    }],
  });

  const u = response.usage;
  const inputTokens = u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
  logger.info({
    model: config.aiVisionModel, catalog: catalog.length,
    input: u.input_tokens, output: u.output_tokens,
    cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0,
  }, 'product identifier usage');

  const toolBlock = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
  if (!toolBlock) throw new Error('identifier returned no tool call');
  const raw = rawSchema.parse(toolBlock.input);
  return { ...resolveIdentification(raw, catalog), usage: { inputTokens, outputTokens: u.output_tokens } };
}
