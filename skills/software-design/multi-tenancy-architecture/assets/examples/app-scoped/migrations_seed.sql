-- Inserts name the tenant column explicitly.
INSERT INTO customers (tenant_id, id, name) VALUES (:tenant_id, :id, :name);

-- Cross-tenant maintenance job, reviewed and approved.
-- tenant-scope: allow reason: nightly retention job runs as the platform operator, ticket OPS-4120
DELETE FROM audit_events WHERE created_at < now() - interval '400 days';
