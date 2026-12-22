-- Signup attribution. Until now a new business arrived with no record of where
-- it came from, so no marketing channel could ever be evaluated: the admin
-- console could say "12 signups this week" but never "9 of them came from the
-- demo number". These columns are written once, at business creation, and never
-- updated — first touch is what we're attributing.
--
-- All nullable: every existing row, plus every signup that arrives with no
-- query string at all (direct traffic), legitimately has nothing to record.

ALTER TABLE businesses ADD COLUMN IF NOT EXISTS utm_source   TEXT;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS utm_medium   TEXT;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS utm_campaign TEXT;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS utm_content  TEXT;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS utm_term     TEXT;
-- Document referrer (external site) and the first page of the session. Between
-- them they cover the channels that carry no UTM at all — an Instagram bio tap,
-- a WhatsApp forward, an organic search result.
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS referrer     TEXT;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS landing_path TEXT;

-- The admin console groups by source; everything else reads it per-row.
CREATE INDEX IF NOT EXISTS idx_businesses_utm_source ON businesses (utm_source);
