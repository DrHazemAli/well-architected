---
name: tactical-domain-modeling
description: >-
  Models the inside of a bounded context with tactical domain-driven design: entities, value
  objects, aggregates and their roots, invariants, commands, domain events and repositories, with
  a deterministic checker for a catalogue of aggregates, commands and events (past-tense event
  names, exactly one owning aggregate per event, one target aggregate per command, invariants
  listed per aggregate, references between aggregates by id only). Use when the user designs
  aggregates or aggregate roots, asks how big an aggregate should be, whether to hold another
  entity by reference or by id, how to name domain events, where business rules belong, or sees
  anemic models, huge aggregates, lock contention or transactions spanning several aggregates.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "ddd, domain-driven design, aggregate, aggregate root, entity, value object, domain events, commands, invariants, consistency boundary"
---

# Tactical Domain Modeling

Tactical DDD turns business rules into code that keeps them true. An aggregate is a cluster of
objects treated as one unit, guarded by a root that every change goes through; it is the
boundary inside which the rules (invariants) hold after every transaction. Good models have
small aggregates that refer to each other by id, commands that each change one aggregate,
events named for what happened, and value objects for every concept that has no identity. The
result is code where an invalid state cannot be constructed, and where the rules are written once.

## When to use

- Designing the domain model of a service or module with real business rules.
- Splitting an aggregate that causes lock contention or loads half the database.
- Deciding whether a reference should be an object or an id, an entity or a value object.
- Naming and assigning domain events and commands, or reviewing an event catalogue.

## When not to use

- Finding bounded contexts, subdomains and context maps: use `strategic-ddd`.
- Delivering events between services reliably (outbox, idempotent consumers): use `reliable-messaging`.
- Choosing event-driven integration styles across services: use `event-driven-architecture`.
- Mapping aggregates to tables, ORMs and repositories in detail: use `data-access-patterns`.
- CRUD screens with no rules beyond validation: a transaction script or plain data access is enough.

## Core principles

