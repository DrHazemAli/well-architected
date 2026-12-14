---
title: The Composition Root and Wiring
folder: 04-dependency-injection
order: 3
sources_verified: 2026-12-14
---

# The Composition Root and Wiring

All object construction happens in one place per entry point, so the rest of the application can be written as if the container did not exist.

> **The principle I use here.** One place decides what the system is made of. If construction is scattered, so is authority. See [Boundary-first system design](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/01-boundary-first-system-design.md).

## The rule

Mark Seemann's Composition Root pattern states that a composition root is a single location in an application where the object graph is composed, placed as close to the application's entry point as possible. Everything below it uses constructor injection and never asks for a container.

Consequences that make this worth enforcing:

- The dependency graph is readable in one file per host.
- Tests build their own graph with fakes and never load the production container.
- Lifetime decisions are made where the host's lifetime is known (a web request, a queue message, a scheduled run).

If your application has several entry points (HTTP API, worker, scheduled job, CLI), each gets its own composition root that shares registration modules. That is not duplication; it is the honest statement that a worker's lifetimes are not a request's.

## Registration modules

Group registrations by feature or module rather than by type, so a module can be added or removed in one line:

```csharp
public static class BillingModule
{
    public static IServiceCollection AddBilling(this IServiceCollection services) =>
        services
            .AddScoped<IPlaceOrder, PlaceOrderHandler>()
            .AddScoped<IInvoiceRepository, InvoiceRepository>()
            .AddSingleton<IPricingPolicy, PricingPolicy>()
            .AddScoped<IPaymentGateway, StripeGateway>();
}
```

The module boundary then has a testable surface, which is exactly what [../06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md](../06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md) needs.

## Runtime values are not dependencies

Values that are only known at call time (the current user, the tenant, the correlation id, the command itself) should not be injected as services that hide state. Pass them as method arguments, or inject a scoped accessor that is explicitly designed for request context. The distinction matters: a dependency is a collaborator; a parameter is data.

Configuration follows the same logic. Bind configuration sections to typed options objects at startup ([options pattern](https://learn.microsoft.com/en-us/dotnet/core/extensions/options)), validate them once, and inject the validated object. A service that reads environment variables deep in the call stack has a hidden dependency and a runtime failure waiting.

## Factories where construction needs arguments

When an implementation needs a value at construction time that the container cannot know, register a factory:

```csharp
services.AddScoped<ITenantConnection>(sp =>
{
    var ctx = sp.GetRequiredService<TenantContext>();
    return new TenantConnection(ctx.TenantId, sp.GetRequiredService<IConnectionFactory>());
});
```

Keep the factory body to construction only. Business logic in a factory is logic that cannot be tested.

## Decorators for cross-cutting behaviour

Logging, metrics, validation, retries and authorization checks are better composed around a handler than pasted into it. Register a decorator that wraps the real implementation and keep the handler clean:

```csharp
services.AddScoped<IPlaceOrder, PlaceOrderHandler>();
services.Decorate<IPlaceOrder, PlaceOrderMetrics>();   // Scrutor
```

This is the DI-level expression of the boundary discipline in [../03-clean-architecture/03-use-cases-and-application-boundaries.md](../03-clean-architecture/03-use-cases-and-application-boundaries.md).

## Proving the composition works

Two cheap tests catch most wiring defects before deployment:

1. **Resolve everything.** Build the production container and resolve every registered service. Missing registrations and captive dependencies surface here instead of on the first request to a rarely used endpoint.
2. **Build the graph in tests with fakes.** A test that constructs the handler directly with in-memory adapters proves the handler does not need the container.

Configure the host to validate its scopes at startup, so these checks run before traffic rather than under load.

## Sources

- [Composition Root](https://blog.ploeh.dk/2011/07/28/CompositionRoot/), Mark Seemann. Supports: single composition location per application.
- [Dependency injection guidelines](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection-guidelines), Microsoft Learn. Supports: registration guidance, validation, factories.
- [Options pattern in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/options), Microsoft Learn. Supports: typed configuration and validation.
- [Dependency injection in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection), Microsoft Learn. Supports: container registration and resolution.
## Related

- [02-lifetimes-scopes-and-captive-dependencies.md](02-lifetimes-scopes-and-captive-dependencies.md)
- [04-di-anti-patterns-and-service-locator.md](04-di-anti-patterns-and-service-locator.md)
- [../06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md](../06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md)

## Related skills

- [`dependency-injection`](../../skills/software-design/dependency-injection/SKILL.md)
- [`configuration-management`](../../skills/software-engineering/configuration-management/SKILL.md)
- [`request-pipeline-middleware`](../../skills/software-design/request-pipeline-middleware/SKILL.md)
