---
name: clean-architecture
description: >-
  Designs and checks the dependency rule inside a service or module: domain, application,
  infrastructure and interface layers, ports and adapters, DTO boundaries, the composition root,
  transaction seams and error mapping, with a deterministic checker that scans TypeScript,
  JavaScript, Python, Go, Rust, Java/Kotlin and C# imports for inward violations.
  Use when the user asks where a DTO, repository port, mapper or composition root belongs,
  reviews a clean/hexagonal/onion structure, fixes a domain import of ORM or framework code,
  or wants a CI architecture test for layer dependencies.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  author_github: "DrHazemAli"
  tags: "clean architecture, hexagonal architecture, ports and adapters, dependency rule, layers, DTOs, composition root, repository ports, architecture tests, import rules"
---

# Clean Architecture

Folder names are conventions. The standard is the Dependency Rule: source code dependencies point
inward, and an inner circle never names an outer circle. A `domain/` folder that imports an ORM, an
`application/` handler that constructs a Postgres repository, or an HTTP controller that returns a
domain entity is not clean architecture with different names; it is the same coupling with a nicer
tree.

This skill checks imports, not folder names. It reads source text in eight ecosystems, resolves
relative and namespace imports, and reports every edge that points outward. It does not compile the
code, execute it, or prove that the layers are well designed.

## When to use

- A service has `domain`, `application`, `infrastructure` and `interface` folders and you need to
  know whether the dependencies actually point inward.
- A domain model imports `typeorm`, `@Entity`, `hibernate`, `gorm`, `sqlx` or a framework type.
- An application handler imports a concrete repository, an HTTP request, a database row or a logger.
- A team debates where a repository port, DTO, mapper or composition root belongs.
- A CI job needs a deterministic layer check instead of a review checklist.

## When not to use

- The problem is module boundaries and cycles between business modules: use `modular-architecture`.
- The problem is aggregate design, invariants or domain events: use `tactical-domain-modeling`.
- The problem is DI lifetimes, transaction scope or N+1 queries: use `dependency-injection` or
  `data-access-patterns`.
- The problem is command/query separation and read models: use `cqrs-read-models`.
- The code is a small CRUD script with no domain rules; the layers add cost without a boundary to
  protect.

## Core principles

1. **Source dependencies point inward.** The domain names nothing from application,
   infrastructure or interface. The application may name the domain and its own ports. The
   infrastructure and interface may name application ports and domain types.
2. **Ports belong to the layer that needs them.** A repository interface is a domain concept when
   aggregate code uses it; it is an application port when only a use case needs it. Either is valid
   if the implementation sits outside and the dependency points inward.
3. **Adapters are replaceable details.** The database, broker, HTTP framework and clock are
   adapters. The inner layers define what they need; the composition root chooses which
   implementation supplies it.
4. **DTOs are boundary data, not entities.** A DTO crossing a boundary is a simple data structure.
   It must not be an entity, an ORM row, a framework request or a value object with behaviour.
5. **One use case owns the transaction boundary.** The application handler opens the unit of work,
   calls domain behaviour, stages changes and commits once. Repositories do not commit.
6. **Errors cross boundaries as typed outcomes.** Domain and application errors are mapped to HTTP,
   gRPC or CLI shapes at the edge. Infrastructure exceptions do not leak inward.

## Workflow

1. **Inventory the layers.** List the folders that hold domain, application, infrastructure and
   inbound adapters. If a layer is missing, say so; do not invent one.
2. **Write the allowed edges.** For each layer, list the layers it may import. Start with the
   target graph, not the current graph.
3. **Run the checker on the current tree.** Treat the first run as a baseline. Separate real
   violations from files that match no declared layer.
4. **Move ports, not implementations.** If an application handler imports a concrete adapter,
   define the port in the application (or domain) and move the adapter behind it.
5. **Map DTOs at the boundary.** Keep entities and ORM rows inside. Put published contracts in
   `api/`, use-case DTOs beside the use case, and wire DTOs in the inbound adapter.
6. **Wire at the composition root.** Construct concrete adapters in `bootstrap/` or `main.*`; pass
   them into handlers. Do not resolve dependencies from inside the domain.
7. **Add the check to CI and review the exceptions.** Fail the build on inward violations. Keep an
   explicit exception file with an owner and a removal date; a passing check is not a design review.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| Repository used only by one use case | Application port | The use case defines the query surface it needs |
