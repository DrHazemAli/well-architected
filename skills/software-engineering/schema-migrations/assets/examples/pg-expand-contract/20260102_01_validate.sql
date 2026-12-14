-- Runs after the backfill job has filled orders.status for every row.
-- VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE: reads and writes continue.
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk;
ALTER TABLE orders VALIDATE CONSTRAINT orders_status_not_null;

SET lock_timeout = '2s';
-- The validated CHECK proves no NULLs, so SET NOT NULL skips the full-table scan.
ALTER TABLE orders ALTER COLUMN status SET NOT NULL;
