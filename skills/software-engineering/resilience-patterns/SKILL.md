---
name: resilience-patterns
description: >-
  Designs and reviews code-level resilience for calls between services and to dependencies:
  timeouts, retries with exponential backoff and jitter, retry budgets, idempotency for safe
  retries, deadline propagation, circuit breakers, bulkheads, load shedding and graceful
  degradation, with a deterministic checker for retry storms and orphaned work. Use when the user
  adds or reviews retries, timeouts, circuit breakers, Polly, resilience4j, backoff, "retry storm",
  cascading failure, or asks why a dependency outage took the whole system down.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "resilience, retries, timeouts, backoff, jitter, circuit breaker, bulkhead, load shedding, idempotency, deadline propagation"
---

# Resilience Patterns

Most outages that spread are not caused by the first failure but by the way callers react to it:
retries that multiply load on a struggling dependency, timeouts longer than the caller's own
deadline, and thread pools that one slow dependency fills up. Good resilience code makes every
remote call bounded in time, bounded in attempts, safe to repeat, and isolated from other calls,
and it proves those bounds with arithmetic before production does.

## When to use

- Adding or changing a client for another service, database, queue or third-party API.
- Choosing timeout values, retry counts, backoff and circuit-breaker thresholds.
- Reviewing a design or incident where one slow dependency caused a wider outage.
- Making a write safe to retry (payments, orders, provisioning).

## When not to use

- Defining SLOs, error budgets and postmortems: use `reliability-engineering`.
- Multi-region failover and stamp design: use `mission-critical-architecture` and
  `global-traffic-routing`.
- Planning fault-injection experiments: use `resilience-testing`.
- Asynchronous delivery guarantees (outbox, dead-letter queues, idempotent consumers): use
  `reliable-messaging`.

## Core principles

1. **Every remote call has a timeout.** A call without one can hold a thread, a connection and a
   user forever. Derive it from the callee's measured latency at a high percentile, not from a
   round number.
2. **Retry at one layer.** Retries at several layers multiply: in Google's SRE book, three layers
   that each retry three times turn one user action into 64 (4³) attempts on the database. Retry
   only at the layer directly above the one that fails.
3. **Bound retries per request and per client.** Cap attempts per request (three is a common cap),
   and cap retries as a share of all requests (for example 10%) or with a token bucket, so a
   dependency outage does not turn into a retry flood.
4. **Only retry what is safe to repeat.** Reads are usually idempotent; writes need an idempotency
   key that the server deduplicates. Retry only transient failures (timeouts, 429, 503), never
   validation or authorization errors.
5. **Back off exponentially, with jitter.** Without randomness, clients that failed together retry
   together and overload the dependency again.
6. **Propagate deadlines.** Pass the remaining time budget downstream so a callee stops working
   once nobody waits for the answer. A caller's per-attempt timeout must be longer than its
   callee's worst case, or the callee does orphaned work.
7. **Fail fast and isolate.** A circuit breaker stops calls to a dependency that is clearly down; a
   bulkhead (separate pools or concurrency limits per dependency) keeps one slow dependency from
   exhausting resources that others need.
8. **Degrade, then shed.** Prefer a smaller answer (cached, partial, default) to an error, and
   reject excess load early and cheaply rather than queueing it until everything times out.

## Workflow

1. **Map the call path.** For one user-facing request, list each hop from the edge inward with the
   client settings in use: timeout per attempt, attempts, backoff, jitter, whether the operation is
   idempotent, whether a retry budget exists, whether deadlines propagate. Write it as a YAML file
   in the format of `assets/examples/chain-safe.yaml`.
2. **Run the checker.** `python3 scripts/retry_budget.py path.yaml` (or
   `wa check run resilience-patterns retry-budget -- path.yaml`). Fix every FAIL before anything
   else; each WARN needs a fix or a written reason.
3. **Choose timeouts from data.** Take the callee's latency at the percentile that matches the
   false-timeout rate you accept (p99.9 for 0.1%), add network allowance for cross-region or
   internet calls, and check that the caller's timeout covers the callee's worst case.
