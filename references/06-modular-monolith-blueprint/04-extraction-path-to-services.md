---
title: The Extraction Path to Services
folder: 06-modular-monolith-blueprint
order: 4
sources_verified: 2026-12-14
---

# The Extraction Path to Services

Extract one module at a time, behind its existing contract, moving data with expand-and-contract and cutting over with traffic you can turn back.

> **The principle I use here.** Extract a service when the evidence says the boundary is stable and the team needs independent change. Not before. See [Evidence-driven architecture decisions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/05-evidence-driven-architecture-decisions.md).

## Prerequisites before any extraction

1. The module already has a narrow published contract and no cross-schema joins. If it does not, fix that first; extraction will not create a boundary that code does not have.
2. The module's data is identifiable: its tables are in one schema and nothing else writes them.
3. There is a metric that justifies the extraction, from the list in [01-why-modular-monolith-first.md](01-why-modular-monolith-first.md).
4. You have an observability baseline for the module's latency and error rate, so the extraction can be judged.

## The sequence that works

**Step 1: cut the call path.** Replace in-process calls with the published interface over a transport that can be either local or remote. In .NET that can be a typed client with a local implementation today and an HTTP or gRPC implementation later. Behaviour must not change.

**Step 2: decouple the data.** Move the module's tables to their own schema if they are not already. Then, if the target is a separate database, replicate or dual-read while you verify that no other module reads those tables directly. Cross-module reads become contract calls or replicated read models, per [../08-cqrs-read-models/02-read-model-design-and-projections.md](../08-cqrs-read-models/02-read-model-design-and-projections.md).

**Step 3: introduce the outbox.** Any state change that other modules or external systems must learn about now goes through a transactional outbox, so the module can be moved to another process without losing events ([../09-event-driven-messaging/02-transactional-outbox-and-cdc.md](../09-event-driven-messaging/02-transactional-outbox-and-cdc.md)).

**Step 4: run both paths.** Deploy the module as a separate service, route a small percentage of traffic or a single tenant cohort to it, and compare latency, error rate and data equality against the monolith path. This is the same parallel-run discipline used in [../02-clean-code/03-refactoring-and-legacy-safety.md](../02-clean-code/03-refactoring-and-legacy-safety.md).

**Step 5: cut over and keep the old path warm.** Switch the remaining traffic, keep the monolith path deployable for one release cycle, then remove it. Do not remove the fallback in the same change that enables the new path.

**Step 6: retire the data.** Delete the old tables only after the reconciliation report shows zero divergence for a full business cycle, including month-end or billing close, which is exactly where [../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md](../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md) earns its keep.

## What changes once it is a service

| Concern | New obligation |
|---|---|
| Contracts | Versioned API or event schema, with a deprecation policy |
| Failure | Timeouts, retries with backoff, circuit breakers, bulkheads |
| Data | Owned store, own migrations, no shared tables |
| Observability | Trace propagation across the boundary, own dashboards and SLOs |
| Deployment | Own pipeline, own rollback, own on-call |
| Testing | Contract tests between consumer and provider |

If the team cannot staff the last three, the extraction will make the system worse. This is the practical meaning of the microservice premium.

## Anti-patterns

- **Extracting by layer.** A "data service" that every other service calls is a distributed monolith with a single point of contention.
- **Dual writes without an outbox.** Two writes that must both succeed, with no mechanism to guarantee it, is the classic source of reconciliation drift.
- **Big-bang extraction.** All modules at once, no fallback, one release. Rollback becomes a project.
- **Extraction without a metric.** The service is now in production and nobody can say whether it helped.

## Sources

- [Strangler Fig Application](https://martinfowler.com/bliki/StranglerFigApplication.html), Martin Fowler; [Strangler fig pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig), Azure Architecture Center. Supports: incremental cutover.
- [Database per service](https://microservices.io/patterns/data/database-per-service.html) and [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html), microservices.io. Supports: module structure with an internal and a public surface; component boundaries inside one deployable; data ow....
- [Microservice Premium](https://martinfowler.com/bliki/MicroservicePremium.html), Martin Fowler. Supports: the cost of microservices against a monolith.
- [Microservices](https://martinfowler.com/articles/microservices.html), Lewis and Fowler. Supports: the obligations that come with a service boundary.
- [Circuit breaker](https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker) and [Retry](https://learn.microsoft.com/en-us/azure/architecture/patterns/retry), Microsoft. Supports: failure threshold opens the breaker; reset returns it to closed.

## Related

- [01-why-modular-monolith-first.md](01-why-modular-monolith-first.md)
- [../09-event-driven-messaging/02-transactional-outbox-and-cdc.md](../09-event-driven-messaging/02-transactional-outbox-and-cdc.md)
- [../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md](../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md)

## Related skills

- [`modular-monolith-blueprint`](../../skills/software-design/modular-monolith-blueprint/SKILL.md)
- [`legacy-modernization`](../../skills/enterprise-architecture/legacy-modernization/SKILL.md)
- [`service-communication`](../../skills/software-design/service-communication/SKILL.md)
- [`distributed-systems-fundamentals`](../../skills/software-design/distributed-systems-fundamentals/SKILL.md)
