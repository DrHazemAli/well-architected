# DDL lock and rewrite reference

What common schema changes cost on a live table, and the safe recipe for each. Every row is taken
from the official documentation listed at the end; check the page for your exact version before
relying on a row, and rehearse on a production-sized copy.

## PostgreSQL

Lock modes, weakest relevant first. Only ACCESS EXCLUSIVE blocks a plain `SELECT`.

| Lock | Blocks | Taken by (examples) |
|---|---|---|
| SHARE UPDATE EXCLUSIVE | Other schema changes, `VACUUM`; not reads or writes | `CREATE INDEX CONCURRENTLY`, `VALIDATE CONSTRAINT`, `ALTER TABLE ... SET STATISTICS` |
| SHARE | Writes (`INSERT`/`UPDATE`/`DELETE`) | `CREATE INDEX` without `CONCURRENTLY` |
| SHARE ROW EXCLUSIVE | Writes; self-exclusive | `ADD FOREIGN KEY` (on both tables), `CREATE TRIGGER` |
| ACCESS EXCLUSIVE | Everything, including `SELECT` | Most `ALTER TABLE` forms, `DROP INDEX`, `DROP TABLE`, `TRUNCATE` |

| Change | Cost on an existing table | Safe recipe |
|---|---|---|
| Add index | SHARE for the whole build | `CREATE INDEX CONCURRENTLY` (own file, no transaction); on failure drop the INVALID index and retry |
| Drop index | ACCESS EXCLUSIVE | `DROP INDEX CONCURRENTLY` (one index, no `CASCADE`, no transaction block) |
| Add nullable column, no default | Brief ACCESS EXCLUSIVE, catalog only | Safe with `lock_timeout` |
| Add column with constant default | 11+: catalog only. 10 and earlier: full rewrite | Constant default on 11+; otherwise nullable + batched backfill |
| Add column with volatile default (`clock_timestamp()`, `random()`, `gen_random_uuid()`), identity, stored generated, serial | Rewrite of table and indexes under ACCESS EXCLUSIVE | Add nullable, backfill in batches, then set the default for new rows |
| Add `NOT NULL` column without default | Fails if the table has rows | Add nullable or with a constant default, backfill, then enforce |
| `SET NOT NULL` | Full scan under ACCESS EXCLUSIVE | 12+: `CHECK (col IS NOT NULL) NOT VALID` → `VALIDATE CONSTRAINT` → `SET NOT NULL` (scan skipped) → optionally drop the CHECK |
| Add foreign key | Scan under SHARE ROW EXCLUSIVE on both tables | `ADD CONSTRAINT ... NOT VALID`, later `VALIDATE CONSTRAINT` (SHARE UPDATE EXCLUSIVE, plus ROW SHARE on the referenced table) |
| Add CHECK | Scan under ACCESS EXCLUSIVE | `NOT VALID`, later `VALIDATE CONSTRAINT` |
| Add primary key / unique | Index build under ACCESS EXCLUSIVE | `CREATE UNIQUE INDEX CONCURRENTLY`, then `ADD CONSTRAINT name PRIMARY KEY USING INDEX idx` |
| Change column type | Usually rewrite of table and indexes; no rewrite when the old type is binary coercible (for example `varchar` to `text`) | New column, dual-write, backfill, switch readers, drop old |
| Rename column or table | Catalog only, but running code breaks | Expand/contract (see below) |
| Drop column | Catalog only (space reclaimed over time as rows are updated), but running code breaks | Contract step only |

Session settings for a migration (PostgreSQL):

```sql
SET lock_timeout = '2s';         -- give up on a lock wait; the deploy retries the file
SET statement_timeout = '15min'; -- optional upper bound; keep it larger than lock_timeout
```

`lock_timeout` applies to each lock acquisition separately and defaults to 0 (no limit). Setting
it larger than or equal to a non-zero `statement_timeout` is pointless, because the statement
timeout fires first. Do not set it in `postgresql.conf`; it would affect every session.

## MySQL 8.0 (InnoDB)

From the online DDL operations table. "Concurrent DML" means reads and writes continue.

| Change | Instant | In place | Rebuilds | Concurrent DML | Safe recipe |
|---|---|---|---|---|---|
| Add secondary index | No | Yes | No | Yes | `ALGORITHM=INPLACE, LOCK=NONE` |
| Add column | Yes (default since 8.0.12; any position since 8.0.29) | Yes | No | Yes | `ALGORITHM=INSTANT` |
| Drop column | Yes (default since 8.0.29) | Yes | Yes (unless INSTANT) | Yes | Contract step only; `ALGORITHM=INSTANT` |
| Rename column | Yes (since 8.0.28) | Yes | No | Yes | Expand/contract; same type and nullability keeps it online |
| Change data type | No | No | Yes | No | New column + backfill + switch |
| Make column NOT NULL | No | Yes | Yes | Yes | Requires strict SQL mode; fails if NULLs exist |
| Extend VARCHAR | No | Yes | No | Yes | Only while the length-byte count stays the same (0–255 bytes: 1 byte; 256+: 2) |
| Add foreign key | No | Yes only with `foreign_key_checks` off | No | Yes | Check orphans first, then add with checks off, or accept COPY in a window |
| Rename table | Yes | Yes | No | Yes | Expand/contract |

State `ALGORITHM` and `LOCK` explicitly. If the requested lock level is less restrictive than the
operation permits, the statement fails instead of silently blocking. Online DDL still takes a
brief exclusive metadata lock at the start and end; a long-running transaction holding a metadata
lock on the table makes the DDL wait, and the pending exclusive request blocks later transactions
on that table. Bound the wait with the session's `lock_wait_timeout` (seconds) and retry.

## Expand/contract recipes

Rename `old` to `new`:

1. Expand: add `new` (nullable). Deploy code that writes both and reads `old`.
2. Backfill `new` from `old` in batches; verify no row differs.
3. Deploy code that reads `new` (still writes both, so a rollback stays safe).
4. Deploy code that writes only `new`.
5. Contract: drop `old` once the rollback target no longer uses it.

Change a type: the same steps with a conversion in the backfill and in the dual write.

Add a required relationship: add the FK `NOT VALID` → backfill or clean orphans → `VALIDATE`.

## Sources

- [PostgreSQL: CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html)
- [PostgreSQL: DROP INDEX](https://www.postgresql.org/docs/current/sql-dropindex.html)
- [PostgreSQL: ALTER TABLE](https://www.postgresql.org/docs/current/sql-altertable.html)
- [PostgreSQL: Explicit Locking](https://www.postgresql.org/docs/current/explicit-locking.html)
- [PostgreSQL: Client Connection Defaults](https://www.postgresql.org/docs/current/runtime-config-client.html)
- [PostgreSQL 11 release notes](https://www.postgresql.org/docs/release/11.0/) and [PostgreSQL 12 release notes](https://www.postgresql.org/docs/release/12.0/)
- [MySQL 8.0: Online DDL Operations](https://dev.mysql.com/doc/refman/8.0/en/innodb-online-ddl-operations.html)
- [MySQL 8.0: Online DDL Performance and Concurrency](https://dev.mysql.com/doc/refman//8.0/en/innodb-online-ddl-performance.html)
