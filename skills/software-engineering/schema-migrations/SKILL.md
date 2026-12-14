---
name: schema-migrations
description: >-
  Plans and reviews database schema migrations that run against live PostgreSQL and MySQL tables
  without blocking traffic or breaking the code that is still deployed: expand/contract (parallel
  change), lock-aware DDL (CREATE INDEX CONCURRENTLY, NOT VALID constraints, ALGORITHM/LOCK
  clauses), lock timeouts, batched backfills and safe renames, type changes and drops, with a
  deterministic linter for migration files. Use when the user writes or reviews a migration, asks
  "will this ALTER TABLE lock the table", adds an index or NOT NULL column to a large table, renames
  or drops a column, or plans a zero-downtime database change.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "schema migrations, ddl, postgresql, mysql, online ddl, expand contract, parallel change, zero downtime, lock_timeout, create index concurrently, backfill"
---

# Schema Migrations

A migration is production code that runs once, against the biggest tables, while the previous
release is still serving traffic. Good migrations never take a lock that blocks traffic for longer
than a configured timeout, never rewrite a large table in place, and never remove or rename
something that a running version still uses. Breaking changes are split into small, backward-compatible
steps (expand, migrate, contract), and every file is linted before it reaches production.

## When to use

- Writing or reviewing migration files (Flyway, Liquibase, Alembic, Rails, Laravel, EF Core,
  Prisma, golang-migrate, plain SQL).
- Adding an index, a constraint, a NOT NULL column or a default to a table that already has data.
- Renaming, retyping or dropping a column or table that deployed code uses.
- Planning a database change that must ship with zero downtime.

## When not to use

- Designing the data model itself (entities, normalisation, keys): use `data-design`.
- Release mechanics such as blue/green, canary and rollback gates: use `zero-downtime-deployment`.
- Query shapes, ORM usage, transactions and pagination: use `data-access-patterns`.
- Recovering deleted rows from backups or WAL: use `live-db-deleted-rows-recovery`.

## Core principles

1. **Old code and new schema must coexist.** During a rolling or blue/green deploy, the previous
   release runs against the migrated schema. Every migration must be compatible with the version
   already deployed and the one about to be deployed.
2. **Split breaking changes into expand, migrate, contract.** Add the new shape next to the old one,
   move writers and readers over across releases, and remove the old shape last. Martin Fowler's
   site documents this as Parallel Change and notes that most database refactorings follow it.
3. **Know the lock each statement takes.** In PostgreSQL, `CREATE INDEX` takes SHARE (blocks
   writes), most `ALTER TABLE` forms take ACCESS EXCLUSIVE (blocks reads too), and only ACCESS
   EXCLUSIVE blocks a plain `SELECT`. In MySQL 8, the online DDL table says per operation whether
   concurrent DML is permitted.
4. **Bound every lock wait.** A DDL statement that waits for a lock also makes later conflicting
   requests wait behind it. Set `lock_timeout` (PostgreSQL) or `lock_wait_timeout` (MySQL) in the
   migration session, and retry on timeout instead of queueing traffic.
5. **Never rewrite a big table in place.** Type changes, volatile defaults and stored generated
   columns rewrite the table under an exclusive lock. Add a new column, backfill it in batches and
   switch over.
6. **Validate separately from enforcing.** Add foreign keys and CHECK constraints `NOT VALID`
   (enforced for new rows at once), then `VALIDATE CONSTRAINT` later under a weaker lock.
7. **Backfill outside the schema change.** Data changes run in small committed batches from a job,
   not as one `UPDATE` inside the migration transaction.
8. **Lint before you merge.** Run `scripts/migration_lint.py` in CI on every migration file; a
   finding is either fixed or suppressed with a written reason.

## Workflow

1. **Classify the change.** Additive (new table, nullable column, new index) ships in one release.
   Breaking (rename, retype, drop, new NOT NULL, new constraint on existing data) becomes an
   expand/contract sequence across at least two releases.
2. **Write the expand migration.** Only additive, backward-compatible statements: nullable columns
   or constant defaults, new tables, indexes built concurrently, constraints `NOT VALID`.
3. **Set the timeouts.** First statement of every file that locks an existing table:
   `SET lock_timeout = '2s';` (PostgreSQL) or `SET SESSION lock_wait_timeout = 5;` (MySQL, seconds).
   Make the deploy retry the file on a lock-timeout error.
4. **Separate non-transactional statements.** `CREATE INDEX CONCURRENTLY` and
   `DROP INDEX CONCURRENTLY` cannot run in a transaction block: give them their own file and turn
   off the tool's per-migration transaction for it.
