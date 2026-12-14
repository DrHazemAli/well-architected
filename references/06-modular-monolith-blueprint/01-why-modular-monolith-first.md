---
title: Why Modular Monolith First
folder: 06-modular-monolith-blueprint
order: 1
sources_verified: 2026-12-14
---

# Why Modular Monolith First

Boundaries are hard to get right on the first attempt, and a monolith lets you change them at the cost of a rename instead of a migration, so discover the boundaries before paying for distribution.

> **The principle I use here.** Start with boundaries you can enforce inside one deployable. Distribution is an operating cost, not a design trophy. See [Boundary-first system design](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/01-boundary-first-system-design.md).

## The documented argument

Martin Fowler's [MonolithFirst](https://martinfowler.com/bliki/MonolithFirst.html) makes the sequencing argument: almost all successful microservice systems he had observed started as a monolith that grew too large, and almost all attempts to build a microservice system from scratch ran into serious trouble. The companion piece, [MicroservicePremium](https://martinfowler.com/bliki/MicroservicePremium.html), states the guideline in his own words: don't even consider microservices unless you have a system that is too complex to manage as a monolith, and the majority of systems should be built as a single monolithic application with good modularity.

Shopify's engineering write-up on their modular monolith describes the same position from production experience: they kept all the code in one codebase, defined boundaries between components and worked to have them respected, and built an in-house tool called Wedge that tracks each component's progress toward isolation and flags accesses that go around a component's public API. Microservices were considered and rejected as bringing their own challenges.

## What the monolith actually buys

| Benefit | Why it matters early |
|---|---|
| One deploy, one version | No cross-service version skew, no distributed debugging for a feature that spans teams |
| Real transactions | Consistency is a database concern, not a saga you have to design and test |
| Cheap refactoring of boundaries | Moving a concept between modules is a code change, not a data migration between services |
| One observability stack | One trace, one log pipeline, one metric namespace |
| Lower operational surface | One on-call rotation, one capacity plan, one upgrade path |

## What it costs, honestly

- **Coupling risk.** Without enforcement, a monolith becomes a ball of mud and the boundary exists only in the diagram. That is a tooling problem, addressed in [03-enforcing-module-boundaries.md](03-enforcing-module-boundaries.md).
- **Shared failure domain.** A memory leak in one module takes everything down. Mitigations: bulkheads at the thread and connection level, resource limits, and the resilience patterns in [../13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md](../13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md).
- **Shared deploy cadence.** All modules ship together. This is fine when one team owns the system, painful when twelve teams contend for a release window.
- **One runtime and one language.** Polyglot needs are a real reason to split, but they are rarer than teams assume.

## The signals that the monolith has stopped fitting

Split when at least one of these is measured, not felt:

1. **Scaling mismatch.** One module needs ten times the compute of the rest and cannot be scaled separately without waste.
2. **Deploy contention.** Teams routinely wait on each other; release trains form; a change to one module blocks another team's release.
3. **Isolation requirement.** A regulator, a large tenant, or a security review requires a separate runtime or data store.
4. **Failure containment.** One module's failure profile threatens a contractual SLO for another.
5. **Technology constraint.** A module needs a runtime, GPU, or data store the host cannot provide.

Each signal maps to a specific extraction, and none of them requires extracting everything. Partial extraction is the normal outcome; see [04-extraction-path-to-services.md](04-extraction-path-to-services.md).

## The honest framing to give stakeholders

"Monolith" is not a maturity stage and "microservices" is not an upgrade. They are different points on a trade between deployment independence and operational cost. The modular monolith is the configuration that keeps the boundary work while deferring the operational bill, and it is reversible in both directions if the boundary discipline holds.

## Sources

- [MonolithFirst](https://martinfowler.com/bliki/MonolithFirst.html), Martin Fowler. Supports: the sequencing argument.
- [Microservice Premium](https://martinfowler.com/bliki/MicroservicePremium.html), Martin Fowler. Supports: the conditions under which services pay off.
- [Deconstructing the Monolith](https://shopify.engineering/deconstructing-monolith-designing-software-maximizes-developer-productivity), Shopify Engineering. Supports: production experience with a modular monolith.
- [Modular monolith primer](https://www.kamilgrzybek.com/blog/posts/modular-monolith-primer), Kamil Grzybek. Supports: module structure and enforcement approach.
- [Architecture styles](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/), Microsoft. Supports: style comparison.

## Related

- [02-module-anatomy-and-blueprint.md](02-module-anatomy-and-blueprint.md)
- [../01-well-architected-foundations/03-architecture-styles-and-selection.md](../01-well-architected-foundations/03-architecture-styles-and-selection.md)

## Related skills

- [`modular-monolith-blueprint`](../../skills/software-design/modular-monolith-blueprint/SKILL.md)
- [`architecture-patterns`](../../skills/software-design/architecture-patterns/SKILL.md)
- [`application-patterns`](../../skills/domain-applications/application-patterns/SKILL.md)
- [`system-design`](../../skills/software-design/system-design/SKILL.md)
