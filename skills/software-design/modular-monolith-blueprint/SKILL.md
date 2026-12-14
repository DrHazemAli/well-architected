---
name: modular-monolith-blueprint
description: >-
  Designs and checks a modular monolith on one deployable: module public APIs, layers inside each
  module, shared-kernel governance, schema ownership, transaction boundaries, cross-module calls
  and evolution to services, with a deterministic checker for a blueprint.yaml and repository tree.
  Use when the user asks how to structure a modular monolith, where a module boundary or public
  API belongs, whether shared code is a kernel, how modules may call each other, how to keep one
  deployable from becoming a distributed monolith, or how to scaffold a new service by project type.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  author_github: "DrHazemAli"
  tags: "modular monolith, module boundaries, public API, shared kernel, schema ownership, cross-module calls, integration events, composition root, blueprint, project structure"
---

# Modular Monolith Blueprint

A modular monolith is one deployable with many business modules. The deployment is shared; the
boundaries are not optional. Each module exposes a small public API, hides its internals, owns its
data and talks to other modules through that API or through events. The tree below is a verified
reference, not a standard: Spring Modulith uses a module root plus `internal/`, Kamil Grzybek uses
separate Application/Domain/Infrastructure projects, eShop uses a service API project plus Domain
and Infrastructure projects, and Simon Brown puts the public interface around a component. The
invariants are the same; the folder names are local choices.

This skill turns those choices into a `blueprint.yaml`, checks the tree against it, and refuses
deep imports, module cycles, shared-code leaks and cross-module table writes. It does not choose
bounded contexts for you; use `strategic-ddd` for that.

## When to use

- One deployable contains several business capabilities and several teams.
- A team is choosing a module tree and needs a public API per module.
- A `shared/` folder is growing and nobody knows what belongs there.
- Module A imports module B's repository, entity or HTTP controller directly.
- A module reads or writes another module's tables.
- A review needs to know whether the monolith is actually modular.
- A team plans to extract a module into a service later.
- A new service needs a scaffold that matches the organisation's blueprint.

## When not to use

- Finding bounded contexts, subdomains and context maps: use `strategic-ddd`.
- Measuring the import graph, coupling and instability: use `modular-architecture`.
- Detailed layer and DTO rules inside one module: use `clean-architecture`.
- Separate deployments, network calls and service discovery: use `system-design` and
  `service-communication`.
- Aggregate invariants and domain events: use `tactical-domain-modeling`.
- Read models and command/query separation: use `cqrs-read-models`.
- A small CRUD app with one team: a layered service is cheaper than a module system.

## Core principles

1. **A module is a business capability, not a layer.** `ordering`, `billing` and `inventory` are
   modules; `controllers`, `services` and `repositories` are not.
2. **The public API is the only import surface.** Other modules import `ordering/api` and nothing
   else: not its domain, application, infrastructure, interface or migrations.
3. **Each module owns its data.** It owns its tables or schema; no other module joins, updates or
   deletes them. Cross-module data comes from the public API or an event.
4. **Sync goes through the API, async through events.** A synchronous call uses a public query or
   command; a reaction uses an integration event. Neither shares a database transaction.
5. **The shared kernel is tiny and governed.** Only concepts with identical meaning in every module
   belong there. A helper with one caller stays in that module; duplication is cheaper than coupling.
6. **One composition root.** `bootstrap/` constructs adapters and wires modules. A module does not
   resolve another module's dependencies or import its infrastructure.
7. **The blueprint declares its choices.** API style, layer layout, DTO policy, repository ports,
   edge adapter and shared style are fields, not assumptions.
8. **Extraction is earned.** Clean modules can become services; a tangled monolith only moves its
   tangle onto the network.

## Workflow

1. **Choose the project type.** Modular monolith for one deployable with several capabilities;
   layered service for one small capability; hexagonal service for one capability with strong port
   boundaries; vertical slices for few, very different use cases.
2. **List the modules and owners.** Name business capabilities, not layers. Record who owns each
   module and which tables or schema it owns.
3. **Declare the blueprint.** Choose `module_api`, `layer_layout`, `dto_policy`,
   `repository_ports`, `edge_adapter` and `shared_style`; write `blueprint.yaml`.
4. **Create the module tree.** One folder per module, with the layers your layout declares and one
   public API entry.
5. **Define the public contracts.** Commands, queries, integration events and read DTOs live in the
   API. Implementation types stay internal.
6. **Assign data ownership.** Put migrations under the owning module; qualify tables with the
   module's schema. Remove cross-module joins.
7. **Wire once.** Construct repositories, gateways and handlers in `bootstrap/`; modules expose a
   small registration function, not a global container.
