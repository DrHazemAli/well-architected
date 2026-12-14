# Flaky tests: causes, fixes and policy

A flaky test passes and fails on the same code. Measure it (`scripts/flaky_report.py` over
repeated runs), then fix the cause; retrying until green only hides it.

## Common causes and fixes

| Cause | Symptom | Fix |
|---|---|---|
| Wall-clock time | Fails near midnight, month end, DST changes or in other time zones | Inject a clock; pass `now` as an argument; fix the time zone in tests |
| Fixed sleeps | Fails on slow CI machines | Wait for a condition (poll with a deadline, event, callback) instead of sleeping |
| Unseeded randomness | Fails for some generated inputs only | Seed the generator and print the seed on failure |
| Shared state | Fails only in parallel runs or a certain order | Per-test data (unique ids, schemas, temp dirs); reset singletons; randomise order in CI |
| Shared environments | Fails when another team deploys or another pipeline runs | Hermetic dependencies per run (containers, in-memory fakes) |
| Network and third parties | Timeouts, rate limits | Fakes or recorded responses in pre-merge tests; real calls only in a later stage |
| Asynchronous code | Assertions run before the work finishes | Await completion explicitly; expose a test hook or use the framework's async helpers |
| Resource leaks | Fails late in long runs (ports, file handles, threads) | Close resources in teardown; fail the test that leaks |
| Floating point and ordering | Fails on another platform or library version | Compare with tolerances; sort before comparing unordered results |

## Measuring

1. Run the same commit several times (for example 10 runs nightly), each writing JUnit XML with
   every attempt recorded, or collect the reports of the last N runs on the main branch.
2. Run `python3 scripts/flaky_report.py runs/*.xml --max-flaky 0`.
3. Track the flaky count over time; a rising count means new flakiness is entering faster than it
   is fixed.

More runs find rarer flakiness: a test that fails 1 time in 100 will usually not show up in 3 runs.
A pass in every run lowers the estimate; it does not prove the test is stable.

## Quarantine policy

- A flaky test moves to a quarantine suite that runs but does not block merges.
- Every quarantined test has an owner and a fix-by date; the quarantine list is reviewed weekly.
- A test that stays quarantined past its date is fixed or deleted, with the risk it covered written
  down and covered elsewhere.
- Never quarantine a test whose failure might be a real production bug without someone reading
  the failure first.

## Where flakiness concentrates

Larger tests use more infrastructure and are more often flaky; reduce their scope first, and make
the system under test hermetic (its own instance of every dependency) before adding retries.
