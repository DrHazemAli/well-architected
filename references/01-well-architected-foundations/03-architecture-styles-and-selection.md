---
title: Architecture Styles and How to Select One
folder: 01-well-architected-foundations
order: 3
sources_verified: 2026-12-14
---

# Architecture Styles and How to Select One

Style follows from deployment independence, data ownership and team structure. Choosing it from a conference talk is how organizations buy distributed systems they cannot operate.

> **The principle I use here.** Set the boundary before the deployment shape. Services are a consequence of boundaries and ownership, not a starting point. See [Boundary-first system design](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/01-boundary-first-system-design.md).

## The styles with published definitions

Microsoft's architecture styles catalogue gives each style a documented description and, more usefully, a list of when to use it: n-tier, web-queue-worker, microservices, event-driven, big data, big compute, and the monolith it contrasts them with. Use the catalogue for the definition and the tradeoff notes rather than reinventing vocabulary.

| Style | Strongest property | Main cost |
|---|---|---|
| Monolith (single deployable) | Simplest operations, transactional consistency | Coupling; one deploy unit for all change |
| Layered / n-tier | Familiar separation of concerns | Layers become the coupling unit; skipping layers is easy |
| Modular monolith | Module boundaries with one deploy | Boundary discipline must be enforced in code |
| Microservices | Independent deploy and scale per service | Network failure, data consistency, operational surface |
| Event-driven | Temporal decoupling, burst absorption | Eventual consistency, ordering, replay, schema drift |
| Web-queue-worker | Simple async offload for long work | Queue operations and idempotency become mandatory |

## Why monolith first is a documented position

Martin Fowler's "MonolithFirst" argument is that teams rarely get service boundaries right on the first attempt, and a monolith lets you find the boundaries cheaply before paying the distribution cost. The companion piece, "MicroservicePremium", gives the guideline in his words: don't even consider microservices unless you have a system that is too complex to manage as a monolith, and most systems should be a single monolith with good modularity. Together they give you a defensible default rather than a compromise.

This is not an argument against services. It is an argument about sequencing: discover boundaries, then distribute. [../06-modular-monolith-blueprint/](../06-modular-monolith-blueprint/00-index.md) turns that into a blueprint with an extraction path.

## Selection criteria that actually decide

Ask these in order and stop at the first honest "yes":

1. **Do parts of the system need different scaling or failure profiles?** A video transcoder next to an API is a real reason. Two CRUD endpoints are not.
2. **Do parts need different release cadence with separate ownership?** Independent deploy matters when teams block each other, not when one team owns everything.
3. **Do parts need different data stores or consistency guarantees?** Then data ownership has to be split, which forces service boundaries.
4. **Is there a regulatory or blast-radius reason to isolate?** Tenant isolation and payment processing are common ones.
5. **Can the organization operate it?** Independent services need tracing, log aggregation, contract testing, versioned APIs and on-call ownership. Without those, distribution multiplies incidents.

If the answers are mostly "no", a modular monolith is the documented, cheaper answer. If they are "yes" but the team is small, consider a modular monolith with one or two extracted services rather than a full mesh.

## Hybrid patterns that are usually right

- **Modular monolith plus a worker.** Keep the transactional core in one deployable, put long-running or bursty work behind a queue ([web-queue-worker](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/web-queue-worker)).
- **Strangler around a legacy core.** Route new capability to new code and retire the old paths incrementally ([Strangler Fig](https://martinfowler.com/bliki/StranglerFigApplication.html), [Azure guidance](https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig)).
- **Event-driven at the edges, synchronous inside.** Publish domain events outward; keep the transactional core request-response.

## What style does not fix

Style does not fix a wrong domain model. A microservices system built on the wrong boundaries is a distributed monolith with worse latency. It does not fix weak ownership either: if one team owns every service, you paid the distribution cost and kept the coordination cost. And it does not fix data quality; it spreads it.

## Sources

- [Architecture styles](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/), Microsoft Azure Architecture Center. Supports: style catalogue and selection notes.
- [Microservices style](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/microservices), [Event-driven style](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/event-driven), [N-tier style](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/n-tier), [Web-queue-worker style](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/web-queue-worker), Microsoft. Supports: the style catalogue and the trade-offs it states.
- [MonolithFirst](https://martinfowler.com/bliki/MonolithFirst.html) and [MicroservicePremium](https://martinfowler.com/bliki/MicroservicePremium.html), Martin Fowler. Supports: almost all successful microservice stories started as a monolith; building from scratch usually ends in ser....
- [Microservices](https://martinfowler.com/articles/microservices.html), Lewis and Fowler. Supports: module structure with an internal and a public surface; component boundaries inside one deployable; data ow....
- [Strangler Fig Application](https://martinfowler.com/bliki/StranglerFigApplication.html), Martin Fowler; [Strangler fig pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig), Azure Architecture Center. Supports: incremental replacement of a legacy system rather than a rewrite.

## Related

- [02-quality-attributes-and-tradeoffs.md](02-quality-attributes-and-tradeoffs.md)
- [../06-modular-monolith-blueprint/01-why-modular-monolith-first.md](../06-modular-monolith-blueprint/01-why-modular-monolith-first.md)
- [../07-enterprise-architecture/02-integration-styles-and-patterns.md](../07-enterprise-architecture/02-integration-styles-and-patterns.md)

## Related skills

- [`architecture-patterns`](../../skills/software-design/architecture-patterns/SKILL.md)
- [`modular-monolith-blueprint`](../../skills/software-design/modular-monolith-blueprint/SKILL.md)
- [`application-patterns`](../../skills/domain-applications/application-patterns/SKILL.md)
- [`modular-architecture`](../../skills/software-design/modular-architecture/SKILL.md)
