---
name: concurrency
description: >-
  Designs and reviews concurrency inside a service: bounded worker and connection pools sized with
  Little's law, back-pressure and rejection instead of unbounded queues, cancellation and
  deadlines, lock ordering to prevent deadlocks, data-race detection, and async/await pitfalls,
  with deterministic checkers for pool sizes against a shared downstream limit and for lock-order
  inversions. Use when the user sizes a thread pool, connection pool, semaphore or worker count,
  sees "too many connections", pool exhaustion, a deadlock, a hung request, a race condition, or
  asks how many goroutines, threads or async tasks to run at once.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "concurrency, thread pool, connection pool, little's law, back-pressure, semaphore, deadlock, lock ordering, data race, cancellation"
---

# Concurrency

Concurrency bugs rarely show up in tests and rarely go away on their own: a pool sized by guess
exhausts the database during a deploy, an unbounded queue turns a slow minute into an outage, and
two code paths that take the same locks in opposite order deadlock once a month under load. Good
concurrent code bounds every source of parallelism, sizes each bound from arithmetic (Little's
law), rejects excess work early, cancels work nobody waits for, and takes locks in one global
order that a tool can check.

## When to use

- Choosing the size of a thread pool, connection pool, semaphore, worker count or async fan-out.
- Several services or pods share one database or partner API with a connection limit.
- Investigating pool exhaustion, "too many connections", hung requests, or a deadlock.
- Adding locks, or reviewing code that takes more than one lock.
- Making background or fan-out work cancellable and bounded.

## When not to use

- Timeouts, retries, circuit breakers and bulkheads between services: use `resilience-patterns`
  (it links here for bulkhead sizing).
- Fleet sizing, instance counts and queueing delay across a cluster: use `capacity-planning`.
- Durable queues, consumer concurrency and delivery guarantees: use `reliable-messaging` and
  `background-jobs-scheduling`.
- Proving a change made code faster: use `performance-engineering`.

## Core principles

1. **Bound everything that runs in parallel.** Every pool, queue, fan-out and goroutine spawner
   has an explicit maximum. Unbounded parallelism moves the limit to the place that fails worst
   (memory, file descriptors, the database).
2. **Size bounds with Little's law.** The mean number of requests in use equals arrival rate
   times mean hold time (L = λW). A pool smaller than L queues; a fleet of pools larger than the
   downstream limit gets refused. Add headroom for bursts, and count instances added during
   deploys.
3. **Reject or push back; do not queue without limit.** A full pool should fail fast (429/503, a
   rejected task) or slow the producer. A long queue only converts overload into timeouts.
4. **Every unit of work is cancellable.** Pass a context, cancellation token or abort signal, and
   stop work when the caller's deadline passes or the client disconnects.
5. **One global lock order.** If any path takes lock B while holding A, no path may take A while
   holding B. Take two instances of the same lock class in a fixed order (for example by id).
6. **Hold locks briefly and never across I/O.** A lock held across a network call turns the
   callee's latency into everyone's latency and widens deadlock windows.
7. **Prefer ownership to sharing.** Confine mutable state to one thread, actor or goroutine, or
   pass immutable messages; share memory only behind one clear synchronisation point.
8. **Detect races with tools, not review.** Run race detectors and stress tests in CI; they find
   only races on the code paths they execute, so drive realistic concurrency.

## Workflow

1. **Inventory parallelism.** List every pool, semaphore, queue, fan-out and background loop, with
   its current bound and what it holds (thread, DB connection, socket, memory).
2. **Measure the inputs.** For each pool: peak arrival rate needing it and mean hold time at that
   peak (from tracing or pool metrics), instances, and surge during rolling deploys.
3. **Size and check pools.** Write the pools that share a downstream into a file shaped like
   `assets/examples/pools-shared-db-ok.yaml` and run
   `python3 scripts/pool_size.py pools.yaml` (or `--rate/--hold-ms` flags for one pool). Fix every
   FAIL: undersized pools queue; an over-committed fleet is refused by the downstream.
4. **Decide the overflow behaviour.** For each bound: reject (fast error), block the producer
   (back-pressure), or shed lower-priority work. Never an unbounded queue.
5. **Wire cancellation.** Thread the request's context or token through every blocking call and
   loop; stop spawning work once it is cancelled; give background loops a shutdown path.
6. **Declare and check lock order.** For every path that holds more than one lock, list its
   acquisitions in a file like `assets/examples/locks-consistent.yaml` and run
   `python3 scripts/lock_order.py locks.yaml`. Any cycle is a deadlock waiting for the right timing.
7. **Run race and stress tests.** `go test -race` for Go; ThreadSanitizer for C and C++; stress
   tests with many threads or tasks for Java, .NET, Python and Node, under realistic concurrency.
8. **Re-check after changes.** Rerun both checkers whenever rates, latency, instance counts, pool
   settings or locking change, and keep the YAML next to the code it describes.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Work is I/O-bound (HTTP, database) | Pool or semaphore sized by Little's law (rate × hold time + headroom) | Threads mostly wait; the bound protects the downstream, not the CPU |
