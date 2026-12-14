-- Expand step for renaming orders.state -> orders.status (expand/contract).
-- Runs before the app version that writes both columns is deployed.
SET lock_timeout = '2s';

-- Nullable, no default: metadata-only change; brief ACCESS EXCLUSIVE lock.
ALTER TABLE orders ADD COLUMN status text;

-- Constant default on PostgreSQL 11+: stored in the catalog, no table rewrite.
ALTER TABLE orders ADD COLUMN priority smallint NOT NULL DEFAULT 0;

-- A brand-new table: nothing reads it yet, so plain CREATE INDEX is fine.
CREATE TABLE order_status_history (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id   bigint NOT NULL,
    status     text   NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_status_history_order_id_idx ON order_status_history (order_id);