1. **Invariants first.** Write the rules an aggregate keeps true ("the total equals the sum of
   the lines", "no lines change after payment") before drawing classes. Microsoft's guidance:
   use aggregates to model transactional invariants. No invariant, no reason for an aggregate.
2. **The root is the only door.** Fowler: references from outside the aggregate go only to the
   root, so the root can ensure the integrity of the whole. Internal entities are created and
   changed through root methods.
3. **Refer to other aggregates by id.** Hold `BuyerId`, not `Buyer`. Microsoft's tactical DDD
   guidance: reference other aggregates by identity only. Object references pull other
   aggregates into your transaction and your load.
4. **One aggregate per transaction, events between them.** Fowler: transactions should not cross
   aggregate boundaries. When a process spans aggregates, Microsoft's tactical guidance says to
   use domain events rather than a single transaction. (Microsoft's .NET guide notes this rule is
   debated; if you deviate, do it deliberately and inside one database.)
5. **Small aggregates.** An aggregate is the unit you load and save. Keep only what the invariants
   need inside it; everything else is another aggregate or a read model.
6. **Value objects for concepts without identity.** Money, addresses, date ranges and quantities
   are immutable values compared by their attributes; they carry their own validation and math.
7. **Commands ask, events state.** A command is a request to one aggregate (`PlaceOrder`) and may
   be refused; a domain event is a fact that already happened, named in the past tense
   (`OrderPlaced`), owned by the aggregate that raised it.

## Workflow

1. **Collect the rules.** With domain experts, list the business rules and the commands users
   or systems issue. Group rules that must be true together after one command: each group is a
   candidate aggregate.
2. **Write the catalogue** of aggregates (id type, internal entities, fields, invariants),
   commands (one target each, events they emit) and events (one owner each, payload) in the shape
   of `assets/examples/catalog-ordering.yaml`.
3. **Run the checker.** `python3 scripts/event_catalog.py catalog.yaml`. Fix every FAIL: rename
   events to past tense, replace object references with ids, give every command one target and
   every aggregate its invariants.
4. **Resolve cross-aggregate rules.** For a rule that spans aggregates, choose: move the data into
   one aggregate (if the rule must be immediate), or accept eventual consistency with an event
   and a handler that issues the next command (if the business can tolerate a delay). Ask the
   domain expert how long "eventually" may be.
5. **Code the root.** Public methods per command that check invariants and record events; no
   public setters; internal entities reachable only through the root. Value objects immutable.
6. **Persist per aggregate.** One repository per aggregate root that loads and saves the whole
   aggregate; dispatch recorded events after (or with) the save.
7. **Rerun the checker** whenever commands or events change, and keep the catalogue next to the code.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Two objects must change together to keep a rule true | Same aggregate | The rule holds at the end of one transaction |
| A rule spans aggregates and a delay is acceptable | Domain event plus a handler that commands the other aggregate | Keeps aggregates small and transactions short |
| A rule spans aggregates and must be immediate | Merge them, or redesign the rule with the domain expert | A cross-aggregate transaction couples their locks and lifetimes |
| An object is identified by an id that persists over time | Entity | Identity, not attributes, defines it |
| An object is defined only by its attributes | Value object (immutable) | Safe to share, copy and compare by value |
| One aggregate needs data from another | Hold its id; load it separately or keep a copy updated by events | No hidden loading, no shared transaction |
| An aggregate grows to thousands of children (all orders of a customer) | Make the children their own aggregate with the parent's id | Loading and locking the parent no longer loads everything |
| A command name and an event name look the same | Command imperative (`ShipOrder`), event past tense (`OrderShipped`) | A command may be refused; an event already happened |

## Examples

### An aggregate root that keeps its invariants and records events (Python)

```python
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Money:
    amount_minor: int
    currency: str

    def __add__(self, other: "Money") -> "Money":
        if other.currency != self.currency:
            raise ValueError("currency mismatch")
        return Money(self.amount_minor + other.amount_minor, self.currency)


@dataclass(frozen=True)
class OrderPlaced:
    order_id: str
    buyer_id: str
    total: Money


@dataclass
class OrderLine:  # internal entity: only Order creates or changes it
    sku: str
    quantity: int
    unit_price: Money

    @property
    def total(self) -> Money:
        return Money(self.unit_price.amount_minor * self.quantity, self.unit_price.currency)


@dataclass
class Order:  # aggregate root: the only entry point, keeps the invariants
    order_id: str
    buyer_id: str  # another aggregate, referenced by id
    currency: str
    _lines: list[OrderLine] = field(default_factory=list)
    _placed: bool = False
    events: list[object] = field(default_factory=list)

    def add_line(self, sku: str, quantity: int, unit_price: Money) -> None:
        if self._placed:
            raise ValueError("lines cannot change after the order is placed")
        if quantity <= 0:
            raise ValueError("quantity must be positive")
        self._lines.append(OrderLine(sku, quantity, unit_price))

    def place(self) -> None:
        if not self._lines:
            raise ValueError("an order needs at least one line")
        if self._placed:
            return  # idempotent: placing twice changes nothing
        self._placed = True
        self.events.append(OrderPlaced(self.order_id, self.buyer_id, self.total))

    @property
    def total(self) -> Money:
        total = Money(0, self.currency)
        for line in self._lines:
            total = total + line.total
        return total


order = Order("o-1", "b-7", "EUR")
order.add_line("sku-1", 2, Money(1999, "EUR"))
order.place()
print(order.events)  # [OrderPlaced(order_id='o-1', buyer_id='b-7', total=Money(amount_minor=3998, currency='EUR'))]
try:
    order.add_line("sku-2", 1, Money(500, "EUR"))
except ValueError as exc:
    print("rejected:", exc)  # rejected: lines cannot change after the order is placed
```

### Ids and value objects as records (Java)

```java
import java.util.Objects;

record OrderId(String value) { OrderId { Objects.requireNonNull(value); } }
record BuyerId(String value) { BuyerId { Objects.requireNonNull(value); } }
record Money(long amountMinor, String currency) {
    Money plus(Money other) {
        if (!currency.equals(other.currency)) throw new IllegalArgumentException("currency mismatch");
        return new Money(amountMinor + other.amountMinor, currency);
    }
}
record OrderPlaced(OrderId orderId, BuyerId buyerId, Money total) {}
// The Order root holds a BuyerId, never a Buyer, and exposes place(), addLine() and pullEvents().
```

Typed ids stop a `BuyerId` from being passed where an `OrderId` is expected, and records give value
equality and immutability for free.

### Checking the catalogue

```text
$ python3 scripts/event_catalog.py assets/examples/catalog-violations.yaml
FAIL: ordering: 8 fail, 3 warn
2 aggregates, 3 commands, 4 events
[FAIL] command-emits: PlaceOrder: targets Order but emits BuyerLoyaltyPointsAwarded, owned by Buyer; ...
[FAIL] command-target: RefundOrder: aggregate must name exactly one aggregate, got ["Order", "Payment"]
[FAIL] cross-aggregate: Order.buyer: holds aggregate root Buyer by reference; hold BuyerId instead
[FAIL] cross-aggregate: Order.defaultCard: reaches into Buyer's internal entity PaymentMethod; ...
[FAIL] event-owner: OrderPlaced: event declared more than once; each event has exactly one owner
[FAIL] event-tense: CreateInvoice: no past-tense word in ['create', 'invoice']; ...
[FAIL] invariants: Buyer: no invariants listed; ...
[FAIL] shared-entity: OrderLine: entity listed by Buyer, Order; an entity belongs to one aggregate
[WARN] command-tense: OrderShipped: reads like an event; ...
```

`assets/examples/catalog-ordering.yaml` is the corrected model: `PlaceOrder` raises only
`OrderPlaced`, and loyalty points become a Buyer command issued by a handler of that event.

## Patterns and anti-patterns

```text
✅ Do: order.add_line(sku, qty, price) — the root checks the rule, then changes its lines.
❌ Don't: order.lines.append(line) from a service; the rule lives nowhere and breaks everywhere.

✅ Do: Order holds buyer_id: BuyerId.
❌ Don't: Order holds buyer: Buyer; saving an order now loads, locks and maybe saves the buyer.

✅ Do: PlaceOrder -> OrderPlaced; a handler of OrderPlaced sends AwardLoyaltyPoints to Buyer.
❌ Don't: one transaction that updates Order and Buyer because "it is simpler".

✅ Do: Money(1999, "EUR") as an immutable value with its own arithmetic.
❌ Don't: price: float and currency: str passed around separately.

✅ Do: OrderPlaced, PaymentCaptured, ItemAddedToCart — facts in the past tense.
❌ Don't: CreateInvoice or OrderUpdate as events; one is a command, the other says nothing.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `event-catalog` | `python3 scripts/event_catalog.py catalog.yaml [--accept-word WORD] [--json]` | Event names contain a past-tense word; every event has exactly one declared owner; every command targets exactly one declared aggregate and emits only its events; every aggregate lists invariants; no field or payload holds another aggregate's root or internal entity; no entity belongs to two aggregates | That the catalogue matches the code; that the invariants are the right ones or enforced; that aggregate boundaries are well chosen; English tense beyond the suffix rule and word list |
| Unit tests on the root | Tests per command: valid change, refused change, events recorded | The invariants are enforced in code | Concurrency (add optimistic concurrency checks on save) |

Exit codes: 0 pass, 1 a FAIL finding, 2 invalid input.

## Checklist

- [ ] Every aggregate lists its invariants, and each invariant has a unit test on the root.
- [ ] `event_catalog.py` passes on the catalogue kept next to the code.
- [ ] Aggregates refer to each other by typed id only.
- [ ] Every command changes one aggregate; cross-aggregate work goes through events.
- [ ] Internal entities are changed only through root methods; no public setters.
- [ ] Concepts without identity are immutable value objects.
- [ ] One repository per aggregate root; saves use optimistic concurrency (version check).

## Sharp edges

- **Anemic model** — entities with getters and setters and the rules in services. Symptom: the
  same check copied into several services. Fix: move each rule into the root method that changes
  the state.
- **Aggregate as a whole object graph** — an ORM mapping that navigates from customer to orders to
  lines to products loads everything. Fix: cut object references at aggregate boundaries.
- **Lock contention** — many users updating one large aggregate (a shared cart, an event with all
  bookings) conflict on every save. Fix: smaller aggregates; turn the collection into its own aggregate.
- **Events that describe data changes** — `OrderUpdated` or "a row was inserted" is not a domain
  event; Microsoft's guidance gives "a delivery was canceled" as one that is.
- **Domain events versus integration events** — Microsoft's .NET guide describes domain events as
  usually in-process, and integration events as published only once the change is persisted. Do not
  publish to a broker before the save succeeds; use an outbox (`reliable-messaging`).
- **Irregular verbs** — `event_catalog.py` knows common irregular past forms; add domain words
  with `--accept-word` instead of renaming a correct event.

## Related skills

- `strategic-ddd` — bounded contexts and context maps that contain these models.
- `modular-architecture` — keeping each context's module boundary enforced.
- `reliable-messaging` — outbox and idempotent handlers for events between aggregates.
- `event-driven-architecture` — integration events across services.
- `data-access-patterns` — repositories, optimistic concurrency and ORM mapping.
- `consistency-models` — choosing the model that protects the aggregate invariant.

## Reference files

| File | Read it when |
|---|---|
| [references/aggregate-design.md](references/aggregate-design.md) | You size aggregates, resolve rules that span aggregates, or write the catalogue |
| [assets/examples/catalog-ordering.yaml](assets/examples/catalog-ordering.yaml) | You write a catalogue for the checker |

## Sources

- [Martin Fowler, DDD Aggregate](https://www.martinfowler.com/bliki/DDD_Aggregate.html) — an aggregate is a cluster of domain objects treated as a unit; outside references go only to the root, which ensures integrity; transactions should not cross aggregate boundaries; aggregates are the unit of storage transfer.
- [Microsoft, Use tactical DDD to design microservices](https://learn.microsoft.com/azure/architecture/microservices/model/tactical-ddd) — aggregates as consistency boundaries that model transactional invariants; reference other aggregates by identity only; domain events rather than a single transaction across aggregates; entities, immutable value objects; what counts as a domain event.
- [Microsoft, Domain events: design and implementation](https://learn.microsoft.com/en-us/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/domain-events-design-implementation) — event class names as past-tense verbs; domain versus integration events; one transaction per aggregate versus eventual consistency is debated and depends on the domain.
