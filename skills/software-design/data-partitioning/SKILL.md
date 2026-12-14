---
name: data-partitioning
description: >-
  Designs how data and load are split across partitions, shards or nodes: horizontal, vertical
  and functional partitioning, choosing a partition key from real access patterns, hash, range,
  directory and consistent-hash schemes, hot keys and tenant skew, rebalancing and resharding,
  and cross-partition queries and transactions, with a deterministic simulator that replays real
  key counts through hash-mod or consistent hashing to report per-partition load, skew, hot keys
  and keys moved on resize. Use when the user asks how to shard a database, pick a partition or
  shard key, fix a hot partition, noisy tenant or uneven shards, compare hash and range
  partitioning, use consistent hashing or virtual nodes, add shards without moving everything, or
  plan Cosmos DB, Kafka, Cassandra or DynamoDB partition keys.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "partitioning, sharding, partition key, consistent hashing, virtual nodes, hot partition, skew, rebalancing, multi-tenant, scalability"
---

# Data Partitioning

Partitioning lets data and traffic grow past one machine, but only if the load spreads evenly
and most operations stay inside one partition. The partition key decides both, and it is the
hardest thing to change later. Good partitioning starts from measured key counts and access
patterns, picks a key with many values of similar weight that appears in the common queries,
plans for the few keys that are too big for any partition, and uses a scheme that does not move
most of the data when partitions are added. Measure skew and movement on your own data before
you commit.

## When to use

- Sharding a database, or choosing a partition key for a partitioned store or a log.
- A partition, shard or tenant is hot while others are idle.
- Planning to add or remove partitions, nodes or shards.
- Deciding between hash, range, directory (lookup) and consistent-hash schemes.
- Queries or transactions that span partitions are slow or impossible.

## When not to use

- Replication, quorums and consistency between copies of the same data: use
  `distributed-systems-fundamentals`.
- Isolating tenants (silo, pool, bridge models) beyond data placement: use
  `multi-tenancy-architecture`.
- Table design, indexes and normalisation inside one database: use `data-design` or `database`.
- Replicating data across regions: use `multi-region-data`.
- Capacity forecasts for how many partitions you will need: use `capacity-planning`.

## Core principles

1. **The key decides balance and locality.** Pick a key that has many distinct values, spreads
   requests (not just bytes) evenly, and is present in the most frequent queries so they hit one
   partition.
2. **Balance requests, not size.** Partitions may differ in size; what hurts is one partition
   taking a disproportionate share of reads and writes.
3. **Hash for spread, range for scans.** Hashing the key spreads sequential or clustered values
   (dates, incrementing ids, alphabetical names); ranges keep neighbours together for scans but
   concentrate recent or popular ranges.
4. **Plan for keys bigger than a partition.** A key whose load exceeds a fair partition share
   cannot be balanced by any hash. Split it (a suffix such as `tenant-001#3`, a sub-key), give it
   a dedicated partition, or change the key.
5. **Grow without moving everything.** `hash mod N` moves most keys when N changes. Consistent
   hashing with virtual nodes, or many fixed logical partitions mapped to fewer physical nodes,
   moves close to the minimum.
6. **Use a stable, language-independent hash.** Every producer and router must compute the same
   partition for a key: use a defined function (for example SHA-256 or the store's own
   partitioner), never a process-randomised hash such as Python's `hash()`.
7. **Keep transactions inside one partition.** Most stores only guarantee atomicity within a
   partition. Model aggregates so a business transaction touches one key, and use sagas when it
   cannot.
8. **Monitor and rebalance.** Real traffic differs from the plan. Track load per partition and
   per top key, and alert on skew before a partition hits its limit.

## Workflow

1. **List access patterns** with their frequency: point reads, writes, scans, aggregations, and
   the attributes each one filters on.
2. **Export key counts.** For each candidate key, count requests (or rows, or bytes) per key value
   over a representative period, into `key,count` CSV like `assets/examples/tenants-whale.csv`.
3. **Simulate.** `python3 scripts/shard_skew.py counts.csv --partitions 8 --max-skew 1.25`, and
   for growth `--resize 10`, with `--scheme hash-mod` and `--scheme ring --vnodes 128`.
4. **Handle hot keys.** For every key the tool flags as larger than a mean partition, choose
   splitting, a dedicated partition or a different key; re-run with the split keys.
