---
name: data-access-patterns
description: >-
  Designs and reviews how application code reads and writes a relational database: repository and
  unit of work boundaries, ORM pitfalls (N+1 lazy loading, over-fetching, long sessions),
  transaction scope and isolation levels with the anomalies each allows, optimistic and
  pessimistic concurrency, keyset versus offset pagination, batching, and connection pooling, with
  a deterministic N+1 detector for query logs. Use when the user reviews ORM or SQL code, sees
  "too many queries" or slow list endpoints, asks about N+1, eager vs lazy loading, which isolation
  level to use, lost updates, serialization failures, pagination with OFFSET, or repository/unit of
  work design (EF Core, Hibernate/JPA, SQLAlchemy, Django ORM, Eloquent, ActiveRecord, Prisma).
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "data access, orm, n+1, repository, unit of work, transactions, isolation levels, pagination, keyset pagination, connection pooling, optimistic locking"
---

# Data Access Patterns

Most database performance and correctness bugs are written in application code, not in the
schema: a loop that issues one query per row, a transaction that spans a network call, an
isolation level chosen by default rather than by the anomaly it must prevent, an `OFFSET` that
grows with every page. Good data access code issues a bounded number of queries per request,
keeps transactions short and explicit, names the concurrency anomaly it guards against, pages by
key, and shares a correctly sized pool of connections.

## When to use

- Reviewing repository, DAO or ORM code, or a pull request that adds queries.
- A list endpoint is slow or a trace shows dozens of near-identical queries per request.
- Choosing transaction boundaries and isolation levels, or fixing lost updates and deadlocks.
- Designing pagination for an API or a background export.
- Sizing the database connection pool for a service.

## When not to use

- Changing the schema of a live table: use `schema-migrations`.
- Choosing the data model, keys and normalisation: use `data-design`.
- Caching query results: use `caching-strategies`.
- Splitting data across shards or databases: use `data-partitioning`.
- General profiling of CPU and memory: use `performance-engineering`.

## Core principles