5. **Run the linter.** `python3 scripts/migration_lint.py db/migrations --dialect postgres`
   (or `wa check run schema-migrations migration-lint -- db/migrations`). Fix every FAIL; for an
   intended drop in a contract step, add `-- migration-lint: allow drop-column reason: ...`.
6. **Deploy code that writes both shapes**, then run the batched backfill as a job and verify it
   (count of rows still unmigrated is zero).
7. **Tighten.** `VALIDATE CONSTRAINT`, then `SET NOT NULL` once a validated
   `CHECK (col IS NOT NULL)` exists, then switch readers to the new shape.
8. **Contract.** After no deployed version (including rollback targets) uses the old shape, drop it
   in its own release, with the allow comment naming that release.
9. **Rehearse.** Run the sequence against a production-sized copy and record lock waits and
   duration before the real run.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Adding an index to a live PostgreSQL table | `CREATE INDEX CONCURRENTLY` in its own non-transactional file | A normal build blocks writes for the whole build |
| A concurrent build failed | `DROP INDEX CONCURRENTLY` the INVALID index and build again | The invalid index is ignored by queries but still costs every write |
| Adding a column with a default (PostgreSQL 11+) | A constant default; volatile values via backfill | Constant defaults are stored in the catalog with no rewrite; volatile ones rewrite the table |
| Making an existing column NOT NULL (PostgreSQL 12+) | `CHECK (col IS NOT NULL) NOT VALID` → `VALIDATE` → `SET NOT NULL` | A valid CHECK lets SET NOT NULL skip its full-table scan (on 11 and earlier, keep the CHECK instead) |
| Adding a foreign key to existing data | `ADD CONSTRAINT ... NOT VALID`, later `VALIDATE CONSTRAINT` | Validation then takes SHARE UPDATE EXCLUSIVE and does not block writes |
| Adding a primary key or unique constraint | `CREATE UNIQUE INDEX CONCURRENTLY`, then `ADD CONSTRAINT ... USING INDEX` | The constraint reuses the index instead of building it under lock |
| Renaming a column or table | Expand/contract: new column, dual-write, backfill, move readers, drop old | Running code still uses the old name the moment the rename commits |
| Changing a column type | New column of the new type, backfill, switch, drop old | Type changes rewrite the table (PostgreSQL) or need ALGORITHM=COPY (MySQL) |
| Any MySQL 8 ALTER on a live table | State `ALGORITHM=INSTANT` or `ALGORITHM=INPLACE, LOCK=NONE` | MySQL errors if that level is not possible instead of quietly blocking DML |
| Backfilling millions of rows | Keyset-batched updates from a job, with pauses | Short transactions keep row locks, replication lag and bloat bounded |

## Examples

### Expand/contract for renaming `orders.state` to `orders.status` (PostgreSQL)

`assets/examples/pg-expand-contract/` holds the five files; the linter passes them:

```sql
-- 01 expand: SET lock_timeout = '2s'; ALTER TABLE orders ADD COLUMN status text;
-- 02 own file, no transaction: CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_status_idx ON orders (status);
-- 03 ALTER TABLE orders ADD CONSTRAINT orders_status_not_null CHECK (status IS NOT NULL) NOT VALID;
--    (release N writes both state and status; a job backfills status)
-- 04 ALTER TABLE orders VALIDATE CONSTRAINT orders_status_not_null;
--    SET lock_timeout = '2s'; ALTER TABLE orders ALTER COLUMN status SET NOT NULL;
--    (release N+1 reads status only)
-- 05 contract: -- migration-lint: allow drop-column reason: ...
--    ALTER TABLE orders DROP COLUMN state;
```

```text
$ python3 scripts/migration_lint.py assets/examples/pg-expand-contract
PASS: 5 file(s), 15 statement(s), postgres: 0 fail, 0 warn, 1 allowed
new tables (lock rules skipped): order_status_history
[ALLOW] drop-column: assets/examples/pg-expand-contract/20260201_01_contract.sql:4: drops orders.state; ... [allowed: contract step; release 2026.01.3 and later never touch orders.state]
```

### What the linter catches in a naive migration