| Repository used by aggregate behaviour | Domain repository port | The aggregate owns the collection-like abstraction |
| Response shape differs from the entity | DTO at the inbound adapter | The wire contract changes for different reasons |
| Use-case input differs from the HTTP body | Application command DTO plus edge mapper | The web format is an outer-circle detail |
| Framework type appears in domain | Replace it with a plain type or a port | The domain must not depend on a detail |
| Legacy violation blocks progress | Add a dated exception with an owner | A permanent ignore list becomes the architecture |

## Examples

Python: the application depends on a port, the adapter implements it, and the domain stays plain.

```python
from typing import Protocol

class OrderRepository(Protocol):
    def save(self, order_id: str, total_cents: int) -> None: ...

class PlaceOrder:
    def __init__(self, repo: OrderRepository) -> None: self.repo = repo
    def execute(self, order_id: str, total_cents: int) -> str:
        self.repo.save(order_id, total_cents)
        return order_id

class MemoryRepository:
    def __init__(self) -> None: self.saved = []
    def save(self, order_id: str, total_cents: int) -> None:
        self.saved.append((order_id, total_cents))

repo = MemoryRepository()
assert PlaceOrder(repo).execute("o-1", 2500) == "o-1"
assert repo.saved == [("o-1", 2500)]
print("python clean-architecture ok")
```

TypeScript: the handler names an interface, never the concrete adapter.

```ts
interface OrderRepository {
  save(orderId: string, totalCents: number): void;
}

class PlaceOrder {
  constructor(private readonly repo: OrderRepository) {}

  execute(orderId: string, totalCents: number): string {
    this.repo.save(orderId, totalCents);
    return orderId;
  }
}

class MemoryRepository implements OrderRepository {
  readonly saved: Array<[string, number]> = [];
  save(orderId: string, totalCents: number): void { this.saved.push([orderId, totalCents]); }
}

const repo = new MemoryRepository();
const id = new PlaceOrder(repo).execute("o-1", 2500);
if (id !== "o-1" || repo.saved[0][1] !== 2500) throw new Error("bad");
console.log("typescript clean-architecture ok");
```

Go: the domain-facing interface is declared where the use case needs it.

```go
package main

import "fmt"

type OrderRepository interface{ Save(orderID string, totalCents int) }

type PlaceOrder struct{ repo OrderRepository }

func (p PlaceOrder) Execute(orderID string, totalCents int) string {
	p.repo.Save(orderID, totalCents)
	return orderID
}

type MemoryRepository struct{ saved [][2]any }

func (m *MemoryRepository) Save(orderID string, totalCents int) {
	m.saved = append(m.saved, [2]any{orderID, totalCents})
}

func main() {
	repo := &MemoryRepository{}
	got := PlaceOrder{repo: repo}.Execute("o-1", 2500)
	if got != "o-1" || repo.saved[0][1] != 2500 { panic("bad") }
	fmt.Println("go clean-architecture ok")
}
```

Rust: a trait is the port; the adapter is a separate implementation.

```rust
trait OrderRepository { fn save(&mut self, order_id: &str, total_cents: u32); }

struct PlaceOrder<R: OrderRepository> { repo: R }

impl<R: OrderRepository> PlaceOrder<R> {
    fn execute(&mut self, order_id: &str, total_cents: u32) -> String {
        self.repo.save(order_id, total_cents);
        order_id.to_string()
    }
}

struct MemoryRepository { saved: Vec<(String, u32)> }

impl OrderRepository for MemoryRepository {
    fn save(&mut self, order_id: &str, total_cents: u32) {
        self.saved.push((order_id.to_string(), total_cents));
    }
}

fn main() {
    let mut app = PlaceOrder { repo: MemoryRepository { saved: vec![] } };
    let id = app.execute("o-1", 2500);
    assert_eq!(id, "o-1");
    assert_eq!(app.repo.saved[0].1, 2500);
    println!("rust clean-architecture ok");
}
```

## Patterns and anti-patterns

