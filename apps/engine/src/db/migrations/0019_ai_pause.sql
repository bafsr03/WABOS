-- Owner take-over.
--
-- Until now, an owner replying from their OWN phone did not stop the AI: the
-- message was stored but conversations.mode stayed 'ai', so the AI answered
-- over the owner on the customer's next message. Replying from the dashboard
-- DID pause it, so the two paths disagreed.
--
-- ai_paused_at records that the pause was automatic (the owner started typing)
-- rather than a deliberate human decision. Only automatic pauses resume on
-- their own; a conversation a person deliberately took over -- the inbox
-- toggle, handoff_to_human, the receipt review handoff -- keeps this NULL and
-- stays human until a person says otherwise. A customer who asked for a human
-- must not get the bot back in an hour.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS ai_paused_at bigint;

-- The resume sweep looks for exactly these rows, across all tenants.
CREATE INDEX IF NOT EXISTS idx_conversations_ai_paused
  ON conversations (ai_paused_at) WHERE ai_paused_at IS NOT NULL;
