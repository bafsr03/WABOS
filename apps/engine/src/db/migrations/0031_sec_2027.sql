-- Security review 2027.
-- 1. Proof that an address belongs to its user: Google sign-in or a completed
--    password reset. Accounts that already exist keep working as they do today.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at BIGINT;
UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL;

-- 2. Webhook ordering: when the provider last changed / created the linked subscription.
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS subscription_updated_at BIGINT;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS subscription_created_at BIGINT;

-- 3. A person with two shops is ONE Lemon Squeezy customer with two
--    subscriptions. What must be unique is the subscription, not the customer.
DROP INDEX IF EXISTS idx_businesses_billing_customer;
CREATE UNIQUE INDEX IF NOT EXISTS idx_businesses_billing_subscription
  ON businesses (billing_subscription_id) WHERE billing_subscription_id IS NOT NULL;
