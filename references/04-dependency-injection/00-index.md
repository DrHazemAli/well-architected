---
title: Dependency Injection and Composition
folder: 04-dependency-injection
order: 4
audience: [engineer, architect]
sources_verified: 2026-12-14
---

# 04 - Dependency Injection and Composition

Dependency injection is the mechanism that makes the dependency rule real: objects receive what they need instead of constructing it, and one place at the edge of the application decides what they receive.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-inversion-of-control-and-di-basics.md](01-inversion-of-control-and-di-basics.md) | What problem does DI solve, and what are the injection styles? |
| [02-lifetimes-scopes-and-captive-dependencies.md](02-lifetimes-scopes-and-captive-dependencies.md) | Why do singletons holding scoped services break in production and pass in tests? |
| [03-composition-root-and-wiring.md](03-composition-root-and-wiring.md) | Where does wiring live, and how is it tested? |
| [04-di-anti-patterns-and-service-locator.md](04-di-anti-patterns-and-service-locator.md) | Which DI habits quietly recreate the coupling DI was meant to remove? |

Diagram: [assets/composition-root.svg](assets/composition-root.svg) shows adapters attached to ports at a single composition root.

## Why it is not a framework topic

Teams often learn DI as "the container syntax". The pattern predates containers and survives without them: a hand-written `Main` that news up adapters and passes them in is dependency injection. The container is an optional convenience for large graphs, and it introduces its own failure modes, which is what files 02 and 04 are about.

## Related folders

- The boundary DI serves: [../03-clean-architecture/01-the-dependency-rule-and-layers.md](../03-clean-architecture/01-the-dependency-rule-and-layers.md)
- Module-level wiring: [../06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md](../06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md)
- Tenant-scoped dependencies: [../11-saas-architecture/02-identity-routing-and-tenant-context.md](../11-saas-architecture/02-identity-routing-and-tenant-context.md)

## Related skills

- [`dependency-injection`](../../skills/software-design/dependency-injection/SKILL.md)
- [`concurrency`](../../skills/software-engineering/concurrency/SKILL.md)
- [`clean-architecture`](../../skills/software-design/clean-architecture/SKILL.md)
