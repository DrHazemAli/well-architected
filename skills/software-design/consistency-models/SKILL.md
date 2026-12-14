---
name: consistency-models
description: >-
  Chooses and checks the consistency model for each business invariant: linearizability,
  serializability, strict serializability, snapshot isolation, causal consistency,
  read-your-writes, monotonic reads, bounded staleness and eventual consistency, mapped to
  transactions, replication, quorums, sessions, sagas, outbox and conflict resolution, with a
  deterministic checker for a consistency.yaml manifest. Use when the user asks whether a read
  can be stale, which isolation level or quorum to use, how to keep data consistent across
  services, how to resolve conflicts, or why a replica or cache returns old data.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  author_github: "DrHazemAli"
  tags: "consistency models, linearizability, serializability, strict serializability, snapshot isolation, causal consistency, eventual consistency, read-your-writes, monotonic reads, bounded staleness, CAP, PACELC, quorum, saga, outbox, conflict resolution"
---

# Consistency Models

Consistency is a safety property chosen per business invariant, not a property of a whole system.
"Use strong consistency" is not a design: linearizability, serializability and strict
serializability are different promises, and snapshot isolation is not serializable. The choice
also decides latency, availability and the recovery path. This skill names the model, maps it to a
mechanism, and checks that the declared model survives the read paths, replicas, caches and
cross-service calls.

## When to use

- A read can be stale and the team needs to say how stale, for how long, and for which invariant.
- Choosing an isolation level, quorum, session guarantee or replication mode.
- A write succeeds but a subsequent read from a replica or cache returns the old value.
- A business rule spans several services, aggregates or data stores.
- Designing a saga, outbox, idempotent consumer or conflict-resolution rule.
- A report needs a bounded-staleness or consistent-prefix guarantee.
- Reviewing whether "eventually consistent" is safe for money, stock, identity or access.
- A lifecycle gate needs a consistency model, invariant test and staleness metric.

## When not to use

- The problem is query performance without a correctness question: use `data-access-patterns`.
- The problem is aggregate boundaries and transactional invariants: use `tactical-domain-modeling`.
- The problem is message delivery, outbox mechanics or idempotent consumers: use `reliable-messaging`.
- The problem is read-model design and projection lag: use `cqrs-read-models`.
- The problem is schema or index design: use `data-design` or `database`.
- The problem is a single-node CRUD app with no concurrent writer and no replica; the default
  transaction is enough.

## Core principles

1. **One invariant, one model.** State the business rule, then the consistency promise for reads
   and writes of that rule. Different invariants may use different models.
2. **Name the model precisely.** Linearizable, serializable, strict serializable, snapshot
   isolation, causal, read-your-writes, monotonic reads, bounded staleness and eventual are not
   synonyms. "Strong" alone is ambiguous.
3. **CAP is about partitions; PACELC is about normal operation.** CAP says consistency,
   availability and partition tolerance cannot all be guaranteed during a partition. PACELC adds
   the everyday trade-off between consistency and latency when there is no partition.
4. **Isolation levels are not serializability.** Read Committed, Repeatable Read and Snapshot
   Isolation allow different anomalies. Know which anomaly the invariant cannot tolerate.
5. **Session guarantees are part of the model.** Read-your-writes, monotonic reads and monotonic
   writes are promises to one session, not to every reader.
6. **Eventual consistency needs three things:** a conflict-resolution rule, a reconciliation or
   repair path, and a staleness budget with a metric. Without them, "eventual" means "unknown".
7. **Cross-service consistency is a workflow, not a hidden transaction.** Use a saga with
   compensations and an outbox; do not pretend a local transaction spans two services.
8. **The model must survive the lifecycle.** The consistency model chosen in design must still be
   the model implemented, tested, released and monitored in operation.

## Workflow

1. **List the invariants.** For each business rule, write the statement that must never be false:
   "stock never negative", "an order total equals its lines", "a user sees their own update".
2. **List the reads and writes.** For each invariant, name the operations that read or change it,
   including reports, caches, replicas and asynchronous consumers.
3. **Classify the tolerance.** Immediate, read-your-writes, monotonic, bounded staleness or
   eventual. Ask what the user sees and what the business loses when the read is stale.
4. **Choose the model.** Match the invariant to a named model; do not choose a database first.
5. **Choose the mechanism.** Single-node transaction, isolation level, optimistic concurrency,
   consensus, quorum, session token, saga, outbox, CRDT or domain merge.
6. **Define the conflict and repair rules.** For eventual consistency, say how concurrent writes
   merge and how a replica is repaired or reconciled.
7. **Define the budget and metric.** Put a number on allowed staleness and export a lag or
   reconciliation metric. A budget without a measurement is a wish.
8. **Verify and trace.** Write invariant tests, duplicate/concurrent-write tests and a staleness
   check; link them to the lifecycle gate that releases and operates the change.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| One aggregate, immediate invariant | Single-node transaction with Serializable or optimistic concurrency | One writer boundary; no network consensus |
