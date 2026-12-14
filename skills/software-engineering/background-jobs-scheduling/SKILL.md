---
name: background-jobs-scheduling
description: >-
  Designs and reviews background work: job queues and workers, retries with backoff, idempotency
  keys, poison jobs and dead-letter handling, worker timeouts versus lease or visibility timeouts,
  and cron-scheduled jobs (time zones, daylight saving time, overlap and concurrency policies), with
  a deterministic linter that computes the next run times and flags DST, overlap and retry hazards.
  Use when the user writes a cron expression, a Kubernetes CronJob, a scheduled task, a queue worker
  or a Laravel scheduler or queue job, or asks why a job ran twice, did not run, or piled up.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "background jobs, cron, scheduling, queues, workers, idempotency, retries, dead letter, poison jobs, daylight saving time, CronJob, concurrency policy"
---

# Background Jobs and Scheduling

Background work fails quietly: a nightly job that never ran in March, an export that ran twice in
November, a reindex that started again before the last one finished, a malformed message that
crashes every worker that picks it up. Good background work assumes every job can run zero, one or
two times for a given slot, so each one is idempotent, bounded in time, retried with backoff a
limited number of times, parked when it keeps failing, and scheduled in a time zone whose clock
never skips or repeats.

## When to use

- Writing or reviewing a cron expression, a Kubernetes CronJob, a cloud scheduler rule or a
  framework scheduler entry (Laravel `schedule`, Spring `@Scheduled`, Quartz, Hangfire).
- Adding a queue consumer or worker pool: retries, backoff, timeouts, dead-letter handling.
- Investigating a job that ran twice, did not run, overlapped itself or blocked a queue.
- Moving work out of a request path into asynchronous processing.

## When not to use

- Delivery guarantees between services (transactional outbox, inbox, ordering): use `reliable-messaging`.
- Event-driven architecture and choreography across services: use `event-driven-architecture`.
- Retries and timeouts on synchronous calls: use `resilience-patterns`.
- Thread pools, locks and async code inside one process: use `concurrency`.
- Workload manifests (resources, probes, security context) for the pods that run jobs: use
  `kubernetes-workloads`.

## Core principles

1. **Every job is idempotent for its slot.** Schedulers and queues can start the same work twice:
   the Kubernetes CronJob docs state that two Jobs, or none, may be created for one schedule time,
   so Jobs should be idempotent. Name each run by what it is for (the scheduled slot, the business
   key), not by when it started, and make the side effect conditional on that key.
2. **Schedule in UTC unless the business rule is local.** A local time between the DST change
   hours does not exist on one day a year and happens twice on another; Laravel's docs warn that a
   task "may run twice or even not run at all". If the rule is local ("09:00 in Berlin"), pick a
   time outside the change window and still make the job idempotent.
3. **Decide what happens when runs overlap.** Kubernetes defaults to `concurrencyPolicy: Allow`
   (concurrent runs); `Forbid` skips the new run; `Replace` stops the running Job. Pick one on
   purpose and keep `max_runtime` below the smallest interval.