5. **Choose the scheme and partition count** from the results: skew within your limit, resize
   movement near the minimum, and enough partitions for the growth horizon (logical partitions are
   cheap; physical ones are not).
6. **Design cross-partition work**: secondary indexes or read models for queries that do not
   carry the key, and sagas for operations across keys.
7. **Define rebalancing**: how partitions split, merge or move, whether it is online, and who
   triggers it.
8. **Verify in production**: per-partition request and storage metrics, top-key reports, and a
   skew alert that uses the same threshold as the simulation.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Point reads and writes by id dominate | Hash of the id | Even spread; one partition per operation |
| Range scans by time or ordered id dominate | Range partitioning on that attribute, possibly with a hash prefix | Keeps neighbours together; the prefix avoids one hot "latest" range |
| Keys arrive in order (timestamps, sequences) | Hash, or a compound key with a high-cardinality prefix | Range on an ordered key sends every new write to one partition |
| Tenants vary from tiny to huge | Hash of tenant id plus splitting or dedicated partitions for the largest | A whale tenant exceeds any fair share |
| Partitions will be added over time | Consistent hashing with virtual nodes, or many fixed logical partitions | Moves close to the minimum share of keys |
| Placement must be controlled per key (compliance, premium tenants) | Directory (lookup table) mapping keys to partitions | Explicit placement, at the cost of a lookup and its availability |
| Queries need a different key than writes | Secondary index or a read model partitioned by the query key | Avoids scatter-gather across all partitions |
| A business transaction spans keys | Re-model the aggregate, or a saga | Cross-partition transactions are rare or slow |

## Examples

### Measuring skew and hot keys

```text
$ python3 scripts/shard_skew.py assets/examples/tenants-whale.csv --partitions 4 --max-skew 1.5
FAIL: skew 2.411 (max/mean) across 4 partitions, hash-mod, 60 keys exceeds the limit 1.5
total load 392095, mean 98023.8, max 236352, min 37582
...
hottest keys:
  tenant-001                     180000 (45.9% of total) on p3  > mean partition load: split this key
  tenant-002                      42000 (10.7% of total) on p3
  ...
1 key(s) are larger than a mean partition; no mapping of whole keys can balance them
```

### What a resize moves

```text
$ python3 scripts/shard_skew.py assets/examples/devices-even.csv --partitions 8 --resize 10
RESULT: skew 1.057 (max/mean) across 8 partitions, hash-mod, 1200 keys
...
resize 8 -> 10: 953 keys move (79.4% of keys, 79.4% of load); minimum for an even rebalance 20.0%

$ python3 scripts/shard_skew.py assets/examples/devices-even.csv --partitions 8 --scheme ring --vnodes 128 --resize 10
RESULT: skew 1.204 (max/mean) across 8 partitions, ring (128 vnodes per partition), 1200 keys
...
resize 8 -> 10: 272 keys move (22.7% of keys, 22.7% of load); minimum for an even rebalance 20.0%
```

On this data the ring balances worse than `mod 8` but moves about a quarter of the keys instead
of four fifths. Its `ring share x fair` column shows why: with 128 virtual nodes the partitions
own between 0.89 and 1.19 times a fair share of the ring, and 1,200 keys add their own placement
noise. More virtual nodes even out the ring shares; only more (or smaller) keys even out the rest.

### A stable partition function (Java and Python agree)

```java
static int of(String key, int partitions) throws NoSuchAlgorithmException {
    byte[] d = MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8));
    long h = 0;
    for (int i = 0; i < 8; i++) h = (h << 8) | (d[i] & 0xff);
    return (int) Long.remainderUnsigned(h, partitions);
}
```

```python
def partition(key: str, partitions: int) -> int:
    """First 8 bytes of SHA-256, unsigned, mod N. Never use hash(): it is randomised per process."""
    return int.from_bytes(hashlib.sha256(key.encode("utf-8")).digest()[:8], "big") % partitions

def salted_keys(hot_key: str, buckets: int) -> list[str]:
    """Spread one hot key over several partitions; readers query every bucket and merge."""
    return [f"{hot_key}#{b}" for b in range(buckets)]
```

Both print `tenant-001 -> p3`, `device-00027 -> p5` for 8 partitions, the same placement
`shard_skew.py` reports. Salting `tenant-001` into 4 buckets lands on partitions 2, 3 and 4:
buckets can collide, so check the split with the simulator too.

## Patterns and anti-patterns

