# consistency.yaml: manifest, checker and verification

`scripts/consistency_check.py` reads one manifest per system or bounded context. The manifest is
small on purpose: it states the invariant, the chosen model, the mechanism, the read paths and the
evidence. The checker proves the declaration is internally consistent; it does not prove the
database or the code implements it.

## A complete manifest

```yaml
schema_version: 1
system: shop
invariants:
  - id: order-total
    statement: "order total equals the sum of its lines"
    owner: ordering
    scope: single-aggregate
    model: strict-serializable
    staleness_seconds: 0
    mechanism: single-node-transaction
    verification: tests/order-total.test.ts
  - id: stock-not-negative
    statement: "stock never goes below zero"
    owner: inventory
    scope: cross-service
    model: eventual
    staleness_seconds: 5
    mechanism: saga
    conflict_resolution: reservation-token
    reconciliation: jobs/reconcile-stock.ts
    staleness_metric: inventory_lag_seconds
    verification: tests/stock-invariant.test.ts
stores:
  - name: orders-primary
    role: write
    replication: sync
  - name: orders-replica
    role: read
    replication: async
    max_staleness_seconds: 2
  - name: stock-cache
    role: cache
    invalidation: versioned
sessions:
  - name: checkout
    read_your_writes: true
    monotonic_reads: true
    sticky: true
```

## Fields

| Field | Required | Meaning |
|---|---|---|
| `schema_version` | Yes | Must be `1` |
| `system` | Yes | System or bounded context name |
| `invariants[].id` | Yes | Unique kebab-case id |
| `invariants[].statement` | Yes | The business rule that must never be false |
| `invariants[].owner` | Yes | Team or module accountable for it |
| `invariants[].scope` | Yes | `single-node`, `single-aggregate`, `cross-aggregate` or `cross-service` |
| `invariants[].model` | Yes | A model from the allowed set |
| `invariants[].staleness_seconds` | Yes | `0` for strong models; a positive number for bounded or eventual |
| `invariants[].mechanism` | Yes | `single-node-transaction`, `optimistic-concurrency`, `pessimistic-lock`, `consensus`, `quorum`, `session-token`, `saga`, `outbox`, `crdt`, `two-phase-commit` or `custom` |
| `invariants[].verification` | Yes | Test or check file that exists |
| `invariants[].conflict_resolution` | For eventual/bounded | How concurrent writes merge |
| `invariants[].reconciliation` | For eventual/bounded | Repair or anti-entropy path |
| `invariants[].staleness_metric` | For eventual/bounded | Metric that exposes lag |
| `stores[].role` | Yes | `write`, `read` or `cache` |
| `stores[].replication` | For write/read | `none`, `sync`, `async` or `quorum` |
| `stores[].replicas` | For quorum | Number of replicas |
| `stores[].write_quorum` | For quorum | Writes required per write |
| `stores[].read_quorum` | For quorum | Reads required per read |
| `stores[].max_staleness_seconds` | For async reads | Measured or designed lag bound |
| `stores[].invalidation` | For cache | `none`, `ttl` or `versioned` |
| `sessions[].read_your_writes` | No | Session guarantee |
| `sessions[].monotonic_reads` | No | Session guarantee |
| `sessions[].sticky` | No | Whether the session stays on one replica |

## Checker rules

| Finding | Trigger | Fix |
|---|---|---|
| `strong-staleness` | A strong model has `staleness_seconds` other than 0 | Set 0 or choose a weaker model |
| `strong-async-read` | A strong invariant coexists with an async read replica and no session guarantee | Read the primary, use a session token, or weaken the model |
| `eventual-incomplete` | An eventual/bounded invariant lacks conflict resolution, reconciliation or a metric | Declare the merge, repair and lag measurement |
| `quorum-no-overlap` | `write_quorum + read_quorum <= replicas` | Increase a quorum or change the model |
| `cross-service-strong` | A cross-service invariant claims serializable/strict serializable/linearizable without consensus or 2PC | Merge the boundary, use consensus, or choose eventual consistency |
| `cache-no-invalidation` | A strong invariant coexists with a cache that has `invalidation: none` | Use versioned keys or a TTL and verify the stale path |
| `missing-verification` | The verification file does not exist | Add the invariant test or correct the path |

## Test strategy

1. **Invariant test.** Write the statement as an executable property and run it against concurrent
   writers, not only a single happy path.
2. **Anomaly test.** For the chosen isolation level, test the anomaly it permits and the one it
   must prevent. A lost-update test is mandatory for any read-modify-write.
3. **Read-path test.** Force the read to hit a replica or cache; assert the promise for the session
   and for a different session.
4. **Conflict test.** Apply concurrent writes and assert the merge rule. Include a duplicate
   delivery case for any event-driven merge.
5. **Repair test.** Corrupt or diverge a replica, run reconciliation, and assert convergence.
6. **Load and partition test.** Use a controlled harness or a tool such as Jepsen for a
   linearizability claim; do not infer it from unit tests.
7. **Production metric.** Export the staleness or reconciliation metric, alert on the budget, and
   record the metric next to the invariant.

## Limits

- The checker is a declaration checker. It cannot prove the database's isolation, the quorum
  protocol, the merge function or the absence of stale caches.
- A `staleness_seconds` value is a design budget until a production metric confirms it.
- A passing manifest with no concurrent tests is a hypothesis, not evidence.
- A cross-service strong claim is a red flag even when the manifest names 2PC; confirm that the
  cost is deliberate and the failure modes are handled.
