-- Contract step, shipped only after no deployed version reads or writes orders.state.
SET lock_timeout = '2s';
-- migration-lint: allow drop-column reason: contract step; release 2026.01.3 and later never touch orders.state
ALTER TABLE orders DROP COLUMN state;