1. **Queries per request are bounded and independent of the data size.** A request that loads N
   parents and then each parent's children issues N+1 queries; load children for all parents in
   one query (`IN (...)`, a join, or the ORM's eager or batch loading).
2. **The repository speaks the domain; the unit of work owns the transaction.** In Fowler's
   catalog, a Repository mediates between the domain and data mapping with a collection-like
   interface, and a Unit of Work tracks what a business transaction changed and writes it out.
   Repositories do not commit; the application service that owns the use case does.
3. **Transactions are short and contain no remote calls.** Locks and snapshots live as long as the
   transaction. Never wait for an HTTP call, a queue or a user inside one.
4. **Pick the isolation level from the anomaly you must prevent.** PostgreSQL defaults to Read
   Committed, which allows nonrepeatable reads, phantoms and serialization anomalies. Prevent
   lost updates with an atomic `UPDATE`, `SELECT ... FOR UPDATE`, or a version column; use
   Serializable when an invariant spans several rows.
5. **Retry the whole transaction on serialization failure.** Repeatable Read and Serializable
   abort conflicting transactions with SQLSTATE `40001`; the caller retries from the beginning,
   with backoff and a bounded number of attempts.
6. **Page by key, not by offset.** Rows skipped by `OFFSET` are still computed by the server, and
   without a unique `ORDER BY` pages are inconsistent. Keyset pagination (`WHERE (k, id) < (?, ?)`)
   costs the same on page 1 and page 1000.
7. **Select what you use and write in batches.** Fetch the columns the caller needs; insert and
   update many rows per statement or per round trip.
8. **Pool connections, and size the pool from arithmetic.** A pool per process, sized with
   Little's law, with the fleet total below the database's connection limit; see the `concurrency`
   skill and its `pool_size.py` check.

## Workflow

1. **Capture the queries.** Turn on SQL logging in a test or staging run (ORM logger, database
   statement log, or APM spans) with a request or trace id on each line.
2. **Run the detector.** `python3 scripts/n_plus_one.py queries.log --max-repeats 5` (or
   `wa check run data-access-patterns n-plus-one -- queries.log`). Every FAIL is a loop to batch.
3. **Fix the loading strategy.** Replace per-row lazy loads with eager or batch loading for the
   use case, and select only the needed columns. Rerun the detector until it passes; keep the log
   capture in an integration test so regressions fail CI.
4. **Draw transaction boundaries.** One unit of work per use case in the application service;
   repositories never commit. Move remote calls out of the transaction (outbox for messages).
5. **Name the anomaly and choose the guard.** For each read-modify-write, write down which anomaly
   would corrupt it and pick an atomic statement, a row lock, a version check or Serializable.
6. **Add retries for 40001** (and deadlocks, `40P01` in PostgreSQL) around the whole transaction.
7. **Fix pagination.** Unique `ORDER BY`, keyset cursor for deep pages and exports, an index that
   matches the order.
8. **Size the pool** with `concurrency`'s `pool_size.py` and check the fleet total against the
   database limit, including deploy surge.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| A list view shows children of each row | Eager load or one `IN (...)` query per child type | Query count stays constant as the page grows |
| You need a to-many relation and a join would multiply rows | A second query by parent ids (`selectinload`, `prefetch_related`, EF Core split queries, Hibernate batch fetching) | Avoids a cartesian blow-up of the result set |
| Counter or balance update | Atomic `UPDATE t SET n = n - 1 WHERE id = ? AND n > 0` | No read-modify-write window, so no lost update |
| Edit form saved minutes after it was read | Optimistic concurrency: `WHERE id = ? AND version = ?`, fail on 0 rows | No lock held while the user thinks |
| Short read-modify-write with contention | `SELECT ... FOR UPDATE` in a short transaction | Serialises writers on that row only |
| An invariant across rows (no double booking, sum limits) | Serializable, with retry on 40001 | Only Serializable prevents serialization anomalies |
| Read-only report that must be consistent | One Repeatable Read (snapshot) transaction | All queries see the same snapshot |
| Deep pages, infinite scroll, exports | Keyset pagination on an indexed unique order | `OFFSET` work grows with the page number |
| Users need "page 7 of 40" | Offset with a cap on depth, or precomputed page boundaries | Keyset cannot jump to arbitrary pages |
| Thousands of inserts | Multi-row `INSERT` or the driver's batch API in one transaction | One round trip per row dominates the time |

## Examples

### N+1 in a query log

```text
$ python3 scripts/n_plus_one.py assets/examples/requests-n-plus-one.log
FAIL: 2 of 3 request(s) repeat a statement shape more than 5x (worst 8x in req-201)
request                      statements  shapes  worst
req-201                              10       3     8x
req-202                               7       1     7x
req-203                               2       1     2x
[FAIL] n-plus-one: req-201: 8x select id,order_id,sku,qty from order_items where order_id=? -> load the children for all parents in one query (WHERE ... IN (...), a join, or the ORM's eager/batch loading)
[FAIL] n-plus-one: req-202: 7x insert into stock_levels(sku,warehouse_id,qty)values(?) -> batch the writes (multi-row INSERT, bulk API) inside one transaction
[WARN] repeated: req-203: 2x select id,name from customers where id=?
```

After batching, `assets/examples/requests-batched.log` passes. For database logs, pass
`--pattern` with named groups; `assets/examples/postgres-log-excerpt.log` shows one.

### Batch-load children (TypeScript)

```typescript
type Order = { id: number; customerId: number };
type Item = { orderId: number; sku: string };

// One round trip for all children, then group in memory: replaces one query per order.
async function loadItemsByOrder(
  orders: Order[],
  queryItems: (orderIds: number[]) => Promise<Item[]>,
): Promise<Map<number, Item[]>> {
  const ids = [...new Set(orders.map((o) => o.id))];
  const byOrder = new Map<number, Item[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return byOrder;
  for (const item of await queryItems(ids)) byOrder.get(item.orderId)?.push(item);
  return byOrder;
}
```

`queryItems` runs `SELECT ... FROM order_items WHERE order_id = ANY($1)` (PostgreSQL) or an
`IN (...)` list. ORMs do the same with eager loading: EF Core `Include`, JPA `JOIN FETCH` or an
entity graph, SQLAlchemy `selectinload`, Django `prefetch_related`, Eloquent `with()`, Rails
`includes`.

### Keyset pagination (Python, DB-API)

```python
def page_after(conn, cursor=None, limit=50):
    """Newest first, ties broken by id. cursor = (created_at, id) of the last row seen."""
    if cursor is None:
        rows = conn.execute(
            "SELECT id, created_at FROM orders ORDER BY created_at DESC, id DESC LIMIT ?", (limit,)
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT id, created_at FROM orders WHERE (created_at, id) < (?, ?) "
            "ORDER BY created_at DESC, id DESC LIMIT ?",
            (*cursor, limit),
        ).fetchall()
    next_cursor = (rows[-1][1], rows[-1][0]) if len(rows) == limit else None
    return rows, next_cursor
```

Back it with an index on `(created_at DESC, id DESC)`, and return the cursor to clients as an
opaque token.

### Retry the whole transaction on serialization failure (Python, psycopg 3 style)

```python
import random
import time

RETRYABLE = {"40001", "40P01"}  # serialization_failure, deadlock_detected

def sqlstate(exc):
    # psycopg 3 exposes .sqlstate; psycopg2 exposes .pgcode
    return getattr(exc, "sqlstate", None) or getattr(exc, "pgcode", None)

def run_in_transaction(conn, work, attempts=3, base_delay=0.02):
    """Run work(conn) in one transaction; retry the WHOLE transaction on serialization failure."""
    for attempt in range(1, attempts + 1):
        try:
            with conn.transaction():  # commits on success, rolls back on error
                return work(conn)
        except Exception as exc:
            if sqlstate(exc) not in RETRYABLE or attempt == attempts:
                raise
            time.sleep(random.uniform(0, base_delay * 2 ** attempt))
```

`work` must not have side effects outside the database (emails, HTTP calls), because it may run
more than once.

## Patterns and anti-patterns

```text
✅ Do: load a page of orders, then all their items with one WHERE order_id IN (...) query.
❌ Don't: for order in orders: order.items  (one lazy query per order).

✅ Do: UPDATE stock SET qty = qty - :n WHERE sku = :sku AND qty >= :n, and check the row count.
❌ Don't: SELECT qty, subtract in code, UPDATE qty = :new under Read Committed (lost update).

✅ Do: open the transaction in the application service; repositories only read and stage changes.
❌ Don't: call SaveChanges/commit inside every repository method; a use case becomes several transactions.

✅ Do: WHERE (created_at, id) < (:c, :id) ORDER BY created_at DESC, id DESC LIMIT 50.
❌ Don't: ORDER BY created_at LIMIT 50 OFFSET 50000 (non-unique order, and 50,000 rows computed and discarded).

✅ Do: call the payment API, then open a short transaction to record the result (or use an outbox).
❌ Don't: hold a transaction and its row locks open while waiting for a remote call.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `n-plus-one` | `python3 scripts/n_plus_one.py LOG [--max-repeats N] [--pattern REGEX] [--json]` | For the captured traffic, how many times each normalised statement shape ran per request, and which requests exceed the limit | That other code paths are free of N+1 (only logged requests are seen); lexical shapes miss loops whose SQL text differs, and flag legitimate batch loops; nothing about query plans, indexes or isolation correctness |

Exit codes: 0 no FAIL, 1 a request over the limit, 2 invalid input. Isolation and locking
choices need a concurrency test (two sessions interleaved deliberately), not a log scan.

## Checklist

- [ ] `n_plus_one.py` passes on query logs from the integration tests of each list or batch endpoint.
- [ ] Each use case has one explicit transaction boundary, outside the repositories.
- [ ] No transaction contains a remote call or waits for user input.
- [ ] Every read-modify-write names its guard: atomic statement, row lock, version column or Serializable.
- [ ] Code that uses Repeatable Read or Serializable retries the whole transaction on 40001.
- [ ] Every paginated query has a unique `ORDER BY`; deep or unbounded paging uses keyset cursors.
- [ ] Pools are sized with `pool_size.py`, and the fleet total fits under the database limit.

## Sharp edges

- **Lazy loading in serializers and templates** — N+1 often happens after the repository returns,
  when a view touches a relation. Turn on strict modes where the ORM has them (Eloquent
  `Model::preventLazyLoading()`, Rails `strict_loading`) in development and tests.
- **Eager loading everything** — joining several to-many relations multiplies rows. Load each
  to-many relation with its own `IN (...)` query instead of one giant join.
- **Read Uncommitted is not weaker in PostgreSQL** — it behaves like Read Committed. Repeatable
  Read in PostgreSQL also prevents phantoms; Serializable is still needed for write skew.
- **Long-lived ORM sessions** — a unit of work or `DbContext` kept across requests grows its
  identity map, serves stale objects and leaks memory. Scope it to one request or one job.
- **Retries that are not idempotent** — a retried transaction re-runs its code; keep side effects
  out, or make them idempotent.
- **Pool per request** — creating a pool or a connection per request defeats pooling and can
  exhaust database connections; create pools once per process.

## Related skills

- `concurrency` — pool sizing (`pool_size.py`), locks and cancellation inside a service.
- `schema-migrations` — changing tables that this code reads while it runs.
- `caching-strategies` — when a query result should not hit the database at all.
- `data-design` — the model behind the queries (original skill).
- `performance-engineering` — measuring and profiling end to end.
- `tactical-domain-modeling` — aggregates, which set the natural unit of work.
- `consistency-models` — isolation levels and the anomalies they allow.

## Reference files

| File | Read it when |
|---|---|
| [references/isolation-and-orm-pitfalls.md](references/isolation-and-orm-pitfalls.md) | You choose an isolation level or a concurrency guard, or fix an ORM loading problem |
| [assets/examples/postgres-log-excerpt.log](assets/examples/postgres-log-excerpt.log) | You run the detector on a database log instead of an application log |

## Sources

- [PostgreSQL: Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html) — definitions of dirty read, nonrepeatable read, phantom read and serialization anomaly; which levels allow them in PostgreSQL; Read Committed default; retry on serialization failure (SQLSTATE 40001).
- [PostgreSQL: LIMIT and OFFSET](https://www.postgresql.org/docs/current/queries-limit.html) — rows skipped by OFFSET are still computed; a unique ORDER BY is needed for consistent pages.
- [Martin Fowler, Catalog of Patterns of Enterprise Application Architecture](https://martinfowler.com/eaaCatalog/) — Repository, Unit of Work, Identity Map, Lazy Load and Optimistic Offline Lock definitions.
