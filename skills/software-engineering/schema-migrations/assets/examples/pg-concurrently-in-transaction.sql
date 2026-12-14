-- The server rejects this: CREATE INDEX CONCURRENTLY inside BEGIN ... COMMIT.
BEGIN;
SET LOCAL lock_timeout = '2s';
CREATE INDEX CONCURRENTLY orders_customer_idx ON orders (customer_id);
COMMIT;
