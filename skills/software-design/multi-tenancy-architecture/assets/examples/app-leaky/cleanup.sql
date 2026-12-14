-- Missing tenant filter on a delete, and an insert that never sets the tenant.
DELETE FROM order_items WHERE order_id = 42;
INSERT INTO orders (id, customer_id, total) VALUES (1001, 7, 99.50);
UPDATE orders SET tenant_id = 'b7' WHERE id = 1001 AND tenant_id = 'a1';
SELECT id FROM audit_events WHERE action = 'login';
-- tenant-scope: allow
SELECT count(*) FROM orders;
