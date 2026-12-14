-- A typical "it worked on my laptop" migration for a busy orders table.
-- No lock_timeout: any blocked statement below waits forever and queues traffic behind it.
CREATE INDEX orders_created_at_idx ON orders (created_at);
ALTER TABLE orders ADD COLUMN public_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE orders ADD COLUMN region text NOT NULL;
ALTER TABLE orders ADD CONSTRAINT orders_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id);
ALTER TABLE orders ALTER COLUMN amount TYPE numeric(12,2);
ALTER TABLE orders RENAME COLUMN state TO status;
ALTER TABLE orders ALTER COLUMN status SET NOT NULL;
UPDATE orders SET region = 'eu' WHERE region IS NULL;
