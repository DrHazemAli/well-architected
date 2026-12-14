# Benchmarking and regression gates

How to produce samples that `scripts/bench_compare.py` can judge, and how to keep a gate stable
in CI.

## Choose the right instrument

| Question | Instrument | Sample is |
|---|---|---|
| Is this function faster? | Microbenchmark (Go `testing.B`, JMH, Python `timeit`, a Node `performance.now()` harness) | Time per operation for one repetition |
| Is this endpoint faster under load? | Load test with an open (fixed-arrival-rate) model at the target rate | Percentile latency per time window, or per-request latency |
| Does the service handle more traffic? | Load test that raises the rate until latency or errors cross a limit | Throughput per window at the latency limit |
| Where does the time go? | CPU, allocation, lock and I/O profilers; flame graphs | Not a sample for comparison: a map of cost |

## Producing good samples

1. **Warm up.** Discard the first runs: JIT compilation, caches, connection pools and lazy
   initialisation make them slower.
2. **One number per repetition.** Each line is the result of one repetition (for example one
   `-count` run of a Go benchmark). Do not pre-average; the test needs the spread.
3. **Enough repetitions.** At least 20 per build; 30 or more when the change you look for is
   close to the noise.
4. **Interleave.** Run baseline and candidate alternately (A B A B ...) on the same host, so
   thermal drift, background jobs and noisy neighbours affect both.
5. **Pin the inputs.** Same data set, same configuration, same build flags, same runtime version.
   Record them next to the samples.
6. **Keep each repetition long enough** to dwarf timer resolution and scheduling noise (many
   milliseconds for microbenchmarks; minutes per window for load tests).

## Reading the comparison

- **Verdict** combines significance (`p < alpha`) and size (`median change > max-regression`).
- **p95 change** shows whether the tail moved differently from the median; a change that only
  moves the tail needs a tail-focused benchmark (more samples, percentile per window).
- **P(candidate > baseline)** near 0.5 means the builds overlap heavily; near 0 or 1 means nearly
  every candidate sample is on one side.
- **WARN possible-regression** means the median moved beyond the threshold but the data cannot
  rule out noise. Collect more samples before deciding either way.

## A CI gate that does not flap

1. Run the benchmark for the main branch and the change on the same runner in the same job.
2. Use a threshold above the run-to-run noise you measured on identical builds (run main against
   main a few times and look at the median change and p-values).
3. Fail only on `FAIL` (significant and above threshold); report `WARN` in the job summary.
4. Store the sample files as build artefacts so a failure can be inspected and rerun locally.
5. Keep microbenchmarks for hot paths only; each one adds CI time and potential noise.

## Latency budgets

`scripts/latency_budget.py` checks a tree of serial and parallel stages:

- Serial stages add up; a parallel group costs its slowest branch.
- Each stage's budget is set at a percentile. If every stage meets its budget, the request meets
  the total. The chance that any stage misses is at most the sum of the stages' miss rates (the
  union bound), so the request meets the total at least `1 − Σ(1 − pᵢ)` of the time.
- To prove an end-to-end percentile P with k stages, budget each stage at `1 − (1 − P)/k`; for
  p99 over 7 stages that is p99.857. The tool prints this number.
- List every source of latency as a stage: network hops, TLS, queueing, serialisation, retries
  and their backoff. Time you do not list is assumed to be zero.
