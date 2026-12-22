-- Delivery details, captured on the charge.
--
-- Until now nothing in the schema knew what an address was: a customer who
-- typed one was leaving it loose in the chat for the owner to scroll back and
-- find, and it never reached the register or the daily digest. For a business
-- whose whole model is "vendo por WhatsApp y mando por delivery" that is the
-- half of the order that actually matters in the morning.
--
-- On charges rather than contacts on purpose: the same customer orders to their
-- house one week and to their work the next, and the address belongs to the
-- order, not to the person.
ALTER TABLE charges ADD COLUMN IF NOT EXISTS delivery_address   text;
-- In Peru "la referencia" (a landmark: "frente al parque, portón azul") is its
-- own field on every checkout, and couriers rely on it more than the address.
ALTER TABLE charges ADD COLUMN IF NOT EXISTS delivery_reference text;
-- Set when the AI asked, so it never asks twice for the same order and the
-- payments screen can show what is still waiting on an address.
ALTER TABLE charges ADD COLUMN IF NOT EXISTS delivery_asked_at  bigint;

ALTER TABLE sales ADD COLUMN IF NOT EXISTS delivery_address   text;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS delivery_reference text;