| Several aggregates in one database | One transaction, or a saga if the work is long | Keeps the invariant in one commit or makes compensation explicit |
| Read must see the caller's own write | Session token, sticky session or primary read | A plain async replica has no such promise |
| Reads must never go backwards | Sticky session or version check | Monotonic reads are per session |
| Read may lag by a stated budget | Bounded staleness plus a lag metric | Makes the product trade-off explicit |
| Report or analytics can lag | Eventual consistency or consistent prefix | Freshness is less important than throughput |
| Concurrent writers can conflict | Versioned merge, CRDT or domain rule | Last-write-wins by wall clock loses updates |
| Business rule spans services | Saga plus outbox and idempotent consumers | No distributed transaction; compensation is explicit |
| Global strong consistency required | Consensus-backed store or single-region design | Accept higher write latency and lower partition availability |
| A cache sits in front of a strong invariant | Versioned keys or explicit invalidation | A stale cache silently weakens the model |

## Examples

Python: one transaction and a database check keep the invariant true.

```python
import sqlite3

db = sqlite3.connect(":memory:", isolation_level=None)
db.execute("CREATE TABLE stock (sku TEXT PRIMARY KEY, qty INTEGER NOT NULL CHECK (qty >= 0))")
db.execute("INSERT INTO stock VALUES ('sku-1', 5)")
db.execute("BEGIN IMMEDIATE")
db.execute("UPDATE stock SET qty = qty - 2 WHERE sku = 'sku-1' AND qty >= 2")
db.execute("COMMIT")
assert db.execute("SELECT qty FROM stock").fetchone()[0] == 3
print("python consistency ok")
```

TypeScript: a session token is what makes read-your-writes explicit.

```ts
type Versioned = { token: string; value: number };

const primary: Versioned = { token: "v2", value: 2 };
const replica: Versioned = { token: "v1", value: 1 };

function readYourWrites(sessionToken: string, primary: Versioned, replica: Versioned): number {
  return replica.token === sessionToken ? replica.value : primary.value;
}

if (readYourWrites(primary.token, primary, replica) !== 2) throw new Error("stale");
console.log("typescript consistency ok");
```

Go: a quorum needs overlapping read and write sets, but overlap alone is not linearizability.

```go
package main

import "fmt"

func quorumOverlap(replicas, write, read int) bool { return write+read > replicas }

func main() {
	if !quorumOverlap(3, 2, 2) { panic("expected overlap") }
	if quorumOverlap(3, 1, 1) { panic("expected no overlap") }
	fmt.Println("go consistency ok")
}
```

Rust: merge by version, not by wall clock.

```rust
#[derive(Clone)]
struct Versioned { value: i32, version: u64 }

fn merge(a: &Versioned, b: &Versioned) -> Versioned {
    if a.version >= b.version { a.clone() } else { b.clone() }
}

fn main() {
    let a = Versioned { value: 1, version: 2 };
    let b = Versioned { value: 9, version: 1 };
    assert_eq!(merge(&a, &b).value, 1);
    println!("rust consistency ok");
}
```

## Patterns and anti-patterns

