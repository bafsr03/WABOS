-- Carta digital: one public, branded page per store (Pro). The page is drawn
-- from the live catalog; this table only holds what the catalog doesn't know.
-- The logo is NOT here: it is document_profiles.logo, shared with the nota de
-- venta, so a store uploads it once.
CREATE TABLE IF NOT EXISTS cartas (
  business_id        bigint PRIMARY KEY REFERENCES businesses(id),
  slug               text    NOT NULL,
  published          boolean NOT NULL DEFAULT false,
  -- Opens the page before it is published. Random, never shown publicly.
  preview_token      text    NOT NULL,
  title              text    NOT NULL DEFAULT '',   -- empty = the store's name
  tagline            text    NOT NULL DEFAULT '',
  notice             text    NOT NULL DEFAULT '',   -- promo strip at the top
  color              text    NOT NULL DEFAULT '#D6282F',
  theme              text    NOT NULL DEFAULT 'light'  CHECK (theme IN ('light','dark')),
  font               text    NOT NULL DEFAULT 'moderna' CHECK (font IN ('moderna','audaz','elegante')),
  cover_url          text,
  phone              text    NOT NULL DEFAULT '',   -- empty = the connected WhatsApp
  address            text    NOT NULL DEFAULT '',
  instagram          text    NOT NULL DEFAULT '',
  facebook           text    NOT NULL DEFAULT '',
  tiktok             text    NOT NULL DEFAULT '',
  delivery           boolean NOT NULL DEFAULT true,
  pickup             boolean NOT NULL DEFAULT true,
  delivery_note      text    NOT NULL DEFAULT '',
  -- 7 entries, Sunday first: null = closed, {"open":"17:30","close":"22:45"}.
  -- NULL = the store never set hours, so it always takes orders.
  hours              jsonb,
  orders_after_hours boolean NOT NULL DEFAULT false,
  category_order     jsonb   NOT NULL DEFAULT '[]'::jsonb,
  updated_at         bigint  NOT NULL DEFAULT (extract(epoch from now())::bigint)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cartas_slug ON cartas (slug);

-- `active` already means "the store sells this" (POS and AI included), so hiding
-- a product from the carta needs its own flag.
ALTER TABLE products ADD COLUMN IF NOT EXISTS carta_visible boolean NOT NULL DEFAULT true;
-- What the customer picks on the carta (presa, cremas, adicionales):
--   [{"name":"Cremas","required":false,"max":0,"choices":[{"name":"Ají","price":0}]}]
-- max 0 = as many as they want.
ALTER TABLE products ADD COLUMN IF NOT EXISTS carta_options jsonb NOT NULL DEFAULT '[]'::jsonb;
