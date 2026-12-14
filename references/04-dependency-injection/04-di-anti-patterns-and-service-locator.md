---
title: DI Anti-Patterns and the Service Locator
folder: 04-dependency-injection
order: 4
sources_verified: 2026-12-14
---

# DI Anti-Patterns and the Service Locator

Every anti-pattern here replaces an explicit dependency with a hidden one, and hidden dependencies are what make a system impossible to reason about under failure.

> **The principle I use here.** A hidden dependency is an unaudited authority. Service location removes the seam that makes review possible. See [Contracts, invariants and state transitions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/03-contracts-invariants-and-state-transitions.md).

## Service Locator

```csharp
public void Handle(OrderCommand cmd)
{
    var repo = ServiceLocator.Resolve<IOrderRepository>();   // where did this come from?
}
```

Mark Seemann's article on the pattern is blunt: the Service Locator is an anti-pattern. The reasons are concrete:

- The class's real dependencies are invisible in its signature, so readers and tests cannot know what it needs.
- Failures move from compile time to runtime, and often to the one code path nobody exercised.
- The container becomes a global, which makes parallel tests and multiple compositions in one process unsafe.
- Lifetime mistakes become invisible, because nothing declares the scope the resolution happened in.

The fix is mechanical: take the dependency as a constructor parameter. If the constructor becomes too long, the class is doing too much, and the answer is a smaller class, not a locator.

## Ambient context

A static `Current` holding the user, tenant or request is the same defect with better manners. It works until the second caller in the same process needs a different value: background jobs, batch imports, tests running in parallel, or two tenants handled in one worker. If a value must be ambient, make it a scoped service with an explicit accessor and a documented failure mode when it is unset, and never let a singleton capture it.

## Other recurring defects

| Anti-pattern | Symptom | Fix |
|---|---|---|
| `new` inside a class | Untestable, tight coupling to a concrete type | Inject the dependency, or inject a factory if construction needs data |
| Container passed as a parameter | `IServiceProvider` appears in business code | Pass the resolved dependency, not the container |
| Over-injection | Ten constructor parameters | Split the class by responsibility |
| Interface per class | Every class has an interface with one implementation and no seam | Register the concrete type; abstract only where it varies |
| Constructor doing work | Network calls or IO during construction | Move to an explicit initialise step or a factory |
| Registration drift | Tests pass with fakes, production wiring differs | One composition root per host, plus a resolve-everything test |
| Capture of scoped state | Cross-request or cross-tenant contamination | Scope validation, per-scope resolution |

## The judgment call on abstractions

Adding an interface costs a file and a mapping. It earns its keep when at least one of these is true: the implementation varies by environment, it crosses a process or vendor boundary, it needs a test double at a boundary you cannot run in tests, or it is the seam that [../03-clean-architecture/01-the-dependency-rule-and-layers.md](../03-clean-architecture/01-the-dependency-rule-and-layers.md) requires. Otherwise it is ceremony, and ceremony in a codebase is not free: it slows reading and hides which abstractions are real.

## Review questions

1. Does any class reach for a service it did not receive?
2. Can every handler be constructed in a test with hand-written fakes?
3. Is there exactly one place per host where implementations are chosen?
4. Does the build fail when a registration is missing?
5. Are tenant and request values scoped, and is that scope validated?

## Sources

- [Service Locator is an Anti-Pattern](https://blog.ploeh.dk/2010/02/03/ServiceLocatorisanAnti-Pattern/), Mark Seemann. Supports: the failure modes listed here.
- [Dependency injection guidelines](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection-guidelines), Microsoft Learn. Supports: recommended patterns and anti-patterns.
- [Composition Root](https://blog.ploeh.dk/2011/07/28/CompositionRoot/), Mark Seemann. Supports: a single location, as close as possible to the application's entry point.
## Related

- [01-inversion-of-control-and-di-basics.md](01-inversion-of-control-and-di-basics.md)
- [03-composition-root-and-wiring.md](03-composition-root-and-wiring.md)
- [../03-clean-architecture/04-enforcing-boundaries-fitness-functions.md](../03-clean-architecture/04-enforcing-boundaries-fitness-functions.md)

## Related skills

- [`dependency-injection`](../../skills/software-design/dependency-injection/SKILL.md)
- [`clean-architecture`](../../skills/software-design/clean-architecture/SKILL.md)
- [`code-quality`](../../skills/software-engineering/code-quality/SKILL.md)
