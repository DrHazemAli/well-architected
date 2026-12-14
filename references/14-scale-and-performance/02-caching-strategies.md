---
title: Caching Strategies
folder: 14-scale-and-performance
order: 2
sources_verified: 2026-12-14
---

# Caching Strategies

A cache is a copy with a staleness policy, so the design work is choosing the invalidation rule and deciding what the system does when the cache is empty, cold or wrong.

> **The principle I use here.** A cache is a copy with a staleness contract. Name the contract before you name the cache. See [Contracts, invariants and state transitions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/03-contracts-invariants-and-state-transitions.md).

## The patterns

| Pattern | Read path | Write path | Risk |
|---|---|---|---|
| Cache-aside | App checks cache, on miss reads store and fills | App writes store and invalidates cache | Stale data if invalidation is missed |
| Read-through | Cache library loads on miss | Depends on configuration | Less control over fill behaviour |
| Write-through | Cache updated on write | App writes cache, cache writes store | Write latency includes store |
| Write-behind | Cache updated, store later | Async flush | Data loss on crash |
| Refresh-ahead | Cache refreshes hot keys before expiry | n/a | Extra load on the source |

Azure's cache-aside pattern page describes the same trade: the pattern is simple to implement but the application owns the cache-fill and invalidation logic, which is where the bugs live.

## What to cache, and what never to

Good candidates: reference data that changes rarely, computed aggregates, rendered fragments, session state, expensive query results with a bounded key space.

Bad candidates: anything where a stale value causes a wrong decision (authorization, balances used for spending decisions, inventory used to accept an order), anything with an unbounded key space, and anything containing personal data you have not classified.

A rule worth enforcing: **never cache an authorization decision without an expiry and an invalidation on role change**, and never cache a number that money is spent against.

## Keys and invalidation

- **Key composition** includes tenant, version and every input that changes the output. A cache key missing the tenant is a cross-tenant leak, per [../11-saas-architecture/02-identity-routing-and-tenant-context.md](../11-saas-architecture/02-identity-routing-and-tenant-context.md).
- **Version the key** (`orders:v3:...`) so a schema change is a cache flush rather than a mixed-format cache.
- **Invalidate on write**, in the same code path that writes, and treat a missed invalidation as a bug with a test.
- **TTL as a safety net**, not as the primary strategy. A TTL is the maximum time a wrong value can survive.

## Failure modes

| Failure | Symptom | Mitigation |
|---|---|---|
| Cache stampede | Many requests miss the same key at once and hammer the store | Request coalescing, short lock, probabilistic early expiry |
| Cold cache | Latency spike after deploy or eviction | Warm critical keys, stagger deploys, precompute |
| Cache outage | Sudden full load on the store | Circuit breaker in front of the cache, load shedding, documented degraded mode |
| Unbounded growth | Memory exhaustion, evictions of hot data | Size limits, eviction policy, per-tenant quotas |
| Poisoned entry | Wrong value persists for the TTL | Validation on read, versioned keys, fast invalidation path |

The cache outage case is the one teams forget: if the cache holds 90 percent of reads and it disappears, the database receives ten times its normal load, and the resulting outage looks like a database failure.

## Consistency options

- **Strong, expensive**: write-through with the store as the system of record, and reads that tolerate the write latency.
- **Bounded staleness**: TTL plus invalidation, with the staleness bound documented and reflected in the interface.
- **Read-your-writes**: bypass the cache for the acting user's own recent writes, or write through for that user's keys.

Whichever you choose, state the bound. "Eventually consistent" is not a bound; "at most 5 seconds stale" is.

## Measuring a cache

- Hit ratio, by key prefix, which shows which caches earn their memory.
- Latency with and without the cache, so the cache's value is measured rather than assumed.
- Store load during cache failure, which tells you whether the system survives one.
- Eviction rate, which indicates the working set no longer fits.

## Sources

- [Caching guidance](https://learn.microsoft.com/en-us/azure/architecture/best-practices/caching), Microsoft Azure Architecture Center. Supports: cache types, expiration and consistency trade-offs.
- [Cache-Aside pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside), Microsoft. Supports: read and write path options.
- [Caching challenges and strategies](https://aws.amazon.com/builders-library/caching-challenges-and-strategies/), AWS Builders' Library. Supports: stampede, invalidation and failure behaviour.
- [Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view), Microsoft. Supports: precomputed views as a cache variant.
- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: read models as deliberate caches with rebuild paths.

## Related

- [01-capacity-estimation-and-latency-numbers.md](01-capacity-estimation-and-latency-numbers.md)
- [03-sharding-partitioning-and-consistent-hashing.md](03-sharding-partitioning-and-consistent-hashing.md)
- [../08-cqrs-read-models/03-consistency-rebuild-and-backfill.md](../08-cqrs-read-models/03-consistency-rebuild-and-backfill.md)

## Related skills

- [`caching-strategies`](../../skills/software-design/caching-strategies/SKILL.md)
- [`performance-optimization`](../../skills/software-engineering/performance-optimization/SKILL.md)
- [`http-payload-optimization`](../../skills/software-engineering/http-payload-optimization/SKILL.md)
- [`multi-tenancy-architecture`](../../skills/software-design/multi-tenancy-architecture/SKILL.md)
