---
title: Capacity Estimation and Latency Numbers
folder: 14-scale-and-performance
order: 1
sources_verified: 2026-12-14
---

# Capacity Estimation and Latency Numbers

Put a number on the load and a number on the cost per request, and the architecture conversation changes from opinion to arithmetic.

> **The principle I use here.** Capacity is a budget with a failure margin. Estimate the peak, then prove the system survives the loss of a zone. See [Admission control and backpressure](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/03-admission-control-and-backpressure.md). The serving model is in [The hidden memory architecture of LLMs](https://techcommunity.microsoft.com/blog/educatordeveloperblog/the-hidden-memory-architecture-of-llms/4485367).

## The estimate, in five lines

```
Users:            50,000 daily active, 10% concurrent at peak = 5,000
Requests:         20 requests per active user per session = 100,000 requests
Peak rate:        100,000 over 2 hours, peak factor 3 => ~42 requests/second
Payload:          8 KB average response => 336 KB/s egress
Storage:          40 KB per request persisted, 30% persisted => 1.2 GB/day
```

That is enough to size a database, choose an instance class, and decide whether a cache is even relevant. Most "we need to scale" conversations end here, because the number is small.

## Latency, as a worked example

The arithmetic below is hypothetical. The per-operation figures are assumptions chosen to make a point about orders of magnitude, not measurements taken here and not figures from a benchmark. They sit in the same range as the widely circulated "Latency Comparison Numbers" list credited to Jeff Dean and originally to Peter Norvig, which is listed under further reading; that list documents no methodology, sample or hardware, so it is not a measurement study either.

Four assumptions for the example: a datacenter round trip of 0.5 ms, a disk seek of 10 ms, a cross-continent round trip of 150 ms, and a service hop that costs one round trip.

- Ten sequential service hops at 0.5 ms each give a floor of about 5 ms before any application work happens. That is the cost of the call graph's shape, not of the code inside it.
- A disk seek at 10 ms is twenty times a datacenter round trip, which is why an unindexed query can cost more than a network call, and why caching a hot read often beats optimising the code around it.
- Five sequential cross-continent calls at 150 ms each spend about 750 ms on the wire alone, which is why chatty cross-region designs fail regardless of how fast the code is.

Change an assumption and the conclusions scale with it. That is the point: the reasoning needs an order of magnitude, and the design document needs a measured number for the system in question, with a date and a source.

## Little's Law and concurrency

Little's Law states that the average number of items in a system equals arrival rate times average time in system: `L = λ × W`. It converts between throughput and concurrency:

- 500 requests/second at 200 ms average latency needs about 100 concurrent requests.
- If latency rises to 2 seconds, the same throughput needs 1,000 concurrent requests, which in a thread-per-request model means 1,000 threads or connections, and that is where thread pools and connection pools become the actual bottleneck.

This is why a latency regression is a capacity regression: the same traffic needs ten times the concurrency.

## Utilisation and the queueing cliff

Queueing delay grows non-linearly as utilisation approaches 100 percent. As a rule of thumb rather than a measured threshold, a service running above roughly 70 to 80 percent utilisation shows sharply rising latency, because bursts have nowhere to go. The operational consequence is headroom: plan capacity for peak with 30 percent spare, and treat sustained high utilisation as a capacity incident rather than an efficiency win.

Google's SRE workbook chapter on managing load describes the demand, capacity and headroom framing in more detail.

## Load testing that answers a question

| Test | Question |
|---|---|
| Load test | Does the system meet the SLO at expected peak? |
| Stress test | Where does it break, and how does it break? |
| Soak test | Does it degrade over hours (leaks, growth, connection exhaustion)? |
| Spike test | Does it survive a sudden burst, and does it recover? |

Each test needs a stated hypothesis and a pass criterion. A load test without an SLO target produces a number nobody can act on.

## Common bottlenecks, in the order they appear

1. **Database queries**: N+1 patterns, missing indexes, unbounded result sets.
2. **Connection pools**: exhausted by slow queries or by leaks, which then looks like a database outage.
3. **Serialisation**: large payloads, chatty APIs, unnecessary round trips.
4. **Synchronous fan-out**: one user request calling ten services in sequence.
5. **Locks**: row locks held across network calls, or a global lock in application code.
6. **Thread pool starvation**: blocking calls inside async code, which shows as latency with idle CPU.

Measure before fixing. Every one of these has a metric that identifies it, and none of them is visible in a CPU graph alone.

## Sources

- [Latency Comparison Numbers](https://gist.githubusercontent.com/jboner/2841832/raw), credited to Jeff Dean and originally Peter Norvig, around 2012 with later additions. Source of every figure in the table, read in plain text on 2026-12-14, including the California to Netherlands round trip. The table documents no measurement methodology, so the figures are presented as historical illustrative estimates. The interactive version by Colin Scott presents the same list and is script-driven, so it is not the source of record here. Supports: historical illustrative estimates for cache, memory, SSD, disk, datacenter round trip and a California to N....
- [Managing load](https://sre.google/workbook/managing-load/), Google SRE workbook. Supports: demand, capacity and headroom framing.
- [Handling Overload](https://sre.google/sre-book/handling-overload/), Google SRE book. Supports: behaviour at saturation.
- [Caching guidance](https://learn.microsoft.com/en-us/azure/architecture/best-practices/caching), Microsoft Azure Architecture Center. Supports: cache behaviour under load.
- [Caching challenges and strategies](https://aws.amazon.com/builders-library/caching-challenges-and-strategies/), AWS Builders' Library. Supports: stampede and invalidation failure modes.
- [Azure Architecture Center patterns](https://learn.microsoft.com/en-us/azure/architecture/patterns/), Microsoft. Supports: cache-aside and sharding patterns.
## Related

- [02-caching-strategies.md](02-caching-strategies.md)
- [04-queues-backpressure-and-rate-limiting.md](04-queues-backpressure-and-rate-limiting.md)
- [../13-reliability-and-observability/01-slos-error-budgets-and-alerting.md](../13-reliability-and-observability/01-slos-error-budgets-and-alerting.md)

## Related skills

- [`capacity-planning`](../../skills/mission-critical/capacity-planning/SKILL.md)
- [`performance-engineering`](../../skills/software-engineering/performance-engineering/SKILL.md)
- [`system-design`](../../skills/software-design/system-design/SKILL.md)
- [`distributed-systems-fundamentals`](../../skills/software-design/distributed-systems-fundamentals/SKILL.md)