4. **Pick the retry layer.** Keep retries at the hop closest to the failing dependency. Set
   `max_attempts: 1` everywhere else, and add a retry budget to the layer that retries.
5. **Make retried writes idempotent.** Generate the idempotency key once per logical operation on
   the client, send it on every attempt, and have the server store the result per key.
6. **Add circuit breakers and bulkheads** per dependency: a breaker that opens on a failure rate
   over a window and probes in half-open state; a concurrency limit or separate pool per
   dependency sized to its share of capacity.
7. **Define degradation and shedding.** For each dependency, write what the caller returns when it
   is unavailable, and where excess requests are rejected (429 or 503 with `Retry-After`).
8. **Verify.** Rerun the checker after every change, and prove behaviour under failure with
   `resilience-testing` (inject latency and errors on each hop).

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| The failure is transient (timeout, 429, 503, connection reset) | Retry with exponential backoff and jitter, within a budget | It usually succeeds on a later attempt; the budget stops floods |
| The failure is permanent (400, 401, 403, 404, 409, 422) | No retry; return the error | Repeating cannot change the answer |
| The operation has side effects | Idempotency key plus retry, or no retry | A timed-out write may have succeeded; a blind retry duplicates it |
| Several layers retry today | Keep the retry only at the layer above the failing dependency | Retries multiply across layers |
| A dependency is down for minutes | Circuit breaker that fails fast and a fallback | Retrying a dead dependency only adds load and latency |
| One slow dependency stalls unrelated requests | Bulkhead: separate pool or concurrency limit per dependency | Isolates resource exhaustion |
| Load exceeds capacity | Shed early (429/503 + `Retry-After`) and prioritise critical traffic | Queueing doomed work makes every request late |
| A callee may run past the caller's deadline | Deadline propagation (gRPC deadlines, `context` in Go, cancellation tokens in .NET) | Stops orphaned work |

## Examples

### Retry with exponential backoff, jitter and a deadline (Python)

```python
import random
import time

TRANSIENT = {429, 503}

class TransientError(Exception):
    def __init__(self, status):
        self.status = status

def call_with_retry(call, *, attempts=3, base=0.05, cap=1.0, deadline=None):
    """call(timeout) performs one attempt. Times are in seconds; deadline is time.monotonic()-based."""
    for attempt in range(attempts):
        remaining = None if deadline is None else deadline - time.monotonic()
        if remaining is not None and remaining <= 0:
            raise TimeoutError("deadline exceeded before attempt")
        try:
            return call(timeout=remaining)
        except TransientError as exc:
            if exc.status not in TRANSIENT or attempt == attempts - 1:
                raise
            sleep = random.uniform(0, min(cap, base * 2 ** attempt))  # jittered exponential backoff
            if remaining is not None:
                sleep = min(sleep, max(0.0, remaining))
            time.sleep(sleep)
```

### Idempotent retry of a write (TypeScript, fetch)

```typescript
import { randomUUID } from "node:crypto";

// One key per logical operation, reused by every attempt of that operation.
export async function createPayment(body: unknown, signal: AbortSignal): Promise<Response> {
  const key = randomUUID();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch("https://payments.internal/charges", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(400)]),
    });
    if (response.status !== 503 && response.status !== 429) return response;
    await new Promise((r) => setTimeout(r, Math.random() * Math.min(1000, 50 * 2 ** attempt)));
  }
  throw new Error("payments unavailable after 3 attempts");
}
```

The server must store the first result for each key and return it for repeats. Without that, the
header does nothing.

### Checking a call chain

```text
$ python3 scripts/retry_budget.py assets/examples/chain-retry-storm.yaml
FAIL: search: 4 fail, 7 warn
amplification 27x (limit 3), edge worst case 6000 ms (deadline 3000 ms)
...
[FAIL] orphaned-work: web -> api: web gives up after 2000 ms per attempt, but api can spend 3000 ms on orders; ...
```

`assets/examples/chain-safe.yaml` shows the fixed shape: one retrying layer, jittered backoff, a
retry budget, an idempotent write and timeouts that nest.

## Patterns and anti-patterns