4. **Bound every attempt.** A worker's job timeout must be shorter than the queue's lease or
   visibility timeout, or the message is handed to a second worker while the first still runs
   (Laravel's docs: `--timeout` several seconds shorter than `retry_after`, or jobs "may be
   processed twice").
5. **Retry transient failures with backoff and a cap; park the rest.** A job that fails on every
   attempt (a poison job) goes to a dead-letter store after N attempts, and you alert on the
   dead-letter depth, not on each failure.
6. **Make progress observable.** Record last success time per scheduled job and queue age per
   queue; alert when a job has not succeeded within its interval plus its runtime.
7. **Keep payloads small and stable.** Enqueue identifiers and a schema version, not whole
   objects; the worker loads current state, and old messages stay readable after a deploy.

## Workflow

1. **Inventory the jobs.** For each scheduled job record schedule, time zone, worst acceptable
   runtime, concurrency policy, retries and whether a second run for the same slot is harmless.
   Write it in the format of `assets/examples/jobs-safe.yaml`.
2. **Run the linter.** `python3 scripts/cron_lint.py jobs.yaml --from 2026-03-01T00:00:00Z`
   (or `wa check run background-jobs-scheduling cron-lint -- jobs.yaml --from ...`). Pass the
   start time explicitly; the tool never reads the clock. Read the next runs it lists to confirm
   the expression means what you think, then fix every FAIL.
3. **Fix DST findings** by moving the schedule to UTC (`Etc/UTC`) or outside the local change
   window, and make the job idempotent so a doubled run is harmless.
4. **Fix overlap findings** by setting `Forbid` (or a distributed lock such as Laravel's
   `withoutOverlapping()`), shortening the job, or widening the interval.
5. **Add an idempotency key** derived from the scheduled slot or business key, stored in the same
   transaction as the side effect (see the example below), before turning retries on.
6. **Design the worker loop:** claim with a lease, process with a timeout shorter than the lease,
   acknowledge after commit, retry with capped exponential backoff and jitter, dead-letter after
   the last attempt.
7. **Add monitoring:** last-success timestamp per job, queue depth and oldest-message age per
   queue, dead-letter depth; see `observability-engineering`.
8. **Rerun the linter in CI** whenever a schedule file changes.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| The rule is "once a day", no local meaning | UTC schedule | UTC has no skipped or repeated hours |
| The rule is local ("08:00 for each customer") | Local zone, time outside the DST change window, idempotent job | Local times inside the window are skipped or doubled once a year |
| A run may take longer than the interval | `Forbid` or a lock | `Allow` runs copies in parallel; `Replace` kills work in progress |
| The job must finish even if late | `Forbid` plus a catch-up that processes everything since the last success | Skipped runs then cost latency, not data |
| The work is per item (emails, invoices) | Scheduler enqueues one job per item; workers process them | Retries and failures stay per item |
| A job fails the same way on every attempt | Dead-letter after N attempts and alert on depth | Retrying a poison job blocks the queue and wastes capacity |
| The side effect is external (email, payment, partner file) | Idempotency key stored with the outbox row, or the provider's idempotency key | Retries and duplicate starts must not repeat it |
| Many servers run the same scheduler | One scheduler instance, or a shared lock per run (Laravel `onOneServer()` needs a shared cache) | Each server would otherwise run every job |

## Examples

### Idempotency by run slot (Python, runnable with sqlite3)

```python
import sqlite3
from datetime import datetime, timezone


def run_slot(scheduled_for: datetime) -> str:
    """The schedule time, not the start time, names the run: a retry or a duplicate start gets the same key."""
    return scheduled_for.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%MZ")


def send_daily_digest(db: sqlite3.Connection, user_id: int, scheduled_for: datetime) -> str:
    key = f"digest:{user_id}:{run_slot(scheduled_for)}"
    with db:  # one transaction: claim the key and record the side effect together
        claimed = db.execute(
            "INSERT INTO job_runs(key) VALUES (?) ON CONFLICT(key) DO NOTHING", (key,)
        ).rowcount
        if claimed == 0:
            return f"skip {key}"
        db.execute("INSERT INTO outbox(user_id, kind) VALUES (?, 'digest')", (user_id,))
    return f"sent {key}"
```

Called twice for the same slot it prints `sent digest:42:2026-03-09T04:15Z`, then
`skip digest:42:2026-03-09T04:15Z`, and the outbox holds one row. A relay sends outbox rows; see
`reliable-messaging`.

### Poison jobs and capped backoff (TypeScript, `node --experimental-strip-types`)

```typescript
type Job = { id: string; payload: unknown; attempts: number };
const MAX_ATTEMPTS = 5;
const deadLetter: Job[] = [];

// Exponential backoff with full jitter, capped: 1 s, 2 s, 4 s ... up to 5 min.
export function backoffMs(attempt: number, random = Math.random): number {
  return Math.floor(random() * Math.min(300_000, 1_000 * 2 ** (attempt - 1)));
}

export async function handle(job: Job, work: (p: unknown) => Promise<void>): Promise<"done" | "retry" | "dead"> {
  job.attempts += 1;
  try {
    await work(job.payload);
    return "done";
  } catch {
    if (job.attempts >= MAX_ATTEMPTS) {
      deadLetter.push(job); // park it; alert on dead-letter depth, not on each failure
      return "dead";
    }
    return "retry"; // re-enqueue with a delay of backoffMs(job.attempts)
  }
}
```

A job whose payload always throws yields `retry retry retry retry dead`.

### Linting a schedule file

```text
$ python3 scripts/cron_lint.py assets/examples/jobs-hazards.yaml --from 2026-03-01T00:00:00Z
FAIL: 4 jobs: 4 fail, 2 warn
from 2026-03-01T00:00:00Z, next 5 runs, horizon 366 days
job nightly-settlement: '30 2 * * *' America/New_York, policy Forbid, max_runtime 20m, smallest interval 23h
  2026-03-01T02:30 local = 2026-03-01T07:30:00Z
...
[FAIL] dst-overlap: ledger-export: local time happens twice in America/New_York: 01:30 on 2026-11-01; the job may run twice. ...
[FAIL] dst-gap: nightly-settlement: local time does not exist in America/New_York: 02:30 on 2026-03-08; the run is skipped or shifted depending on the scheduler. ...
[FAIL] overlap: search-reindex: max_runtime 1500s > smallest interval 600s with concurrency_policy Allow: two runs can execute at once. ...
[FAIL] retry-non-idempotent: send-reminders: 3 retries on a job marked idempotent: false; ...
[WARN] idempotency: ledger-export: idempotent: false; a duplicate start (failover, double scheduling) repeats side effects
[WARN] idempotency: search-reindex: idempotent not declared; schedulers can start a run twice or retry it
```

Starting the list on the day before the change shows the missing slot:

```text
$ python3 scripts/cron_lint.py assets/examples/jobs-hazards.yaml --from 2026-03-07T00:00:00-05:00 --count 3
  2026-03-07T02:30 local = 2026-03-07T07:30:00Z
  2026-03-08T02:30 local = 2026-03-08T07:30:00Z  [local time does not exist]
  2026-03-09T02:30 local = 2026-03-09T06:30:00Z
```

`assets/examples/jobs-dom-or-dow.yaml` shows the day rule: `0 6 1 * 1` runs on the 1st of the
month **or** on every Monday, because both day fields are restricted.

### Kubernetes CronJob fields the linter models

```yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: invoice-run
spec:
  schedule: "15 4 * * *"
  timeZone: "Etc/UTC"            # never CRON_TZ= or TZ= inside schedule; Kubernetes rejects it
  concurrencyPolicy: Forbid       # default Allow
  startingDeadlineSeconds: 600    # skip a run that cannot start within 10 minutes
  jobTemplate:
    spec:
      backoffLimit: 2             # retries of the Job's pods
      template:
        spec:
          restartPolicy: Never
          containers:
            - name: invoice-run
              image: registry.example.com/billing/invoice-run:1.8.3
```

## Patterns and anti-patterns

```text
✅ Do: name each run by its scheduled slot and store that key with the side effect in one transaction.
❌ Don't: rely on "the scheduler runs it once"; CronJobs, queues and failovers can start it twice.

✅ Do: schedule global batch work in UTC; keep local schedules out of the DST change window.
❌ Don't: run settlement at 02:30 America/New_York; that time does not exist on the March change day.

✅ Do: Forbid (or a lock) when a run can outlast the interval.
❌ Don't: leave concurrencyPolicy unset on a 25-minute job scheduled every 10 minutes (default Allow).

✅ Do: worker timeout shorter than the lease / visibility timeout / retry_after.
❌ Don't: a 5-minute job on a queue that redelivers after 90 seconds; a second worker starts it.

✅ Do: cap attempts, back off with jitter, dead-letter, alert on dead-letter depth.
❌ Don't: retry a malformed message forever at the head of the queue.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `cron-lint` | `python3 scripts/cron_lint.py JOBS.yaml --from RFC3339 [--count N] [--horizon-days N] [--json]` | The exact next run times in each job's zone; which scheduled local times fall in a DST gap or overlap within the horizon (IANA tz data); overlap risk from max_runtime versus the smallest interval; retries on jobs declared non-idempotent; schedules that never fire | That the YAML matches the deployed scheduler; how your scheduler handles a DST gap or overlap (implementations differ); that a job declared idempotent really is; the minimum interval is taken from at most the first 10000 runs |

Exit codes: 0 no FAIL, 1 at least one FAIL, 2 invalid input. The linter follows POSIX and
Vixie cron day rules; Quartz-style 6- and 7-field expressions and `L`, `W`, `#` are not
supported and are rejected as invalid input. Idempotency itself needs a test that runs the same
slot twice and asserts one side effect.

## Checklist

- [ ] Every scheduled job is in a schedule file and `cron_lint.py` reports no FAIL.
- [ ] Each job sets an explicit time zone; local-time jobs avoid the DST change window.
- [ ] Each job sets an explicit concurrency policy and max runtime below the smallest interval.
- [ ] Each job and queue handler has an idempotency key tied to the slot or business key, with a test that runs it twice.
- [ ] Worker timeout < lease / visibility timeout / `retry_after`.
- [ ] Retries are capped, use backoff with jitter, and end in a dead-letter store with an alert on its depth.
- [ ] Last-success time per job and oldest-message age per queue are monitored.

## Sharp edges

- **`*/2` in day fields** — symptom: a job runs on fewer days than expected. Cause: Vixie cron
  treats a field that starts with `*` as unrestricted, so `0 0 */2 * sun` means odd-dated
  Sundays, not "odd days or Sundays". Fix: write explicit lists; the linter warns (`dom-dow-step`).
- **Both day fields restricted** — symptom: `0 6 1 * 1` runs every Monday. Cause: the POSIX OR
  rule. Fix: restrict one field and check the other inside the job.
- **No time zone** — symptom: schedule shifts when the scheduler host moves. Cause: the scheduler's
  local zone applies (kube-controller-manager's for CronJobs). Fix: set `timeZone`.
- **Missed runs after downtime** — symptom: a CronJob stops starting Jobs. Cause: after more than
  100 missed schedules the controller starts only the most recent one and records
  `TooManyMissedTimes`. Fix: set `startingDeadlineSeconds`; make the job catch up from its last success.
- **Unique-job locks that expire** — symptom: duplicates despite a uniqueness guard. Cause: the lock
  TTL (for example Laravel's `uniqueFor`) is shorter than queue wait plus runtime. Fix: size the TTL
  from queue age, and keep the database-level idempotency key anyway.
- **One scheduler per replica** — symptom: every job runs N times after scaling to N pods. Cause:
  each replica runs its own scheduler. Fix: one scheduler instance, or a shared lock per run.

## Related skills

- `reliable-messaging` — outbox, inbox and dead-letter queues between services.
- `resilience-patterns` — backoff, jitter and retry budgets for calls a job makes.
- `concurrency` — locks, pools and cancellation inside a worker.
- `observability-engineering` — job and queue metrics, alerting on staleness.
- `kubernetes-workloads` — CronJob and worker Deployment manifests.

## Reference files

| File | Read it when |
|---|---|
| [references/queues-and-workers.md](references/queues-and-workers.md) | You design a worker loop, leases, dead-letter handling, or map the concepts to Laravel |
| [assets/examples/jobs-safe.yaml](assets/examples/jobs-safe.yaml) | You write a schedule file for the linter |

## Sources

- [Kubernetes, CronJob](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/) — `concurrencyPolicy` Allow (default), Forbid and Replace; `timeZone` and the rejection of `CRON_TZ`/`TZ` in the schedule; the 100 missed schedules rule; two Jobs or none may be created, so Jobs should be idempotent.
- [POSIX crontab(1p)](https://man.archlinux.org/man/crontab.1p.en) — field ranges and the rule that a day matching either day-of-month or day-of-week matches when both are restricted.
- [Debian crontab(5)](https://manpages.debian.org/trixie/cron/crontab.5.en.html) — 0 and 7 are Sunday, names, step syntax, and the first-character `*` behaviour behind `0 0 */2 * sun`.
- [Laravel 8.x, Task Scheduling](https://laravel.com/docs/8.x/scheduling) — `withoutOverlapping`, `onOneServer` with a shared cache, and the warning that DST changes can make a task run twice or not at all.
- [Laravel 8.x, Queues](https://laravel.com/docs/8.x/queues) — `$tries`, `$maxExceptions`, `ShouldBeUnique` with `uniqueFor`, the `WithoutOverlapping` job middleware, and `--timeout` shorter than `retry_after` or jobs may be processed twice.
