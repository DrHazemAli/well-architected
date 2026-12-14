---
name: cqrs-read-models
description: >-
  Decides and checks command/query responsibility segregation and read models without cargo-culting:
  command and query contracts, write model versus derived read model, projections, eventual
  consistency, idempotency, rebuilds, lag and the boundary between CQRS and event sourcing, with a
  deterministic checker for a cqrs.yaml manifest and source imports.
  Use when the user asks whether to add CQRS, how to model a read model or projection, why a query
  handler writes, how to rebuild a projection, how to make a projector idempotent, or how to keep
  the write model independent of the read side.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  author_github: "DrHazemAli"
  tags: "CQRS, command query responsibility segregation, read models, projections, eventual consistency, idempotency, rebuild, event sourcing, write model"
---

# CQRS and Read Models

CQRS means using a different model to update information than the model used to read it. It does
not mean event sourcing, a message broker, microservices or a separate database. Fowler's warning
is the starting point: the separation can be valuable, but "for most systems CQRS adds risky
complexity." This skill decides whether the complexity is earned, then checks the pieces that make
it safe: a read-only query side, idempotent projections, a rebuild path and a published lag metric.

## When to use

- Read and write shapes have diverged: the screen needs joins, aggregates or a denormalised view.
- Read and write loads differ enough that one model cannot serve both.
- A reporting or search read model needs a different store or index.
- A query is becoming a set of joins that the write model should not know about.
- A projector or read model already exists and needs idempotency, rebuild and lag checks.
- A write model is importing a read model and the dependency needs to be reversed.

## When not to use

- The application is CRUD with one screen per table; a single model is cheaper.
- The domain is simple and the read shapes match the write shapes.
- The business requires strong consistency on every read and cannot tolerate lag.
- The team cannot operate a projector, a rebuild or a lag alert.
- The real problem is query performance: use `data-access-patterns` or `data-design` first.
- The real problem is event history or audit: evaluate event sourcing separately.
- The real problem is module boundaries: use `modular-monolith-blueprint`.

## Core principles

1. **Commands write; queries read.** A query handler must not change state, emit an event or write a
   projection. A command may return an identifier or a result; it does not return a read model.
2. **Separate only when the shapes or loads diverge.** Two models that are always identical are a
   copy with extra maintenance.
3. **The write model is the source of truth.** Read models are derived, disposable and rebuildable.
   Losing one is an operational event, not a data loss event.
4. **Projections are idempotent.** The event id is the dedupe key; applying the same event twice
   must leave the read model in the same state.
5. **Eventual consistency is a product decision.** State the lag budget, publish the metric and
   design the UI for the gap. "It will catch up" is not a decision.
6. **Rebuild is part of the design.** Every projection has a documented replay or rebuild path and
   a way to verify the result.
7. **CQRS is not event sourcing.** You can have CQRS with a relational write model and no event
   store; you can have event sourcing without separate read models. Decide each separately.

## Workflow

1. **Measure the shapes.** List the write commands and the read screens. If they map one-to-one,
   stop; CQRS is not paying for itself.
2. **Measure the loads.** Record read/write volume and latency. If one model serves both within the
   budget, keep it.
3. **Decide the consistency.** Choose strong consistency (usually one model) or eventual
   consistency with a stated lag budget.
4. **Define commands and queries.** Each command has one handler and a write set. Each query has a
   read set and an empty write set.
5. **Design the read model.** Name the source events, the target store, the idempotency key, the
   rebuild path and the lag metric.
6. **Implement the projector.** Consume events, dedupe by event id in the same transaction as the
   read-model write, and make the write upsert-shaped.
7. **Add the rebuild.** Replay the events or rebuild from the write model; verify counts and
   invariants after the rebuild.
8. **Publish the lag.** Export the projection lag; alert against the product's budget.
9. **Test both sides and review the dependency.** Command tests for invariants, query tests for the
   read contract, projector tests for duplicate delivery and replay; the write model never imports
   the read model or a projection.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| CRUD screen, same shape for read and write | One model | CQRS adds classes and lag for no gain |
