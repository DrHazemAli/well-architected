---
name: dependency-injection
description: >-
  Designs and reviews dependency injection: constructor injection, a single composition root,
  service lifetimes (singleton, scoped, transient), captive dependencies, dependency cycles,
  duplicate registrations and the service-locator anti-pattern, with a deterministic linter for
  registration manifests and a scanner for container look-ups in application code. Use when the
  user registers services in a DI container (.NET IServiceCollection, Laravel service container,
  Spring, NestJS, InversifyJS), asks AddScoped vs AddSingleton vs AddTransient, sees "Cannot
  consume scoped service from singleton", state leaking between requests, a circular dependency
  error, or GetService/app()/getBean calls spread through the code.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "dependency injection, ioc container, service lifetimes, singleton, scoped, transient, captive dependency, composition root, service locator, constructor injection"
---

# Dependency Injection

Dependency injection keeps construction out of business code: a class states what it needs in its
constructor, and one composition root decides which implementation it gets and how long that
instance lives. Done well, every dependency is visible in a signature, no object outlives the
things it holds, the graph has no cycles, and swapping an implementation means changing one
registration. Done badly, it becomes a global lookup table with lifetime bugs that pass every unit
test and leak one user's state into another user's request.

## When to use

- Registering services in a container, or choosing a lifetime for a new service.
- Reviewing a startup file, service provider or module that wires many services.
- Debugging state that leaks between requests, "Cannot consume scoped service" errors, circular
  dependency errors at startup, or a background job that sees a disposed database context.
- Replacing `GetService` / `app()` / `getBean` look-ups inside application code with injection.

## When not to use

- Deciding which modules may depend on which: use `modular-architecture`.
- Choosing a design pattern (factory, strategy, decorator) for its own sake: use `design-patterns`.
- Per-request middleware order (authentication before authorization): use `request-pipeline-middleware`.
- Loading settings and secrets into services: use `configuration-management`.

## Core principles

1. **Constructor injection by default.** A class lists every dependency as a constructor
   parameter. Hidden look-ups (`GetService`, `app()`, `getBean`) make dependencies invisible to
   readers, tests and the container's own validation.
2. **One composition root.** Only the startup code (`Program.cs`, a Laravel service provider, a
   Spring configuration, a NestJS module) knows concrete types. Application code depends on
   abstractions or on concrete classes, never on the container.
3. **No service outlives what it holds.** A longer-lived service must not hold a shorter-lived one.
   Microsoft's guidance names this a *captive dependency*: a singleton that holds a scoped service
   turns it into a singleton and serves stale per-request state.
4. **Lifetimes follow state.** Singleton for state that is expensive to create or truly global and
   thread-safe; scoped for one unit of work (a request, a job, a message); transient for cheap,
   stateless services. Microsoft's guidance warns against singletons for services that have no state.
5. **The graph is acyclic.** A cycle means two services are really one, or share a third concept
   that should be extracted. Lazy injection that hides a cycle keeps the design problem.
6. **Validate the graph before production.** Turn on the container's own validation (scope
   validation in .NET), and lint the registrations in CI with `di_lint.py`.
7. **Collections are explicit.** When several implementations of one service are intended
   (pricing rules, handlers), register them as a collection and inject the collection; otherwise a
   second registration silently replaces the first for single injection.

## Workflow

1. **List the registrations.** From the composition root, write each service, its lifetime and its
   constructor dependencies in a manifest shaped like
   `assets/examples/registrations-safe.yaml`. List framework-provided services (loggers, clocks,
   scope factories) under `external`, with their lifetimes when you know them.
2. **Run the linter.** `python3 scripts/di_lint.py manifest registrations.yaml`. Fix every FAIL;
   each WARN needs a fix or a written reason (for example "transient is stateless").
3. **Fix captive dependencies.** Make the consumer scoped, or give the singleton a scope factory
   and create a scope per unit of work (see the TypeScript example). Never fix it by making the
   scoped service a singleton unless it really has no per-request state.
4. **Break cycles.** Extract the shared logic into a third service both can use, or replace the
   back-reference with a domain event.
5. **Scan for service locators.** `python3 scripts/di_lint.py locator src/` reports container
   look-ups outside composition roots. Move each one into a constructor parameter.
6. **Turn on runtime validation.** In .NET, scope validation runs by default in the Development
   environment; also build the provider with validation in an integration test so CI catches it.
7. **Rerun both checks** after every registration change.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| The service holds per-request or per-user state (DbContext, current user, unit of work) | Scoped | One instance per unit of work, disposed at its end |
| The service is stateless and cheap | Transient (or scoped) | Nothing to share, nothing to leak |
| The service holds expensive, thread-safe, global state (HTTP connection pool, cache, compiled rules) | Singleton | Built once; must be safe for concurrent use |
| A singleton (background job, cache refresher) needs a scoped service | Inject a scope factory and create a scope per run | Microsoft's guidance allows scoped use inside an explicit scope |
| Two services need each other | Extract a third service, or raise an event | A cycle cannot be constructed without hacks |
| Several implementations should all run | Register a collection (`IEnumerable<T>`, Laravel `tag`/`tagged`) | Single injection returns only one registration |
| Code calls the container to get a service | Constructor parameter | Dependencies become visible and testable |
| The choice of implementation depends on runtime data | A factory or strategy you inject | Keeps the container out of business code |

