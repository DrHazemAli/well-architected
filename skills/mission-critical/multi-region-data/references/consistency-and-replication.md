# Consistency, replication and conflicts

## The core trade-off

In a distributed store a regional failure forces a choice. Microsoft states it directly for Cosmos
DB: a distributed system cannot provide an RPO of zero and an RTO of zero at the same time, which
is why strong consistency is not allowed with multiple write regions. Generalised:

| You want | You give up |
|----------|-------------|
| No data loss on regional failure (synchronous cross-region replication) | Write latency; write availability during the failure until failover |
| Writes available in every region during a regional failure | Some recent writes can be lost or conflict; consistency is weaker |
| Low read latency everywhere | Reads may be stale |
| Lower cost | Fewer write regions, fewer replicas, longer recovery |

## Topologies

| Topology | Writes | Reads | Failure behaviour | Typical RPO/RTO character |
|----------|--------|-------|-------------------|---------------------------|
| Single region, zone-redundant | One region | Same region | Survives zone loss; region loss means outage or restore | Zone: no loss expected; region: backup-based |
| Single write region + read replicas | One region | Every region | Reads continue; writes stop until failover | RPO depends on replication lag and consistency; RTO = detection + failover |
| Single write region, synchronous replicas (strong) | One region | Every region | No data loss; writes stop until failover | RPO 0; RTO = detection + failover |
| Multi-region writes | Every region | Every region | Remaining regions keep writing; unreplicated writes from the failed region may be missing or conflict | RPO minutes; near-zero RTO when clients are configured correctly |
| Partitioned "home region" per tenant or entity | Per partition, one region | Every region | Only partitions homed in the failed region are affected | As single-write, per partition |
| Write buffer (queue) in front of the store | Queue accepts writes; processor applies them | Store | Writes accepted while the store is down; replayed later | Read-after-write delayed |

## Consistency levels (Cosmos DB naming, strongest to weakest)

| Level | Guarantee in plain words | Multi-region writes |
|-------|--------------------------|---------------------|
| Strong | Reads see the latest committed write | Not allowed |
| Bounded staleness | Reads lag by at most K versions or T time | Allowed, but Microsoft calls it an anti-pattern for multi-write; multi-region minimums are 100,000 writes or 300 seconds |
| Session | A client reads its own writes, in order, within its session | Allowed; common default |
| Consistent prefix | Reads never see out-of-order writes | Allowed |
| Eventual | Replicas converge eventually; no ordering guarantee | Allowed |

Region-outage RPO from Microsoft's table:

| Regions | Write regions | Consistency | RPO |
|---------|---------------|-------------|-----|
| 1 | Single or multiple | Any | < 240 minutes |
| > 1 | Single | Session, consistent prefix, eventual | < 15 minutes |
| > 1 | Single | Bounded staleness | K and T |
| > 1 | Single | Strong | 0 |
| > 1 | Multiple | Session, consistent prefix, eventual | < 15 minutes |
| > 1 | Multiple | Bounded staleness | K and T |

These are platform bounds, not measured values. Measure your own lag and drill results.

## Avoiding conflicts before resolving them

Conflict resolution policies decide a winner; they do not make the business outcome right. Reduce
the need for them:

- **Home partitions.** Route each tenant, account or aggregate's writes to one region; other
  regions read. Fail over the home when the region fails.
- **Append, do not update.** Event-style records (orders, ledger entries, audit) rarely conflict
  when each write is a new item with a unique ID.
- **Commutative operations.** Counters and sets that merge (CRDT-style) avoid lost updates.
- **Idempotency.** Client-generated IDs plus idempotent handlers make retries and replays safe.
- **Optimistic concurrency.** Use ETags or version fields within a region; across regions they do
  not prevent conflicts but help detect them.

## Resolving conflicts

| Strategy | When | Risk |
|----------|------|------|
| Last writer wins on a timestamp | Updates are full replacements and losing one is acceptable | Silent loss of the other write; clock semantics matter |
| Last writer wins on a domain version field | You control a meaningful ordering (sequence, version) | Requires all writers to maintain the field |
| Custom merge | Entity-specific rules (merge sets, sum counters) | Code must be correct, deterministic and tested |
| Manual / application resolution from a conflict feed | Rare, high-value conflicts | Needs a monitored process |

In Cosmos DB, deletes always win over concurrent inserts or replaces. Plan soft deletes if that is
not acceptable.

## CQRS and asynchronous writes

Microsoft's mission-critical guidance suggests load-levelling writes with asynchronous messaging
(CQRS or event sourcing with Service Bus or Event Hubs). Two consequences to design for:

- There is a delay between a write and when it can be read. Confirm the business accepts it and
  give users feedback (accepted, processing, done).
- A persisted queue can absorb writes while the store is unavailable and replay them afterwards.
  This also covers the gap between the store's SLA and a request-level error budget.

## Analytics

Keep analytical load off the transactional store. ETL and analytical queries consume throughput.
For Cosmos DB, Microsoft recommends Mirroring for Microsoft Fabric for new zero-ETL analytics and
the change feed only for simple analytical scenarios. See `data-platform-architecture`.