```text
✅ Do: name the model for each invariant.
  invariants: [{ id: stock, model: serializable, staleness_seconds: 0 }]
❌ Don't: write "strong consistency" and leave the promise undefined.
  consistency: strong

✅ Do: make read-your-writes a session guarantee.
  session: { read_your_writes: true, token: from-write-response }
❌ Don't: read an async replica and assume the write is visible.
  SELECT * FROM orders WHERE id = ?; -- routed to a lagging replica

✅ Do: give eventual consistency a conflict rule and a repair path.
  conflict_resolution: reservation-token
  reconciliation: jobs/reconcile-stock.ts
❌ Don't: resolve every conflict with last-write-wins on the wall clock.
  if (remote.updatedAt > local.updatedAt) local = remote;

✅ Do: coordinate a cross-service rule with a saga and an outbox.
  await uow.commit(); // outbox relay publishes OrderPlaced
❌ Don't: open a database transaction that spans two services.
  BEGIN; UPDATE orders...; UPDATE inventory...; COMMIT;

✅ Do: monitor staleness against the stated budget.
  metric: inventory_lag_seconds
❌ Don't: claim eventual consistency with no lag metric or reconciliation.
  consistency: eventual
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Strong manifest | `python3 scripts/consistency_check.py assets/examples/strong-valid/consistency.yaml` | A serializable invariant uses a single-node transaction, sync reads and no unbounded cache | That the database actually isolates correctly |
| Eventual manifest | `python3 scripts/consistency_check.py assets/examples/eventual-valid/consistency.yaml` | An eventual invariant declares conflict resolution, reconciliation, a budget and a metric | That the merge rule is correct |
| Async strong | `python3 scripts/consistency_check.py assets/examples/strong-async-invalid/consistency.yaml` | A strong invariant behind an async replica fails | That every read path is declared |
| Quorum overlap | `python3 scripts/consistency_check.py assets/examples/quorum-invalid/consistency.yaml` | A read/write quorum that does not overlap fails | That an overlapping quorum is linearizable |
| Cross-service strong | `python3 scripts/consistency_check.py assets/examples/cross-service-strong/consistency.yaml` | A cross-service serializable claim without consensus or 2PC fails | That the business boundary is right |
| Missing repair evidence | `python3 scripts/consistency_check.py assets/examples/eventual-no-conflict/consistency.yaml` | Missing conflict resolution, reconciliation or budget is rejected | That the chosen values are correct |

## Checklist

- [ ] Every business invariant has a statement, owner and named model.
- [ ] Immediate invariants do not read from async replicas or unvalidated caches.
- [ ] Read-your-writes and monotonic-read guarantees name the session mechanism.
- [ ] Isolation levels are chosen against the anomaly the invariant cannot tolerate.
- [ ] Quorums overlap, and the design does not claim linearizability from overlap alone.
- [ ] Eventual consistency has conflict resolution, reconciliation and a staleness metric.
- [ ] Cross-service work uses a saga/outbox, not a hidden distributed transaction.
- [ ] Each invariant has a verification test and a production metric.
- [ ] The consistency model is traceable from design through release and operation.

## Sharp edges

- **"Strong" is ambiguous.** Linearizability is about single-object real-time order; serializability
  is about transactions; strict serializability combines both.
- **CAP is misused.** It constrains behaviour during a partition, not normal operation. PACELC is
  the everyday consistency/latency trade-off.
- **Quorum overlap is necessary, not sufficient.** W + R > N prevents read/write sets from missing
  each other; it does not by itself give linearizability.
- **Snapshot isolation allows write skew.** Two transactions can each read a disjoint set and write
  a conflicting set; a serializable database or a materialized conflict check is still needed.
- **Last-write-wins loses data.** Wall clocks skew and concurrent writes are not ordered by time;
  use a version, a CRDT or a domain merge.
- **Sagas lack isolation.** Other transactions can observe intermediate states; design
  countermeasures and idempotent compensations.
- **Caches silently weaken the model.** A cache with no invalidation is an eventual read model,
  whatever the database claims.
- **Session guarantees are per session.** Read-your-writes for one user does not make the data
  globally fresh.

## Related skills

- `distributed-systems-fundamentals` — CAP, PACELC, replication and consensus basics.
- `data-access-patterns` — isolation levels, lost updates, serialization failures and retries.
- `reliable-messaging` — outbox, inbox, idempotent consumers and sagas.
- `cqrs-read-models` — projection lag, read models and rebuilds.
- `tactical-domain-modeling` — aggregate boundaries and transactional invariants.
- `data-design` and `database` — constraints, indexes and storage behavior.
- `performance-engineering` — latency and throughput trade-offs of the chosen model.
- `software-lifecycle` — consistency evidence at the lifecycle gates.

## Reference files

| File | Read it when |
|---|---|
| [references/models.md](references/models.md) | You need the model hierarchy, anomalies, mechanisms and CAP/PACELC detail |
| [references/verification.md](references/verification.md) | You need the manifest schema, checker rules and test strategy |

## Sources

- [Jepsen: Consistency models](https://jepsen.io/consistency/models) — the hierarchy from strict serializable and linearizable through causal, read-your-writes and monotonic reads; availability limits.
- [Azure Cosmos DB consistency levels](https://learn.microsoft.com/en-us/azure/cosmos-db/consistency-levels) — strong, bounded staleness, session, consistent prefix and eventual; the PACELC trade-off between consistency, availability, latency and throughput.
- [PostgreSQL: Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html) — Serializable produces the same effect as running transactions one at a time; dirty read, nonrepeatable read, phantom read and serialization anomaly definitions.
- [Amazon DynamoDB read consistency](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html) — eventually consistent is the default; strongly consistent reads are available for tables and LSIs; GSIs and streams are eventually consistent.
- [microservices.io: Saga](https://microservices.io/patterns/data/saga.html) — data consistency across services without distributed transactions; compensating transactions and the lack of isolation.
- [microservices.io: Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html) — store the message in the same transaction as the state change; the relay may publish twice, so consumers must be idempotent.
- [Abadi, Consistency Tradeoffs in Modern Distributed Database System Design](https://www.cs.umd.edu/~abadi/papers/abadi-pacelc.pdf) — CAP applies during failures; PACELC adds the consistency/latency trade-off in normal operation.
- [Gilbert and Lynch, Perspectives on the CAP Theorem](https://groups.csail.mit.edu/tds/papers/Gilbert/Brewer2.pdf) — the trade-off between consistency, availability and partition tolerance.
- [Shapiro et al., Conflict-free Replicated Data Types](https://hal.inria.fr/inria-00609399/document) — replicated data types that converge without coordination.
