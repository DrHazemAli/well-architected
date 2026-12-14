---
title: Enforcing Module Boundaries
folder: 06-modular-monolith-blueprint
order: 3
sources_verified: 2026-12-14
---

# Enforcing Module Boundaries

A module boundary that is not enforced by the build is a comment; enforce it in the compiler, the database grants and the CI rules, in that order.

> **The principle I use here.** A boundary that is not checked will erode. Enforce it on every commit, not in a review document. See [System-level verification](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/04-system-level-verification.md).

## Five layers of enforcement

| Layer | Mechanism | What it stops |
|---|---|---|
| Language visibility | `internal` types, module-private namespaces | Direct use of internals |
| Build references | Separate projects per module, no project references except to `Api` | Any compile-time coupling |
| Architecture tests | [ArchUnit](https://www.archunit.org/) (Java), [NetArchTest](https://github.com/BenMorris/NetArchTest) (.NET), [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) (JS/TS) | Accidental imports and cycles |
| Database permissions | Schema per module, grants only to the owning module's role | Cross-module reads and writes |
| Review and CI | Boundary violations fail the pull request; allowlist with expiry | Slow erosion |

Most teams implement the first two and skip the fourth, which is the one that catches the most damaging violation: a report query that joins two modules' tables and becomes a dependency nobody can remove.

## Rules to encode

1. `Billing.Domain` must not reference `Fulfilment.*` at all.
2. `Billing.Api` must not reference any other module's `Domain` or `Infrastructure`.
3. No type outside a module may reference its `Persistence` namespace.
4. No cycles between modules.
5. Controllers and endpoints live in the host or in `Api`, never in `Domain`.
6. Every cross-module call goes through an interface declared in the callee's `Api`.

Each rule becomes a test with a readable failure message, so the fix is obvious to whoever breaks it.

## Handling the legitimate exception

There will be a reporting requirement, a data migration, or a legacy path that needs to cross. Handle it as a reviewed exception rather than a silent one:

- A dedicated `Reporting` module that reads through published contracts or a replicated read model, not through other modules' tables.
- A documented allowlist entry with an owner, a reason and an expiry, per [../03-clean-architecture/04-enforcing-boundaries-fitness-functions.md](../03-clean-architecture/04-enforcing-boundaries-fitness-functions.md).
- A migration plan if the exception is structural: the expand-and-contract route in [04-extraction-path-to-services.md](04-extraction-path-to-services.md).

## Measuring the boundary

Cheap metrics that show whether the boundary is holding:

- Number of cross-module references per module, trend over time.
- Number of tables joined across schemas in the codebase (should be zero).
- Change coupling: how often two modules change in the same pull request. High coupling means the boundary is in the wrong place.
- Build time for a single module's tests, which should stay fast if the boundary is real.

## The social half

Enforcement without ownership produces workarounds. Give each module an owner who reviews changes to its `Api`, and make the contract change process explicit: a version bump, a deprecation note, and a consumer list. The technical rules then have someone to appeal to, which is what keeps people inside them.

## Sources

- [ArchUnit](https://www.archunit.org/), [NetArchTest](https://github.com/BenMorris/NetArchTest), [dependency-cruiser](https://github.com/sverweij/dependency-cruiser). Support: architecture rules as tests.
- [Modular monolith primer](https://www.kamilgrzybek.com/blog/posts/modular-monolith-primer), Kamil Grzybek. Supports: module isolation approach.
- [Database per service](https://microservices.io/patterns/data/database-per-service.html), microservices.io. Supports: data ownership as an enforceable boundary.
- *Building Evolutionary Architectures*, Neal Ford, Rebecca Parsons and Patrick Kua, O'Reilly, 2nd edition 2022. Book: fitness functions. Cited by title; no publisher link because the vendor page blocks automated verification.

## Related

- [02-module-anatomy-and-blueprint.md](02-module-anatomy-and-blueprint.md)
- [04-extraction-path-to-services.md](04-extraction-path-to-services.md)
- [../03-clean-architecture/04-enforcing-boundaries-fitness-functions.md](../03-clean-architecture/04-enforcing-boundaries-fitness-functions.md)

## Related skills

- [`modular-architecture`](../../skills/software-design/modular-architecture/SKILL.md)
- [`modular-monolith-blueprint`](../../skills/software-design/modular-monolith-blueprint/SKILL.md)
- [`clean-architecture`](../../skills/software-design/clean-architecture/SKILL.md)
- [`code-health-metrics`](../../skills/software-engineering/code-health-metrics/SKILL.md)