```text
$ python3 scripts/migration_lint.py assets/examples/pg-risky.sql
FAIL: 1 file(s), 8 statement(s), postgres: 8 fail, 1 warn, 0 allowed
[FAIL] create-index-blocking: assets/examples/pg-risky.sql:3: CREATE INDEX on existing table orders without CONCURRENTLY takes a SHARE lock and blocks INSERT/UPDATE/DELETE for the whole build; ...
[FAIL] lock-timeout: assets/examples/pg-risky.sql:3: locks existing table orders before any SET lock_timeout in this file; ...
[FAIL] add-column-rewrite: assets/examples/pg-risky.sql:4: ADD COLUMN orders.public_id: default gen_random_uuid() is volatile; ...
[FAIL] add-column-not-null: assets/examples/pg-risky.sql:5: ADD COLUMN orders.region NOT NULL without DEFAULT fails on a table that has rows; ...
[FAIL] constraint-not-valid: ...  [FAIL] alter-column-type: ...  [FAIL] rename-column: ...  [FAIL] set-not-null: ...
[WARN] unbatched-backfill: assets/examples/pg-risky.sql:10: UPDATE on existing table orders inside a migration ...
```

For MySQL 8, run `--dialect mysql`; `assets/examples/mysql-online.sql` passes and
`assets/examples/mysql-risky.sql` fails on `modify-column`, `add-foreign-key-copy`,
`rename-column`, `blocking-algorithm` and `rename-table`.

### Batched backfill (Python, DB-API)