| Work is CPU-bound | Workers ≈ CPU cores available to the process | More threads than cores only add context switches |
| Many pods share one database | A shared connection budget checked with `pool_size.py`, or a connection proxy | Per-pod pools multiply by pod count and deploy surge |
| The pool is full | Reject fast (AbortPolicy, 503) or block the producer (CallerRunsPolicy, bounded channel) | An unbounded queue hides overload until every request times out |
| Two resources must change together | Take locks in one global order, or use one coarser lock | Opposite orders deadlock |
| Two instances of one class (accounts, rows) | Lock in ascending id order | Caller-chosen order deadlocks against the reverse call |
| State is touched by many threads | Confine it to one owner (actor, goroutine, single-threaded loop) | No lock, no lock-order bug |
| A request fans out to N calls | A per-request concurrency limit plus a shared deadline | Fan-out multiplies load and tail latency |

## Examples

### Shared database: pool sizes against `max_connections`

```text
$ python3 scripts/pool_size.py assets/examples/pools-shared-db-overcommitted.yaml
FAIL: orders-api, billing-worker, reporting: 2 fail, 2 warn
orders-db: fleet can open 420 of 180 allowed connections (200 max - 20 reserved)
service            rate/s  hold_ms  in_use  +headroom  instances  per_instance  pool  fleet_max
orders-api            600       20   12.00      15.00          6             3    50        400
billing-worker         50      120    6.00       7.50          2             4     2          4
reporting               5      900    4.50       5.62          1             6     8         16
[FAIL] downstream-limit: orders-db: pools can open 420 connections (orders-api 400 + billing-worker 4 + reporting 16) but orders-db allows 180 (200 max - 20 reserved)
[FAIL] undersized: billing-worker: pool 2 per instance < 4 needed (50/s x 120 ms = 6.00 in use, +25% headroom, over 2 instances); requests will queue for a connection
...
```

`orders-api` needs 600/s × 0.020 s = 12 connections in use across 6 instances; with 25% headroom
that is 3 per instance, not 50. `assets/examples/pools-shared-db-ok.yaml` is the fixed version
(63 of 180 connections at worst). One pool from flags:
`python3 scripts/pool_size.py --rate 400 --hold-ms 25 --instances 4 --surge 1` prints
`RESULT:` with 4 per instance.

### Lock-order inversion

```text
$ python3 scripts/lock_order.py assets/examples/locks-inversion.yaml
FAIL: 3 paths, 4 locks, 5 order edges: 1 fail, 0 warn
1 cycle(s) in the lock graph; no global order exists
...
[FAIL] lock-order-inversion: account -> audit -> account: locks account, audit are taken in conflicting orders (account -> audit in transfer; audit -> account in refund); pick one global order and make every path follow it
```

When the graph is acyclic, the tool prints the order every path already follows, for example
`global order: config < ledger < account < audit`; write it into the code as a comment or an
assertion.

### Lock two accounts in a fixed order (Go, run with `-race`)

```go
// Transfer locks both accounts in ascending ID order, whatever the direction of the transfer,
// so transfer(a, b) and transfer(b, a) can never hold one lock each and wait for the other.
func Transfer(from, to *Account, amount int) error {
	if from.ID == to.ID {
		return errors.New("same account")
	}
	first, second := from, to
	if second.ID < first.ID {
		first, second = second, first
	}
	first.mu.Lock()
	defer first.mu.Unlock()
	second.mu.Lock()
	defer second.mu.Unlock()
	if from.Balance < amount {
		return errors.New("insufficient funds")
	}
	from.Balance -= amount
	to.Balance += amount
	return nil
}
```

### Bounded pool that rejects instead of queueing forever (Java)

```java
ThreadPoolExecutor pool = new ThreadPoolExecutor(
        8, 8, 0L, TimeUnit.MILLISECONDS,
        new ArrayBlockingQueue<>(16),                 // bounded queue
        new ThreadPoolExecutor.AbortPolicy());        // full: throw RejectedExecutionException
try {
    pool.execute(task);
} catch (RejectedExecutionException e) {
    // map to 503 + Retry-After at the edge
}
```

### Bounded async fan-out with one deadline (Python 3.11+)

```python
import asyncio

async def fetch_all(ids, call, limit=5, deadline_s=2.0):
    sem = asyncio.Semaphore(limit)          # at most `limit` calls in flight

    async def one(i):
        async with sem:
            return await call(i)

    async with asyncio.timeout(deadline_s):  # cancels every pending call when it expires
        return await asyncio.gather(*(one(i) for i in ids))
```

## Patterns and anti-patterns

