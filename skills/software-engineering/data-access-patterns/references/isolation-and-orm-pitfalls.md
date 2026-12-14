# Isolation levels, concurrency guards and ORM pitfalls

## Anomalies (definitions from the PostgreSQL documentation)

| Anomaly | What happens |
|---|---|
| Dirty read | A transaction reads data written by a concurrent uncommitted transaction |
| Nonrepeatable read | A transaction re-reads data it read before and finds it modified by another transaction that committed since |
| Phantom read | A transaction re-runs a query with a search condition and finds a different set of rows because another transaction committed |
| Serialization anomaly | The result of committing a group of transactions is inconsistent with every possible order of running them one at a time |

Lost update and write skew are the two you meet most in application code. A lost update is two
read-modify-write cycles on the same row where the second overwrites the first. Write skew is two
transactions that each read an overlapping set, check an invariant, and write different rows,
so both commit and the invariant breaks (two on-call doctors both going off call). Write skew is a
serialization anomaly.

## What PostgreSQL allows at each level

| Level | Dirty read | Nonrepeatable read | Phantom read | Serialization anomaly |
|---|---|---|---|---|
| Read Uncommitted | Not in PostgreSQL (behaves as Read Committed) | Possible | Possible | Possible |
| Read Committed (default) | Not possible | Possible | Possible | Possible |
| Repeatable Read | Not possible | Not possible | Not in PostgreSQL | Possible |
| Serializable | Not possible | Not possible | Not possible | Not possible |

Other engines differ: MySQL InnoDB defaults to Repeatable Read, and its locking behaviour at each
level is not the same as PostgreSQL's. Check your engine's documentation before reusing this table.

At Repeatable Read and Serializable, PostgreSQL aborts a transaction that would break the
guarantee with SQLSTATE `40001`; the application must retry the whole transaction. Read-only
transactions never get serialization conflicts at Repeatable Read. For Serializable, declare
read-only transactions `READ ONLY`, and drop explicit `FOR UPDATE` locks that Serializable makes
unnecessary.

## Choosing a guard

| Situation | Guard | Notes |
|---|---|---|
| Increment, decrement, append | Single atomic `UPDATE ... SET x = x + ?` | Add the precondition to the `WHERE` and check the row count |
| Read, decide in code, write one row, short | `SELECT ... FOR UPDATE` then `UPDATE`, one short transaction | Lock rows in a consistent order to avoid deadlocks |
| Read now, write much later (forms, offline edits) | Version column: `UPDATE ... WHERE id = ? AND version = ?` | 0 rows updated means someone else changed it: reload and ask |
| Invariant across several rows or tables | Serializable + retry on 40001, or a unique/exclusion constraint | A constraint is the cheapest guard when the invariant fits one |
| Consistent multi-query read | One Repeatable Read transaction | Same snapshot for every statement |

## ORM pitfalls

| Pitfall | Symptom | Fix |
|---|---|---|
| Lazy loading in a loop | Query count grows with page size; `n_plus_one.py` FAILs | Eager or batch load for the use case; strict lazy-loading mode in tests |
| Join-fetching several to-many relations | Huge result sets, duplicate parents | One extra `IN (...)` query per to-many relation (split queries) |
| Selecting whole entities for a list | Wide rows, large memory, slow serialisation | Project to the columns or DTO the view needs |
| Unit of work kept across requests | Stale reads, growing memory | One session/context per request or job |
| Commit inside repository methods | A use case becomes several transactions; partial failures | Commit once in the application service |
| Implicit autoflush before queries | Unexpected writes, deadlocks in read paths | Understand the ORM's flush rules; flush explicitly where order matters |
| Row-by-row inserts | One round trip per row | Driver batch API or multi-row `INSERT` |
| Counting with `len(query.all())` | Loads every row to count | `SELECT COUNT(*)`, or skip totals for keyset pages |

## Pagination

- Always order by a unique key (add the primary key as a tie-breaker).
- Keyset: remember the last row's sort key and id; next page is `WHERE (k, id) < (:k, :id)`
  for descending order, with an index matching the `ORDER BY`. Encode the cursor as an opaque
  token so clients cannot depend on its contents.
- Offset: acceptable for shallow pages; cap the depth, because skipped rows are still computed.

## Sources

- [PostgreSQL: Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html)
- [PostgreSQL: LIMIT and OFFSET](https://www.postgresql.org/docs/current/queries-limit.html)
- [Martin Fowler, Catalog of Patterns of Enterprise Application Architecture](https://martinfowler.com/eaaCatalog/)
