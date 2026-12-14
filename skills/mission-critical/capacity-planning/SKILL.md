---
name: capacity-planning
description: >-
  Plans how much capacity a service needs and proves it survives failures: peak demand and growth,
  per-request cost from load tests, Little's law, utilisation targets, Erlang C (M/M/c) queueing
  delay, N+1, zone-loss and region-loss headroom, and autoscaling limits, with a deterministic
  calculator that sizes instance counts and gates a deployment on utilisation, waiting time and
  surviving the loss of an instance or a zone. Use when the user asks how many instances, pods,
  nodes or workers they need, whether the fleet survives losing a zone, what utilisation to run
  at, "capacity planning", headroom, N+1, queueing delay, or Erlang C.
license: MIT
metadata:
  category: mission-critical
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "capacity planning, little's law, erlang c, queueing, utilisation, headroom, n+1, zone redundancy, autoscaling, load testing"
---

# Capacity Planning

A fleet that runs at 50% utilisation in three zones looks comfortable until a zone fails and the
survivors run at 75%, queueing delay triples, and timeouts start a retry storm. Good capacity
planning turns measured demand and measured per-request cost into an instance count with
arithmetic, sizes for the failure the workload must survive (an instance, a zone, a region), keeps
utilisation where queueing delay stays small, and proves the plan with a load test before peak
traffic does.

## When to use

- Deciding instance, pod, node or worker counts for a new service or a forecast peak.
- Checking that a deployment survives losing an instance, a zone or a region at peak.
- Choosing a utilisation target or autoscaling bounds (minimum replicas, maximum replicas).
- Explaining why latency rises sharply as utilisation approaches 100%.
- Reviewing a capacity plan before a launch, a sale or a seasonal peak.

## When not to use

- Sizing a connection or thread pool inside one service: use `concurrency` (`pool_size.py`).
- Choosing regions, stamps and failover topology: use `mission-critical-architecture` and
  `global-traffic-routing`.
- Running the load and failure tests themselves: use `resilience-testing`.
- Making each request cheaper: use `performance-engineering` (it lowers service time, which this
  skill turns into instances).
- Pod requests, limits and autoscaler objects: use `kubernetes-workloads`.

## Core principles

1. **Plan from measured peak, not average.** Size for the busiest interval you must serve
   (peak hour, sale day) plus forecast growth over the time it takes to add capacity.
2. **Measure cost per request with a load test.** Service time per worker and workers per
   instance come from a test of the real build on the real instance type, not from a profiler on
   a laptop.
3. **Offered load is Little's law.** Busy workers = arrival rate × service time. Every other
   number is built on it.
4. **Utilisation buys latency.** Queueing delay grows non-linearly as utilisation approaches 1;
   Erlang C shows how much. Pick the target from the delay you accept, not from a habit.
5. **Size for the failure you must survive.** After losing one instance (N+1), the largest zone,
   or a region, the survivors must still meet the target. Spread replicas evenly so "the largest
   zone" is as small as possible.
6. **Autoscaling is not capacity for failure.** Scaling takes minutes; a zone fails in seconds.
   Keep the survive-a-zone capacity running, and let the autoscaler handle growth above it.
7. **Prove it, then watch it.** Load-test the planned size, including a zone drained, and alert
   on utilisation and saturation before they reach the planned limits.

## Workflow

1. **State the demand.** Peak requests per second per critical flow, the forecast for the next
   planning period, and the lead time to add capacity (quota, procurement, cluster scale-up).
2. **Measure per-request cost.** Load-test one instance until it saturates; record throughput at
   the point latency starts to climb, the concurrency it served, and mean busy time per request.
   Derive `service_ms` and `workers_per_instance` (cores for CPU-bound work, the concurrency
   limit otherwise).
3. **Choose the failure to survive and the targets.** Instance (N+1), zone, or region; target
   utilisation; the mean queueing delay you accept.
4. **Size.** Write a plan like `assets/examples/plan-sizing-only.yaml` and run
   `python3 scripts/capacity_calc.py plan.yaml`. Take the largest of the target, N+1, zone-loss
   and wait-target instance counts.
5. **Check the deployment.** Add `instances`, `max_utilisation`, `max_wait_ms` and `survive` as in
   `assets/examples/plan-checkout-zone-safe.yaml` and run the same command. Fix every FAIL.
6. **Set autoscaling bounds.** Minimum replicas = the survive-the-failure count; maximum replicas =
   forecast growth plus the same failure margin, within quota and downstream limits (check pools
   with `concurrency`).
7. **Validate.** Load-test the planned size at forecast peak with one zone drained
   (`resilience-testing`); compare measured utilisation and latency with the calculator.
