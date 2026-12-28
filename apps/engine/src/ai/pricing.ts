// USD per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing
// (checked 2026-12-21). Cache writes are the 5-minute TTL (1.25x input); cache
// reads are 0.1x input except Sonnet/Opus 5.5+ (0.05x). Haiku 5.5 prices are for
// prompts up to 100k tokens — ours are far below that.
export interface ModelPrice { input: number; output: number; cacheWrite: number; cacheRead: number }

const PRICES: Record<string, ModelPrice> = {
  'claude-haiku-5-5': { input: 0.10, output: 0.50, cacheWrite: 0.125, cacheRead: 0.01 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.10 },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.10 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.10 },
  'claude-sonnet-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.20 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.30 },
};

// Unknown model → price it as Sonnet 4.6 (the most expensive we might run), so a
// typo'd override over-reports cost instead of hiding it.
const FALLBACK = PRICES['claude-sonnet-4-6'];

/** Models a shop may choose. Anything else would be billed to us unmetered. */
export const isAllowedModel = (model: string): boolean => model in PRICES;

export function priceFor(model: string): ModelPrice {
  if (PRICES[model]) return PRICES[model];
  // Dated snapshots: 'claude-haiku-4-5-20251001' → 'claude-haiku-4-5'.
  const base = model.replace(/-\d{8}$/, '');
  return PRICES[base] ?? FALLBACK;
}

export interface TokenUsage { inputTokens: number; outputTokens: number; cacheWriteTokens?: number; cacheReadTokens?: number }

export function costUsd(model: string, u: TokenUsage): number {
  const p = priceFor(model);
  return (
    u.inputTokens * p.input +
    u.outputTokens * p.output +
    (u.cacheWriteTokens ?? 0) * p.cacheWrite +
    (u.cacheReadTokens ?? 0) * p.cacheRead
  ) / 1e6;
}

// Pull the four counters off an Anthropic response's usage block.
export function usageOf(u: { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null }): Required<TokenUsage> {
  return {
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
  };
}