| Read model needs joins across several aggregates | A read model | The write model should not serve reporting joins |
| Read and write load differ by an order of magnitude | CQRS with separate stores | Each side scales on its own |
| Read must be strongly consistent | One model, or a synchronous projection | Eventual consistency is a visible product change |
| Audit or replay of every change is required | Evaluate event sourcing | CQRS alone does not store history |
| Projector receives duplicates | Idempotent upsert keyed by event id | At-least-once delivery is normal |
| Read model is corrupted | Rebuild from events or the write model | The read model is disposable |

## Examples

Python: the command side owns writes; the query side only reads.

```python
from dataclasses import dataclass

@dataclass(frozen=True)
class PlaceOrder:
    order_id: str
    total_cents: int

class CommandHandler:
    def __init__(self) -> None: self.orders = {}
    def handle(self, command: PlaceOrder) -> str:
        self.orders[command.order_id] = command.total_cents
        return command.order_id

class QueryHandler:
    def __init__(self, orders: dict[str, int]) -> None: self.orders = orders
    def handle(self, order_id: str) -> dict[str, int | str]:
        return {"orderId": order_id, "totalCents": self.orders.get(order_id, 0)}

commands = CommandHandler()
assert commands.handle(PlaceOrder("o-1", 2500)) == "o-1"
assert QueryHandler(commands.orders).handle("o-1")["totalCents"] == 2500
print("python cqrs ok")
```

TypeScript: the query handler receives the read state, not the write handler.

```ts
type Order = { id: string; totalCents: number };

class CommandHandler {
  readonly orders = new Map<string, Order>();
  handle(id: string, totalCents: number): string {
    this.orders.set(id, { id, totalCents });
    return id;
  }
}

class QueryHandler {
  constructor(private readonly orders: Map<string, Order>) {}
  handle(id: string): { orderId: string; totalCents: number } {
    return { orderId: id, totalCents: this.orders.get(id)?.totalCents ?? 0 };
  }
}

const commands = new CommandHandler();
const id = commands.handle("o-1", 2500);
const read = new QueryHandler(commands.orders).handle("o-1");
if (id !== "o-1" || read.totalCents !== 2500) throw new Error("bad");
console.log("typescript cqrs ok");
```

Go: a command returns an id; a query returns a read value.

```go
package main

import "fmt"

type Order struct {
	ID         string
	TotalCents int
}

type CommandHandler struct{ orders map[string]Order }

func (h *CommandHandler) Handle(id string, totalCents int) string {
	h.orders[id] = Order{ID: id, TotalCents: totalCents}
	return id
}

type QueryHandler struct{ orders map[string]Order }

func (q QueryHandler) Handle(id string) int { return q.orders[id].TotalCents }

func main() {
	commands := &CommandHandler{orders: map[string]Order{}}
	id := commands.Handle("o-1", 2500)
	if id != "o-1" || (QueryHandler{commands.orders}).Handle("o-1") != 2500 { panic("bad") }
	fmt.Println("go cqrs ok")
}
```

Rust: the query side borrows the read state and cannot mutate it.

```rust
use std::collections::HashMap;

struct Order { total_cents: u32 }

struct CommandHandler { orders: HashMap<String, Order> }

impl CommandHandler {
    fn handle(&mut self, id: &str, total_cents: u32) -> String {
        self.orders.insert(id.to_string(), Order { total_cents });
        id.to_string()
    }
}

struct QueryHandler<'a> { orders: &'a HashMap<String, Order> }

impl QueryHandler<'_> {
    fn handle(&self, id: &str) -> u32 {
        self.orders.get(id).map(|order| order.total_cents).unwrap_or(0)
    }
}

fn main() {
    let mut commands = CommandHandler { orders: HashMap::new() };
    let id = commands.handle("o-1", 2500);
    assert_eq!(id, "o-1");
    assert_eq!(QueryHandler { orders: &commands.orders }.handle("o-1"), 2500);
    println!("rust cqrs ok");
}
```

## Patterns and anti-patterns