```text
✅ Do: per-instance pool = ceil(rate x hold_time x (1 + headroom) / instances), checked fleet-wide.
❌ Don't: raise the pool to 50 "to be safe"; 8 pods x 50 is 400 connections the database refuses.

✅ Do: a bounded queue with a rejection policy that maps to 429/503 with Retry-After.
❌ Don't: Executors.newFixedThreadPool for request work; its queue is unbounded.

✅ Do: lock instances of one class in ascending id order; declare the order in the lock file.
❌ Don't: lock(from) then lock(to); transfer(a, b) and transfer(b, a) deadlock.

✅ Do: pass the request context into every goroutine, query and HTTP call.
❌ Don't: go func() { ... }() with no way to stop it; it outlives the request and leaks.

✅ Do: copy data out of the critical section, then do I/O without the lock.
❌ Don't: hold a mutex across an HTTP call; the callee's p99 becomes the lock's hold time.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `pool-size` | `python3 scripts/pool_size.py POOLS.yaml [--json]` or `--rate R --hold-ms W [--instances N] [--surge S] [--pool P] [--downstream-limit M] [--reserved X]` | Each pool covers Little's-law demand plus headroom; the fleet, surge included, fits the downstream's connection budget | That rate and hold time are measured at peak; that the downstream performs well at that many connections; burst behaviour inside one second |
| `lock-order` | `python3 scripts/lock_order.py LOCKS.yaml [--json]` | The declared acquisition paths admit one global lock order; no path re-takes a non-reentrant lock or nests unordered instances of one class | That the file lists every path (it does not read code); waits that are not locks (channels, futures, DB row locks); livelock or starvation |
| Race detector | `go test -race ./...` (Go); ThreadSanitizer (C, C++) or stress tests elsewhere | Data races on the code paths the tests execute | Races on paths the tests never run |

Exit codes for both scripts: 0 pass (or `RESULT:` when `pool_size.py` has nothing to gate), 1 a
FAIL finding, 2 invalid input. Run them in CI on the YAML kept next to the service.

## Checklist

- [ ] Every pool, semaphore, queue and fan-out has an explicit bound and a documented overflow behaviour.
- [ ] Pools sharing a downstream are listed in one file and `pool_size.py` passes, surge included.
- [ ] Rate and hold time in that file come from peak-hour measurements, with the date noted.
- [ ] No request path uses an unbounded queue or spawns unbounded goroutines, threads or tasks.
- [ ] Every blocking call and loop observes cancellation (context, token, signal).
- [ ] Every multi-lock path is listed and `lock_order.py` passes; the global order is written in code.
- [ ] No lock is held across network or disk I/O.
- [ ] Race detection or stress tests run in CI under realistic concurrency.

## Sharp edges

- **Deploy surge** — a rolling update with `maxSurge` runs old and new pods together; each opens
  its own pool. Symptom: "too many connections" only during deploys. Fix: count `surge` in the
  pool file, or put a connection proxy in front of the database.
- **Hold time is not query time** — a connection is held from checkout to return, including ORM
  work and code between queries inside a transaction. Measure pool hold time, not SQL duration.
- **Pool inside a pool** — an HTTP client pool behind a thread pool behind a semaphore: the
  smallest bound wins and the others only add queueing. Name the one that should limit.
- **Async does not remove limits** — `async` code still exhausts sockets, connections and
  downstream capacity; bound fan-out with a semaphore.
- **Thread-local leaks in pools** — thread-locals and context values outlive the request on
  pooled threads. Clear them in a `finally` block or avoid them.
- **Reentrancy hides bugs** — a reentrant lock taken twice is fine; the same code with a
  non-reentrant mutex deadlocks. Declare `reentrant` in the lock file only for locks that are.

## Related skills

- `resilience-patterns` — timeouts, retries and bulkheads; its tuning guide points here for pool sizing.
- `capacity-planning` — instance counts, utilisation and queueing delay for the fleet.
- `performance-engineering` — measuring whether a concurrency change helped.
- `background-jobs-scheduling` — worker concurrency for queued jobs.
- `data-access-patterns` — transactions, connection use and N+1 queries.

## Reference files

| File | Read it when |
|---|---|
| [references/pool-sizing.md](references/pool-sizing.md) | You size a pool for CPU-bound work, a database, or a per-request fan-out, or need to pick headroom |
| [assets/examples/pools-shared-db-ok.yaml](assets/examples/pools-shared-db-ok.yaml) | You write a pool file for `pool_size.py` |
| [assets/examples/locks-consistent.yaml](assets/examples/locks-consistent.yaml) | You write a lock-path file for `lock_order.py` |

## Sources

- [Little's law (Wikipedia)](https://en.wikipedia.org/wiki/Little%27s_law) — L = λW for any stationary, ergodic system, independent of arrival and service distributions and service order.
- [Oracle, ThreadPoolExecutor (Java SE 8 API)](https://docs.oracle.com/javase/8/docs/api/java/util/concurrent/ThreadPoolExecutor.html) — bounded queues prevent resource exhaustion; AbortPolicy throws RejectedExecutionException; CallerRunsPolicy slows submitters.
- [Linux kernel, Runtime locking correctness validator (lockdep)](https://kernel.org/doc/Documentation/locking/lockdep-design.txt) — lock classes, two locks may not be taken in different orders, and inversions are provable without the deadlock occurring.
- [Go, Data Race Detector](https://go.dev/doc/articles/race_detector) — `-race` finds only races on executed paths; typical cost 5-10x memory and 2-20x time.
