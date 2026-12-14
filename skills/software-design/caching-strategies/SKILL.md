---
name: caching-strategies
description: >-
  Designs and reviews application and HTTP caching: what to cache and where, cache-aside,
  read-through, write-through and write-behind, TTL choice from request rates, invalidation and its
  races, cache stampede protection (request coalescing, probabilistic early expiration), key and
  memory design, and HTTP caching with Cache-Control, validators and Vary, with a deterministic
  calculator for hit ratio, origin load, stampede size and memory. Use when the user adds Redis,
  Memcached or an in-process cache, picks a TTL, asks why the database still melts at expiry,
  mentions cache invalidation, thundering herd or cache stampede, stale data after writes, or sets
  Cache-Control or CDN caching headers.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "caching, cache-aside, read-through, write-through, write-behind, ttl, invalidation, cache stampede, thundering herd, request coalescing, http caching, cache-control, redis"
---

# Caching Strategies

A cache trades freshness and memory for latency and origin load. A good cache design states, for
each cached item, who may read stale data and for how long, how the entry is invalidated, what the
origin sees when entries expire, and how much memory the working set needs. It is sized with
arithmetic from real request rates, protects the origin from synchronized misses, and degrades to
the origin, not to an outage, when the cache is unavailable.

## When to use

- Adding or reviewing a cache in front of a database, service or third-party API.
- Choosing TTLs, key design, eviction and memory size.
- Stale data after writes, or load spikes on the origin when hot keys expire.
- Setting HTTP caching headers for browsers, CDNs and shared proxies.

## When not to use

- Query-count problems (N+1, missing batching) that a cache would only hide: use
  `data-access-patterns` first.
- Spreading data across nodes for capacity or locality: use `data-partitioning`.
- Replicating data between regions: use `multi-region-data`.
- Timeouts, retries and fallbacks for the origin call itself: use `resilience-patterns`.

## Core principles

1. **Cache only what tolerates staleness, and write the tolerance down.** Every cached item has
   an owner-approved maximum staleness; that number, not habit, sets the TTL.
2. **Hit ratio follows from rate × TTL.** For a key with Poisson request rate λ and TTL T, with a
   refill that takes R, the expected hit ratio is λT / (1 + λR + λT). Hot keys reach high ratios
   with short TTLs; long-tail keys stay cold whatever the TTL. Compute it before choosing.
3. **The origin must survive cache loss.** A cold start, flush or failover sends all traffic to the
   origin; size for it, or warm the cache and shed load until it fills.
4. **Invalidate after the write, and expect races.** In cache-aside, update the store first, then
   delete the entry; deleting first lets a reader put the old value back. Even then a slow reader
   can write a stale value after the delete, so keep a TTL as the backstop.
5. **Never let expiry synchronize misses.** Without protection, every request that arrives while a
   hot key refills goes to the origin. Coalesce concurrent misses per key, refresh early with a
   probability that rises near expiry, and add jitter to TTLs set in bulk.
6. **Keys are an API.** Include a version and every input that changes the value (tenant, locale,
   user permissions); a missing dimension leaks data between users.
7. **HTTP caching is declared by the origin.** `Cache-Control` decides who may store a response and
   for how long; validators (`ETag`, `Last-Modified`) let caches revalidate cheaply; `Vary` names
   the request headers that are part of the cache key.

## Workflow

1. **List candidate items** with their read rate, write rate, value size, refill latency and the
   staleness the business accepts.
2. **Choose the pattern** per item (decision guide below) and where it lives: in-process,
   distributed, CDN or browser.
3. **Model it.** Write a profile like `assets/examples/catalog-cache.yaml` (classes of keys: hot,
   warm, long tail) and run `python3 scripts/cache_calc.py profile.yaml` (or
   `wa check run caching-strategies cache-calc -- profile.yaml`). Set gates for hit ratio, origin
   load, stampede size and memory, and iterate on TTL, coalescing and which classes to cache.
4. **Design invalidation.** Write path: store first, then delete or update the entry; events or
   change data capture for writers you do not control; TTL as the backstop.
5. **Add stampede protection** for any class whose `stampede` column is above 1: single-flight per
   key in the client, or probabilistic early refresh, or a background refresher for the hottest keys.
6. **Define failure behaviour.** Cache timeouts short; on cache errors read through to the origin
   with a concurrency limit; never fail the request only because the cache is down.
7. **Instrument** hits, misses, evictions, memory, refill latency and origin calls per key class,
   and compare them with the model.
8. **For HTTP**, set `Cache-Control` per route, add validators, set `Vary` precisely, and test
   with the CDN's cache-status headers.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Read-heavy data, cache client in app code | Cache-aside with TTL and delete-on-write | Simple; only requested data is cached |
