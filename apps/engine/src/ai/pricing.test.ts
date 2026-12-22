import { describe, it, expect } from 'vitest';
import { costUsd, priceFor } from './pricing.js';

describe('AI pricing', () => {
  it('prices a Haiku 5.5 reply with cache reads and writes', () => {
    // 2k uncached + 600 out + 1k written + 10k read
    expect(costUsd('claude-haiku-5-5', { inputTokens: 2000, outputTokens: 600, cacheWriteTokens: 1000, cacheReadTokens: 10000 }))
      .toBeCloseTo((2000 * 0.10 + 600 * 0.50 + 1000 * 0.125 + 10000 * 0.01) / 1e6, 12);
  });

  it('Sonnet 5 is $2/$10', () => {
    expect(costUsd('claude-sonnet-5', { inputTokens: 1e6, outputTokens: 1e6 })).toBeCloseTo(12, 9);
  });

  it('resolves dated snapshot ids to their base model', () => {
    expect(priceFor('claude-haiku-4-5-20251001')).toEqual(priceFor('claude-haiku-4-5'));
  });

  it('prices unknown models high, never free', () => {
    expect(priceFor('claude-made-up').input).toBeGreaterThanOrEqual(3);
  });
});
