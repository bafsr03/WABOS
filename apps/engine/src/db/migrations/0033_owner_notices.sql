-- Things the platform owner must hear about (contact messages, signups, plans
-- ending). ops/watchdog.sh emails the unsent ones every minute.
CREATE TABLE IF NOT EXISTS owner_notices (
  id         bigserial PRIMARY KEY,
  dedupe     text UNIQUE,
  text       text NOT NULL,
  created_at bigint NOT NULL DEFAULT (extract(epoch from now())::bigint),
  sent_at    bigint
);
CREATE INDEX IF NOT EXISTS idx_owner_notices_unsent ON owner_notices(id) WHERE sent_at IS NULL;

-- Plans paid by Yape or bank transfer, activated by hand in /admin.
CREATE TABLE IF NOT EXISTS manual_payments (
  id               bigserial PRIMARY KEY,
  business_id      bigint REFERENCES businesses(id) ON DELETE SET NULL,
  tier             text NOT NULL,
  months           int NOT NULL,
  amount           double precision NOT NULL,
  operation_number text NOT NULL,
  period_end       bigint NOT NULL,
  created_by       bigint REFERENCES users(id) ON DELETE SET NULL,
  created_at       bigint NOT NULL DEFAULT (extract(epoch from now())::bigint)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_manual_payments_operation ON manual_payments(operation_number);