Runs against any DB-API driver (shown with `sqlite3`; use your driver's parameter style):

```python
import time

def backfill_status(conn, batch_size=1000, pause_s=0.05):
    """Copy orders.state into orders.status in short transactions, walking the primary key."""
    last_id = 0
    while True:
        with conn:  # one short transaction per batch
            rows = conn.execute(
                "SELECT id FROM orders WHERE id > ? AND status IS NULL ORDER BY id LIMIT ?",
                (last_id, batch_size),
            ).fetchall()
            if not rows:
                return
            ids = [r[0] for r in rows]
            conn.executemany("UPDATE orders SET status = state WHERE id = ? AND status IS NULL",
                             [(i,) for i in ids])
        last_id = ids[-1]
        time.sleep(pause_s)  # leave room for production traffic and replication
```

Walking the key (`id > last_id`) keeps each batch an index range scan; `OFFSET` would rescan
skipped rows every time.

## Patterns and anti-patterns

```text
✅ Do: SET lock_timeout = '2s' as the first statement, and retry the file on timeout.
❌ Don't: run ALTER TABLE with no lock timeout behind a long-running report query; it waits, and every query queues behind it.

✅ Do: CREATE INDEX CONCURRENTLY in its own non-transactional migration.
❌ Don't: plain CREATE INDEX on a large live table; writes block for the whole build.

✅ Do: ADD COLUMN nullable, backfill in batches, then CHECK NOT VALID -> VALIDATE -> SET NOT NULL.
❌ Don't: ADD COLUMN ... NOT NULL DEFAULT gen_random_uuid(); a volatile default rewrites the table.

✅ Do: rename through a new column across two releases (expand, migrate, contract).
❌ Don't: RENAME COLUMN in the release that starts using the new name; the old pods fail until they drain.

✅ Do: drop in a contract release, with an allow comment that names why it is safe now.
❌ Don't: drop a column the previous release (your rollback target) still selects.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `migration-lint` | `python3 scripts/migration_lint.py PATH... [--dialect postgres\|mysql] [--pg-version N] [--json]` (`--pg-version` = oldest major you run, default 12) | Each statement against the rules: non-concurrent index builds and drops, rewriting `ADD COLUMN` forms, NOT NULL without default, constraints without `NOT VALID`, unique constraints without `USING INDEX`, type changes, `SET NOT NULL` without a validated CHECK, missing lock timeout, CONCURRENTLY inside `BEGIN`, MySQL COPY/blocking clauses and FK copies, renames and drops, unbatched backfills | Table sizes, current column types (binary-coercible changes are only a WARN), transactions your framework adds implicitly, SQL generated at runtime, procedural bodies and `DELIMITER` blocks; regex parsing can miss unusual syntax. Rehearse on a production-sized copy |

Exit codes: 0 no FAIL, 1 at least one FAIL, 2 invalid input (unreadable file, unterminated quote
or comment, no `.sql` files). Run it in CI on the migrations directory; suppressions need
`reason:` or they fail too.

## Checklist

- [ ] `migration_lint.py` passes on the migrations directory, and every `[ALLOW]` has a reason.
- [ ] Every file that locks an existing table starts with a lock timeout; the deploy retries on timeout.
- [ ] Breaking changes are split into expand, migrate and contract releases.
- [ ] Concurrent index operations live in their own non-transactional files.
- [ ] New constraints on existing data are added `NOT VALID` and validated in a later migration.
- [ ] Backfills run as batched jobs and are verified (zero unmigrated rows) before tightening.
- [ ] The contract step ships only after the rollback target no longer uses the old shape.
- [ ] The sequence was rehearsed on a production-sized copy, with duration and lock waits recorded.

## Sharp edges

- **Implicit transactions** — many tools wrap each migration file in a transaction. Then
  `CREATE INDEX CONCURRENTLY` fails, and a `NOT VALID` add and its `VALIDATE` in one file hold the
  first lock throughout. Configure per-file transaction behaviour explicitly.
- **INVALID indexes after a failed concurrent build** — a deadlock or uniqueness violation leaves
  an invalid index that still slows writes. Look for `INVALID` in `\d table`, drop it concurrently
  and rebuild.
- **Partitioned tables** — `CREATE INDEX CONCURRENTLY` is not supported on a partitioned parent.
  Build the index concurrently on each partition, then create the parent index (metadata only).
- **ORM "rename" detection** — some generators turn a renamed property into `DROP COLUMN` plus
  `ADD COLUMN`, silently losing data. Read the generated SQL and lint it.
- **Rollback targets** — the version you would roll back to counts as deployed code. Contract only
  after it no longer reads the old shape.
- **MySQL INSTANT limits** — INSTANT column adds and drops are refused on tables with
  `ROW_FORMAT=COMPRESSED` or a FULLTEXT index; with `ALGORITHM=INSTANT` stated, MySQL errors
  instead of falling back to a slower algorithm.

## Related skills

- `zero-downtime-deployment` — release sequencing that these migrations plug into.
- `data-design` — choosing the schema in the first place (original skill).
- `data-access-patterns` — the code that reads and writes during the migration window.
- `background-jobs-scheduling` — running and monitoring batched backfills.
- `release-versioning` — tying expand and contract steps to versions.
- `software-lifecycle` — the data change inside the release and retirement gates.

## Reference files

| File | Read it when |
|---|---|
| [references/ddl-lock-reference.md](references/ddl-lock-reference.md) | You need the lock, rewrite and safe recipe for a specific PostgreSQL or MySQL operation |
| [assets/examples/pg-expand-contract/20260101_01_expand_orders.sql](assets/examples/pg-expand-contract/20260101_01_expand_orders.sql) | You start a new expand/contract sequence |

## Sources

- [PostgreSQL: CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html) — normal builds lock out writes; CONCURRENTLY scans twice, cannot run in a transaction block, leaves an INVALID index on failure; partitioned-table workaround.
- [PostgreSQL: ALTER TABLE](https://www.postgresql.org/docs/current/sql-altertable.html) — ACCESS EXCLUSIVE by default; ADD FOREIGN KEY takes SHARE ROW EXCLUSIVE; NOT VALID and VALIDATE (SHARE UPDATE EXCLUSIVE); non-volatile defaults avoid a rewrite; type changes rewrite; SET NOT NULL scan skipped by a valid CHECK.
- [PostgreSQL 11](https://www.postgresql.org/docs/release/11.0/) and [12](https://www.postgresql.org/docs/release/12.0/) release notes — 11: ADD COLUMN with a constant non-null default no longer rewrites the table; 12: SET NOT NULL avoids the scan when constraints already disallow nulls. [Explicit Locking](https://www.postgresql.org/docs/current/explicit-locking.html) and [Client Connection Defaults](https://www.postgresql.org/docs/current/runtime-config-client.html) — lock modes and conflicts; only ACCESS EXCLUSIVE blocks SELECT; lock_timeout defaults to 0 (disabled).
- [MySQL 8.0: Online DDL Operations](https://dev.mysql.com/doc/refman/8.0/en/innodb-online-ddl-operations.html) and [Online DDL Performance and Concurrency](https://dev.mysql.com/doc/refman//8.0/en/innodb-online-ddl-performance.html) — per-operation INSTANT/INPLACE/concurrent DML table; type changes need COPY; FK adds are INPLACE only with foreign_key_checks disabled; VARCHAR length-byte rule; LOCK clause errors when the level is not possible; a pending exclusive metadata lock blocks later transactions.
- [Parallel Change (Danilo Sato, martinfowler.com)](https://www.martinfowler.com/bliki/ParallelChange.html) — expand, migrate, contract; most database refactorings follow it; skipping the contract phase leaves you worse off.
