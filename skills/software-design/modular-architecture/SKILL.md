---
name: modular-architecture
description: >-
  Designs and enforces module boundaries inside one codebase (a modular monolith or a large
  service): modules with a small public surface, an allowlist of dependencies per module, no
  module cycles, and dependencies that point toward stable code, with a deterministic checker that
  builds the import graph from Python, TypeScript/JavaScript, Go, Java/Kotlin, C# and PHP source
  and prints Robert C. Martin's afferent/efferent coupling and instability per module. Use when the
  user asks to split a monolith into modules, enforce layering or "architecture rules" in CI,
  untangle circular imports between packages, set up ArchUnit/dependency-cruiser style checks, or
  asks which module is too coupled or unstable.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "modular monolith, module boundaries, dependency rules, layering, import graph, cyclic dependencies, coupling, instability, afferent, efferent"
---

# Modular Architecture

A modular codebase is one where you can name each module, say what it is for, and list the few
modules it may use; everything else it imports is a build failure. Good modules expose a small
public surface, hide the rest, form a graph without cycles, and depend on modules that change less
often than they do. Those properties are checkable from imports, so they should be checked by a
machine on every change instead of defended in code review.

## When to use

- Splitting a growing codebase into modules (a modular monolith) before or instead of services.
- Writing dependency rules ("billing may use shared, never orders") and enforcing them in CI.
- Untangling circular imports between packages or namespaces.
- Deciding which module to stabilise, extract or invert, using coupling numbers.

## When not to use

- Finding business boundaries in the first place (bounded contexts, subdomains): use `strategic-ddd`.
- Splitting into separately deployed services and choosing how they talk: use `system-design`
  and `service-communication`.
- Wiring objects inside a module (lifetimes, constructor injection): use `dependency-injection`.
- Class-level code quality inside a module: use `code-quality`.

## Core principles

1. **A module is a business capability, not a technical layer.** `orders`, `billing`, `catalog`
   change for different reasons; `controllers`, `services`, `repositories` change together. Layer
   inside a module if useful, but draw module lines around capabilities.
2. **Small public surface.** Each module exports a few entry points (an `index.ts`, a facade
   class, a Go package without `internal/`); the rest is private. Microsoft's architectural
   principles call this encapsulation: components expose well-defined interfaces instead of
   letting collaborators change their state.
3. **Declare allowed dependencies; deny the rest.** An allowlist per module (`allow: [shared]`) is
   stricter and clearer than a list of forbidden pairs.
4. **No cycles between modules.** A cycle means neither module can change, be tested or be
   extracted without the other. Break it by moving the shared concept down, inverting the
   dependency behind an interface the caller owns, or replacing the call with an event.
5. **Depend toward stability.** Martin's instability `I = Ce / (Ca + Ce)` is 0 for a module that
   many depend on and that depends on nothing, 1 for the opposite. His paper calls dependencies on
   stable modules good ones; a dependency on a less stable module is a design smell.
6. **Invert dependencies on details.** Business modules define the interfaces they need
   (a payment gateway port); infrastructure modules implement them, so the arrow points from
   infrastructure to business, as Microsoft's dependency inversion principle describes.
7. **Shared code is a module too.** A `shared`/`common` module has an owner, an `allow: []` rule and
   stays small; when it grows, it is hiding a missing module.

## Workflow

1. **Name the modules** and write one sentence of purpose for each. Map their files with path
   globs and their import names (package, namespace, path alias) in a rules file shaped like
   `assets/examples/rules-web-ts.yaml`.
2. **Run the checker without rules** (omit `allow`/`forbid`):
   `python3 scripts/arch_rules.py rules.yaml`. Read the dependency column and the cycles; this
   is the architecture you have.
3. **Write the rules you want**: an `allow` list per module. Run again; every `[FAIL] forbidden`
   line names the file and line to change.
4. **Break cycles first.** For each `[FAIL] cycle`, pick the edge that should not exist (usually
   the one from the more stable module to the less stable one) and remove it by moving code
   down, inverting it behind an interface, or publishing an event.
