---
title: Consistency Models for Counters and Ledgers
folder: 10-count-reconciliation
order: 1
sources_verified: 2026-12-14
---

# Consistency Models for Counters and Ledgers

State the guarantee each number needs (linearizable, read-your-writes, eventually consistent), because the guarantee decides the data structure, the failure behaviour and the reconciliation effort.

> **The principle I use here.** Choose the invariant first, then the consistency model. The model is a cost you pay to protect the invariant. See [Safe state and failure containment](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/01-safe-state-and-failure-containment.md).

## The ladder

| Guarantee | Meaning | Typical cost |
|---|---|---|
| Linearizable | Every read sees the latest committed write; operations appear in one global order | Single-writer bottleneck or consensus per write |
| Serializable | Transactions behave as if executed one at a time | Locking or optimistic retries under contention |
| Read-your-writes | A client sees its own writes | Sticky routing or waiting for a replica offset |
| Monotonic reads | A client never sees older data than it already saw | Session pinning or version checks |
| Eventual | Replicas converge, given no new writes | Nothing, plus a reconciliation job |

Those definitions are working definitions for this handbook, close to the usual ones in the distributed-systems literature; the table is a summary and is not quoted from a page that was read. Martin Kleppmann's *Designing Data-Intensive Applications* is the standard treatment of the ladder and is cited here as further reading rather than checked page by page. Abadi's PACELC formulation adds the everyday trade that the CAP theorem hides: even when there is no partition, you trade latency against consistency.

## Counters, four designs

| Design | Consistency | Use when |
|---|---|---|
| Single row with atomic update (`UPDATE ... SET n = n - 1 WHERE n > 0`) | Linearizable | Contention is low and correctness matters (seats, credits) |
| Sharded counters (N rows summed) | Eventual across shards | High write throughput, approximate reads acceptable |
| Counter derived from an append-only log | Deterministic from the log, eventual in projection | Audit needed, rebuild possible |
| CRDT counters (grow-only, PN-counter) | Strong eventual consistency | Multi-region writes, no coordination |

The critical property for the first design is the conditional update: `WHERE n > 0` makes the decrement safe under concurrency and returns zero rows when the resource is exhausted, which is a business answer rather than an error. An application-level read-then-write is a lost update waiting to happen.

## What each design implies for reconciliation

- **Single row**: reconciliation is a constraint check (no negative values, sum of movements equals balance). Cheap.
- **Sharded**: reconciliation must sum shards and compare against the ledger. Drift is expected and must be bounded by a tolerance.
- **Derived from a log**: reconciliation is a replay and compare, per [../08-cqrs-read-models/03-consistency-rebuild-and-backfill.md](../08-cqrs-read-models/03-consistency-rebuild-and-backfill.md).
- **CRDT**: reconciliation compares replicas and reports divergence, which should converge without intervention.

## Choosing, in practice

1. Ask what a wrong number costs. A dashboard count is not the same as an account balance.
2. Ask who reads it and how soon after the write. If the same user reads immediately, you need read-your-writes at minimum.
3. Ask whether the number can be recomputed from a log. If it can, store the log and treat the number as a cache.
4. Ask how often you are willing to run a reconciliation and what tolerance is acceptable. That answer is a business decision, so put it in the decision record.

## The rule worth enforcing

Every derived number gets: a source of truth named in the schema or documentation, a recomputation query, and a scheduled comparison. A number without those three is an opinion with a decimal point.

## Sources

- *Designing Data-Intensive Applications*, Martin Kleppmann, O'Reilly, 2017. Book: consistency models, replication, distributed transactions. Publisher page: [dataintensive.net](https://dataintensive.net/).
- [PACELC paper](https://www.cs.umd.edu/~abadi/papers/abadi-pacelc.pdf), Daniel Abadi. Supports: latency-consistency tradeoff.
- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: read model staleness.
- [Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view), Microsoft. Supports: a materialized view is a read model or projection that persists data derived from one or more source stores.
## Related

- [02-double-entry-ledgers-and-invariants.md](02-double-entry-ledgers-and-invariants.md)
- [03-reconciliation-design-and-drift-detection.md](03-reconciliation-design-and-drift-detection.md)
- [../14-scale-and-performance/03-sharding-partitioning-and-consistent-hashing.md](../14-scale-and-performance/03-sharding-partitioning-and-consistent-hashing.md)

## Related skills

- [`consistency-models`](../../skills/software-design/consistency-models/SKILL.md)
- [`distributed-systems-fundamentals`](../../skills/software-design/distributed-systems-fundamentals/SKILL.md)
- [`data-design`](../../skills/software-design/data-design/SKILL.md)
- [`multi-region-data`](../../skills/mission-critical/multi-region-data/SKILL.md)
