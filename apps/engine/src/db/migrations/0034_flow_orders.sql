-- One month of a plan, paid on Flow's page (Yape, Plin, card). Saved before the
-- customer leaves; the plan starts when Flow says it is paid.
CREATE TABLE IF NOT EXISTS flow_orders (
  id          text PRIMARY KEY,
  business_id bigint REFERENCES businesses(id) ON DELETE SET NULL,
  tier        text NOT NULL,
  amount      double precision NOT NULL,
  token       text UNIQUE,
  created_at  bigint NOT NULL DEFAULT (extract(epoch from now())::bigint),
  paid_at     bigint,
  checked_at  bigint
);
CREATE INDEX IF NOT EXISTS idx_flow_orders_open ON flow_orders(created_at) WHERE paid_at IS NULL;
