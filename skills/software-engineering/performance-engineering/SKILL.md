---
name: performance-engineering
description: >-
  Applies measurement discipline to performance work: define the metric and percentile that
  matter, build reproducible benchmarks with warm-up and repeated samples, profile before
  changing code, compare builds with medians, p95 and a Mann-Whitney U test instead of single
  runs, split an end-to-end latency SLO into stage budgets whose tails add up, and gate
  regressions in CI, with deterministic tools for benchmark comparison and latency budgets. Use
  when the user asks whether a change made code faster or slower, sets up benchmarks or a
  performance regression gate, sees noisy benchmark results, needs a latency budget per service
  or stage, or says "p99", "tail latency", "benchmark", "regression" or "is this significant".
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "performance, benchmarking, statistics, mann-whitney, percentiles, tail latency, latency budget, profiling, regression testing"
---

# Performance Engineering

Most performance claims are made from one run on a laptop, compared by eye, and reported as an
average. Good performance engineering states the metric and percentile that users feel, measures
it the same way every time with enough repetitions to see the noise, profiles before it changes
code, and accepts a change only when a statistical test and a threshold agree. For latency it
budgets every stage so that the tails, not just the averages, add up to the SLO.

This skill is about how to measure and decide. For the optimisation techniques themselves
(caching, query tuning, bundle size, memoization), use the original `performance-optimization`
skill; for memory, use `memory-profiling`.

## When to use

- Deciding whether a change made something faster or slower, or whether a difference is noise.
- Setting up benchmarks, load tests or a performance regression gate in CI.
- Splitting an end-to-end latency objective across services, stages or fan-out calls.
- Investigating tail latency (p99, p99.9) rather than averages.
- Reviewing a performance claim, a benchmark result or a "10x faster" pull request.

## When not to use

- Choosing an optimisation technique (caching, indexes, code splitting): use
  `performance-optimization` (original skill, not edited by this one).
- Memory growth, leaks and heap sizing: use `memory-profiling`.
- How many instances the fleet needs: use `capacity-planning`.
- Pool sizes and lock contention inside a service: use `concurrency`.
- Defining SLOs and error budgets for a product: use `reliability-engineering`.

## Core principles

1. **Name the metric, the percentile and the workload.** "p99 of checkout render time at 500
   requests per second with a warm cache" can be tested; "faster" cannot.
2. **Repeat, then look at the distribution.** One run is an anecdote. Collect at least 20 samples
   per build, after warm-up, and compare medians and tails, not means alone.
3. **Control the environment.** Same machine type, same data, same load, no other work running;
   alternate or interleave baseline and candidate runs so drift hits both.
4. **Profile before you optimise.** Find where time goes (CPU, allocation, lock and I/O profiles)
   and fix the largest cost first; re-profile after the change.
5. **Decide with a test and a threshold.** A change is a regression only if it is both
   statistically significant and larger than the threshold you care about.
6. **Tails compound.** A request that touches many stages or fans out is slowed by the slowest
   part; per-stage p99s do not add up to an end-to-end p99.
7. **Guard what you won.** Put the benchmark and its gate in CI so the improvement does not erode.

## Workflow

1. **Define the question.** Metric, unit, percentile, workload, and the smallest change that
   matters (the threshold, for example 5%).
2. **Build a reproducible benchmark.** A microbenchmark for a function (Go `testing.B`, JMH for
   the JVM, `timeit` for Python), or a load test for a service. Pin inputs; add warm-up; emit one
   sample per repetition, one number per line or a CSV column.
3. **Profile the baseline.** Use a CPU or allocation profiler and a flame graph to find the cost;
   check resource utilisation, saturation and errors (the USE method) so you know what limits it.
4. **Change one thing.** Keep the change small enough that a difference can be attributed to it.
5. **Collect samples for both builds** under the same conditions, interleaved where possible,
   at least 20 per build.
6. **Compare.** `python3 scripts/bench_compare.py baseline.txt candidate.txt` (add
   `--higher-is-better` for throughput, `--column NAME` for CSV). Read the verdict, the median and
   p95 change, and p. A non-significant result means "not shown", not "no change".
7. **Budget latency end to end.** For a service path, write the stages as in
   `assets/examples/budget-checkout-ok.yaml` and run
   `python3 scripts/latency_budget.py budget.yaml`. Fix `over-slo`, `tail-coverage` and
   `over-budget` findings before you sign the SLO.
8. **Gate in CI.** Run the benchmark and `bench_compare.py` against the main branch's samples on
   every change to the hot path; fail the build on a significant regression above threshold.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| You compare two builds | Mann-Whitney U on ≥ 20 samples each, plus a threshold (`bench_compare.py`) | Benchmark noise is rarely normal; ranks resist outliers |