```text
✅ Do: retry only at the hop above the failing dependency, with max_attempts 1 elsewhere.
❌ Don't: add "just in case" retries in the browser, the gateway, the service and the SDK; they multiply.

✅ Do: per-attempt timeout < caller's remaining deadline, and caller timeout > callee worst case.
❌ Don't: a 30 s callee timeout behind a 5 s gateway timeout; the callee keeps working for nobody.

✅ Do: one idempotency key per logical write, sent on every attempt.
❌ Don't: generate a new key per attempt; the server cannot tell retries from new requests.

✅ Do: a circuit breaker whose open state makes the retry layer stop retrying.
❌ Don't: retry the breaker's "open" error; it is a fast failure by design.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `retry-budget` | `python3 scripts/retry_budget.py chain.yaml [--max-amplification N] [--json]` | Worst-case attempts per user request at each hop, timeout nesting, orphaned work, end-to-end deadline, unsafe retries of non-idempotent writes, missing backoff, jitter and retry budgets | That the YAML matches the deployed configuration; extract values from code and config, not memory |

Exit codes: 0 pass, 1 a FAIL finding, 2 invalid input. Run it in CI on the call-chain files you
keep next to the service code. Behaviour under real faults still needs `resilience-testing`.

## Checklist

- [ ] Every remote call has an explicit per-attempt timeout derived from measured latency.
- [ ] Exactly one layer retries on each path; `retry_budget.py` reports amplification within the limit.
- [ ] Retries use exponential backoff with jitter and a per-client retry budget.
- [ ] Retried writes carry a client-generated idempotency key that the server deduplicates.
- [ ] Deadlines propagate, or each caller's timeout exceeds its callee's worst case.
- [ ] Each dependency has a circuit breaker, a bulkhead and a documented fallback.
- [ ] Overload is shed early with 429/503 and `Retry-After`, not queued.

## Sharp edges

- **Retries hidden in libraries** — HTTP clients, SDKs and service meshes often retry by default.
  Count those attempts in the chain file, or turn them off.
- **Timeouts that include queueing** — a request that waited in a local pool already used part of
  its budget. Start the deadline clock at the edge, not at the socket.
- **Breaker per instance vs per dependency** — a breaker keyed by host hides a dependency-wide
  outage; one keyed by dependency hides a single bad host. Pick per failure domain.
- **Fallbacks that call the same dependency** — a "fallback" that reads the same database through
  another path fails at the same time.
- **Retry-After ignored** — clients that retry sooner than the server asked turn throttling into
  an outage.

## Related skills

- `reliability-engineering` — SLOs and incident practice (original skill).
- `resilience-testing` — fault injection to prove these patterns work.
- `reliable-messaging` — retries and idempotency for asynchronous work.
- `concurrency` — pool sizing and cancellation inside a service.
- `capacity-planning` — headroom so shedding is rare.
- `software-lifecycle` — the operate gate and the evidence for failure handling.

## Reference files

| File | Read it when |
|---|---|
| [references/tuning.md](references/tuning.md) | You need starting values for timeouts, retries, breakers and bulkheads |
| [assets/examples/chain-safe.yaml](assets/examples/chain-safe.yaml) | You write a call-chain file for the checker |

## Sources

- [Google SRE book, Handling Overload](https://sre.google/sre-book/handling-overload/) — per-request cap of three attempts, 10% per-client retry ratio, retry only at the layer above the one rejecting requests.
- [Google SRE book, Addressing Cascading Failures](https://sre.google/sre-book/addressing-cascading-failures/) — retries multiply across layers (64 attempts from three layers), randomized exponential backoff, deadline propagation.
- [Amazon Builders' Library, Timeouts, retries and backoff with jitter](https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter) — timeouts from a latency percentile, retry at a single point in the stack, token-bucket retry limits, idempotency, jitter.
- [Microsoft, Circuit Breaker pattern](https://learn.microsoft.com/azure/architecture/patterns/circuit-breaker) — closed, open and half-open states; retry logic must stop when the breaker reports a non-transient fault.
- [Microsoft, Bulkhead pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/bulkhead) — isolating elements into pools so one failure does not take down the rest.
