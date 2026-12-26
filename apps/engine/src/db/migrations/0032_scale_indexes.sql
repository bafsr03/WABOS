-- The tables every screen reads, by shop. Without these each request read all shops' rows.
CREATE INDEX IF NOT EXISTS idx_products_business ON products(business_id, sku);
CREATE INDEX IF NOT EXISTS idx_conversations_business ON conversations(business_id);
CREATE INDEX IF NOT EXISTS idx_charges_business ON charges(business_id);
CREATE INDEX IF NOT EXISTS idx_receipts_business ON receipts(business_id);