| The result is not significant but the median moved | More samples, a quieter machine, or interleaved runs | Absence of evidence is not evidence of no change |
| The metric is latency users feel | Percentiles (p50, p95, p99) over a fixed window | Means hide the slow requests users notice |
| A request crosses several stages | Stage budgets at a higher percentile than the SLO (`latency_budget.py`) | Per-stage tails add up; six p99 stages only guarantee about 94% |
| A request fans out to many backends | Bound fan-out, hedge or cancel slow calls, budget the slowest branch | With fan-out, rare slow responses become common |
| The JVM or another JIT runtime | A harness that handles warm-up and dead-code elimination (JMH) | Hand-rolled loops measure the JIT, not your code |
| Throughput matters more than latency | `--higher-is-better` and a load test at the target concurrency | The bad direction is down, not up |

## Examples

### Compare two builds (one number per line)

```text
$ python3 scripts/bench_compare.py assets/examples/checkout-baseline.txt assets/examples/checkout-candidate-regressed.txt
FAIL: significant regression: median +8.39%, p95 +5.91% (p = 2.227e-09, lower-is-better)
            n      median         p95        mean
baseline   30       12.03       13.39       12.13
candidate  30       13.03       14.18        13.2
Mann-Whitney: U = 45 (mean 450, sigma 67.64), z = 5.980, p = 2.227e-09, P(candidate > baseline) = 0.950
[FAIL] regression: median is 8.39% worse (limit 5%) and the difference is significant (p = 2.227e-09 < 0.05)
```

The same baseline against `checkout-candidate-same.txt` prints
`PASS: no significant change: median +1.26%, p95 -1.41% (p = 0.217, lower-is-better)`: a 1%
difference that the data cannot tell from noise. Throughput from a load-test CSV:
`python3 scripts/bench_compare.py assets/examples/ingest-throughput-baseline.csv assets/examples/ingest-throughput-candidate.csv --column events_per_s --higher-is-better`.

### Budget a latency SLO across stages

```text
$ python3 scripts/latency_budget.py assets/examples/budget-checkout-naive-p99.yaml
FAIL: checkout: budget 660 ms of p99 800 ms (slack 140 ms), guaranteed 93.000%: 1 fail
critical path: edge-tls-routing -> auth -> pricing -> payment -> render
stages needed at p99.86 or higher to prove p99
...
[FAIL] tail-coverage: 7 stages: stage budgets guarantee only 93.000% of requests within 660 ms (union bound), below the SLO's 99%; budget every stage at p99.86 or higher, or merge stages
```

The milliseconds fit, but seven stages each allowed to miss 1% of the time can together miss up
to 7%. `budget-checkout-ok.yaml` budgets each stage at p99.9 and guarantees 99.3%.

### Collect samples: Python

```python
import json
import timeit

PAYLOAD = {"items": [{"sku": f"SKU-{i}", "qty": i % 5, "price": i * 1.25} for i in range(200)]}

def encode() -> str:
    return json.dumps(PAYLOAD, separators=(",", ":"))

timer = timeit.Timer(encode)
timer.timeit(number=200)                               # warm-up, discarded
runs = timer.repeat(repeat=30, number=200)             # 30 samples of 200 calls each
for seconds in runs:
    print(f"{seconds / 200 * 1e6:.3f}")                # microseconds per call, one per line
```

### Collect samples: Go

```go
func BenchmarkEncode(b *testing.B) {
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		if _, err := json.Marshal(payload); err != nil {
			b.Fatal(err)
		}
	}
}
```

```text
go test -run '^$' -bench '^BenchmarkEncode$' -count 20 -benchtime 2000x . > bench.txt
awk '$1 ~ /^BenchmarkEncode/ {print $3}' bench.txt > candidate.txt   # ns/op, one per run
```

### Collect samples: TypeScript (Node)

```typescript
import { performance } from "node:perf_hooks";

const payload = { items: Array.from({ length: 200 }, (_, i) => ({ sku: `SKU-${i}`, qty: i % 5, price: i * 1.25 })) };

function sample(fn: () => unknown, callsPerSample: number): number {
  const start = performance.now();
  for (let i = 0; i < callsPerSample; i += 1) fn();
  return ((performance.now() - start) * 1000) / callsPerSample; // microseconds per call
}

const encode = () => JSON.stringify(payload);
for (let i = 0; i < 5; i += 1) sample(encode, 200); // warm-up: let the JIT optimise, discard
const samples = Array.from({ length: 30 }, () => sample(encode, 200));
console.log(samples.map((s) => s.toFixed(3)).join("\n"));
```

## Patterns and anti-patterns

