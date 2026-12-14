---
title: CQRS Fundamentals
folder: 08-cqrs-read-models
order: 1
sources_verified: 2026-12-14
---

# CQRS Fundamentals

Command Query Responsibility Segregation means the write model and the read model are allowed to differ, and the interesting design work is the mechanism that keeps the read side honest.

> **The principle I use here.** Separate the write truth from the read representation. The command model owns invariants; the query model owns shape. See [Contracts, invariants and state transitions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/03-contracts-invariants-and-state-transitions.md).

## The definition, without the mythology

Martin Fowler's bliki entry describes CQRS as the step beyond separating methods that change state from methods that read it: separate the models. The Azure Architecture Center's CQRS pattern page adds the practical framing, including that CQRS is often combined with event sourcing but does not require it.

What it is:

- A write model optimized for invariants and transactional correctness.
- A read model optimized for the queries the interface actually runs.
- A defined mechanism that moves change from write to read.

What it is not:

- A requirement for two databases. A materialized view is a read model.
- A requirement for a message broker. An in-process event or a synchronous projection can be a read model.
- A requirement for event sourcing. Event sourcing is a different pattern that happens to pair well.

## Why separate the models at all

| Problem | Read model answer |
|---|---|
| A screen needs data from six aggregates | One denormalized table shaped for the screen |
| Reporting queries slow the write path | Read from a replica or a separate store |
| Different clients need different shapes | One projection per shape |
| Write model is complex and hard to query | Keep it small and correct, project outward |

The cost side is equally concrete: the read model can be stale, the projection pipeline is code you now own, and rebuilding is an operational procedure that must be rehearsed.

## Levels of CQRS, from cheap to expensive

1. **Separate handlers, same store.** Commands and queries are different classes over one schema. Cheap, immediate consistency.
2. **Materialized views.** The database maintains a denormalized view; refresh is transactional or near-real-time ([materialized view pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view)).
3. **Projection tables updated in the same transaction.** A write also updates the read table. Still strongly consistent, more write cost.
4. **Asynchronous projections.** Events flow to a projector that maintains one or more read stores. Eventual consistency, independent scaling, rebuild required.
5. **Event sourcing plus projections.** The write side is an event log; every read model is a projection ([../09-event-driven-messaging/03-event-sourcing-and-event-stores.md](../09-event-driven-messaging/03-event-sourcing-and-event-stores.md)).

Choose the lowest level that solves the measured problem. In this handbook's experience most systems that think they need level 4 need level 2 plus an index; that is a judgement, not a finding from the sources.

## The questions that decide it

1. **Is the query slow because of shape or because of volume?** Shape problems are solved by a view; volume problems need a different store or a replica.
2. **Can the interface tolerate staleness, and for how long?** If the answer is zero, an asynchronous projection is wrong for that screen.
3. **Who owns the projection?** If it is the same team and the same deployable, an async projection adds risk without organizational benefit.
4. **How will you rebuild it?** If the answer is "drop the table and re-run", you need a replay path and a way to serve reads during the rebuild.

## The consistency contract, written down

Every CQRS design should state, per screen: the maximum acceptable staleness, what the user sees when the read model is behind, and how the system catches up. A common and defensible contract is "read-your-writes for the acting user, seconds of staleness for everyone else", implemented by reading the write model for the current user's own recent changes or by waiting for a projection offset.

## Sources

- [CQRS](https://martinfowler.com/bliki/CQRS.html), Martin Fowler. Supports: definition and separation of models.
- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: pattern structure, tradeoffs, relationship to event sourcing.
- [Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view), Microsoft. Supports: the cheap end of the spectrum.
- [Event Sourcing pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing), Microsoft. Supports: the pairing with an event log.

## Related

- [02-read-model-design-and-projections.md](02-read-model-design-and-projections.md)
- [04-cqrs-failure-modes-and-cost.md](04-cqrs-failure-modes-and-cost.md)
- [../05-domain-driven-design/02-aggregates-invariants-and-consistency.md](../05-domain-driven-design/02-aggregates-invariants-and-consistency.md)

## Related skills

- [`cqrs-read-models`](../../skills/software-design/cqrs-read-models/SKILL.md)
- [`event-driven-architecture`](../../skills/software-design/event-driven-architecture/SKILL.md)
- [`architecture-patterns`](../../skills/software-design/architecture-patterns/SKILL.md)
- [`consistency-models`](../../skills/software-design/consistency-models/SKILL.md)