8. **Monitor and revisit.** Alert on utilisation, saturation (queue length, pool waits) and the
   gap to the planned peak; re-plan when demand, service time or instance types change.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| The workload must survive one instance failing or being drained | N+1: target count plus one | A deploy or a crash removes one instance at a time |
| Replicas span availability zones | Size so the survivors of the largest zone meet the target | A zone outage removes a whole share at once |
| Two zones only | Each zone sized for the full peak (about 2x) | Losing one of two zones halves capacity |
| Three or more zones, spread evenly | Survivors = n − ceil(n/zones); about 1.5x for three zones | Smaller share lost per zone |
| Latency matters more than cost | Lower target utilisation, checked with Erlang C wait | Delay climbs steeply near full utilisation |
| Load balancer spreads requests per instance | `queue: per-instance` (the calculator's default) | Separate queues wait longer than one shared queue |
| Demand has a known daily shape | Scheduled scaling above a fixed failure-safe floor | The floor covers failures; schedules cover the curve |
| Capacity takes weeks to add (quota, hardware) | Plan with forecast growth over that lead time | You cannot buy capacity during the peak |

## Examples

### Check that a fleet survives losing a zone

```text
$ python3 scripts/capacity_calc.py assets/examples/plan-checkout-zone-unsafe.yaml
FAIL: 12 instances at utilisation 0.500: 2 fail
load: 1200/s x 40 ms = 48.000 erlangs (busy workers); 8 workers per instance; queue per-instance
sizing: >= 49 workers to be stable; 9 instances for utilisation <= 0.7; 10 with N+1
zone loss: 14 instances over 3 zones keep utilisation <= 0.7 after losing the largest zone
wait target: 9 instances keep the Erlang C mean wait <= 5 ms
at 12 instances: utilisation 0.500, P(wait) 0.0590, mean wait 0.59 ms, mean response 40.59 ms, in system 48.71
after losing 4: 8 instances: utilisation 0.750, P(wait) 0.3570, mean wait 7.14 ms, mean response 47.14 ms, in system 56.57
[FAIL] survive: after losing the largest zone (4 instances), utilisation 0.750 > max 0.7
[FAIL] survive: after losing the largest zone (4 instances), mean queueing delay 7.14 ms > max 5 ms
```

At 12 instances the fleet runs at 0.5, but a zone
outage leaves 8 instances at 0.75. `assets/examples/plan-checkout-zone-safe.yaml` runs 15
instances: 0.4 normally, 0.6 after losing a zone, and passes.

### Size from flags

```text
$ python3 scripts/capacity_calc.py --rate 100 --service-ms 50 --workers-per-instance 7 --instances 1
PASS: 1 instances at utilisation 0.714: 0 fail
...
at 1 instances: utilisation 0.714, P(wait) 0.3241, mean wait 8.10 ms, mean response 58.10 ms, in system 5.81
```

Checked by hand: A = 100 × 0.05 = 5 erlangs on 7 workers; Erlang C(7, 5) = 54.254 / 167.372 =
0.3241; mean wait = 0.3241 × 50 ms / (7 − 5) = 8.10 ms. `references/queueing-math.md` shows the
steps.

### Erlang C in a dashboard or admission check (TypeScript)

```typescript
// Probability that a request waits (Erlang C) and the mean wait, for c workers and offered load a = rate * serviceSeconds.
export function erlangC(c: number, a: number): number {
  if (a >= c) return 1; // unstable: every arrival eventually waits
  let b = 1; // Erlang B, by the stable recursion B(j) = a*B(j-1) / (j + a*B(j-1))
  for (let j = 1; j <= c; j += 1) b = (a * b) / (j + a * b);
  return (c * b) / (c - a * (1 - b));
}

export function meanWaitMs(c: number, ratePerS: number, serviceMs: number): number {
  const a = (ratePerS * serviceMs) / 1000;
  if (a >= c) return Infinity;
  return (erlangC(c, a) * serviceMs) / (c - a);
}

console.log(erlangC(7, 5).toFixed(4), meanWaitMs(7, 100, 50).toFixed(2)); // 0.3241 8.10
```

## Patterns and anti-patterns

```text
✅ Do: minimum replicas = the count that survives losing the largest zone at peak.
❌ Don't: minimum replicas = today's average load; the autoscaler cannot outrun a zone outage.

✅ Do: derive service time and workers per instance from a load test of the release build.
❌ Don't: assume "one core = 1,000 requests per second" from a benchmark of another service.

✅ Do: choose utilisation targets from the queueing delay you accept (Erlang C), per queue model.
❌ Don't: run at 90% because "the CPU is otherwise wasted"; delay and timeouts rise steeply near 100%.

✅ Do: spread replicas evenly across zones (topology spread constraints, zone-balanced scale sets).
❌ Don't: let replicas pile into one zone; its loss takes more than its share.

✅ Do: re-plan when service time changes (new release, new instance type, cache hit ratio drop).
❌ Don't: keep last year's plan after the per-request cost doubled.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `capacity-calc` | `python3 scripts/capacity_calc.py PLAN.yaml [--json]` or `--rate R --service-ms S [--workers-per-instance K] [--instances N] [--zones Z] [--target-utilisation T] [--queue per-instance\|shared] [--max-utilisation U] [--max-wait-ms W] [--survive none\|instance\|zone]` | Offered load, instance counts for the target, N+1, zone loss and a wait target; and that a deployment stays stable and within the utilisation and Erlang C wait gates before and after losing an instance or the largest zone | That the inputs are right (peak rate, service time); waits under bursty or heavy-tailed traffic (Erlang C assumes Poisson arrivals and exponential service); limits other than workers (memory, connections, downstream quotas) |
| Load test | Your load tool at forecast peak with one zone drained (`resilience-testing`) | Real throughput and latency at the planned size | Behaviour beyond the tested load or failure |

Without `instances` the calculator prints `RESULT:` and exits 0. With `instances` it prints
`PASS:` or `FAIL:`; exit codes are 0 pass, 1 a gate failed (including utilisation ≥ 1), 2
invalid input.

## Checklist

- [ ] Peak demand per critical flow and its growth over the capacity lead time are written down.
- [ ] Service time and workers per instance come from a load test of the current release.
- [ ] The failure to survive (instance, zone, region) is stated for each tier.
- [ ] `capacity_calc.py` passes for the deployed count with `survive` set to that failure.
- [ ] Autoscaler minimum ≥ the survive-the-failure count; maximum fits quota and downstream limits.
- [ ] Replicas are spread evenly across zones and the spread is enforced by configuration.
- [ ] A load test at forecast peak with one zone drained confirmed the plan.
- [ ] Alerts fire on utilisation and saturation before planned limits are reached.

## Sharp edges

- **Wall time is not busy time** — a request that waits 200 ms on a database while its worker is
  free does not cost 200 ms of worker time on async runtimes; on thread-per-request servers it
  does. Use the time the worker is actually occupied.
- **Averages hide the peak** — a daily average can sit far below the peak hour. Size from the
  busiest interval at the granularity your autoscaler reacts in.
- **Uneven zones** — "3 zones, 10 instances" puts 4 in one zone; losing it removes 40%. The
  calculator assumes an even spread and removes `ceil(n / zones)`.
- **Hidden limits** — CPU may be fine while connections, memory, file descriptors or a partner's
  rate limit run out first. Check pools with `concurrency` and memory with `memory-profiling`.
- **Retries inflate demand during failures** — a zone outage triggers client retries, so the
  survivors see more than the normal peak. Keep retry budgets (`resilience-patterns`).
- **Erlang C is optimistic for bursty traffic** — real arrivals cluster; leave headroom beyond
  the calculated wait and confirm with a load test.

## Related skills

- `mission-critical-architecture` — reliability targets, stamps and regions this plan sizes.
- `resilience-testing` — load tests and zone-drain experiments that prove the plan.
- `concurrency` — pool and worker sizing inside each instance.
- `performance-engineering` — reducing service time and proving it.
- `kubernetes-workloads` — replicas, topology spread and autoscaler settings.
- `resilience-patterns` — retry budgets and load shedding when demand exceeds the plan.

## Reference files

| File | Read it when |
|---|---|
| [references/queueing-math.md](references/queueing-math.md) | You need the formulas, a hand-worked Erlang C example, or the model's assumptions |
| [assets/examples/plan-checkout-zone-safe.yaml](assets/examples/plan-checkout-zone-safe.yaml) | You write a plan file for `capacity_calc.py` |

## Sources

- [Little's law (Wikipedia)](https://en.wikipedia.org/wiki/Little%27s_law) — L = λW for stationary systems, independent of arrival and service distributions.
- [M/M/c queue (Wikipedia)](https://en.wikipedia.org/wiki/M/M/m) — utilisation ρ = λ/(cμ), stability requires ρ < 1, Erlang C as the probability an arrival waits.
- [Technion Service Engineering, Markovian queues and Erlang C (lecture notes)](https://serveng.technion.ac.il/files/Lectures/Lecture_Markovian_Queues_Erlang_C.pdf) — the Erlang C delay probability and the waiting-time distribution used for the mean wait.
- [Microsoft Azure Well-Architected, Recommendations for designing for redundancy](https://learn.microsoft.com/azure/well-architected/reliability/redundancy) — spare capacity must absorb node failures; two nodes at 60% cannot absorb one failing; overprovisioned versus at-capacity active-active.
- [Google SRE book, Software Engineering in SRE](https://sre.google/sre-book/software-engineering-in-sre/) — intent-based capacity planning, N+2 redundancy per region, load testing to derive performance metrics.