```text
✅ Do: 20+ samples per build after warm-up, compared with bench_compare.py.
❌ Don't: run each build once and call a 3% difference a win.

✅ Do: report p50, p95 and p99 with the load and window they were measured at.
❌ Don't: report the mean latency; one slow request in a hundred disappears in it.

✅ Do: budget stages at a higher percentile than the end-to-end SLO.
❌ Don't: give every stage "p99 within X" and expect the request to meet p99.

✅ Do: profile, change the biggest cost, re-profile.
❌ Don't: optimise the function you suspect without a profile.

✅ Do: benchmark the release build on production-like hardware and data.
❌ Don't: benchmark a debug build on a laptop on battery power with a browser open.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `bench-compare` | `python3 scripts/bench_compare.py BASE CAND [--column NAME] [--higher-is-better] [--max-regression PCT] [--alpha A] [--min-samples N] [--json]` | Median and p95 change; whether the two sample sets differ significantly (two-sided Mann-Whitney U, normal approximation with tie and continuity corrections); FAIL on a significant regression above the threshold | That the samples are representative (same machine, data, load, warm-up); effects smaller than the noise; production behaviour |
| `latency-budget` | `python3 scripts/latency_budget.py BUDGET.yaml [--json]` | The critical-path budget fits the SLO; the stage percentiles guarantee the SLO percentile by the union bound, without independence assumptions; observed stage latencies stay in budget | Latency from stages you did not list (network, queueing, retries); that observed values come from the same window and percentile |

Exit codes for both: 0 pass, 1 a FAIL finding, 2 invalid input (including fewer samples than
`--min-samples`, default 20). The union-bound check is sufficient, not necessary: a FAIL means the
budgets do not prove the SLO, not that the SLO will be missed.

## Checklist

- [ ] The metric, unit, percentile, workload and threshold are written down before measuring.
- [ ] The benchmark discards warm-up and emits one sample per repetition.
- [ ] Baseline and candidate ran on the same machine type with the same data, at least 20 times each.
- [ ] A profile of the baseline identifies the cost the change targets.
- [ ] `bench_compare.py` reports the result; significance and threshold both shown.
- [ ] Every stage of the request path has a latency budget, and `latency_budget.py` passes.
- [ ] A CI job reruns the benchmark and fails on a significant regression above threshold.

## Sharp edges

- **Noisy neighbours and frequency scaling** — shared CI runners, turbo boost and thermal
  throttling move results by more than many regressions. Use dedicated runners or compare
  interleaved runs on the same host.
- **Dead-code elimination** — a compiler or JIT can remove work whose result is unused, so the
  benchmark measures nothing. Use the result (return it, sink it) or a harness that does.
- **Coordinated omission in load tests** — a load generator that waits for each response before
  sending the next stops sending while the system stalls, so the stall is under-reported. Use an
  open-model load generator that keeps the arrival rate fixed.
- **Percentiles do not average** — averaging per-host p99s does not give the fleet p99; merge
  histograms or raw samples instead.
- **Significant but irrelevant** — with thousands of samples, a 0.2% change becomes significant;
  the threshold decides whether it matters.
- **Tiny samples** — below about 20 per side the normal approximation is rough; the tool refuses
  by default rather than give a confident-looking p-value.

## Related skills

- `performance-optimization` — optimisation techniques by layer (original skill).
- `memory-profiling` — heap growth, leaks and memory budgets.
- `capacity-planning` — turning per-request cost into instance counts.
- `concurrency` — pools, contention and parallelism limits.
- `observability-engineering` — histograms and traces that feed latency budgets.
- `resilience-patterns` — timeouts and hedging that bound tail latency.
- `consistency-models` — consistency/latency trade-offs and quorum costs.
- `software-lifecycle` — performance targets and evidence across the lifecycle.

## Reference files

| File | Read it when |
|---|---|
| [references/benchmarking.md](references/benchmarking.md) | You set up a benchmark or load test, choose sample counts, or wire a CI gate |
| [assets/examples/budget-checkout-ok.yaml](assets/examples/budget-checkout-ok.yaml) | You write a latency budget file |

## Sources

- [Dean and Barroso, The Tail at Scale (Communications of the ACM)](https://cacm.acm.org/?p=49369) — with a 1-in-100 slow server, fanning out to 100 servers makes 63% of requests slow; p99 for all requests to finish far exceeds a single request's p99.
- [Shier, Statistics: 2.3 The Mann-Whitney U Test (statstutor, Loughborough)](https://statstutor.lboro.ac.uk/resources/uploaded/mannwhitney.pdf) — U, its normal approximation, and the tie-adjusted standard deviation used by `bench_compare.py`.
- [Mann-Whitney U test (Wikipedia)](https://en.wikipedia.org/wiki/U_test) — U1 + U2 = n1·n2, normal approximation fairly good above about 20 samples, U/(n1·n2) as the probability of superiority.
- [Boole's inequality (Wikipedia)](https://en.wikipedia.org/wiki/Boole%27s_inequality) — the probability that at least one event happens is at most the sum of the individual probabilities, with no independence requirement.
- [Brendan Gregg, The USE Method](https://www.brendangregg.com/usemethod.html) — for every resource check utilisation, saturation and errors.
