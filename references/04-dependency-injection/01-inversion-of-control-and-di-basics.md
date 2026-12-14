---
title: Inversion of Control and Dependency Injection Basics
folder: 04-dependency-injection
order: 1
sources_verified: 2026-12-14
---

# Inversion of Control and Dependency Injection Basics

Stop asking objects to build their own collaborators; pass them in, and let one place outside the application decide which implementation each interface gets.

> **The principle I use here.** Wiring is where authority is granted. The composition root is a security boundary as much as a code boundary. See [Boundary-first system design](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/01-boundary-first-system-design.md).

## Three related terms

- **Inversion of Control** is the general principle that the framework or caller decides when your code runs. Fowler describes it as a broad pattern in which custom code is called by generic code rather than the reverse; a UI event loop is IoC, and so is a DI container.
- **Dependency Inversion** is the design principle that policy should not depend on mechanism, which is what produces the interfaces in the first place ([../02-clean-code/02-solid-and-design-principles.md](../02-clean-code/02-solid-and-design-principles.md)).
- **Dependency Injection** is one way to satisfy inversion: an object declares its needs in its constructor and receives implementations rather than constructing them.

Confusing the three is common. The principle decides that you need a seam; the pattern decides how the seam is filled; the container is a tool that fills seams in bulk.

## Why constructor injection is the default

| Style | Testability | Risk |
|---|---|---|
| Constructor injection | High: dependencies are explicit and required | Long parameter lists reveal a cohesion problem |
| Property or setter injection | Medium | Optional dependencies become runtime nulls |
| Method injection | High, scoped to one call | Caller must supply context on every call |
| Service locator or container call inside the class | Low | Hidden dependencies, untestable, order-dependent |

Constructor injection makes the dependency graph readable from the type's signature. If a class needs nine dependencies, the signature is telling you the class does too much, which is useful information you would lose with a locator.

## Manual composition is a real option

```csharp
var clock = new SystemClock();
var orders = new PostgresOrderRepository(connectionString);
var payments = new StripeGateway(apiKey, clock);
var handler = new PlaceOrderHandler(orders, payments, clock);

app.MapPost("/orders", (PlaceOrderCommand cmd) => handler.Handle(cmd));
```

This is dependency injection. It is explicit, has no reflection, fails at compile time, and is easy to read for small applications. Containers earn their place when the graph is deep, lifetimes matter, and the same interfaces need different implementations per environment or per tenant.

## What a container actually does

Microsoft's documentation for the built-in .NET container describes the three responsibilities: register a mapping from a service type to an implementation, resolve instances, and manage disposal of `IDisposable` instances it created. That is the whole feature set you should rely on. Registration order does not matter; lifetime does, which is the subject of the next file.

## Guidelines that prevent most DI pain

1. Register an interface where it varies or where a test seam is needed; register concrete types where it does not.
2. Keep the container out of your domain and application code. Only the composition root may reference it.
3. Prefer explicit factories over resolving services by string or by runtime type.
4. Never resolve from the container inside a class to "avoid a long constructor". That is the Service Locator pattern with extra steps.
5. Validate the container at startup, not on first request.

## Sources

- [Inversion of Control](https://martinfowler.com/bliki/InversionOfControl.html), Martin Fowler. Supports: the general principle and its relationship to DI.
- [Dependency injection in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection), Microsoft Learn. Supports: container responsibilities, registration and resolution, disposal.
- [Dependency injection guidelines](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection-guidelines), Microsoft Learn. Supports: design guidelines and anti-patterns.
- [Composition Root](https://blog.ploeh.dk/2011/07/28/CompositionRoot/), Mark Seemann. Supports: a single location, as close as possible to the application's entry point.
## Related

- [02-lifetimes-scopes-and-captive-dependencies.md](02-lifetimes-scopes-and-captive-dependencies.md)
- [03-composition-root-and-wiring.md](03-composition-root-and-wiring.md)
- [../03-clean-architecture/02-hexagonal-ports-and-adapters.md](../03-clean-architecture/02-hexagonal-ports-and-adapters.md)

## Related skills

- [`dependency-injection`](../../skills/software-design/dependency-injection/SKILL.md)
- [`clean-architecture`](../../skills/software-design/clean-architecture/SKILL.md)
- [`configuration-management`](../../skills/software-engineering/configuration-management/SKILL.md)
