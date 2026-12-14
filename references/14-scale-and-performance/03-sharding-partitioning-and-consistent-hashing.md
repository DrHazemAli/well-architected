---
title: Sharding, Partitioning and Consistent Hashing
folder: 14-scale-and-performance
order: 3
sources_verified: 2026-12-14
---

# Sharding, Partitioning and Consistent Hashing

Partition by the key your queries actually use, plan for resharding before you need it, and remember that the partition key becomes a permanent constraint on every future query.

> **The principle I use here.** Partition for blast radius, not for symmetry. The key decides who fails together. See [Redundancy and common-mode failure](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/04-redundancy-and-common-mode-failure.md).

## Choosing a partition key

The key decides which queries are cheap forever. Criteria, in order:

1. **Query alignment**: the most frequent query filters on the key, so it hits one partition.
2. **Even distribution**: no single value dominates. Tenant keys fail this test when one tenant is 40 percent of the data.
3. **Bounded growth per partition**: a partition that grows without limit eventually becomes the bottleneck it was meant to remove.
4. **Stable value**: a key that changes forces a row to move between partitions.

Azure's sharding pattern documents the trade directly, including the "hot partition" problem and the shard-map approach to routing.

## Strategies

| Strategy | How | Trade |
|---|---|---|
| Range partitioning | Contiguous key ranges per shard | Efficient range scans, risk of hot ranges |
| Hash partitioning | Hash of key modulo shards | Even distribution, range queries fan out |
| Directory or lookup | A shard map from key to shard | Flexible rebalancing, an extra lookup and a new critical component |
| Consistent hashing | Keys and nodes mapped on a ring | Adding a node moves only a fraction of keys |

MongoDB's sharding documentation describes the same choice at the database level: hashed sharding, which hashes the shard key value and assigns ranges of hashes, and ranged sharding, which divides data into ranges of the key itself. Cassandra's architecture documentation describes its ring topology. Both are useful concrete references for the trade.

## Consistent hashing, in one paragraph

With `hash(key) mod N`, adding a node remaps nearly every key, which means moving nearly all data. Consistent hashing places both keys and nodes on a ring and assigns each key to the next node clockwise, so adding a node moves only the keys between it and its predecessor, roughly `1/N` of the data. Virtual nodes (each physical node appearing at many ring positions) smooth the distribution. Tom White's article and the Dynamo paper are the standard references, and the idea underpins many caches and distributed stores.

## Resharding without downtime

The plan should exist before the first shard fills:

1. **Logical shards greater than physical nodes** (for example 256 logical shards over 8 nodes), so growth means moving whole logical shards.
2. **A routing layer** that maps logical shard to physical node, so a move is a configuration change rather than a code change.
3. **Double-write or replicate, then cut over**, with a verification step comparing counts per shard.
4. **Keep the old shard readable** until the new one has served traffic successfully for a defined period.

## Cross-shard operations

The costs that surprise teams:

- **Joins across shards** are application-level work or a denormalized read model, per [../08-cqrs-read-models/02-read-model-design-and-projections.md](../08-cqrs-read-models/02-read-model-design-and-projections.md).
- **Transactions across shards** need two-phase commit or a saga, per [../10-count-reconciliation/04-sagas-compensation-and-money-safety.md](../10-count-reconciliation/04-sagas-compensation-and-money-safety.md).
- **Aggregates across shards** need scatter-gather, which multiplies latency by the slowest shard.
- **Unique constraints across shards** need a central sequence, a UUID, or a composite key that includes the shard key.

If a design needs a global unique integer sequence, the partition key cannot be the only ordering mechanism; use UUIDv7 or ULID, which are time-ordered and globally unique ([RFC 9562](https://www.rfc-editor.org/rfc/rfc9562.html), [ULID spec](https://github.com/ulid/spec)).

## Identifying a bad partition

- One shard's disk, CPU or IOPS grows faster than the others.
- p99 latency for one tenant is ten times the median, because that tenant's key dominates a shard.
- Rebalancing takes hours because shards are large and moves are whole shards.

Two remedies to consider for a hot key: a composite key such as tenant plus time bucket, or a logical-shard layer that allows splitting the hot key, rather than a bigger machine.

## Sources

- [Sharding pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/sharding), Microsoft. Supports: shard key selection, hot partitions, shard maps.
- [MongoDB sharding](https://www.mongodb.com/docs/manual/sharding/), MongoDB. Supports: hashed and ranged shard keys.
- [Cassandra architecture](https://cassandra.apache.org/doc/latest/cassandra/architecture/), Apache Cassandra. Supports: ring topology and partitioners.
- [Consistent Hashing](https://tom-e-white.com/2007/11/consistent-hashing.html), Tom White. Supports: the ring algorithm.
- [Dynamo paper](https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf), DeCandia et al. Supports: consistent hashing with virtual nodes in production.
- [RFC 9562: UUIDs](https://www.rfc-editor.org/rfc/rfc9562.html) and [ULID spec](https://github.com/ulid/spec). Support: globally unique, time-ordered identifiers.

## Related

- [01-capacity-estimation-and-latency-numbers.md](01-capacity-estimation-and-latency-numbers.md)
- [02-caching-strategies.md](02-caching-strategies.md)
- [../10-count-reconciliation/01-consistency-models-for-counters-and-ledgers.md](../10-count-reconciliation/01-consistency-models-for-counters-and-ledgers.md)

## Related skills

- [`data-partitioning`](../../skills/software-design/data-partitioning/SKILL.md)
- [`data-design`](../../skills/software-design/data-design/SKILL.md)
- [`distributed-systems-fundamentals`](../../skills/software-design/distributed-systems-fundamentals/SKILL.md)
- [`azure-data-services`](../../skills/cloud/microsoft/azure/azure-data-services/SKILL.md)
