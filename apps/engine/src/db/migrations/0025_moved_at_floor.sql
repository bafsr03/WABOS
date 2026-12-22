-- stock_movements.moved_at defaulted to extract(epoch from now())::bigint, and a
-- ::bigint cast ROUNDS (12.6s → 13). Receptions stamp moved_at from the app clock
-- with Math.floor (12.6s → 12), so in the second half of any second a sale could
-- sort AFTER a reception made later, and the kardex read entry, entry, sale.
-- Truncate like the app does so both clocks agree.
ALTER TABLE stock_movements
  ALTER COLUMN moved_at SET DEFAULT (floor(extract(epoch from now())))::bigint;
