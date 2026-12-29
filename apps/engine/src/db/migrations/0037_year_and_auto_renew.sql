-- A payment can cover a year. A charge we make by ourselves says which end date it
-- renews (renews_end) and which try it is, so the same month is never charged twice.
ALTER TABLE flow_orders ADD COLUMN IF NOT EXISTS months integer NOT NULL DEFAULT 1;
ALTER TABLE flow_orders ADD COLUMN IF NOT EXISTS renews_end bigint;
ALTER TABLE flow_orders ADD COLUMN IF NOT EXISTS attempt integer;
ALTER TABLE flow_orders ADD COLUMN IF NOT EXISTS failed_at bigint;
CREATE UNIQUE INDEX IF NOT EXISTS idx_flow_orders_renewal ON flow_orders (business_id, renews_end, attempt) WHERE renews_end IS NOT NULL;

-- The Yape or card a shop linked on Flow's page. Flow keeps it; we only keep Flow's id.
CREATE TABLE IF NOT EXISTS flow_customers (
  business_id    bigint PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id    text NOT NULL,
  auto_renew     boolean NOT NULL DEFAULT false,
  tier           text,              -- what they agreed to pay per month, and for which plan
  amount         double precision,
  label          text,
  register_token text UNIQUE,
  registering_at bigint,
  linked_at      bigint
);
