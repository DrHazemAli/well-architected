SET lock_timeout = '2s';
-- migration-lint: allow drop-column
ALTER TABLE orders DROP COLUMN legacy_flags;
