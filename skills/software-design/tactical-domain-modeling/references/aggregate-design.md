# Aggregate design notes

## Sizing an aggregate

Start from the invariants, not from the nouns.

1. Write each business rule as a sentence that must be true after every command.
2. For each rule, list the data it reads and writes.
3. Data that one rule must change together goes into one aggregate. Data that no rule ties
   together goes into separate aggregates, even if the nouns feel related.
4. Check the size: how many objects load for one command, and how many users change it at the
   same time? Large or hot aggregates are a signal that a rule was grouped too generously or that
   a collection should be its own aggregate.

| Smell | Likely fix |
|---|---|
| The aggregate holds an unbounded collection (all bookings of an event) | Make each item an aggregate that holds the parent's id; enforce limits with a counter or a reservation aggregate |
| Saves conflict often under load | Split along the rules; move fields that change independently out |
| A command needs data from three aggregates | Copy the few values needed into the command, or keep a read model; decide in one aggregate |
| An aggregate has no invariant | It is probably a value object, an entity inside another aggregate, or a read model |

## Rules that span aggregates

| The business says… | Design |
|---|---|
| "Must never be violated, not even for a second" | One aggregate (merge), or a dedicated aggregate that owns the shared resource (an inventory reservation, a seat map) |
| "Should hold, and we fix it within minutes if not" | Event from the first aggregate, handler that commands the second, plus a compensating action for failures |
| "Only needs to be correct in reports" | Read model built from events; no write-side rule |

Write down which option you chose for each cross-aggregate rule; reviewers cannot infer it from code.

## Commands and events

- A command names one target aggregate and an intent in the imperative: `PlaceOrder`,
  `CapturePayment`, `CancelBooking`. It can be refused.
- A domain event names one owning aggregate and a fact in the past tense: `OrderPlaced`,
  `PaymentCaptured`, `BookingCancelled`. It cannot be refused, only reacted to.
- The payload carries ids and the values a handler needs to act without reading the aggregate
  again (amounts, dates), never another aggregate's internal objects.
- One command may raise several events of its own aggregate. If it needs another aggregate's event,
  a handler of its own event should send that aggregate a command.

## Catalogue format quick reference

```yaml
context: ordering
value_objects: [Money]                  # shared values of the context (optional)
aggregates:
  - name: Order                         # root
    id: OrderId                         # what others hold
    entities: [OrderLine]               # internal; nobody else may hold these
    fields: {buyer: BuyerId, lines: List<OrderLine>}
    invariants: ["An order has at least one line before it can be placed."]
commands:
  - {name: PlaceOrder, aggregate: Order, emits: [OrderPlaced]}
events:
  - {name: OrderPlaced, aggregate: Order, payload: {orderId: OrderId, total: Money}}
```

`scripts/event_catalog.py` reads this file; `--accept-word` adds irregular past-tense words that are
not in its built-in list.
