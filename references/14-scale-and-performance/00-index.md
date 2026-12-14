---
title: Scale and Performance
folder: 14-scale-and-performance
order: 14
audience: [engineer, architect, SRE]
sources_verified: 2026-12-14
---

# 14 - Scale and Performance

Scale is arithmetic plus a small set of building blocks: estimate the load, know the latency cost of each hop, cache and partition deliberately, and control the queue before the queue controls you.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-capacity-estimation-and-latency-numbers.md](01-capacity-estimation-and-latency-numbers.md) | How much load is there, and what does one request cost? |
| [02-caching-strategies.md](02-caching-strategies.md) | Where does a cache help, and how does it fail? |
| [03-sharding-partitioning-and-consistent-hashing.md](03-sharding-partitioning-and-consistent-hashing.md) | How do you split data without painting yourself into a corner? |
| [04-queues-backpressure-and-rate-limiting.md](04-queues-backpressure-and-rate-limiting.md) | How do you survive a burst without falling over? |

Diagram: [assets/scale-building-blocks.svg](assets/scale-building-blocks.svg) shows the request path with cache, queue, partition and backpressure points.

## The order of work

Measure first, estimate second, optimize third. Most performance work fails because it optimizes a component that was never the bottleneck, or adds a cache that converts a latency problem into a correctness problem.

## Related folders

- Reliability under load: [../13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md](../13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md)
- Fairness between tenants: [../11-saas-architecture/03-noisy-neighbour-fairness-and-scale.md](../11-saas-architecture/03-noisy-neighbour-fairness-and-scale.md)
- Derived data and staleness: [../08-cqrs-read-models/](../08-cqrs-read-models/00-index.md)

## Related skills

- [`capacity-planning`](../../skills/mission-critical/capacity-planning/SKILL.md)
- [`caching-strategies`](../../skills/software-design/caching-strategies/SKILL.md)
- [`data-partitioning`](../../skills/software-design/data-partitioning/SKILL.md)
