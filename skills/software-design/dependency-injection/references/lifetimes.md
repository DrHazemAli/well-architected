# Service lifetimes: matrix and framework mapping

## Which consumer may hold which dependency

Rows are the consumer's lifetime, columns the dependency's lifetime. This is the rule set that
`scripts/di_lint.py manifest` applies.

| Consumer \ Dependency | singleton | scoped | transient |
|---|---|---|---|
| **singleton** | ok | **FAIL** captive dependency | WARN: the transient lives as long as the singleton |
| **scoped** | ok | ok | ok |
| **transient** | ok | ok (inside a scope) | ok |

Two rules the matrix does not show, both applied by the linter:

- **Indirect capture.** A singleton that holds a transient that holds a scoped service captures the
  scoped service too. The linter follows transient links from every singleton.
- **External services.** List framework services under `external` with their lifetime (mapping
  form) when you know it, so they are checked like your own. A plain list marks them as
  registered with an unknown lifetime, and no lifetime rule is applied to them.

A singleton that needs scoped work should take a scope factory and create one scope per unit of
work (a timer tick, a message, a batch), dispose it at the end, and never store scoped objects in
fields.

## Choosing a lifetime

| The service… | Lifetime |
|---|---|
| holds per-request or per-user data (current user, tenant, unit of work, ORM context) | scoped |
| is stateless, cheap to build | transient or scoped |
| holds expensive, thread-safe, shared state (connection pool, compiled templates, in-process cache) | singleton |
| holds mutable state that is not thread-safe | scoped or transient, never singleton |
| must see configuration changes without a restart | not a singleton holding a copy of the values |

## The same idea in several containers

| Concept | .NET (`Microsoft.Extensions.DependencyInjection`) | Laravel service container | Spring | NestJS |
|---|---|---|---|---|
| One instance per process | `AddSingleton` | `singleton` | `singleton` scope (the default) | default scope |
| One instance per unit of work | `AddScoped` (per request in web apps) | `scoped` (per request / job lifecycle) | `request` scope (web) | `Scope.REQUEST` |
| New instance per resolution | `AddTransient` | `bind` | `prototype` scope | `Scope.TRANSIENT` |
| Several implementations of one service | register each, inject `IEnumerable<T>` | `tag` then `tagged` | inject `List<T>` | multiple providers under distinct tokens |
| Explicit scope inside a singleton | `IServiceScopeFactory.CreateScope()` | not needed: `scoped` bindings reset per request or job | `ObjectProvider<T>` / scoped proxy | `ModuleRef.resolve()` with a context id |

Names differ, the rule does not: never let a longer-lived object keep a shorter-lived one in a field.

## Reading a captive-dependency finding

```text
[FAIL] captive-dependency: InvoiceService: singleton holds scoped 'BillingDbContext'
       (InvoiceService -> IInvoiceNumberGenerator -> BillingDbContext)
```

The arrow chain is the path of constructor dependencies. Fix the first link that crosses from a
longer lifetime to a shorter one that holds state: here either make `InvoiceService` scoped, or
let it create a scope per invoice and resolve `IInvoiceNumberGenerator` inside that scope.
