---
title: Lifetimes, Scopes and Captive Dependencies
folder: 04-dependency-injection
order: 2
sources_verified: 2026-12-14
---

# Lifetimes, Scopes and Captive Dependencies

A lifetime mismatch is easy to miss and hard to diagnose: a long-lived object captures a short-lived one, and the captured instance is then shared across requests, threads or tenants.

> **The principle I use here.** A captive dependency is shared state with a longer life than its authority. Check the lifetime against the request and the tenant. See [Safe state and failure containment](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/01-safe-state-and-failure-containment.md).

## The three lifetimes

In .NET's container, whose documented rules are:

| Lifetime | Instance created | Typical use |
|---|---|---|
| Singleton | Once per container | Configuration, caches, stateless gateways, connection pools |
| Scoped | Once per scope (usually one request) | Unit of work, DbContext, tenant context, request-scoped caches |
| Transient | Every resolution | Cheap stateless services, per-call decorators |

Rules that follow directly from the definitions:

- A singleton may depend only on singletons. Capturing a scoped service in a singleton keeps that instance alive for the process.
- A scoped service may depend on scoped and singleton services.
- A transient service's effective lifetime is the lifetime of whoever holds it. A transient injected into a singleton becomes a singleton.

## The captive dependency

```csharp
// Registered as singleton, depends on a scoped DbContext
public sealed class ReportCache
{
    public ReportCache(AppDbContext db) { _db = db; }   // captured for the process lifetime
}
```

The failure is nasty because it usually works in development: one user, one request at a time. Under concurrency the captured instance is used from several threads, state accumulates, and the symptom appears as a threading error or as another tenant's data in a response. Microsoft's DI guidelines call out the lifetime rules this breaks, and the container can be configured to validate scopes so the mistake becomes a startup error rather than a production incident.

## Background work and scopes

A hosted service is a singleton, so it cannot inject scoped services directly. The documented pattern is to inject `IServiceScopeFactory` and create a scope per unit of work:

```csharp
using var scope = _scopeFactory.CreateScope();
var handler = scope.ServiceProvider.GetRequiredService<IPlaceOrder>();
await handler.Handle(command, ct);
```

The same applies to message consumers, scheduled jobs and anything else whose lifetime is not a request. In multi-tenant systems this scope is also where tenant context is established, which is why a leaked scope can become a tenant isolation defect: see [../11-saas-architecture/02-identity-routing-and-tenant-context.md](../11-saas-architecture/02-identity-routing-and-tenant-context.md).

## Thread safety is a separate question

Correct lifetime does not make an object thread safe. A singleton used by concurrent requests must be either stateless or internally synchronised. Caches, counters and lazy initialisation are the usual offenders; the fix is a documented thread-safe structure or a per-request copy, not a lock around everything.

## Disposal

The container disposes what it creates when the owning scope ends. Consequences:

- Do not dispose a service the container owns; double disposal is a real bug in some clients.
- Do not capture a disposable from a shorter scope, per the captive dependency rule.
- Transient disposables resolved from the root provider live until the container is disposed, which is a memory leak with a tidy name.

## Checklist for a lifetime review

1. List every singleton and every dependency it holds, transitively.
2. Confirm no scoped or disposable-per-request service appears in that list.
3. Confirm each background worker creates its own scope.
4. Confirm scope validation is enabled outside production at minimum, and consider it in production for startup checks.
5. Confirm the tenant or request context is scoped, never singleton.

## Sources

- [Dependency injection guidelines](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection-guidelines), Microsoft Learn. Supports: lifetime rules, captive dependencies, scope validation, disposal guidance.
- [Dependency injection in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection), Microsoft Learn. Supports: service lifetimes and scope creation.
- [Worker services in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/workers), Microsoft Learn. Supports: scoped work inside hosted services.

## Related

- [03-composition-root-and-wiring.md](03-composition-root-and-wiring.md)
- [04-di-anti-patterns-and-service-locator.md](04-di-anti-patterns-and-service-locator.md)
- [../11-saas-architecture/02-identity-routing-and-tenant-context.md](../11-saas-architecture/02-identity-routing-and-tenant-context.md)

## Related skills

- [`dependency-injection`](../../skills/software-design/dependency-injection/SKILL.md)
- [`concurrency`](../../skills/software-engineering/concurrency/SKILL.md)
- [`multi-tenancy-architecture`](../../skills/software-design/multi-tenancy-architecture/SKILL.md)
- [`configuration-management`](../../skills/software-engineering/configuration-management/SKILL.md)
