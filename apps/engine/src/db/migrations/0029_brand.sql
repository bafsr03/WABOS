-- One brand per store. document_profiles already held the logo and the name the
-- nota de venta prints; the look of the carta digital joins it, so Ajustes →
-- Marca is the only place where a store edits how it presents itself.
ALTER TABLE document_profiles
  ADD COLUMN IF NOT EXISTS tagline        text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS badge          text NOT NULL DEFAULT '',        -- short label next to the name: "1999"
  ADD COLUMN IF NOT EXISTS color          text NOT NULL DEFAULT '#D6282F',
  ADD COLUMN IF NOT EXISTS accent         text,                            -- NULL = use color
  ADD COLUMN IF NOT EXISTS theme          text NOT NULL DEFAULT 'light'   CHECK (theme IN ('light','dark')),
  ADD COLUMN IF NOT EXISTS font           text NOT NULL DEFAULT 'moderna' CHECK (font IN ('moderna','audaz','elegante')),
  ADD COLUMN IF NOT EXISTS background     text NOT NULL DEFAULT 'liso'    CHECK (background IN ('liso','cuadros','puntos','diagonal','foto')),
  ADD COLUMN IF NOT EXISTS layout         text NOT NULL DEFAULT 'fotos'   CHECK (layout IN ('fotos','cuadricula','lista')),
  ADD COLUMN IF NOT EXISTS background_url text,
  ADD COLUMN IF NOT EXISTS cover_url      text,
  ADD COLUMN IF NOT EXISTS instagram      text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS facebook       text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS tiktok         text NOT NULL DEFAULT '';

-- What stores already set on their carta moves over. The old columns stay for
-- now (unused), so the previous version still runs if we have to go back.
INSERT INTO document_profiles (business_id) SELECT business_id FROM cartas ON CONFLICT DO NOTHING;
UPDATE document_profiles p SET
  trade_name = CASE WHEN p.trade_name = '' THEN c.title ELSE p.trade_name END,
  address    = CASE WHEN p.address = '' THEN c.address ELSE p.address END,
  tagline = c.tagline, color = c.color, theme = c.theme, font = c.font, cover_url = c.cover_url,
  instagram = c.instagram, facebook = c.facebook, tiktok = c.tiktok
FROM cartas c WHERE c.business_id = p.business_id;

-- The promotions of the day are content, not brand: they stay on the carta.
ALTER TABLE cartas
  ADD COLUMN IF NOT EXISTS notice_moving boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS promo_title   text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS promo_text    text NOT NULL DEFAULT '';