```text
✅ Do: choose the key from measured request counts per key value.
❌ Don't: partition by the first letter of a name, a country or a status; a few values dominate.

✅ Do: hash ordered keys, or prefix them with a high-cardinality attribute.
❌ Don't: range-partition on creation time and send every new write to the newest partition.

✅ Do: split or isolate keys larger than a fair partition share.
❌ Don't: keep adding partitions while one tenant stays on one of them.

✅ Do: many logical partitions or consistent hashing with virtual nodes for growth.
❌ Don't: hash mod (number of servers); adding one server moves most of the data.

✅ Do: a defined hash (SHA-256, or the store's partitioner) shared by every router.
❌ Don't: Python hash(), or any per-process or per-language default hash, for placement.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `shard-skew` | `python3 scripts/shard_skew.py KEYS.csv --partitions N [--scheme hash-mod\|ring] [--vnodes V] [--resize M] [--max-skew R] [--json]` | For the given key counts and a SHA-256-based hash-mod or consistent-hash ring: load per partition, the share of the ring each partition owns (ring), max/mean skew against a limit, hottest keys, keys larger than a fair share, and the share of keys and load that move when N changes | Your store's own partitioner (Cosmos DB, Kafka, Cassandra, DynamoDB hash differently); future traffic; range or directory schemes; storage limits per partition; the cost of moving data |

Exit codes: 0 skew within `--max-skew` (or no limit given: output starts with `RESULT:`), 1 skew
above the limit, 2 invalid input. Re-run it with fresh counts before every resharding.

## Checklist

- [ ] The partition key is chosen from measured access patterns and appears in the frequent queries.
- [ ] `shard_skew.py` passes with your skew limit on recent key counts.
- [ ] Every key larger than a mean partition has a plan (split, dedicated partition or new key).
- [ ] Growth uses consistent hashing, virtual nodes or fixed logical partitions; resize movement is measured.
- [ ] All routers and producers compute placement with the same defined hash.
- [ ] Queries without the key use an index or read model; cross-key operations use sagas.
- [ ] Per-partition load and top keys are monitored with a skew alert.

## Sharp edges

- **Hot key, not hot partition** — symptom: adding partitions does not help. Cause: one key carries
  more load than a partition can. Fix: split the key or give it dedicated capacity.
- **Ordered keys** — symptom: the newest partition is always hot. Cause: range partitioning on time
  or a sequence. Fix: hash, or add a high-cardinality prefix.
- **Resharding storms** — symptom: hours of data movement after adding a node. Cause: `mod N`
  placement. Fix: consistent hashing, virtual nodes or logical partitions.
- **Scatter-gather queries** — symptom: one query fans out to every partition and is as slow as the
  slowest. Cause: the query does not carry the partition key. Fix: an index or read model
  partitioned by the query's key.
- **Simulated hash differs from the store's** — symptom: production skew differs from the tool's.
  Cause: stores use their own hash functions. Fix: treat the tool's result as the distribution of
  your key values, and confirm with the store's per-partition metrics.

## Related skills

- `distributed-systems-fundamentals` — replication, quorums and consistency.
- `multi-tenancy-architecture` — tenant isolation models.
- `capacity-planning` — partition counts from growth and headroom.
- `data-design` — data modelling and storage choices.
- `multi-region-data` — replication across regions.

## Reference files

| File | Read it when |
|---|---|
| [references/partitioning-schemes.md](references/partitioning-schemes.md) | You compare schemes, plan resharding or split hot keys |
| [assets/examples/tenants-whale.csv](assets/examples/tenants-whale.csv) | You prepare a key-count file for the simulator |

## Sources

- [Microsoft, Data partitioning guidance](https://learn.microsoft.com/en-in/azure/architecture/best-practices/data-partitioning) — horizontal, vertical and functional partitioning; the sharding key spreads the workload evenly and is hard to change; balance requests rather than size; hash a customer identifier instead of using the first letter of a name; rebalancing and cross-partition queries.
- [Karger et al., Consistent Hashing and Random Trees (1997)](https://cs.brown.edu/courses/csci2950-u/f09/papers/chash97stoc.pdf) — balance and monotonicity: when buckets are added, items move only to new buckets; several points per bucket on the circle.
- [Amazon's Dynamo (paper text, All Things Distributed)](https://www.allthingsdistributed.com/2007/10/amazons_dynamo.html) — the hash ring, keys owned by the first node clockwise, virtual nodes with several positions per physical node.