## Examples

### Composition root and constructor injection (Python)

```python
from dataclasses import dataclass
from typing import Protocol


class Clock(Protocol):
    def now_iso(self) -> str: ...


class FixedClock:
    def __init__(self, value: str) -> None:
        self._value = value

    def now_iso(self) -> str:
        return self._value


class OrderRepository(Protocol):
    def save(self, order_id: str, placed_at: str) -> None: ...


class InMemoryOrderRepository:
    def __init__(self) -> None:
        self.rows: dict[str, str] = {}

    def save(self, order_id: str, placed_at: str) -> None:
        self.rows[order_id] = placed_at


@dataclass(frozen=True)
class PlaceOrder:
    # Dependencies arrive through the constructor; the class never looks them up.
    orders: OrderRepository
    clock: Clock

    def __call__(self, order_id: str) -> str:
        placed_at = self.clock.now_iso()
        self.orders.save(order_id, placed_at)
        return placed_at


def compose() -> PlaceOrder:
    """Composition root: the only place that knows concrete types and lifetimes."""
    clock = FixedClock("2026-01-01T00:00:00Z")   # singleton: built once
    repository = InMemoryOrderRepository()        # per unit of work in a real app
    return PlaceOrder(orders=repository, clock=clock)


if __name__ == "__main__":
    print(compose()("order-42"))   # 2026-01-01T00:00:00Z
```

### A singleton that needs per-run work uses a scope factory (TypeScript)

```typescript
type Scope = { db: { query(sql: string): string }; dispose(): void };
type ScopeFactory = () => Scope;

class CatalogCacheRefresher {
  readonly #createScope: ScopeFactory;

  constructor(createScope: ScopeFactory) {
    this.#createScope = createScope;
  }

  refresh(): string {
    const scope = this.#createScope(); // fresh scope per run, never a field holding a scoped object
    try {
      return scope.db.query("select count(*) from products");
    } finally {
      scope.dispose();
    }
  }
}

let opened = 0;
const factory: ScopeFactory = () => {
  opened += 1;
  const id = opened;
  return { db: { query: (sql) => `scope ${id}: ${sql}` }, dispose: () => {} };
};

const refresher = new CatalogCacheRefresher(factory); // built once, at startup
console.log(refresher.refresh()); // scope 1: select count(*) from products
console.log(refresher.refresh()); // scope 2: select count(*) from products
```

The .NET equivalent injects `IServiceScopeFactory` into the singleton and calls `CreateScope()`
per run; in Laravel, a `scoped` binding is flushed when Octane starts a new request or a queue
worker starts a new job.

### Linting the registrations

```text
$ python3 scripts/di_lint.py manifest assets/examples/registrations-captive.yaml
FAIL: billing-api: 2 fail, 2 warn
7 registrations of 6 services (singleton 4, scoped 2, transient 1), 1 external
[FAIL] captive-dependency: InvoiceCache: singleton holds scoped 'ICurrentUser' (InvoiceCache -> ICurrentUser); ...
[FAIL] captive-dependency: InvoiceService: singleton holds scoped 'BillingDbContext' (InvoiceService -> IInvoiceNumberGenerator -> BillingDbContext); ...
[WARN] captive-transient: InvoiceService: singleton holds transient 'IInvoiceNumberGenerator'; ...
[WARN] duplicate: IEmailSender: registered 2 times (SmtpEmailSender, QueueEmailSender); ...

$ python3 scripts/di_lint.py locator assets/examples/locator-sample
FAIL: 2 service-locator call(s) in 2 file(s) scanned
allowed composition-root files: app/Providers/BillingServiceProvider.php, src/Program.cs
[FAIL] service-locator: app/Http/InvoiceController.php:9: $invoices = app(InvoiceRepository::class);
[FAIL] service-locator: src/OrderController.cs:10: var repository = _services.GetRequiredService<IOrderRepository>();
```

The second captive dependency is indirect: the singleton holds a transient, and the transient holds
the scoped context. The linter follows transient links, so it finds what a one-level review misses.

## Patterns and anti-patterns

