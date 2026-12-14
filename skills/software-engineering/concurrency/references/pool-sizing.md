# Pool sizing

Starting points and the arithmetic behind `scripts/pool_size.py`. Every number below must come
from measurements of the service at peak, and every result must be rechecked when traffic,
latency, instance counts or deploy settings change.

## Little's law for pools

Little's law says that in a stable system the mean number of items inside equals the mean
arrival rate times the mean time each item spends inside: `L = λ × W`. For a pool:

- `λ` = requests per second that need a pool slot (a connection, a worker), at peak, whole fleet.
- `W` = mean time one request holds the slot, from checkout to return.
- `L` = mean slots in use across the fleet.

Example: 600 queries/s that hold a connection for 20 ms on average keep `600 × 0.020 = 12`
connections busy on average. Spread over 6 instances, that is 2 per instance on average.

`L` is a mean. Arrivals are bursty, so a pool exactly at `L` queues often. The tool multiplies by
`(1 + headroom)` (default 0.25, a starting policy) and rounds up per instance. Raise headroom when
traffic is bursty or hold time has a long tail; measure pool wait time to confirm.

## What to measure

| Input | Where to read it | Trap |
|---|---|---|
| Rate needing the pool | Pool checkout count per second, or traced queries per second, at the busiest hour | Averages over a day hide the peak |
| Hold time | Pool metrics for time between checkout and return (many pool libraries expose it; otherwise trace checkout and return) | SQL duration alone misses ORM work and code inside transactions |
| Instances | The deployment's replica count at peak | Autoscaling changes it; use the maximum the autoscaler allows |
| Surge | `maxSurge` of the rolling update, or the autoscaler's overshoot | Old and new pods overlap during a deploy |
| Downstream limit | The server's connection setting (for PostgreSQL `max_connections`) minus what admins, migrations, monitoring and replication use | Other services you forgot share the same limit |

## CPU-bound pools

Little's law still describes the queue, but the limit is the CPU: a CPU-bound pool larger than
the number of cores available to the process does no more work, it only adds context switches.
Size CPU-bound pools near the core count (the container's CPU limit, not the host's cores), and
measure.

## Per-request fan-out

A request that calls N backends in parallel holds N slots at once. Treat the fan-out as its own
pool: bound it per request (a semaphore), and multiply the request rate by the fan-out when you
size the shared pool it draws from.

## When the fleet does not fit the downstream

If `pool_size.py` reports `downstream-limit` even with right-sized pools:

1. Reduce hold time (shorter transactions, no I/O inside them, fewer round trips).
2. Put a connection proxy or pooler between the fleet and the database, so pods share a smaller
   set of server connections.
3. Move work that holds connections long (reports, exports) to a separate, smaller pool or a
   replica.
4. Raise the downstream limit only after checking its memory and CPU per connection.

## Overflow behaviour

| Behaviour | Use when | Example |
|---|---|---|
| Reject fast | Interactive requests; the client can retry later | Java `ThreadPoolExecutor.AbortPolicy`, HTTP 503 with `Retry-After` |
| Block the producer | Internal pipelines where slowing input is safe | Java `CallerRunsPolicy`, a bounded Go channel, an `asyncio.Semaphore` |
| Shed by priority | Mixed critical and optional work | Separate pools per priority; drop optional work first |
| Unbounded queue | Never on a request path | Converts overload into memory growth and timeouts |