```text
✅ Do: keep the query handler read-only.
  function getOrderSummary(id: string): OrderSummary { return readStore.get(id); }
❌ Don't: write a projection or emit an event from a query handler.
  function getOrderSummary(id: string) { readStore.set(id, build(id)); bus.publish("Viewed"); }

✅ Do: return an identifier or a small result from a command.
  return { orderId: order.id };
❌ Don't: return the read model from the command handler.
  return orderSummaryRepository.findByOrderId(order.id);

✅ Do: dedupe a projection by the event id.
  await db.upsert("order_summary", event.id, project(event));
❌ Don't: apply the same event twice and double the total.
  await db.increment("order_summary", event.orderId, event.amount);

✅ Do: declare a rebuild path and a lag metric.
  rebuild: scripts/rebuild-order-summary.sql
  lag_metric: order_summary_lag_seconds
❌ Don't: ship a projection with no replay and no way to detect lag.
  projection: order_summary

✅ Do: keep the write model independent of the read side.
  import type { Order } from "../domain/order";
❌ Don't: import a read model into the write model to reuse a field.
  import type { OrderSummary } from "../read/order-summary";
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Valid manifest | `python3 scripts/cqrs_check.py assets/examples/cqrs-valid/cqrs.yaml` | Commands, queries, read models, events, rebuilds and lag metrics are declared and consistent | That CQRS is the right choice |
| Query writes | `python3 scripts/cqrs_check.py assets/examples/cqrs-query-writes/cqrs.yaml` | A query declaring a write fails | That every runtime write is visible |
| Write imports read | `python3 scripts/cqrs_check.py assets/examples/cqrs-write-imports-read/cqrs.yaml` | A write-model file importing a read model fails | Dynamic or generated imports |
| Unknown event | `python3 scripts/cqrs_check.py assets/examples/cqrs-unknown-event/cqrs.yaml` | A read model sourcing an undeclared event fails | Event schema compatibility |
| Invalid manifest | `python3 scripts/cqrs_check.py assets/examples/cqrs-invalid.yaml` | Missing idempotency, rebuild or lag fields are rejected | That the chosen values are correct |

## Checklist

- [ ] The read and write shapes genuinely diverge, or the loads require separate scaling.
- [ ] Every command has one handler and an explicit write set.
- [ ] Every query declares an empty write set and a read set.
- [ ] Every read model names its source events, idempotency key, rebuild path and lag metric.
- [ ] The projector is an idempotent upsert keyed by the event id.
- [ ] The write model does not import the read model or a projection.
- [ ] The team can operate the projector, the rebuild and the lag alert.

## Sharp edges

- **CQRS is not event sourcing.** A relational write model plus a read table is CQRS; it stores no
  event history.
- **Duplicates are normal.** At-least-once delivery means the projector must dedupe; an increment
  is not idempotent.
- **Lag is a product feature.** A read model that is seconds behind changes what the UI can promise.
- **Read models rot.** A projection without a rebuild is a one-way door; a schema change can strand
  it.
- **The write model is the source of truth.** If the read model is the only place a fact exists, the
  design is inverted.

## Related skills

- `event-driven-architecture` — event design, schemas and versioning.
- `reliable-messaging` — outbox, inbox, idempotent consumers and sagas.
- `consistency-models` — read-model consistency, session guarantees and lag budgets.
- `data-access-patterns` — query performance, N+1 and pagination before CQRS.
- `observability-engineering` — projection lag and read-model health.
- `modular-monolith-blueprint` — module boundaries and integration events.

## Reference files

| File | Read it when |
|---|---|
| [references/cqrs-manifest.md](references/cqrs-manifest.md) | You need every field, check and finding in `cqrs.yaml` |
| [references/consistency.md](references/consistency.md) | You need the consistency, idempotency and rebuild rules with sources |

## Sources

- [CQRS, Martin Fowler](https://martinfowler.com/bliki/CQRS.html) — separate models can be valuable, but "for most systems CQRS adds risky complexity"; CQRS is suited to complex domains.
- [CQRS pattern, Microsoft](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs) — segregate read and write operations into separate models; the trade-offs include complexity and eventual consistency.
- [CQRS, Chris Richardson](https://microservices.io/patterns/data/cqrs.html) — command and query models, read models and projections in a microservice architecture.
- [Transactional outbox, Chris Richardson](https://microservices.io/patterns/data/transactional-outbox.html) — at-least-once delivery and the need for idempotent consumers, which is why projections dedupe.
