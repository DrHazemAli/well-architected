# Tuning resilience settings

Starting points, not answers. Every value below must be checked against the dependency's measured
latency and capacity, then proven with `scripts/retry_budget.py` and a fault-injection test.

## Timeouts

1. Pick the false-timeout rate you accept, for example 0.1% of healthy calls.
2. Read the callee's latency at the matching percentile (p99.9 for 0.1%) over a representative
   window, including deploys and daily peaks.
3. Add network allowance for calls that cross regions or the internet.
4. Check nesting: the caller's per-attempt timeout must exceed the callee's own worst case
   (attempts × timeout + backoff), unless the callee propagates the deadline.
5. Separate connect and request timeouts where the client allows it. A short connect timeout
   (hundreds of milliseconds inside one region) detects dead hosts quickly.

## Retries

| Setting | Starting point | Why |
|---|---|---|
| Attempts at the retrying layer | 3 in total | Google's SRE book uses a per-request cap of three attempts |
| Attempts at every other layer | 1 | Retries multiply across layers |
| Backoff | Exponential from 50–100 ms, capped at about 1 s for interactive paths | Spreads load; the cap keeps the deadline reachable |
| Jitter | Randomise the whole wait between 0 and the exponential value | Breaks synchronised retry waves |
| Retry budget | Retries ≤ 10% of requests per client, or a token bucket | Stops a dependency outage from becoming a retry flood |
| Retry on | Timeouts, connection resets, 429, 503 (honour `Retry-After`) | Transient by nature |
| Never retry | 400, 401, 403, 404, 409, 422, and any non-idempotent write without a key | Repeating cannot help, or causes duplicates |

## Circuit breakers

- Trip on a **failure rate** over a rolling window with a **minimum number of calls**, not on a
  raw count, so low traffic does not trip it by chance.
- Count timeouts as failures.
- Keep the open period short (seconds to tens of seconds), then probe with a few calls in the
  half-open state.
- Key the breaker by failure domain: per dependency for shared outages, per host or zone when
  single instances fail independently.
- When the breaker is open, the retry layer must stop retrying and use the fallback.

## Bulkheads

- Give each dependency its own connection pool or concurrency limit.
- Size each limit from the dependency's share of capacity: by Little's law, concurrent calls ≈
  arrival rate × latency (use `scripts/pool_size.py` from the `concurrency` skill).
- Reject, rather than queue, when a bulkhead is full; a long queue only converts overload into
  timeouts.

## Load shedding and degradation

- Shed at the edge first, by priority: health checks and critical user flows last.
- Return 429 (client over quota) or 503 (server overloaded) with `Retry-After`.
- Document a degraded response for every dependency: cached value, partial page, default, or a
  clear error that the UI can explain.