```text
✅ Do: public OrderController(IOrderRepository repository) — the dependency is in the signature.
❌ Don't: _services.GetRequiredService<IOrderRepository>() inside an action; the dependency is hidden.

✅ Do: a singleton background job that creates a scope per run and resolves scoped work inside it.
❌ Don't: a singleton with a DbContext field; every request shares one context and its change tracker.

✅ Do: register three pricing rules as a collection and inject the collection.
❌ Don't: register the same interface twice by accident; single injection silently gets the last one.

✅ Do: extract a PriceCalculator that both ProductService and PromotionService use.
❌ Don't: break a cycle with Lazy<T> or a setter; the two services are still one design.

✅ Do: keep container calls in Program.cs / service providers / configuration classes.
❌ Don't: capture the root provider in a static field for use anywhere (Microsoft's guidelines say to avoid static access).
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `di-lint` manifest | `python3 scripts/di_lint.py manifest registrations.yaml [--json]` | No singleton holds a scoped service directly or through transients; no cycles; every dependency is registered; duplicate registrations are intended | That the manifest matches the real registrations (generate it from code or keep it next to the composition root); thread safety of singletons; factory-registered dependencies you did not list |
| `di-lint` locator | `python3 scripts/di_lint.py locator src/ [--allow GLOB] [--json]` | No container look-ups in application files, by regex per language (C#, Java/Kotlin, TS/JS, PHP) | Look-ups through reflection, wrappers or other names; it may flag an unrelated method named `GetService`; Python and Go containers are not scanned |
| Container validation | .NET scope validation (on by default in Development with `CreateApplicationBuilder`) | The real container rejects scoped services injected into singletons | Graphs only built in other environments |

Exit codes: 0 pass, 1 a FAIL finding, 2 invalid input. Run both modes in CI.

## Checklist

- [ ] Every service takes its dependencies through the constructor.
- [ ] Container look-ups appear only in composition roots; `di_lint.py locator` passes.
- [ ] Every lifetime is chosen from the state the service holds, and written down.
- [ ] `di_lint.py manifest` reports no captive dependency, cycle or unregistered dependency.
- [ ] Each duplicate registration is a declared collection.
- [ ] Singletons are thread-safe and hold no per-request data.
- [ ] Container validation runs in development and in an integration test.

## Sharp edges

- **Background services are singletons** — a hosted service, queue worker or timer job usually
  lives for the process. Symptom: "disposed context" or stale data in jobs. Fix: create a scope
  per run.
- **Middleware constructors** — in ASP.NET Core, conventional middleware is constructed once;
  Microsoft's DI page says injecting a scoped service into its constructor throws at run time.
  Inject scoped services into `InvokeAsync` instead.
- **Disposable transients resolved from the root** — Microsoft's guidance warns that the container
  keeps them for disposal, which can become a memory leak. Resolve them inside a scope.
- **Factory registrations hide dependencies** — a lambda that resolves services is invisible to
  constructor-based reviews. Add its dependencies to the manifest's `depends_on`.
- **Async factories** — blocking on a task inside a registration factory can deadlock; keep
  factories fast and synchronous and do async work after resolution.
- **The scope-factory pattern trips the locator scan** — resolving from a freshly created scope
  is a container call, so `di_lint.py locator` reports it. Keep it in one small class per job
  and add that file with `--allow`, so every other look-up still fails the build.
- **Laravel `singleton` under Octane** — a singleton lives across requests in a long-running
  worker; per-request state belongs in a `scoped` binding.

## Related skills

- `modular-architecture` — which modules may depend on which; DI wires within those rules.
- `design-patterns` — factories, strategies and decorators that DI composes (original skill).
- `request-pipeline-middleware` — middleware construction and per-request services.
- `configuration-management` — options and settings injected into services.
- `test-architecture` — replacing dependencies with fakes in tests.

## Reference files

| File | Read it when |
|---|---|
| [references/lifetimes.md](references/lifetimes.md) | You map lifetimes across frameworks or need the full consumer/dependency matrix |
| [assets/examples/registrations-safe.yaml](assets/examples/registrations-safe.yaml) | You write a manifest for the linter |

## Sources

- [Microsoft, Dependency injection guidelines (.NET)](https://learn.microsoft.com/dotnet/core/extensions/dependency-injection-guidelines) — captive dependency definition, `validateScopes` error, avoiding the service locator and static access, fast synchronous factories, disposal, singleton drawbacks including scope leakage.
- [Microsoft, Service lifetimes (.NET)](https://learn.microsoft.com/en-ca/dotnet/Core/extensions/dependency-injection/service-lifetimes) — transient, scoped and singleton definitions; do not resolve a scoped service from a singleton; an explicit scope via `IServiceScopeFactory` is acceptable.
- [Microsoft, Dependency injection overview, scope validation (.NET)](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection/overview#scope-validation) — validation in the Development environment checks that scoped services are not resolved from the root provider or injected into singletons.
- [Microsoft, Dependency injection in ASP.NET Core](https://learn.microsoft.com/aspnet/core/fundamentals/dependency-injection) — a second registration overrides the first for single injection and adds to `IEnumerable<T>`; scoped services in middleware constructors.
- [Laravel, Service Container (12.x)](https://laravel.com/docs/12.x/container) — `bind`, `singleton`, `scoped` (flushed per Octane request or queue job), tagging for collections, automatic resolution of concrete classes.