| Many services read the same data through one library | Read-through (the cache or library loads on miss) | Loading logic in one place |
| Readers must see their own writes immediately | Write-through (write store and cache in the same operation) | The cache is updated with the write, not on the next miss |
| Write bursts the store cannot absorb, loss tolerable | Write-behind (cache acknowledges, flushes later) | Smooths writes, but acknowledged writes can be lost on cache failure |
| A few very hot keys, slow refill | Coalescing plus early refresh (XFetch) or a background refresher | Removes the burst of misses at expiry |
| Long-tail keys with rate × TTL far below 1 | Do not cache them, or cache with a short TTL in a small tier | They almost never hit; they only consume memory |
| Static data that fits in memory | Load at startup, refresh on change, no expiry | Cache-aside adds misses for no benefit |
| Per-user or sensitive responses over HTTP | `Cache-Control: private` or `no-store` | Shared caches must not store them |
| Public assets with versioned URLs | Long `max-age`, new URL per version | No invalidation needed |

## Examples

### Model before choosing a TTL

```text
$ python3 scripts/cache_calc.py assets/examples/flash-sale-no-coalescing.yaml
FAIL: 3 gate(s) broken; flash-sale-prices: hit ratio 0.9251, origin 749.31/s of 10000.00/s, memory 0.0 MiB (max 0.0 MiB), worst stampede 80.00 extra calls/expiry
refill 400 ms, coalescing off
class            keys   req/s/key   ttl_s   hit_ratio   origin/s   stampede   p_stampede   mem_MiB
sale-items         50         200       5      0.9251    749.306     80.000       1.0000      0.02
[FAIL] max_origin_rps: origin load 749.31/s > 200/s
[FAIL] max_stampede: class sale-items: 80.00 extra origin calls per expiry > 1; coalesce concurrent misses or refresh before expiry
[FAIL] min_hit_ratio: hit ratio 0.9251 < 0.95; raise the TTL or cache fewer, hotter keys
```

With `--coalesce`, origin load drops to 9.25/s and the stampede gate passes; the hit ratio stays
at 0.9251 because requests that wait for the coalesced refill are not hits. A longer TTL or early
refresh fixes that. `assets/examples/catalog-cache.yaml` shows a passing profile in which the
long-tail class hits only 5.7% of the time.

### Coalesce concurrent misses (Go, standard library)

```go
// call is one in-flight load shared by every caller that asks for the same key.
type call struct {
	wg  sync.WaitGroup
	val string
	err error
}

// Group coalesces concurrent loads of the same key into one origin call (single flight).
type Group struct {
	mu    sync.Mutex
	calls map[string]*call
}

func (g *Group) Do(key string, load func() (string, error)) (string, error) {
	g.mu.Lock()
	if g.calls == nil {
		g.calls = make(map[string]*call)
	}
	if c, ok := g.calls[key]; ok { // someone is already loading this key: wait for it
		g.mu.Unlock()
		c.wg.Wait()
		return c.val, c.err
	}
	c := &call{}
	c.wg.Add(1)
	g.calls[key] = c
	g.mu.Unlock()

	c.val, c.err = load()
	c.wg.Done()

	g.mu.Lock()
	delete(g.calls, key)
	g.mu.Unlock()
	return c.val, c.err
}
```

With 100 goroutines missing the same key during a 50 ms load, the origin sees one call. This
coalesces within one process; across many instances, combine it with early refresh or a
short-lived lock in the shared cache.

### Probabilistic early expiration (Python, XFetch)

```python
import math
import random
import time

def xfetch(cache, key, ttl, recompute, beta=1.0, now=time.time, rand=random.random):
    """cache maps key -> (value, delta, expiry); delta is how long the last recomputation took."""
    entry = cache.get(key)
    if entry is not None:
        value, delta, expiry = entry
        # -delta * beta * log(u) is an exponential random gap with mean delta * beta (u in (0, 1]).
        if now() - delta * beta * math.log(1.0 - rand()) < expiry:
            return value
    start = now()
    value = recompute()
    delta = now() - start
    cache[key] = (value, delta, now() + ttl)
    return value
```

Readers refresh early with a probability that rises as expiry approaches and with the cost of
recomputation, so one reader usually refreshes while the others still hit. `beta` defaults to 1;
larger values refresh earlier.

### HTTP caching headers

```http
# Versioned static asset: any cache may keep it for a year.
Cache-Control: public, max-age=31536000, immutable

# Product page: browsers 60 s, shared caches (CDN) 300 s, then revalidate with the ETag.
Cache-Control: max-age=60, s-maxage=300
ETag: "p-1842-v7"
Vary: Accept-Encoding

# Account page: never stored by a shared cache.
Cache-Control: private, no-cache
```