5. **Review instability.** Modules with I near 0 should be abstract and well tested; `[WARN]
   unstable-dependency` lines show where a stable module leans on a volatile one.
6. **Gate CI** with the rules file, and with `--max-unstable-deps N` set to today's count so it can
   only go down.
7. **Add language-level enforcement** where it exists (Go `internal/`, Java module `exports`,
   C# `internal`, `package.json` `exports`); see `references/boundaries.md`.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Two modules call each other | Move the shared concept to a lower module, or let one publish an event | A cycle couples their release, tests and ownership |
| A business module imports a database or HTTP client module | Define a port (interface) in the business module; implement it in an adapter module | The dependency should point toward the business rules |
| A module is imported by almost everything | Keep it small, abstract and slow to change (I ≈ 0) | Every change to it ripples outward |
| A `shared` module keeps growing | Split out the capability it is hiding | Shared code without an owner becomes a second monolith |
| Other modules reach into a module's internals | Export a facade; forbid deep imports with language tooling | Internals then change freely |
| You need a boundary before you can enforce one in the language | `arch_rules.py` in CI | Works on any of the six languages from source text |
| Modules need separate deployment or scaling | Split into services after the modules are clean | Extracting a tangled module only moves the tangle onto the network |

## Examples

### A module with a small public surface (TypeScript)

```typescript
// billing/internal-tax.ts — not exported from billing/index.ts
export const vatRate = (country: string): number => (country === "DE" ? 0.19 : 0.2);
```

```typescript
// billing/index.ts — the billing module's public surface: one function, one type
import { vatRate } from "./internal-tax.ts";

export type Invoice = { orderId: string; gross: number };

export function openInvoice(orderId: string, net: number, country: string): Invoice {
  return { orderId, gross: Math.round(net * (1 + vatRate(country))) };
}
```

```typescript
// orders.ts — depends on billing's public surface only
import { openInvoice, type Invoice } from "./billing/index.ts";

export function placeOrder(orderId: string, net: number): Invoice {
  return openInvoice(orderId, net, "DE");
}

console.log(placeOrder("o-1", 1000)); // { orderId: 'o-1', gross: 1190 }
```

### The compiler enforcing a boundary (Go)

With `billing/internal/tax` inside module `example.com/shop`, a package outside `billing/` that
imports it does not build:

```text
$ go build ./...
package example.com/shop/reporting
	reporting/reporting.go:3:8: use of internal package example.com/shop/billing/internal/tax not allowed
```

### Checking module rules

```text
$ python3 scripts/arch_rules.py assets/examples/rules-shop.yaml
FAIL: 4 modules, 3 fail, 0 warn
9 source files, 7 imports between or within modules
module           files   Ca   Ce     I  depends on
orders               3    1    1  0.50  billing, catalog, shared
billing              2    1    1  0.50  catalog, orders, shared
catalog              2    2    1  0.33  shared
shared               2    3    0  0.00  -
[FAIL] cycle: billing: module cycle: billing -> orders -> billing
[FAIL] forbidden: billing -> catalog: billing allows only [shared]; shop/billing/invoices.py:3 imports shop.catalog.products
[FAIL] forbidden: billing -> orders: billing allows only [shared]; shop/billing/invoices.py:2 imports shop.orders.history
```

`billing` reads order history to number invoices, which closes a cycle with `orders`. The fix is
for `orders` to pass what billing needs in the call (or publish `OrderPlaced`), so billing depends
only on `shared`. `assets/examples/rules-polyglot.yaml` shows the same rules over Go, Java,
Kotlin, C# and PHP sources.

## Patterns and anti-patterns

```text
✅ Do: modules named after capabilities (orders, billing, catalog), each with allow: [...].
❌ Don't: top-level folders named controllers/, services/, models/; every feature touches all of them.

✅ Do: import another module through its public entry point (index.ts, facade, package API).
❌ Don't: import billing/internal/tax from orders; billing can no longer change its internals.

✅ Do: break a cycle by moving the shared concept down or replacing the back-call with an event.
❌ Don't: hide a cycle behind lazy imports or service-locator look-ups; the coupling remains.

✅ Do: keep shared at allow: [] and small, with an owner.
❌ Don't: put "util" code that knows about orders into shared; shared now depends on a capability.

✅ Do: ratchet the CI gate (--max-unstable-deps today's count) so coupling only goes down.
❌ Don't: run the checker once and file the report; rules that are not enforced erode within weeks.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `arch-rules` | `python3 scripts/arch_rules.py rules.yaml [--root DIR] [--max-unstable-deps N] [--json]` | Every statically written import between declared modules obeys the allow/forbid rules; no module cycles; Ca, Ce and I per module from file-level imports | Dependencies the regex cannot see: run-time imports, reflection, DI by name, fully qualified names without an import (C#, Java), path aliases not listed as namespaces, imports inside strings or docstrings; deep imports into a module's internals (the tool works at module level) |
| Language enforcement | `go build ./...`, Java module `exports`, C# `internal`, `package.json` `exports` | The compiler or resolver refuses imports of private code | Rules between modules that the language cannot express |

Exit codes: 0 pass, 1 a FAIL finding, 2 invalid input. Keep the rules file in the repository and
run the checker in CI on every pull request.

## Checklist

- [ ] Every module has a one-sentence purpose and an owner.
- [ ] The rules file maps every source file to a module (no `[WARN] unassigned`), or the leftovers are listed as intentional.
- [ ] Every module has an `allow` list; `shared` allows nothing.
- [ ] `arch_rules.py` reports no forbidden dependency and no cycle.
- [ ] Modules with instability near 0 are small, abstract and covered by tests.
- [ ] The CI gate runs the checker with a ratcheted `--max-unstable-deps`.
- [ ] Language-level privacy (internal packages, module exports) backs the rules where available.

## Sharp edges

- **Path aliases** — TypeScript `paths`, PHP PSR-4 prefixes and Go module paths are import names,
  not file paths. Symptom: dependencies missing from the table. Fix: list each alias under the
  module's `namespaces`.
- **C# `using` is namespace-level** — one `using Shop.Orders;` counts as a dependency even if no
  type is used, and a fully qualified `Shop.Orders.Order` without `using` is missed. Pair the
  checker with a compile-time reference check between projects when modules are projects.
- **Overlapping globs** — the first module whose glob matches a file owns it. Order specific
  modules before catch-alls.
- **Test code** — tests often import several modules. Either give tests their own module with a
  wide `allow`, or point `root` at production code only.
- **Instability is relative** — I compares modules inside one rules file. A tiny module with one
  importer and one import reads as 0.50; read the numbers next to file counts.
- **Events can hide coupling** — replacing a call with an event removes the import, not the
  dependency on the event's meaning. Keep event contracts in the publishing module's public surface.

## Related skills

- `strategic-ddd` — finding the bounded contexts that modules should follow.
- `dependency-injection` — wiring implementations of ports at the composition root.
- `tactical-domain-modeling` — aggregates and events inside a business module.
- `architecture-patterns` — layered, hexagonal and clean architecture styles (original skill).
- `code-health-metrics` — file- and function-level metrics that complement module metrics.

## Reference files

| File | Read it when |
|---|---|
| [references/boundaries.md](references/boundaries.md) | You add language-level enforcement or write the rules file for a mixed-language repository |
| [assets/examples/rules-web-ts.yaml](assets/examples/rules-web-ts.yaml) | You write a rules file for the checker |

## Sources

- [Robert C. Martin, OO Design Quality Metrics: An Analysis of Dependencies (1994)](https://bccdev.ime.usp.br/tccs/2010/lucianna-joao/arquivos/referencias/oodmetrics.pdf) — definitions of afferent coupling (Ca), efferent coupling (Ce) and instability I = Ce / (Ca + Ce) with range [0, 1]; dependencies on stable categories are good ones, dependencies on unstable ones are not to be encouraged. (Copy hosted by the University of São Paulo.)
- [Microsoft, Architectural principles (.NET architecture guide)](https://learn.microsoft.com/dotnet/architecture/modern-web-apps-azure/architectural-principles) — separation of concerns, encapsulation behind well-defined interfaces, dependency inversion toward abstractions, bounded contexts communicating through programmatic interfaces.
