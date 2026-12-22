-- Meter what Anthropic actually bills. input_tokens only counts UNCACHED input;
-- cache writes (1.25x) and cache reads (0.1x / 0.05x) are reported separately,
-- and the price depends on which model answered. cost_usd is computed per call
-- with that call's model (ai/pricing.ts) so /admin no longer guesses.
-- Existing rows keep cost_usd = 0 and are estimated from tokens as before.
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS cache_write_tokens bigint NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS cache_read_tokens bigint NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS cost_usd double precision NOT NULL DEFAULT 0;
