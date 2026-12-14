# Module boundaries: what the reference implementations actually do

No primary source standardises the folder tree. The sources standardise the boundary: a module
exposes a public API, hides its internals, owns its data and forms an acyclic graph. The trees below
are evidence that several layouts satisfy the same rule.

## The evidence

| Source | Actual layout | What it proves |
|---|---|---|
| Spring Modulith docs and example | `example/order/` holds `Order`, `OrderCompleted`, `OrderManagement` and `internal/OrderInternal`. The module root is the API; `internal` is private. | A module root plus `internal/` is sufficient; a separate `api/` folder is optional. |
| Simon Brown, package by component | One component package with a public interface; controller, service and repository live inside as implementation detail. | The component is the unit of encapsulation; layers inside are not the boundary. |
| Kamil Grzybek, modular-monolith-with-ddd | `src/Modules/Meetings/{Application,Domain,Infrastructure,IntegrationEvents}`; `Application/Contracts/IMeetingsModule.cs`; `Domain/SharedKernel`; `BuildingBlocks` at `src/`. | Per-module layers and a module contract are common; `BuildingBlocks` is the shared-kernel equivalent. |
| dotnet/eShop | `Ordering.API/{Application,Infrastructure}`; `Ordering.Domain/{AggregatesModel,Events,SeedWork}`; `Ordering.Infrastructure/{Repositories,Migrations}`. | Repository interfaces sit inside the aggregate; application can live inside the API project. |
| Jason Taylor, CleanArchitecture | `Application/TodoLists/Queries/GetTodos/{TodoItemDto,TodoListDto}`; `Domain/{Entities,ValueObjects,Events}`; `Infrastructure/Data`; `Web/Endpoints`. | DTOs are colocated with the query; layer projects are separate. |
| Vaughn Vernon, IDDD_Samples | `domain/model/product/ProductRepository`; `application`; `port/adapter/persistence`. | Repository interfaces in the domain; `port/adapter` instead of `infrastructure`/`interface`. |
| Cosmic Python | `domain/model.py`; `service_layer`; `adapters`; `entrypoints`. | Layer names vary; the adapter and entrypoint concepts remain. |
| Shopify, Deconstructing the Monolith | Modular monolith; each component has a public API and exclusive data ownership. | The boundary and data ownership matter more than the folder names. |

## The invariants

1. **A module is a business capability.** `ordering`, `billing`, `inventory`; not `controllers`,
   `services`, `repositories`.
2. **The public API is the only surface.** Other modules import the API entry; everything else is
   internal.
3. **The module graph is acyclic.** A cycle means the two modules are one module or the boundary
   is wrong.
4. **The module owns its data.** It owns its schema or tables; other modules use its API or events.
5. **The composition root is outside the modules.** It constructs adapters and passes them in.
6. **The shared kernel is small.** Only concepts with identical meaning everywhere; no utility
   dumping ground.
7. **The rules are enforced.** Spring Modulith `verify()`, package `exports`, `internal/`,
   `pub(crate)`, separate assemblies, or a custom checker.

## Choosing the API style

| Context | Prefer | Why |
|---|---|---|
| Java/Spring, one source tree | Module root plus `internal/` | `ApplicationModules.verify()` understands the convention |
| TypeScript/Node, package manager | `api/` plus `exports` | `exports` refuses unlisted subpaths |
| C#/.NET, strong privacy | Separate projects per module or layer | `internal` is per assembly |
| Go | `internal/` plus a public package | The compiler refuses outside imports |
| Rust | Crate boundary plus `pub(crate)` | Privacy is a language feature |
| Python | `api` module plus `__all__` and naming | The language does not enforce it; the checker does |

## Data ownership

A module owns a schema or a table prefix. It may join within its own schema; it may not join
another module's tables. Cross-module reads go through the public API. Cross-module writes are a
design smell: the other module should own the write and expose a command, or react to an event.

A migration belongs under the module that owns the table. A shared database is fine; a shared table
is not.

## Synchronous and asynchronous calls

| Need | Mechanism | Rule |
|---|---|---|
| Read another module's data now | Public query API | The caller gets a read DTO, not the entity |
| Ask another module to do something now | Public command API | The callee owns the transaction |
| React to something that happened | Integration event | No reply, no shared transaction; consumer idempotent |
| Coordinate a long workflow | Saga or process manager | Each step owns its transaction; compensations are explicit |

Do not call another module's repository, entity or HTTP controller. Do not open a transaction that
spans two modules. If the operation must be atomic across both, the boundary is probably wrong.

## Evolution to services

A module is a good extraction candidate when:

- its public API is small and stable;
- its data is already separate;
- its callers use the API, not its internals;
- it has no shared transaction with another module;
- it can be deployed without a coordinated release of every caller.

Extraction is a reward for clean boundaries, not a fix for a tangled monolith. Moving a tangled
module to a service moves the tangle onto the network.

## Sources

- [Spring Modulith Fundamentals](https://docs.spring.io/spring-modulith/reference/fundamentals.html)
- [Spring Modulith Verification](https://docs.spring.io/spring-modulith/reference/verification.html)
- [Simon Brown, Modular monolith and package by component](https://simonbrown.je/modular-monolith/)
- [Kamil Grzybek, Modular Monolith: A Primer](https://www.kamilgrzybek.com/blog/posts/modular-monolith-primer)
- [Kamil Grzybek, modular-monolith-with-ddd](https://github.com/kgrzybek/modular-monolith-with-ddd)
- [dotnet/eShop](https://github.com/dotnet/eShop)
- [Jason Taylor, CleanArchitecture](https://github.com/jasontaylordev/CleanArchitecture)
- [Vaughn Vernon, IDDD_Samples](https://github.com/VaughnVernon/IDDD_Samples)
- [Cosmic Python, A Template Project Structure](https://www.cosmicpython.com/book/appendix_project_structure)
- [Shopify, Deconstructing the Monolith](https://shopify.engineering/deconstructing-monolith-designing-software-maximizes-developer-productivity)
