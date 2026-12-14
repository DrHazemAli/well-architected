---
title: Event Sourcing and Event Stores
folder: 09-event-driven-messaging
order: 3
sources_verified: 2026-12-14
---

# Event Sourcing and Event Stores

Event sourcing makes the append-only log of decisions the system of record, and every current state a projection you can rebuild, which buys audit and replay at the cost of versioning, deletion and operational discipline.

> **The principle I use here.** The log is the truth and the state is a projection. If you cannot replay the log, you do not have the truth. See [Contracts, invariants and state transitions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/03-contracts-invariants-and-state-transitions.md).

## The inversion

In a state-stored system, the row is the truth and history is a log nobody trusts. In an event-sourced system, the events are the truth and the row is a cache. Current state is computed by folding events:

```
OrderPlaced(order-1, lines, total)
OrderLineAdded(order-1, line-4)
OrderConfirmed(order-1, at)
=> state: confirmed order with 4 lines
```

Fowler's Event Sourcing bliki entry and Microsoft's event sourcing pattern page both describe the same mechanics and the same consequences: full audit by construction, temporal queries ("what did this look like last Tuesday"), and the ability to build new read models from history.

## What you must build

| Concern | Requirement |
|---|---|
| Append | Write events with an expected version to prevent lost updates |
| Read | Load an aggregate by replaying its stream, with snapshots for long streams |
| Project | Maintain read models from the stream, per [../08-cqrs-read-models/02-read-model-design-and-projections.md](../08-cqrs-read-models/02-read-model-design-and-projections.md) |
| Version | Evolve event schemas over years, with upcasting for old events |
| Delete | Honour deletion and retention obligations without rewriting history |
| Operate | Back up, compact, replay and monitor the log itself |

Snapshots are an optimisation, not a requirement: store the folded state every N events so loading does not replay thousands of events. They must be derivable from the stream, never authoritative.

## Schema evolution

Events are immutable, so change happens by adding:

- **Additive fields** with defaults in the reader.
- **New event types** for new facts (`OrderCancelledV2` with a reason code).
- **Upcasters** that transform an old event into the current shape at read time.

The rule that keeps this manageable: events describe facts in business language, not the current UI or table shape. An event named `CustomerAddressUpdated` survives a schema change; `CustomerRowPatched` does not.

## Deletion and privacy

An append-only log conflicts with a deletion request. Documented approaches:

- **Crypto-shredding**: personal data is stored encrypted per subject; deletion destroys the key, rendering the events unreadable.
- **Tokenisation**: events carry a subject token, and the personal data lives in a separate store you can delete.
- **Selective redaction** with an audited rewrite, which is the least attractive option because it breaks the immutability the pattern depends on.

Choose one before the first personal record enters the log, not after a request arrives. See [../12-security-and-zero-trust/03-application-and-api-security-controls.md](../12-security-and-zero-trust/03-application-and-api-security-controls.md).

## When event sourcing is right

- The audit trail is a business requirement, not a debugging convenience (financial movements, entitlement changes, regulatory records).
- You need temporal queries or the ability to rebuild many read models.
- The domain is naturally event-shaped: state changes are meaningful facts, not field edits.
- The team can own versioning, replay and projection operations.

When it is wrong: CRUD-shaped domains, small teams without operational capacity, and systems where the query needs are simple. Event sourcing plus CQRS plus messaging is the most expensive combination in this handbook, and it should be entered deliberately.

## The money-shaped exception

Financial ledgers are the canonical event-sourced domain, and the pattern matches the accounting model: entries are immutable, corrections are new entries, and balances are derived. [../10-count-reconciliation/02-double-entry-ledgers-and-invariants.md](../10-count-reconciliation/02-double-entry-ledgers-and-invariants.md) develops the ledger-specific rules.

## Sources

- [Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html), Martin Fowler. Supports: definition, audit and temporal query benefits.
- [Event Sourcing pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing), Microsoft. Supports: mechanics, snapshots, tradeoffs.
- [Kurrent documentation for EventStoreDB](https://docs.kurrent.io/server/v24.10/features/projections/), read 2026-12-14. Supports: projections over the event store, built-in and user-defined, and catchup subscriptions. The product is now published under Kurrent.
- [Marten documentation](https://martendb.io/). Supports: event storage and projections over PostgreSQL.
- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: relationship between event sourcing and read models.

## Related

- [02-transactional-outbox-and-cdc.md](02-transactional-outbox-and-cdc.md)
- [../08-cqrs-read-models/03-consistency-rebuild-and-backfill.md](../08-cqrs-read-models/03-consistency-rebuild-and-backfill.md)
- [../10-count-reconciliation/02-double-entry-ledgers-and-invariants.md](../10-count-reconciliation/02-double-entry-ledgers-and-invariants.md)

## Related skills

- [`event-driven-architecture`](../../skills/software-design/event-driven-architecture/SKILL.md)
- [`cqrs-read-models`](../../skills/software-design/cqrs-read-models/SKILL.md)
- [`data-design`](../../skills/software-design/data-design/SKILL.md)
- [`consistency-models`](../../skills/software-design/consistency-models/SKILL.md)
