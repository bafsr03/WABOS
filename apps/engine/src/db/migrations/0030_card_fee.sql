-- The default card commission shipped as 0.35 (%), ten times too low: a S/ 246.50
-- card sale discounted S/ 0.86 instead of ~S/ 8.63. No processor charges 0.35%, so
-- that exact number on the built-in 'card' method is always our typo, never a rate
-- a shop chose. Any other rate is the shop's own and is left alone.

-- 1. Shops that saved their payment methods, which stored the bad default with them.
--    Matched as text (the dashboard writes this JSON) so a malformed value can't
--    abort the migration and keep the engine from booting.
UPDATE settings
   SET value = regexp_replace(value,
         '("id":"card","label":"(?:[^"\\]|\\.)*","fee_pct":)0\.35(?=[,}])', '\13.5')
 WHERE key = 'sales_payment_methods';

-- 2. Card sales already recorded with it. The fee is a snapshot on each sale, so
--    the history, the daily close and the net profit stay wrong until it is redone.
--    Same rounding as createSale(). Totals, cash and stock are not touched.
UPDATE sales
   SET fee_pct    = 3.5,
       fee_amount = floor(total * 3.5 / 100 * 100 + 0.5) / 100,
       net        = floor((total - floor(total * 3.5 / 100 * 100 + 0.5) / 100) * 100 + 0.5) / 100
 WHERE payment_method = 'card' AND fee_pct = 0.35;
