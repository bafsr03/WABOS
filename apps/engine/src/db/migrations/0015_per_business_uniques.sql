-- Two unique indexes predate multi-tenancy and are still global, so one shop's
-- data can block another's:
--   * receipts(provider, operation_number) — shop B could never verify a receipt
--     whose operation number shop A had already verified.
--   * payment_notifications(source, external_id) — two shops receiving the same
--     webhook id would silently lose one notification.
--
-- Prepending business_id only ever relaxes a unique key: any set unique on
-- (provider, operation_number) is trivially unique on
-- (business_id, provider, operation_number). So these can never fail on live
-- data, whatever is already in the table.

DROP INDEX IF EXISTS idx_receipts_opnum;
CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_opnum
  ON receipts (business_id, provider, operation_number)
  WHERE operation_number IS NOT NULL AND outcome IN ('auto_verified','manual_verified');

DROP INDEX IF EXISTS idx_paynotif_external;
CREATE UNIQUE INDEX IF NOT EXISTS idx_paynotif_external
  ON payment_notifications (business_id, source, external_id);
