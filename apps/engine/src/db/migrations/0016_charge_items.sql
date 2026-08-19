-- A charge knew an amount, never what was sold, so the sale it becomes when paid
-- carried no line items, no cost and moved no stock. Charges the AI raises from
-- the catalog can now carry the lines behind the total:
--   [{"productId": 12, "name": "Polo rojo", "qty": 2, "unitPrice": 35}]
-- NULL means "no line detail" and stays distinguishable from an empty array, so
-- the lineless path remains the honest fallback rather than a failure.
ALTER TABLE charges ADD COLUMN IF NOT EXISTS items jsonb;
