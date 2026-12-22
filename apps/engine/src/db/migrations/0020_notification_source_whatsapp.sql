-- A fourth way for a real Yape/Plin alert to reach the ledger: the owner simply
-- forwards the notification to their own business number on WhatsApp.
--
-- It needs no app, no automation and no IMAP, and it is the only bridge that
-- works on an iPhone with nothing installed — so it is the fallback that makes
-- the feature usable for everyone while the automated paths are being set up.
ALTER TABLE payment_notifications DROP CONSTRAINT IF EXISTS payment_notifications_source_check;
ALTER TABLE payment_notifications ADD CONSTRAINT payment_notifications_source_check
  CHECK (source IN ('email', 'webhook', 'manual', 'whatsapp'));
