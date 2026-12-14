---
title: The Dependency Rule and the Layers
folder: 03-clean-architecture
order: 1
sources_verified: 2026-12-14
---

# The Dependency Rule and the Layers

Layers are a diagram; the dependency rule is the architecture. Source code dependencies may only point inward, and anything that must cross back outward crosses as an interface owned by the inner layer.

> **The principle I use here.** Dependencies point at policy, never at mechanism. If the database can reach into the domain, the boundary is decorative. See [Boundary-first system design](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/01-boundary-first-system-design.md).

## The rings

Robert Martin's 2012 post and the later book describe concentric layers:

| Ring | Contains | Knows about |
|---|---|---|
| Entities | Enterprise-wide business rules and invariants | Nothing outside itself |
| Use cases | Application-specific orchestration for one actor goal | Entities |
| Interface adapters | Controllers, presenters, gateways, mappers | Use cases |
| Frameworks and drivers | Web framework, database driver, message broker client, UI | Everything, and is depended on by nothing |

The dependency rule: nothing in an inner circle may name anything in an outer circle, including a type from a library. Names in an outer circle may not appear in an inner one.

## What actually crosses a boundary

Two things cross, and only in one direction at a time:

1. **Calls inward.** A controller calls a use case. The controller knows the use case's input type; the use case knows nothing about the controller.
2. **Interfaces outward.** When the use case needs to save, publish or call out, it declares an interface it owns (`OrderRepository`, `PaymentGateway`, `Clock`) and the outer layer implements it. This is the Dependency Inversion Principle applied at architectural scale, and it is why [../04-dependency-injection/](../04-dependency-injection/00-index.md) is the mechanical counterpart of this folder.

Data crossing the boundary should be simple structures: request and response models, or domain objects that carry no framework annotations. An ORM entity with lazy-loading proxies travelling through a use case is the classic leak, because it drags the persistence framework into policy and makes the inner ring untestable without a database.

## Practical package shapes

Two shapes work in practice. Pick one and enforce it:

```
# By layer
domain/            entities, value objects, domain services
application/       use cases, ports (interfaces)
adapters/          http/, persistence/, messaging/
composition/       startup wiring

# By feature, with layers inside
orders/
  domain/
  application/
  adapters/
customers/
  domain/
  application/
  adapters/
```

The first is easy to explain and easy to police. The second scales better across teams because a feature change stays inside one directory, which is the same reasoning behind the modular monolith in [../06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md](../06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md). For most product systems, feature-first with layer subfolders gives both benefits.

## Tests as the proof

The dependency rule has an observable consequence: the domain and application layers must be testable with no database, no HTTP server and no container. If a unit test for a use case needs a fixture that boots the framework, the rule is already broken. That test is the cheapest architecture check you own, and it runs in milliseconds.

## Common objections, answered

**"We only have one database, why the interface?"** Because the seam is also a test seam and a migration seam. The interface costs one file; the coupling costs a rewrite when the persistence approach changes, which for most systems happens at least once.

**"This is a lot of mapping."** It is. Mapping is the price of keeping policy independent of storage, and it is the place where most bugs in this style appear. Keep mappers explicit and tested rather than clever and reflective.

**"Our framework already does this."** Frameworks give you layers, not a dependency rule. The rule is about which way the arrows point, and no framework enforces that for you. See [04-enforcing-boundaries-fitness-functions.md](04-enforcing-boundaries-fitness-functions.md).

## Sources

- [The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html), Robert C. Martin. Supports: the rings and the dependency rule.
- *Clean Architecture: A Craftsman's Guide to Software Structure and Design*, Robert C. Martin, Prentice Hall, 2017. Book, cited by title.
- [Architectural principles](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/architectural-principles), Microsoft Learn. Supports: separation of concerns and dependency direction in .NET.

## Related

- [02-hexagonal-ports-and-adapters.md](02-hexagonal-ports-and-adapters.md)
- [04-enforcing-boundaries-fitness-functions.md](04-enforcing-boundaries-fitness-functions.md)
- [../02-clean-code/02-solid-and-design-principles.md](../02-clean-code/02-solid-and-design-principles.md)

## Related skills

- [`clean-architecture`](../../skills/software-design/clean-architecture/SKILL.md)
- [`architecture-patterns`](../../skills/software-design/architecture-patterns/SKILL.md)
- [`modular-architecture`](../../skills/software-design/modular-architecture/SKILL.md)
