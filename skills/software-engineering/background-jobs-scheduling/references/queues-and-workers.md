# Queues and workers

Design notes for the asynchronous half of background work. The scheduling half is covered by
`scripts/cron_lint.py` and the main SKILL.md.

## The worker loop

1. **Claim** a message with a lease (visibility timeout, reservation, lock with expiry). While the
   lease holds, no other worker receives it.
2. **Process** with a timeout shorter than the lease. If processing can exceed the lease, either
   extend the lease while working (heartbeat) or split the work.
3. **Commit, then acknowledge.** Write the result and the idempotency key in one transaction,
   then acknowledge or delete the message. A crash between commit and acknowledge causes a
   redelivery; the idempotency key turns that redelivery into a no-op.
4. **On failure**, classify the error:
   - transient (timeout, 429, 503, lock contention): release with a delay from capped exponential
     backoff with jitter;
   - permanent (validation error, unknown entity, schema mismatch): dead-letter at once;
   - unknown: retry until the attempt cap, then dead-letter.
5. **Dead-letter** with the error, the attempt count and the original payload, so the message can
   be inspected, fixed and replayed. Alert on dead-letter depth and age.

## Choosing the numbers

| Setting | How to choose |
|---|---|
| Job timeout | Measured p99 runtime with headroom; below the lease |
| Lease / visibility timeout / `retry_after` | Above the job timeout by a margin that covers clock skew and shutdown |
| Attempts | Enough to ride out a short dependency outage (often 3–10), not more |
| Backoff | Exponential from about 1 s, capped (minutes for batch work), full jitter |
| Concurrency per worker | Limited by the slowest dependency the job calls, not by CPU alone |

## Idempotency keys

- Derive the key from what the job is for: the scheduled slot (`digest:42:2026-03-09T04:15Z`), the
  business identifier (`invoice:INV-1001:issue`), or the message id when the producer guarantees one
  id per logical message.
- Store the key with a unique constraint in the same transaction as the side effect.
- For external side effects (email, payment, partner API), pass the key to the provider if it
  supports idempotency keys, or write an outbox row keyed by it and let a relay send it.
- Keep keys at least as long as the longest possible redelivery or replay window.

## Scheduled jobs that fan out

A scheduler should do as little as possible: decide which items are due, enqueue one job per item
with an idempotency key, and exit. The queue then gives per-item retries, dead-lettering and
parallelism, and a slow item no longer delays the whole batch.

## Graceful shutdown

On SIGTERM a worker should stop claiming, finish or release the current job within the platform's
grace period (30 seconds by default on Kubernetes), and exit. A job that cannot finish in time
must be safe to run again from the start.

## Laravel as a lens

Laravel names most of these ideas explicitly, which makes it a useful checklist even outside PHP:

| Concept | Laravel |
|---|---|
| Overlap guard for a scheduled task | `->withoutOverlapping()` (lock expires after 24 hours by default) |
| One scheduler across many servers | `->onOneServer()` with a shared cache store |
| Schedule zone | `->timezone('America/New_York')`, with the documented DST warning |
| Attempt cap | `public $tries` on the job, `$maxExceptions` for unhandled exceptions |
| At most one queued copy | `ShouldBeUnique` with `$uniqueFor` (lock TTL) |
| Per-key mutual exclusion | `WithoutOverlapping` job middleware |
| Lease versus job timeout | `retry_after` on the connection, `--timeout` on the worker; keep `--timeout` shorter |

The framework guards are coarse: a cache lock that expires early lets a duplicate through. Keep
the database-level idempotency key as the final guard.
