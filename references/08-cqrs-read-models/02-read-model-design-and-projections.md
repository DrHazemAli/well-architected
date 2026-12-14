---
title: Read Model Design and Projections
folder: 08-cqrs-read-models
order: 2
sources_verified: 2026-12-14
---

# Read Model Design and Projections

Design the read model from the query, not from the entity: one table per screen shape, keyed the way the screen filters, fed by a projector that can be replayed.

> **The principle I use here.** A read model is a derived representation with limited authority. Never let it become the place a decision is made. See [Representation, authority and memory](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/ai-systems/01-representation-authority-and-memory.md). The memory and representation model is in [The hidden memory architecture of LLMs](https://techcommunity.microsoft.com/blog/educatordeveloperblog/the-hidden-memory-architecture-of-llms/4485367).

## Start from the query

Write down the queries before the schema:

```
1. Orders for a customer, newest first, 20 per page, with status label and total
2. Open invoices by due date, with customer name and days overdue
3. Tenant dashboard: counts by status for the last 30 days
```

Each becomes a read model with a key that matches its filter and a sort that matches its ordering. Denormalize freely: the read side has no invariants to protect, so duplication is a feature. The write side keeps the invariants; the read side keeps the access paths.

## Projection mechanics

A projector is a function from events to state. Four properties make it safe:

1. **Idempotent application.** Applying the same event twice must not change the result. Use an upsert keyed by the event's entity id, or track processed message ids per partition. Incrementing a counter on every delivery is how read models drift.
2. **Checkpointed offsets.** Store the last processed offset per partition, in the same transaction as the read-model write where possible. On restart, resume from the checkpoint, not from "now".
3. **Per-key ordering.** Assume ordering only within a partition or key. If two events for the same entity can arrive on different partitions, the projection must either resolve by version number or re-read the current state.
4. **Version tolerance.** Every event carries a schema version; the projector handles the versions it knows and rejects the ones it does not into a quarantine queue rather than silently skipping.

## One stream, many projections

Different screens want different shapes, and one projector per shape keeps each simple. Two rules:

- Each projection owns its store or table, and nobody else writes it.
- Each projection tracks its own offset, so a slow projection does not block a fast one.

Running projections in-process is fine for a small system: subscribe to the event bus, update the table, commit the offset. Running them as separate consumers becomes worthwhile when a projection needs its own scaling, its own failure domain, or a rebuild without redeploying the application.

## Tools worth knowing

- **Marten** provides document-style projections over PostgreSQL with event storage, and documents both inline and asynchronous projection lifecycles.
- **EventStoreDB**, now published by Kurrent, documents projections as a subsystem with built-in system projections and user-defined JavaScript projections, and points to catchup subscriptions for hosting read models. The documentation read is versioned v24.10 and still uses the EventStoreDB name.
- **Kafka Streams or a simple consumer loop** covers the case where the log is already the source.

The tool matters less than the four properties above. A hand-written projector with a checkpoint table and idempotent upserts is often the most debuggable option.

## What the read model should not do

- Enforce invariants. If a read model rejects a write, you have two write models.
- Call other services synchronously during projection. A projector that calls three APIs will stall when one of them is slow, and its lag becomes your data freshness.
- Hold secrets or personal data the screen does not need. A read model is a copy, and copies multiply exposure. See [../12-security-and-zero-trust/03-application-and-api-security-controls.md](../12-security-and-zero-trust/03-application-and-api-security-controls.md).

## Design checklist

- Query written first, index and key chosen to match.
- Idempotent upsert path, proven by a duplicate-delivery test.
- Offset stored with the projection write, not after it.
- Ordering assumption stated per stream and tested with a reordered event.
- Lag metric exposed, with an alert threshold tied to the staleness contract in [01-cqrs-fundamentals.md](01-cqrs-fundamentals.md).
- Rebuild procedure written and rehearsed, per [03-consistency-rebuild-and-backfill.md](03-consistency-rebuild-and-backfill.md).

## Sources

- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: projection structure and tradeoffs.
- [Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view), Microsoft. Supports: refresh strategies.
- [Marten documentation](https://martendb.io/). Supports: inline and asynchronous projections over PostgreSQL.
- [Kurrent documentation for EventStoreDB projections](https://docs.kurrent.io/server/v24.10/features/projections/), read 2026-12-14. Supports: built-in and user-defined projections, continuous queries, and catchup subscriptions for read models. The product is now published under Kurrent; developers.eventstore.com redirects there.
- [Apache Kafka documentation](https://kafka.apache.org/documentation/). Supports: partitions, offsets and consumer groups.

## Related

- [01-cqrs-fundamentals.md](01-cqrs-fundamentals.md)
- [03-consistency-rebuild-and-backfill.md](03-consistency-rebuild-and-backfill.md)
- [../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md](../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md)

## Related skills

- [`cqrs-read-models`](../../skills/software-design/cqrs-read-models/SKILL.md)
- [`data-design`](../../skills/software-design/data-design/SKILL.md)
- [`data-access-patterns`](../../skills/software-engineering/data-access-patterns/SKILL.md)
- [`caching-strategies`](../../skills/software-design/caching-strategies/SKILL.md)
