-- Own migration file: CREATE INDEX CONCURRENTLY cannot run inside a transaction block,
-- so configure the migration tool to run this file without one.
CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_status_idx ON orders (status);
