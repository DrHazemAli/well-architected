---
title: Noisy Neighbour, Fairness and Scale
folder: 11-saas-architecture
order: 3
sources_verified: 2026-12-14
---

# Noisy Neighbour, Fairness and Scale

In a pooled system, one tenant's load or one tenant's data shape can consume the shared capacity, so fairness has to be designed into admission, queues, partitions and caches rather than discovered during an incident.

> **The principle I use here.** Fairness is enforced at admission, not after saturation. By the time the queue is full, you are choosing who to hurt. See [Admission control and backpressure](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/03-admission-control-and-backpressure.md).

## Where a noisy neighbour actually hurts

| Shared resource | Failure mode | Control |
|---|---|---|
| API capacity | One tenant's burst raises p99 for everyone | Per-tenant rate limits and quotas |
| Database | One tenant's heavy query saturates IO | Query limits, statement timeouts, per-tenant connection limits |
| Queue partitions | One tenant's key dominates a partition | Key design, partition counts, per-tenant queues for large tenants |
| Cache | One tenant's working set evicts others | Tenant-aware keying and size limits |
| Background jobs | One tenant's backfill starves the queue | Separate queues by job class or tier |

## Admission control first

The cheapest fairness mechanism is a limit at the edge: token-bucket rate limiting per tenant, per API key, and per endpoint class, with a documented 429 response and a retry hint. Azure API Management's rate-limit policy is a concrete implementation of the same idea: a call count per subscription per time window, with a 429 when it is exhausted. The general shape, a burst allowance plus a steady rate, applies to any gateway.

Two design details matter more than the algorithm:

- **Limits are per tenant, not per user, unless users are the billing unit.** A tenant with 500 users should not get 500 times the capacity by accident.
- **Limits are published.** Customers plan around documented limits and open tickets about undocumented ones.

## Bulkheads

The bulkhead pattern isolates failures by partitioning resources: separate connection pools, thread pools or worker pools per tenant tier, so a saturated tier cannot starve another. Azure documents the pattern with the ship-compartment analogy, and it is the practical answer for "enterprise tier must not be affected by free tier".

## Queues and hot partitions

- Partition by tenant only when per-tenant ordering matters. If it does, a single very large tenant can own a partition, so give large tenants their own queue or partition set.
- Otherwise partition by a hash of a narrower key (entity id) to spread load, and accept cross-entity reordering, per [../09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md](../09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md).
- Use queue-based load leveling for bursty work: the queue absorbs the spike and workers drain at a controlled rate ([pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling)).

## Measuring fairness

Per-tenant metrics, not just per-service:

- p95 and p99 latency per tenant tier, and for the top ten tenants by volume.
- Error rate per tenant, so one tenant's failing integration does not hide in an aggregate.
- Queue wait time per tenant tier.
- Database time per tenant, which shows which tenants are consuming the database rather than leaving it to inference from aggregate load.

Aggregate dashboards hide noisy neighbours by construction. If you cannot see a single tenant's experience, you cannot defend a tier promise.

## Scaling units

Beyond a certain size, scaling a pooled system means adding deployment stamps: identical stacks with tenants assigned to a stamp, which bounds the blast radius and gives a natural sharding unit. Azure documents the pattern as a copy of the whole stack serving a group of tenants. Plan the assignment mechanism early: a tenant-to-stamp map is much cheaper to build at 100 tenants than at 10,000.

## Sources

- [Rate limit policy](https://learn.microsoft.com/en-us/azure/api-management/rate-limit-policy), Azure API Management. Supports: limits per subscription and time window, with a 429 when exhausted.
- [Bulkhead pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/bulkhead), Microsoft. Supports: resource partitioning.
- [Queue-Based Load Leveling pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling), Microsoft. Supports: burst absorption.
- [Throttling pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/throttling), Microsoft. Supports: rate limiting and quotas.
- [Deployment Stamps pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/deployment-stamp), Microsoft. Supports: stamps as the scaling and isolation unit.
- [SaaS Lens, AWS Well-Architected](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/saas-lens.html), AWS. Supports: noisy neighbour and tiering guidance.

## Related

- [01-tenancy-models-and-isolation.md](01-tenancy-models-and-isolation.md)
- [../14-scale-and-performance/04-queues-backpressure-and-rate-limiting.md](../14-scale-and-performance/04-queues-backpressure-and-rate-limiting.md)
- [../13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md](../13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md)

## Related skills

- [`capacity-planning`](../../skills/mission-critical/capacity-planning/SKILL.md)
- [`concurrency`](../../skills/software-engineering/concurrency/SKILL.md)
- [`multi-tenancy-architecture`](../../skills/software-design/multi-tenancy-architecture/SKILL.md)
- [`caching-strategies`](../../skills/software-design/caching-strategies/SKILL.md)
