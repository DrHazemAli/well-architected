---
title: Clean Architecture and Boundaries
folder: 03-clean-architecture
order: 3
audience: [engineer, architect]
sources_verified: 2026-12-14
---

# 03 - Clean Architecture and Boundaries

The point of clean architecture is one rule: source code dependencies point inward, toward policy, so the parts that change for business reasons never depend on the parts that change for technical reasons.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-the-dependency-rule-and-layers.md](01-the-dependency-rule-and-layers.md) | What are the layers, and what exactly crosses a boundary? |
| [02-hexagonal-ports-and-adapters.md](02-hexagonal-ports-and-adapters.md) | How do ports and adapters make the same idea testable? |
| [03-use-cases-and-application-boundaries.md](03-use-cases-and-application-boundaries.md) | Where does a transaction start, and what belongs in a use case? |
| [04-enforcing-boundaries-fitness-functions.md](04-enforcing-boundaries-fitness-functions.md) | How do you stop the boundary from eroding in month six? |

Diagram: [assets/dependency-rule.svg](assets/dependency-rule.svg) shows the rings, the crossing rule and where adapters attach.

## The short version

Policy (entities, use cases) knows nothing about delivery mechanisms. Frameworks, databases, queues and HTTP live at the outside and are reached through interfaces that policy owns. The test of the design is mechanical: can you compile the domain with no reference to the framework?

## Where teams get it wrong

Treating the pattern as four folders with the same names, then letting the ORM entity travel through all of them. The folders are not the architecture; the direction of dependencies is. [04-enforcing-boundaries-fitness-functions.md](04-enforcing-boundaries-fitness-functions.md) exists because good intentions do not survive deadlines.

## Related folders

- Wiring the adapters at startup: [../04-dependency-injection/03-composition-root-and-wiring.md](../04-dependency-injection/03-composition-root-and-wiring.md)
- The domain model inside the inner ring: [../05-domain-driven-design/](../05-domain-driven-design/00-index.md)
- The same boundary idea at module scale: [../06-modular-monolith-blueprint/](../06-modular-monolith-blueprint/00-index.md)

## Related skills

- [`clean-architecture`](../../skills/software-design/clean-architecture/SKILL.md)
- [`dependency-injection`](../../skills/software-design/dependency-injection/SKILL.md)
- [`modular-architecture`](../../skills/software-design/modular-architecture/SKILL.md)