8. **Run the checker.** Fix deep imports, cycles, shared leaks and foreign table writes before
   adding business logic.
9. **Add CI and a review rule.** The checker fails the build; shared-kernel requests need an owner
   and a written reason.
10. **Plan extraction.** A module with a clean API and its own schema is the only safe candidate.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| One deployable, several teams and capabilities | Modular monolith | Independent modules without network cost |
| One small capability, one team | Layered service | Module ceremony adds no boundary value |
| Few use cases with very different shapes | Vertical slices | Coupling along the change axis beats layers |
| Independent scaling, deployment or ownership | Services | The boundary must be real before it is remote |
| Java/Spring, package-private enforcement | Module root API plus `internal/` | The compiler hides internal packages |
| TypeScript/Node, package exports | `api/` folder plus package `exports` | The package manager refuses deep subpaths |
| C#/.NET, strong compile-time privacy | Separate projects per module or layer | `internal` is per assembly |
| Go, compiler-enforced privacy | `internal/` plus public package | The compiler refuses outside imports |
| Type used identically in every module | Shared kernel candidate | One meaning, one owner, one version |
| Helper used by one module | Keep it in that module | Shared code is a dependency, not a favour |
| Immediate consistency across modules | Redesign the boundary or merge them | A shared transaction recreates the monolith |

## Examples

The blueprint manifest is the contract the checker reads.

```yaml
schema_version: 1
root: shop
blueprint: modular-monolith
module_api: api-folder
layer_layout: in-module
dto_policy: boundary-specific
repository_ports: domain
edge_adapter: interface
shared_style: kernel-and-platform
shared_paths: [src/shared/kernel, src/shared/platform]
composition_root: src/bootstrap
modules:
  - name: ordering
    path: src/modules/ordering
    owns: [ordering]
  - name: billing
    path: src/modules/billing
    owns: [billing]
```

Python: the module exposes one facade and keeps the rest private by naming and `__all__`.

```python
# ordering/api.py is the only file another module imports.
class OrderingApi:
    def place_order(self, order_id: str) -> str:
        if not order_id:
            raise ValueError("order id required")
        return order_id

api = OrderingApi()
assert api.place_order("o-1") == "o-1"
print("python module api ok")
```

TypeScript: the package entry exports the facade and never re-exports internals.

```ts
export interface OrderingApi { placeOrder(orderId: string): string; }

class OrderingService implements OrderingApi {
  placeOrder(orderId: string): string {
    if (!orderId) throw new Error("order id required");
    return orderId;
  }
}

export const orderingApi: OrderingApi = new OrderingService();
if (orderingApi.placeOrder("o-1") !== "o-1") throw new Error("bad");
console.log("typescript module api ok");
```

Go: exported identifiers form the API; `internal/` packages are refused by the compiler.

```go
package main

import "fmt"

type OrderingAPI struct{}

func (OrderingAPI) PlaceOrder(orderID string) string {
	if orderID == "" { panic("order id required") }
	return orderID
}

func main() {
	api := OrderingAPI{}
	if api.PlaceOrder("o-1") != "o-1" { panic("bad") }
	fmt.Println("go module api ok")
}
```

Rust: `pub` is the module API; `pub(crate)` stays inside the crate.

```rust
pub mod api {
    pub fn place_order(order_id: &str) -> String {
        if order_id.is_empty() { panic!("order id required"); }
        order_id.to_string()
    }
}

fn main() {
    assert_eq!(api::place_order("o-1"), "o-1");
    println!("rust module api ok");
}
```

## Patterns and anti-patterns

