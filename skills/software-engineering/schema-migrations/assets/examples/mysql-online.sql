-- MySQL 8 InnoDB: name the algorithm and lock so the server refuses instead of copying.
SET SESSION lock_wait_timeout = 5;
ALTER TABLE orders ADD COLUMN status VARCHAR(32) NULL, ALGORITHM=INSTANT;
ALTER TABLE orders ADD INDEX orders_status_idx (status), ALGORITHM=INPLACE, LOCK=NONE;
-- note was VARCHAR(40) utf8mb4 (max 160 bytes). VARCHAR(60) is max 240 bytes: still one length byte,
-- so the in-place path applies; if it did not, LOCK=NONE/INPLACE makes MySQL refuse instead of copying.
ALTER TABLE orders MODIFY COLUMN note VARCHAR(60) NULL, ALGORITHM=INPLACE, LOCK=NONE;
