---
title: CQRS and Read Models
folder: 08-cqrs-read-models
order: 8
audience: [engineer, architect]
sources_verified: 2026-12-14
---

# 08 - CQRS and Read Models

Separate the model that writes from the model that reads, and you can shape each for its own job: invariants on one side, query performance on the other, at the price of eventual consistency and a projection pipeline you now own.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-cqrs-fundamentals.md](01-cqrs-fundamentals.md) | What is CQRS actually, and when is it worth it? |
| [02-read-model-design-and-projections.md](02-read-model-design-and-projections.md) | How do you build and maintain a read model? |
| [03-consistency-rebuild-and-backfill.md](03-consistency-rebuild-and-backfill.md) | What happens when the projection is wrong or the schema changes? |
| [04-cqrs-failure-modes-and-cost.md](04-cqrs-failure-modes-and-cost.md) | How does CQRS fail in production, and what does it cost? |

Diagram: [assets/cqrs-flow.svg](assets/cqrs-flow.svg) shows a command path, an event stream and two independent projections.

## The minimum viable form

You do not need event sourcing, a separate database or a message broker to use CQRS. The minimum is: commands go through a write path that enforces invariants, queries read from a shape optimized for the screen, and the two are joined by an explicit update mechanism. Many teams get most of the benefit from a read model materialized as a database view or a denormalized table refreshed on write.

## Related folders

- The write side: [../05-domain-driven-design/02-aggregates-invariants-and-consistency.md](../05-domain-driven-design/02-aggregates-invariants-and-consistency.md)
- The event transport: [../09-event-driven-messaging/](../09-event-driven-messaging/00-index.md)
- Reconciliation of derived data: [../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md](../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md)

## Related skills

- [`cqrs-read-models`](../../skills/software-design/cqrs-read-models/SKILL.md)
- [`consistency-models`](../../skills/software-design/consistency-models/SKILL.md)
- [`reliable-messaging`](../../skills/software-design/reliable-messaging/SKILL.md)
