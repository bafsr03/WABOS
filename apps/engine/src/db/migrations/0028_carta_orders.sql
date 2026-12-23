-- Orders sent from the carta digital. The page registers the order here under a
-- short code, and the customer's WhatsApp message carries that code. When the
-- message arrives the row is consumed (deleted) and becomes a charge. Orders
-- that are never sent hold a name and an address, so they are purged after 2 days.
CREATE TABLE IF NOT EXISTS carta_orders (
  business_id  bigint NOT NULL REFERENCES businesses(id),
  code         text   NOT NULL,
  -- Priced by the server: {name, mode, address, reference, currency, subtotal, fee, items:[...]}
  data         jsonb  NOT NULL,
  -- Letters and digits of the message we wrote, to notice when it was edited.
  message_key  text   NOT NULL,
  created_at   bigint NOT NULL DEFAULT (extract(epoch from now())::bigint),
  PRIMARY KEY (business_id, code)
);
CREATE INDEX IF NOT EXISTS idx_carta_orders_created ON carta_orders (created_at);

ALTER TABLE charges ADD COLUMN IF NOT EXISTS order_code    text;
-- 'delivery' | 'pickup'; NULL = not known (every charge that isn't a carta order).
ALTER TABLE charges ADD COLUMN IF NOT EXISTS delivery_mode text;
-- What the owner has to settle before the customer is told how much to pay:
-- 'delivery' (its cost) or 'edited' (the customer changed the message). NULL = nothing.
ALTER TABLE charges ADD COLUMN IF NOT EXISTS needs_confirm text CHECK (needs_confirm IN ('delivery', 'edited'));
-- One charge per order, even if the customer sends the message twice.
CREATE UNIQUE INDEX IF NOT EXISTS idx_charges_order_code ON charges (business_id, order_code) WHERE order_code IS NOT NULL;

-- NULL = the store confirms the delivery cost order by order.
ALTER TABLE cartas ADD COLUMN IF NOT EXISTS delivery_fee double precision;
ALTER TABLE cartas ADD COLUMN IF NOT EXISTS auto_orders  boolean NOT NULL DEFAULT true;