```text
✅ Do: keep domain types free of framework annotations and I/O.
  export type Order = { id: string; totalCents: number };
❌ Don't: decorate a domain entity with the ORM and call it persistence ignorance.
  import { Entity, Column } from "typeorm";
  @Entity() export class Order { @Column() id = ""; }

✅ Do: let the application handler depend on a port.
  class PlaceOrder { constructor(private readonly repo: OrderRepository) {} }
❌ Don't: let the handler construct the Postgres adapter.
  class PlaceOrder { private repo = new PostgresOrderRepository(); }

✅ Do: map the entity to a response DTO at the edge.
  return { id: order.id, totalCents: order.totalCents };
❌ Don't: return the entity and let the serializer decide the contract.
  return order;

✅ Do: wire concrete adapters once, at the composition root.
  const app = new PlaceOrder(new PostgresOrderRepository(pool));
❌ Don't: resolve dependencies from a global container inside the domain.
  class Order { repo = container.resolve(OrderRepository); }

✅ Do: open one unit of work in the application handler.
  await uow.transaction(async () => { await repo.save(order); });
❌ Don't: commit inside every repository method.
  async save(order) { await this.db.query(...); await this.db.commit(); }
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Passing tree | `python3 scripts/layer_rules.py assets/examples/layers-ts.yaml` | All declared edges point inward and no framework sits in domain | That the layers are well factored |
| Violating tree | `python3 scripts/layer_rules.py assets/examples/layers-ts-bad.yaml` | The checker catches outward imports, framework imports and DTO leaks | That every coupling is visible in imports |
| Polyglot tree | `python3 scripts/layer_rules.py assets/examples/layers-polyglot.yaml` | Python, Go, Java, Kotlin and C# imports are resolved | That the language compiler accepts the code |
| Rust tree | `python3 scripts/layer_rules.py assets/examples/layers-rust.yaml` | `crate::`, `super::` and `self::` imports are resolved | Macro-generated or dynamic imports |
| Invalid rules | `python3 scripts/layer_rules.py assets/examples/layers-invalid.yaml` | Unknown layers are rejected before scanning | That the rules are complete |
| JSON contract | `python3 scripts/layer_rules.py PATH --json` | CI can read `schema_version`, `tool`, `ok` and findings | The quality of the declared layers |

## Checklist

- [ ] Every layer has a name, a path glob and an explicit allowlist.
- [ ] The domain imports no application, infrastructure, interface or framework type.
- [ ] The application imports no concrete adapter and no inbound request type.
- [ ] Repository ports sit in the layer that uses them, with implementations outside.
- [ ] DTOs carry plain data and never an entity or an ORM row.
- [ ] The composition root constructs every concrete adapter.
- [ ] The unit of work is opened and committed by the use case, not the repository.

## Sharp edges

- **A folder is not a boundary.** Moving a class into `domain/` does not make it independent; its
  imports do.
- **The checker is not a compiler.** Regex extraction misses aliases, generated code, reflection,
  runtime imports and fully qualified names used without an import.
- **DTOs drift.** A DTO that starts as a plain record and grows entity behaviour has become a
  domain object in the wrong place.
- **Ports can be ceremonial.** An interface with one implementation and no test double may be a
  needless abstraction; the rule is about direction, not interface count.
- **Transactions leak.** A repository that commits, or a handler that opens three units of work,
  breaks atomicity even when every import points inward.
- **Exceptions rot.** A permanent `ignore` entry is a second architecture; require an owner and a
  date.

## Related skills

- `modular-architecture` — module graph, cycles, public API and coupling metrics.
- `tactical-domain-modeling` — aggregates, invariants, repositories and domain events.
- `dependency-injection` — lifetimes, composition root and captive dependencies.
- `data-access-patterns` — unit of work, transaction scope, isolation and N+1.
- `cqrs-read-models` — command/query separation and projections.
- `modular-monolith-blueprint` — the module tree that contains these layers.

## Reference files

| File | Read it when |
|---|---|
| [references/layer-rules.md](references/layer-rules.md) | You need the rules-file schema, import resolution, findings and language enforcement |
| [references/dto-boundaries.md](references/dto-boundaries.md) | You need the DTO placement table, mapping chain and entity-leak rules |

## Sources

- [Clean Architecture, Robert C. Martin](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html) — the Dependency Rule: source code dependencies can only point inwards; simple data structures cross boundaries; entities and database rows must not.
- [Common web application architectures, Microsoft](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/common-web-application-architectures) — traditional layering makes the business layer depend on data access; clean/hexagonal/onion invert it; application-core DTOs are allowed.
- [Hexagonal Architecture, Alistair Cockburn](https://alistair.cockburn.us/hexagonal-architecture/) — ports and adapters; run the application without a UI or database.
- [Composition Root, Mark Seemann](https://blog.ploeh.dk/2011/07/28/CompositionRoot/) — one composition root, as close as possible to the entry point.
- [Data Transfer Object, Martin Fowler](https://martinfowler.com/eaaCatalog/dataTransferObject.html) — a DTO carries data between processes and is serializable.