`no-cache` allows storing but requires revalidation before every reuse; `no-store` forbids
storing at all.

## Patterns and anti-patterns

```text
✅ Do: write the store, then delete the cache entry; keep a TTL as a backstop.
❌ Don't: delete the entry first; a concurrent reader re-caches the old value.

✅ Do: compute hit ratio per key class before choosing a TTL.
❌ Don't: give every key the same long TTL; the long tail fills memory and still misses.

✅ Do: coalesce concurrent misses per key and add jitter to TTLs set in bulk.
❌ Don't: let 10,000 keys warmed at deploy time expire in the same second.

✅ Do: put every value-changing input (tenant, locale, permissions, schema version) in the key.
❌ Don't: key a per-user response by URL alone in a shared cache.

✅ Do: on cache errors, fall back to the origin behind a concurrency limit.
❌ Don't: treat a cache outage as a full outage, or as unlimited origin traffic.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `cache-calc` | `python3 scripts/cache_calc.py PROFILE.yaml [--coalesce] [--json]` or `--rate R --ttl S [...]` | Expected hit ratio, origin load, extra origin calls per expiry and memory for the stated rates, TTLs and refill time, under Poisson arrivals and TTL-from-write; gates on each | That the rates are right (measure them), behaviour under eviction, invalidation or bursty non-Poisson traffic, correctness of invalidation, or that keys include every value-changing input |

Exit codes: 0 pass (or `RESULT:` when no gate is set), 1 a gate failed, 2 invalid input. Compare
the model with production hit and miss counters per class after release.

## Checklist

- [ ] Every cached item has a written staleness budget and an owner.
- [ ] `cache_calc.py` passes its gates for the current traffic profile, including memory.
- [ ] Writes update the store first, then invalidate; every entry also has a TTL.
- [ ] Hot keys have miss coalescing or early refresh; bulk-set TTLs have jitter.
- [ ] Keys include tenant, locale, permission scope and a version where they change the value.
- [ ] The service survives a cold or unavailable cache with a bounded origin load.
- [ ] HTTP responses carry deliberate `Cache-Control`, validators and a minimal `Vary`.
- [ ] Hit, miss, eviction and refill metrics exist per key class.

## Sharp edges

- **The delete-then-read race** — reader misses, reads the old row, writer commits and deletes,
  reader writes the old value back. The TTL bounds how long it lasts; versioned keys or
  compare-and-set writes remove it.
- **Negative caching** — not caching "not found" lets repeated lookups for missing keys hit the
  origin every time; caching it too long hides newly created items. Use a short, separate TTL.
- **Write-behind loses acknowledged writes** if the cache fails before flushing. Use it only where
  that loss is acceptable or the cache is durable.
- **In-process caches diverge** — each instance holds its own copy and they drift apart; expire
  them sooner or use a shared cache for data that must agree.
- **Heuristic HTTP freshness** — a response with `Last-Modified` but no explicit lifetime may be
  cached heuristically (RFC 9111 suggests 10% of the time since modification as a typical
  setting). Always send explicit `Cache-Control`.
- **`Vary: *` or `Vary: User-Agent`** — fragments the cache until it almost never hits.

## Related skills

- `data-access-patterns` — fix query shape before caching it.
- `resilience-patterns` — timeouts and fallbacks when cache or origin fail.
- `performance-engineering` — measuring whether the cache helped.
- `multi-tenancy-architecture` — tenant in every cache key, per-tenant quotas.
- `system-design` — where caches sit in the overall architecture (original skill).

## Reference files

| File | Read it when |
|---|---|
| [references/invalidation-and-http.md](references/invalidation-and-http.md) | You design invalidation, key versioning or HTTP Cache-Control per route |
| [assets/examples/catalog-cache.yaml](assets/examples/catalog-cache.yaml) | You write a profile for the calculator |

## Sources

- [Microsoft, Cache-Aside pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside) — load on demand, update the store before removing the entry, expiration matched to access patterns, local caches diverge, write-through for read-after-write.
- [Vattani, Chierichetti, Lowenstein, Optimal Probabilistic Cache Stampede Prevention (PVLDB 8(8))](https://vldb.org/pvldb/vol8/p886-vattani.pdf) — definition of cache stampede; the XFetch algorithm with recomputation time delta and beta (default 1).
- [RFC 9111, HTTP Caching](https://rfc-editor.org/rfc/rfc9111.html) — freshness (s-maxage, max-age, Expires, heuristics with a typical 10% fraction), no-cache, no-store, private, must-revalidate, Vary as part of the cache key; stale-while-revalidate is an extension (RFC 5861).