```text
✅ Do: let billing import only ordering's public API.
  import { orderingApi } from "../../ordering/api";
❌ Don't: reach into ordering's infrastructure because it is one folder away.
  import { OrderRepository } from "../../ordering/infrastructure/order-repository";

✅ Do: keep each table under its owning module's schema.
  CREATE TABLE ordering.orders (id text primary key);
❌ Don't: join another module's table to avoid a public query.
  SELECT o.id, b.status FROM ordering.orders o JOIN billing.invoices b ON b.order_id = o.id;

✅ Do: keep the shared kernel small and meaning-stable.
  export type TenantId = string;
❌ Don't: turn `shared/` into a second application.
  export * from "./utils"; export * from "./helpers"; export * from "./base-repository";

✅ Do: publish an integration event after the state change commits.
  await outbox.add("OrderPlaced", event); await uow.commit(); // relay publishes
❌ Don't: publish inside the transaction and hope the commit succeeds.
  await broker.publish("OrderPlaced", event); await uow.commit();

✅ Do: wire modules once at the composition root.
  const ordering = createOrderingModule(pool, clock);
  const billing = createBillingModule(pool, ordering.api);
❌ Don't: let a module resolve another module from a global container.
  const billing = container.resolve("billing");
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Valid blueprint | `python3 scripts/blueprint_check.py assets/examples/shop/blueprint.yaml` | Modules, APIs, layers, shared paths, composition root and data ownership match the manifest | That the business boundaries are right |
| Deep import | `python3 scripts/blueprint_check.py assets/examples/shop-deep-import/blueprint.yaml` | A module importing another module's internals fails | That every dynamic import is visible |
| Module cycle | `python3 scripts/blueprint_check.py assets/examples/shop-cycle/blueprint.yaml` | Two modules that import each other fail | That an event-based cycle is absent |
| Foreign table | `python3 scripts/blueprint_check.py assets/examples/shop-data/blueprint.yaml` | A migration creating another module's table fails | That every SQL statement is parsed |
| Shared leak | `python3 scripts/blueprint_check.py assets/examples/shop-shared/blueprint.yaml` | Shared code importing a module fails | That the shared type is well designed |
| Invalid manifest | `python3 scripts/blueprint_check.py assets/examples/blueprint-invalid.yaml` | Unknown enum values and missing fields are rejected | That the chosen enum is the right architecture |

## Checklist

- [ ] Every module is a business capability with a named owner.
- [ ] No module imports another module's domain, application, infrastructure or interface.
- [ ] Each module owns its schema or tables; no foreign writes or joins.
- [ ] The shared kernel is small, owned and imported by module internals only.
- [ ] The composition root is the only place that constructs concrete adapters.
- [ ] The blueprint declares API style, layer layout, DTO policy, repository ports and edge adapter.
- [ ] The checker runs in CI and the shared-kernel review rule is written down.

## Sharp edges

- **One deployable hides the boundaries.** A module graph that passes the checker can still share
  a transaction, a thread pool or a global cache; review runtime coupling too.
- **The API can become a distributed monolith.** A chatty synchronous API between modules creates
  the same coupling as a chatty service call, without the network.
- **The shared kernel is a dependency magnet.** Every addition needs an owner, a version and a
  reason; otherwise `shared/` becomes the new monolith.
- **Data ownership is more than a folder.** A migration under the module that writes another
  module's table is still a violation.
- **The checker is not a parser.** It catches static imports and schema-qualified SQL; it misses
  reflection, dynamic imports, ORM relationships and raw strings built at run time.
- **Extraction is a reward, not a plan.** Do not split a module into a service to fix coupling;
  fix the coupling first.

## Related skills

- `strategic-ddd` — bounded contexts and subdomains before modules.
- `modular-architecture` — import graph, cycles and coupling metrics.
- `clean-architecture` — layers, ports and DTOs inside a module.
- `tactical-domain-modeling` — aggregates and domain events.
- `reliable-messaging` — outbox, inbox and idempotent consumers.
- `consistency-models` — cross-module data ownership and consistency.
- `system-design` — when a module really should become a service.

## Reference files

| File | Read it when |
|---|---|
| [references/blueprint-schema.md](references/blueprint-schema.md) | You need every field, enum, check and finding in `blueprint.yaml` |
| [references/module-boundaries.md](references/module-boundaries.md) | You need the evidence from Spring Modulith, Simon Brown, Kamil Grzybek, Shopify and eShop |

## Sources

- [Spring Modulith Fundamentals](https://docs.spring.io/spring-modulith/reference/fundamentals.html) — a module exposes an API, hides internal components and declares its required interfaces.
- [Spring Modulith Verification](https://docs.spring.io/spring-modulith/reference/verification.html) — no module cycles; other modules may use API packages only; internal-package references are rejected.
- [Simon Brown, Modular monolith and package by component](https://simonbrown.je/modular-monolith/) — the public interface is the component boundary; layers inside are an implementation detail.
- [Kamil Grzybek, Modular Monolith: A Primer](https://www.kamilgrzybek.com/blog/posts/modular-monolith-primer) — a module's public API is everything shared outside; encapsulation is inseparable from modularity.
- [Shopify, Deconstructing the Monolith](https://shopify.engineering/deconstructing-monolith-designing-software-maximizes-developer-productivity) — each component has a public API and exclusive ownership of its data.
- [Common web application architectures, Microsoft](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/common-web-application-architectures) — layered and clean arrangements; application-core DTOs; dependency inversion.
- [Bounded Context, Martin Fowler](https://martinfowler.com/bliki/BoundedContext.html) — the boundary within which a model has a particular meaning.
