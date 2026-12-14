---
title: CQRS Failure Modes and Cost
folder: 08-cqrs-read-models
order: 4
sources_verified: 2026-12-14
---

# CQRS Failure Modes and Cost

CQRS fails in production through staleness, duplicated projection and rebuilds nobody rehearsed; it costs a pipeline, a store and a permanent operational owner.

> **The principle I use here.** Every read model adds a store, an owner and a failure mode. Price all three before adding one. See [Consequence-oriented SLOs](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/reliability-and-operations/01-consequence-oriented-slos.md).

This catalogue of failure modes and their costs is practitioner judgement assembled around the documented patterns, not a list that any single source publishes. The pattern mechanics are cited; the ordering and the cost estimates are the handbook's own.

## The failure catalogue

| Failure | How it looks | Prevention |
|---|---|---|
| Projector lag | Users see stale status; support tickets about missing data | Lag metric, staleness contract, backpressure handling |
| Duplicate application | Counters inflated; totals drift | Idempotent upsert, processed-id table, version checks |
| Out-of-order events | Status flips back to an older value | Version numbers, or last-writer-by-timestamp with a monotonic source |
| Lost events | Gap in the projection with no error | Offset continuity checks, retention longer than the longest outage |
| Projection bug | Systematic wrong field for weeks | Sample comparison against the write model, alert on mismatch |
| Rebuild in place | Partial data served during rebuild | Versioned read store with alias swap |
| Dual-write gap | Write succeeded, event never published | Transactional outbox, per [../09-event-driven-messaging/02-transactional-outbox-and-cdc.md](../09-event-driven-messaging/02-transactional-outbox-and-cdc.md) |
| Replay storm | Rebuild saturates the database and the write path | Rate-limited replay, separate replica or store for rebuilds |

The one that surprises teams most is the replay storm: a rebuild is a bulk write against the database that also serves production reads, and it is often the largest load the system has ever seen.

## What it costs to own

- **One more store** to back up, monitor, patch and size.
- **One more deployable** (or a lifecycle inside the existing one) with its own failure modes.
- **A replay path** that depends on retention, which costs storage and money.
- **Schema evolution in two places**: events and read models, each needing a migration story.
- **Skills**: someone must be able to answer "why is this number different" at 2am. Without that person the read model becomes untrusted, and teams quietly go back to querying the write model.

## When CQRS is the wrong answer

- The screen is slow because of a missing index. Add the index.
- The team is one or two people and the domain is simple. A single model with good queries is easier to operate.
- The business cannot tolerate any staleness and the read model would need synchronous updates anyway. Then the separation buys structure, not scale, and should be justified as a design preference rather than a performance fix.
- There is no history retention and no way to rebuild. A read model you cannot rebuild is a second source of truth with no reconciliation.

## When it is clearly right

- Reporting and operational screens compete with the write path for the same tables.
- One write model serves many client shapes with very different query needs.
- The write side is event sourced, so projections are the natural read mechanism.
- Audit and replay are requirements in their own right, which pushes toward [../09-event-driven-messaging/03-event-sourcing-and-event-stores.md](../09-event-driven-messaging/03-event-sourcing-and-event-stores.md).

## The decision record to write

```
Decision: asynchronous projection for the order list screen
Staleness contract: <= 2s p99, read-your-writes for the acting user
Rebuild: full replay from the order event log into orders_v2, alias swap
Detection: lag alert at 5s, nightly sample comparison, mismatch alert at >0
Cost accepted: one store, one projector, replay capacity, on-call knowledge
Revisit when: staleness complaints exceed 5 per month, or replay exceeds 30 min
```

If the rebuild and detection lines cannot be filled in, the design is not ready.

## Sources

- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: tradeoffs and when to use the pattern.
- [Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view), Microsoft. Supports: a materialized view is a read model or projection that persists data derived from one or more source stores.
- [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html), microservices.io. Supports: closing the dual-write gap.
- [Idempotent Receiver](https://www.enterpriseintegrationpatterns.com/patterns/messaging/IdempotentReceiver.html), Enterprise Integration Patterns. Supports: duplicate handling.
- [Apache Kafka documentation](https://kafka.apache.org/documentation/). Supports: retention and replay mechanics.
## Related

- [03-consistency-rebuild-and-backfill.md](03-consistency-rebuild-and-backfill.md)
- [../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md](../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md)
- [../13-reliability-and-observability/03-observability-and-telemetry.md](../13-reliability-and-observability/03-observability-and-telemetry.md)

## Related skills

- [`cqrs-read-models`](../../skills/software-design/cqrs-read-models/SKILL.md)
- [`reliability-engineering`](../../skills/software-engineering/reliability-engineering/SKILL.md)
- [`observability-engineering`](../../skills/software-engineering/observability-engineering/SKILL.md)
- [`resilience-patterns`](../../skills/software-engineering/resilience-patterns/SKILL.md)
