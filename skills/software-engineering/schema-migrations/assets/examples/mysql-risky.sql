-- MySQL 8 InnoDB migration that blocks writes or breaks running code.
ALTER TABLE orders MODIFY COLUMN amount DECIMAL(12,2) NOT NULL;
ALTER TABLE orders ADD CONSTRAINT orders_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id);
ALTER TABLE orders CHANGE COLUMN state status VARCHAR(32) NULL;
ALTER TABLE orders ADD COLUMN region VARCHAR(8) NOT NULL, ALGORITHM=COPY;
RENAME TABLE order_items TO order_lines;
