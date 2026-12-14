# Partitioning schemes

## Kinds of partitioning

| Kind | Splits | Use it for |
|---|---|---|
| Horizontal (sharding) | Rows/items by key into partitions with the same schema | Volume and throughput beyond one node |
| Vertical | Columns/attributes of an entity into separate stores | Separating hot, frequently read fields from large or rarely read ones |
| Functional | Data by business area (bounded context) | Isolation between areas; independent scaling and ownership |

## Horizontal schemes

| Scheme | Placement | Strengths | Weaknesses |
|---|---|---|---|
| Hash mod N | `H(key) mod N` | Simple, even for many similar keys | Changing N moves most keys; no range scans |
| Consistent hashing | First token at or after `H(key)` on a ring; each node owns many virtual nodes | Adding or removing a node moves close to the minimum share | Ring shares vary with few virtual nodes; no range scans |
| Fixed logical partitions | `H(key) mod L` with L large and fixed (for example 1,024), logical partitions mapped to fewer physical nodes | Rebalancing moves whole logical partitions; key mapping never changes | L caps the number of physical nodes; pick it for the long term |
| Range | Key ranges (A–F, 2026-01, id 0–999,999) | Range scans; easy to split a range | Ordered or popular ranges get hot |
| Directory (lookup) | A table maps key → partition | Any placement policy (premium tenants, data residency) | The directory is on every path and must be highly available and cached |

`scripts/shard_skew.py` simulates the first two. For fixed logical partitions, run it with
`--partitions L` to check balance across logical partitions; their mapping to physical nodes is a
separate bin-packing step.

## Choosing the key

1. List the frequent operations and the attributes they filter on.
2. Candidate keys: attributes present in most frequent operations with many distinct values.
3. Export `key,count` for each candidate over a representative period (requests per key is the
   best measure; rows or bytes when requests are not available).
4. Simulate with your target partition count and skew limit; look at the hottest keys.
5. Prefer the candidate with acceptable skew that keeps the most frequent operations
   single-partition. Write down which queries become cross-partition and how they are served.

## Hot keys

| Option | How | Cost |
|---|---|---|
| Split the key | Append a bucket suffix (`tenant-001#0..3`), writes pick a bucket, reads query all buckets | Reads fan out over the buckets; ordering per key is lost across buckets |
| Dedicated partition | Directory entry sends the key to its own partition or cluster | Operational special case; capacity planned per key |
| Change the key | Partition by a finer attribute (order id instead of tenant id) | Queries by the coarse attribute become cross-partition |
| Cache reads | Serve hot reads from a cache in front of the partition | Only helps read-heavy keys; adds staleness |

## Resharding checklist

- [ ] Measure current skew and top keys with fresh counts.
- [ ] Simulate the new partition count with `--resize` and confirm the share of keys that move.
- [ ] Decide online (dual reads or writes, backfill, cut over) or offline migration.
- [ ] Throttle data movement so it does not starve production traffic.
- [ ] Verify row counts and checksums per partition after the move.
- [ ] Update every router, producer and consumer that computes placement, at the same time or
      through a versioned mapping.
