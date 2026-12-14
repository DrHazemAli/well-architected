# Consistency models, anomalies and mechanisms

A consistency model is a safety property: it declares which histories a system may legally
produce. The models below are a practical subset, ordered roughly from strongest to weakest. They
are not interchangeable, and "strong" alone is not a model.

## The model hierarchy

| Model | Promise | Typical mechanism | Cost |
|---|---|---|---|
| Strict serializable | Serializability plus real-time order across transactions and single-object operations | Serializable transaction on a consensus-backed store | Highest coordination and latency |
| Linearizable | Every operation appears to take effect atomically at some point between invocation and response | Consensus, single leader, or a quorum with a carefully verified protocol | Latency and reduced availability during partitions |
| Serializable | Concurrent transactions produce the same effect as some serial order | Serializable isolation, optimistic concurrency with retry | Retries and contention |
| Snapshot isolation | A transaction reads a consistent snapshot; write-write conflicts are detected | MVCC | Allows write skew; not serializable |
| Repeatable read | Rows read once do not change during the transaction | MVCC or locks | Phantoms and write skew may remain |
| Read committed | A read sees only committed data, but may see different committed values on re-read | Row locks or MVCC | Nonrepeatable and phantom reads |
| Causal | Causally related operations are seen in order by every replica | Version vectors, causal delivery | Concurrent writes still need merging |
| Read-your-writes | A session sees its own committed writes | Session token, sticky session, primary read | Not a global guarantee |
| Monotonic reads | A session does not go backwards in time | Sticky session, version check | Per session only |
| Bounded staleness | Reads are at most a stated amount behind | Replica lag bound, quorum lease | Requires a measured bound |
| Eventual | Replicas converge if writes stop | Async replication, anti-entropy | Conflict resolution and reconciliation required |

The hierarchy matters: strict serializable implies serializable and linearizable; linearizable
implies sequential and causal; causal implies read-your-writes and monotonic reads. Weaker models
are not "wrong"; they are different product promises.

## Anomalies to name

| Anomaly | What happens | Model that must prevent it |
|---|---|---|
| Dirty read | A transaction reads another transaction's uncommitted write | Read Committed or stronger |
| Nonrepeatable read | A re-read sees a different committed value | Repeatable Read or stronger |
| Phantom read | A re-run query sees a different set of rows | Serializable or snapshot with predicate protection |
| Lost update | Two read-modify-write cycles overwrite each other | Optimistic concurrency, row lock or serializable |
| Write skew | Two transactions read disjoint sets and write a conflicting set | Serializable or an explicit materialized conflict check |
| Serialization anomaly | The committed result is not equivalent to any serial order | Serializable |

PostgreSQL's documentation defines Serializable as "any concurrent execution of a set of Serializable
transactions is guaranteed to produce the same effect as running them one at a time in some order."
Snapshot isolation is weaker: it prevents lost updates but can allow write skew.

## CAP and PACELC

- **CAP:** during a network partition, a distributed system cannot guarantee consistency,
  availability and partition tolerance at the same time. The theorem is about failure behaviour,
  not normal operation.
- **PACELC:** if there is a partition (P), choose availability (A) or consistency (C); else (E),
  choose latency (L) or consistency (C). This is the everyday trade-off that CAP does not describe.

Do not use CAP to justify a stale read during normal operation. Use PACELC, a staleness budget and
a measured lag.

## Mechanisms

| Mechanism | Gives | Does not give |
|---|---|---|
| Single-node ACID transaction | Atomicity, isolation, durability on one database | Cross-service atomicity |
| Optimistic concurrency (version check) | Lost-update prevention without long locks | Conflict-free merges or cross-row invariants |
| Pessimistic lock | Serialized access to a row or range | Throughput at scale; deadlock freedom |
| Consensus (Raft/Paxos) | Linearizable operations on a replicated log | Low latency across regions |
| Quorum | Overlapping read/write sets when W + R > N | Linearizability by itself |
| Session token / sticky session | Read-your-writes and monotonic reads for one session | Global freshness |
| Saga | Cross-service workflow with compensations | Isolation; intermediate states are visible |
| Transactional outbox | State change and message commit together | Exactly-once delivery; consumers must dedupe |
| CRDT | Convergence without coordination for suitable data types | Arbitrary business invariants |
| Cache with versioned keys | Lower latency with a bounded staleness story | Freshness unless invalidation is correct |

## Cross-service rules

1. **Do not span services with one database transaction.** It couples their availability and
   creates a distributed transaction by another name.
2. **Use a saga for a multi-step business transaction.** Each step is a local transaction; a
   compensable step has an explicit compensation; a retryable step is idempotent.
3. **Use an outbox for events.** Write the state change and the outgoing message in one local
   transaction; a relay publishes; consumers dedupe.
4. **Accept that sagas lack isolation.** Other readers can see intermediate states. Design the
   user experience and the invariants for that.
5. **If the invariant truly must be atomic across services, merge the services or use a
   consensus-backed store.** Do not hide the cost in a framework.

## Sources

- [Jepsen: Consistency models](https://jepsen.io/consistency/models)
- [Azure Cosmos DB consistency levels](https://learn.microsoft.com/en-us/azure/cosmos-db/consistency-levels)
- [PostgreSQL: Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html)
- [Amazon DynamoDB read consistency](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html)
- [microservices.io: Saga](https://microservices.io/patterns/data/saga.html)
- [microservices.io: Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html)
- [Abadi, PACELC](https://www.cs.umd.edu/~abadi/papers/abadi-pacelc.pdf)
- [Gilbert and Lynch, CAP](https://groups.csail.mit.edu/tds/papers/Gilbert/Brewer2.pdf)
- [Shapiro et al., CRDTs](https://hal.inria.fr/inria-00609399/document)
