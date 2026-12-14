# Consistency, idempotency and rebuilds

CQRS is a read/write split. Event sourcing is a persistence model that stores every change as an
event. They are independent: a relational write model can feed a read table, and an event store can
serve one model. This note covers the consistency and operational rules that make the split safe.

## The consistency decision

| Need | Model | Consequence |
|---|---|---|
| Read immediately sees the write | One model, or a synchronous projection in the same transaction | No lag, no separate scaling |
| Read may lag by a stated budget | Asynchronous projection, lag metric, UI pending state | The product must accept the gap |
| Read must be rebuilt independently | Derived read model with a replay path | The read model is disposable |
| Every change must be auditable | Event sourcing or an audit log | Separate decision from CQRS |

"Do it asynchronously and it will catch up" is not a consistency decision. State the budget, the
metric and the user-visible behaviour when the budget is exceeded.

## Idempotency

At-least-once delivery is normal. A projector must apply the same event twice without changing the
result.

1. Give every event a stable id at creation time.
2. Store the id in the read model or a dedupe table in the same transaction as the read-model write.
3. Use an upsert keyed by the aggregate or projection key, not an increment.
4. Make the handler safe to retry: same input, same output.
5. Test duplicate delivery and out-of-order delivery.

An increment (`total = total + amount`) is not idempotent. An upsert that writes the new total from
the event is. If the event carries a delta, store the event id before applying it.

## Rebuilds

A read model without a rebuild is a one-way door. Every projection needs:

- the source events or the write-model query it derives from;
- a rebuild command or script;
- a verification step: row counts, checksums or invariants;
- a way to serve reads during the rebuild (shadow table, blue/green, or a maintenance window);
- a record of when it was last rebuilt and by whom.

If the rebuild cannot reproduce the live result, the projection has a hidden dependency or a
non-deterministic rule.

## Lag

Projection lag is the difference between the newest event in the source and the newest event applied
to the read model. Export it as a metric. Alert against the product's budget, not against a copied
industry number. A dashboard that shows lag is more useful than a promise that there is no lag.

## CQRS and event sourcing

| Question | CQRS | Event sourcing |
|---|---|---|
| What is separate? | Read model from write model | Event log from current state |
| Is history stored? | Not necessarily | Yes, by definition |
| Can the write model be relational? | Yes | No, events are the source of truth |
| Does it need a projector? | Usually | Usually |
| Does it need a rebuild? | Yes, for read models | Yes, for projections and snapshots |
| Is it required for the other? | No | No |

## Sources

- [CQRS, Martin Fowler](https://martinfowler.com/bliki/CQRS.html) — separate models can be valuable,
  but CQRS adds risky complexity for most systems; it is suited to complex domains.
- [CQRS pattern, Microsoft](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs) —
  segregate read and write operations into separate models; trade-offs include complexity and
  eventual consistency.
- [CQRS, Chris Richardson](https://microservices.io/patterns/data/cqrs.html) — command and query
  models, read models and projections.
- [Transactional outbox, Chris Richardson](https://microservices.io/patterns/data/transactional-outbox.html)
  — at-least-once delivery and the need for idempotent consumers.
