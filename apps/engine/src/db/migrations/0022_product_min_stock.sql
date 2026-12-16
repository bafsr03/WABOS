-- Per-product minimum stock (stock mínimo / punto de reposición). NULL means
-- "use the business-wide threshold" (setting inventory_low_stock_threshold), so
-- every existing product keeps behaving exactly as before.
ALTER TABLE products ADD COLUMN IF NOT EXISTS min_stock integer
  CHECK (min_stock IS NULL OR min_stock >= 0);
